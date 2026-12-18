"use strict";

const bcrypt = require("bcryptjs");
const crypto = require("crypto");
const prisma = require("../config/prisma");
const env = require("../config/env");
const ApiError = require("../utils/ApiError");
const tokenService = require("./token.service");
const mailService = require("./mail.service");

// ---------- Password ----------

async function hashPassword(plain) {
  return bcrypt.hash(String(plain), env.BCRYPT_ROUNDS);
}

async function verifyPassword(plain, hash) {
  if (!hash) return false;
  return bcrypt.compare(String(plain), hash);
}

// Diamond Project hashes: pbkdf2$<iterations>$<base64 salt>$<base64 key>,
// PBKDF2-SHA256. The salt is tried as raw bytes and as text.
function verifyDiamondProjectPassword(plain, stored) {
  if (!stored || !stored.startsWith("pbkdf2$")) return false;
  const [, iterStr, salt, key] = stored.split("$");
  const iterations = parseInt(iterStr, 10);
  const expected = Buffer.from(key || "", "base64");
  if (!iterations || expected.length === 0) return false;
  for (const s of [Buffer.from(salt, "base64"), Buffer.from(salt, "utf8")]) {
    const got = crypto.pbkdf2Sync(String(plain), s, iterations, expected.length, "sha256");
    if (crypto.timingSafeEqual(got, expected)) return true;
  }
  return false;
}

// ---------- Public shape of a user ----------

function toPublicUser(u) {
  if (!u) return null;
  return {
    id: u.id,
    email: u.email,
    fullName: u.fullName,
    phone: u.phone,
    role: u.role,
    status: u.status,
    emailVerified: u.emailVerified,
    nationId: u.nationId ?? null,
    // The storefront knows nations by code (e.g. "NTN001"), not database id.
    nationCode: u.nation?.code ?? null,
    nationName: u.nation?.name ?? null,
    rank: u.rank ?? null,
    envoyId: u.envoyId ?? null,
    referralCode: u.referralCode ?? null,
    mustChangePassword: !!u.mustChangePassword,
    createdAt: u.createdAt,
  };
}

// Relations toPublicUser reads; pass as `include` when loading a user.
const PUBLIC_USER_INCLUDE = { nation: { select: { code: true, name: true, slug: true } } };

// Referral IDs: 3-20 letters, digits, - or _; stored upper-case so they are
// matched without regard to case.
function normalizeReferralCode(code) {
  const c = String(code || "").trim().toUpperCase();
  if (!/^[A-Z0-9_-]{3,20}$/.test(c)) {
    throw ApiError.badRequest("Referral ID must be 3-20 letters, numbers, - or _");
  }
  return c;
}

// ---------- Sessions / tokens ----------

async function issueTokens(user, req) {
  const accessToken = tokenService.signAccessToken({
    sub: user.id,
    role: user.role,
    nationId: user.nationId ?? null,
  });
  const refreshToken = tokenService.signRefreshToken({ sub: user.id });

  await prisma.session.create({
    data: {
      userId: user.id,
      refreshTokenHash: tokenService.sha256(refreshToken),
      userAgent: req?.headers?.["user-agent"]?.slice(0, 255) || null,
      ipAddress: req?.ip?.slice(0, 64) || null,
      expiresAt: tokenService.refreshExpiryDate(),
    },
  });

  return { accessToken, refreshToken };
}

async function rotateRefreshToken(oldRefreshToken, req) {
  let decoded;
  try {
    decoded = tokenService.verifyRefreshToken(oldRefreshToken);
  } catch {
    throw ApiError.unauthorized("Invalid or expired refresh token");
  }

  const hash = tokenService.sha256(oldRefreshToken);
  const session = await prisma.session.findUnique({ where: { refreshTokenHash: hash } });
  if (!session || session.revoked || session.expiresAt < new Date()) {
    throw ApiError.unauthorized("Session no longer valid");
  }
  if (session.userId !== decoded.sub) {
    throw ApiError.unauthorized("Session mismatch");
  }

  const user = await prisma.user.findUnique({ where: { id: session.userId } });
  if (!user || user.status !== "ACTIVE") {
    throw ApiError.unauthorized("Account is not active");
  }

  // Rotate: revoke old, issue new pair
  await prisma.session.update({ where: { id: session.id }, data: { revoked: true } });
  return issueTokens(user, req);
}

async function revokeRefreshToken(refreshToken) {
  if (!refreshToken) return;
  const hash = tokenService.sha256(refreshToken);
  await prisma.session.updateMany({
    where: { refreshTokenHash: hash },
    data: { revoked: true },
  });
}

async function revokeAllUserSessions(userId) {
  await prisma.session.updateMany({ where: { userId, revoked: false }, data: { revoked: true } });
}

// ---------- Auth flows ----------

