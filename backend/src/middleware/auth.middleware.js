"use strict";

const ApiError = require("../utils/ApiError");
const tokenService = require("../services/token.service");
const prisma = require("../config/prisma");

/**
 * Extracts the Bearer JWT from the Authorization header and attaches
 * the resolved user to req.user. Throws 401 if invalid/missing.
 */
async function requireAuth(req, _res, next) {
  try {
    const header = req.headers.authorization || "";
    const [scheme, token] = header.split(" ");
    if (scheme !== "Bearer" || !token) {
      return next(ApiError.unauthorized("Missing or invalid Authorization header"));
    }
    let decoded;
    try {
      decoded = tokenService.verifyAccessToken(token);
    } catch {
      return next(ApiError.unauthorized("Invalid or expired access token"));
    }
    const user = await prisma.user.findUnique({ where: { id: decoded.sub }, include: { nation: { select: { code: true, name: true, slug: true } } } });
    if (!user) return next(ApiError.unauthorized("User no longer exists"));
    if (user.status !== "ACTIVE") {
      return next(ApiError.forbidden("Account is not active"));
    }
    req.user = user;
    return next();
  } catch (err) {
    return next(err);
  }
}

/**
 * For routes open to guests (e.g. checkout). No Authorization header: continue
 * as a guest. A valid token for an active user: attach req.user, as requireAuth
 * does. A token that is invalid or expired: 401, so the client refreshes it and
 * retries instead of the request silently going through as a guest.
 */
async function optionalAuth(req, res, next) {
  const header = req.headers.authorization || "";
  if (!header) return next();
  const [scheme, token] = header.split(" ");
  if (scheme !== "Bearer" || !token) {
    return next(ApiError.unauthorized("Missing or invalid Authorization header"));
  }
  try {
    let decoded;
    try {
      decoded = tokenService.verifyAccessToken(token);
    } catch {
      return next(ApiError.unauthorized("Invalid or expired access token"));
    }
    const user = await prisma.user.findUnique({ where: { id: decoded.sub }, include: { nation: { select: { code: true, name: true, slug: true } } } });
    if (user && user.status === "ACTIVE") req.user = user;
    return next();
  } catch (err) {
    return next(err);
  }
}

/**
 * requireRole("SUPER_ADMIN") — allows only listed roles.
 * SUPER_ADMIN always passes (superset).
 */
function requireRole(...allowedRoles) {
  const allowed = new Set(allowedRoles);
  return function (req, _res, next) {
    if (!req.user) return next(ApiError.unauthorized());
    if (req.user.role === "SUPER_ADMIN") return next(); // superuser bypass
    if (!allowed.has(req.user.role)) {
      return next(ApiError.forbidden("You do not have permission to perform this action"));
    }
    next();
  };
}

/**
 * Scopes queries for a NATION_LEADER to their own nation only.
 * Populates req.scopedNationId (either their nationId or null for admins).
 */
function scopeToNation(req, _res, next) {
  if (!req.user) return next(ApiError.unauthorized());
  if (req.user.role === "NATION_LEADER") {
    // Find the nation they own
    prisma.nation.findUnique({ where: { leaderId: req.user.id } })
      .then((n) => {
        // A nation has one owner (leaderId); other leaders of the same nation
        // (the Diamond Project has some) are scoped by their own nationId.
        if (n) return n;
        return req.user.nationId ? prisma.nation.findUnique({ where: { id: req.user.nationId } }) : null;
      })
      .then((n) => {
        if (!n) return next(ApiError.forbidden("You are not assigned to any nation"));
        req.scopedNationId = n.id;
        req.scopedNation = n;
        next();
      })
      .catch(next);
  } else {
    req.scopedNationId = null; // admins see everything
    next();
  }
}

module.exports = { requireAuth, optionalAuth, requireRole, scopeToNation };