async function login({ email, password }, req) {
  const user = await prisma.user.findUnique({
    where: { email: String(email).toLowerCase().trim() },
    include: PUBLIC_USER_INCLUDE,
  });
  if (!user) throw ApiError.unauthorized("Invalid email or password");
  // Their Diamond Project password works too, until they set one here.
  const ok = await verifyPassword(password, user.passwordHash) ||
    (user.mustChangePassword && verifyDiamondProjectPassword(password, user.dpPasswordHash));
  if (!ok) throw ApiError.unauthorized("Invalid email or password");
  if (user.status === "SUSPENDED" || user.status === "DISABLED") {
    throw ApiError.forbidden("Your account is not active. Please contact support.");
  }
  if (user.status === "PENDING") {
    throw ApiError.forbidden("Your account is awaiting approval from your Nation Leader.");
  }
  const tokens = await issueTokens(user, req);
  return { user: toPublicUser(user), ...tokens };
}

async function registerMember({ email, password, fullName, phone, nationId, envoyId, rank, referralCode }) {
  const lower = String(email).toLowerCase().trim();
  const existing = await prisma.user.findUnique({ where: { email: lower } });
  if (existing) throw ApiError.conflict("An account with that email already exists");

  // Envoy (upline): must exist; it also fixes the nation.
  let envoy = null;
  if (envoyId) {
    envoy = await prisma.envoy.findUnique({ where: { id: String(envoyId) } });
    if (!envoy || !envoy.isActive) throw ApiError.badRequest("Envoy not found");
    if (nationId && envoy.nationId && envoy.nationId !== nationId) {
      throw ApiError.badRequest("That envoy belongs to another nation");
    }
    nationId = nationId || envoy.nationId || undefined;
  }
  if (rank) {
    const r = await prisma.rank.findUnique({ where: { name: String(rank) } });
    if (!r) throw ApiError.badRequest("Unknown rank");
  }
  let code = null;
  if (referralCode) {
    code = normalizeReferralCode(referralCode);
    if (await prisma.user.findUnique({ where: { referralCode: code } })) {
      throw ApiError.conflict("That referral ID is taken. Please choose another.");
    }
  }

  // If nationId provided, ensure it exists & active
  if (nationId) {
    const n = await prisma.nation.findUnique({ where: { id: nationId } });
    if (!n) throw ApiError.badRequest("Nation not found");
    if (n.status !== "ACTIVE") throw ApiError.badRequest("Nation is disabled");
  }

  const passwordHash = await hashPassword(password);
  const user = await prisma.user.create({
    data: {
      email: lower,
      passwordHash,
      fullName,
      phone: phone || null,
      role: "MEMBER",
      status: "ACTIVE",
      nationId: nationId || null,
      envoyId: envoy?.id || null,
      rank: rank || null,
      referralCode: code,
    },
    include: PUBLIC_USER_INCLUDE,
  });
  return toPublicUser(user);
}

async function changePassword(userId, currentPassword, newPassword) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) throw ApiError.notFound("User not found");
  const ok = await verifyPassword(currentPassword, user.passwordHash) ||
    (user.mustChangePassword && verifyDiamondProjectPassword(currentPassword, user.dpPasswordHash));
  if (!ok) throw ApiError.badRequest("Current password is incorrect");
  const newHash = await hashPassword(newPassword);
  await prisma.user.update({ where: { id: userId }, data: { passwordHash: newHash, mustChangePassword: false } });
  // Invalidate all sessions on password change
  await revokeAllUserSessions(userId);
}

async function requestPasswordReset(email) {
  const lower = String(email).toLowerCase().trim();
  const user = await prisma.user.findUnique({ where: { email: lower } });
  // Always respond as if success (do not leak account existence)
  if (!user) return;

  const rawToken = crypto.randomBytes(32).toString("hex");
  const tokenHash = tokenService.sha256(rawToken);
  const expiresAt = tokenService.resetExpiryDate();

  await prisma.passwordResetToken.create({
    data: { userId: user.id, tokenHash, expiresAt },
  });

  const resetUrl = `${env.FRONTEND_URL.replace(/\/$/, "")}/#/reset-password?token=${rawToken}&uid=${user.id}`;
  await mailService.sendPasswordResetEmail({ to: user.email, fullName: user.fullName, resetUrl });
}

async function resetPassword({ userId, token, newPassword }) {
  if (!userId || !token) throw ApiError.badRequest("Invalid reset link");
  const tokenHash = tokenService.sha256(token);
  const record = await prisma.passwordResetToken.findUnique({ where: { tokenHash } });
  if (!record || record.used || record.userId !== userId || record.expiresAt < new Date()) {
    throw ApiError.badRequest("Reset link is invalid or expired");
  }
  const passwordHash = await hashPassword(newPassword);
  await prisma.$transaction([
    prisma.user.update({ where: { id: userId }, data: { passwordHash } }),
    prisma.passwordResetToken.update({ where: { id: record.id }, data: { used: true } }),
    prisma.session.updateMany({ where: { userId, revoked: false }, data: { revoked: true } }),
  ]);
}

module.exports = {
  PUBLIC_USER_INCLUDE,
  normalizeReferralCode,
  hashPassword,
  verifyPassword,
  toPublicUser,
  issueTokens,
  rotateRefreshToken,
  revokeRefreshToken,
  revokeAllUserSessions,
  login,
  registerMember,
  changePassword,
  requestPasswordReset,
  resetPassword,
};
