"use strict";

// Diamond Project network: registration options, referral IDs and clicks,
// notifications, and the envoy / nation-leader team views.

const crypto = require("crypto");
const asyncHandler = require("../utils/asyncHandler");
const { success } = require("../utils/response");
const prisma = require("../config/prisma");
const ApiError = require("../utils/ApiError");
const authService = require("../services/auth.service");
const diamondProject = require("../services/diamondProject.service");

const num = (d) => Number(d || 0);

// ---------------------------------------------------------------------------
// Registration options (public)
// ---------------------------------------------------------------------------

// GET /network/registration-options
exports.registrationOptions = asyncHandler(async (_req, res) => {
  const [nations, envoys, ranks] = await Promise.all([
    prisma.nation.findMany({ where: { status: "ACTIVE" }, select: { id: true, code: true, slug: true, name: true }, orderBy: { name: "asc" } }),
    prisma.envoy.findMany({ where: { isActive: true }, select: { id: true, name: true, nationId: true }, orderBy: { name: "asc" } }),
    prisma.rank.findMany({ where: { isActive: true }, select: { name: true }, orderBy: { sortOrder: "asc" } }),
  ]);
  return success(res, { nations, envoys, ranks: ranks.map((r) => r.name) });
});

// ---------------------------------------------------------------------------
// Referral link clicks (public)
// ---------------------------------------------------------------------------

// POST /network/referral-click  { code, path }
// Counts one visit per visitor per referrer per day, and notifies the owner.
exports.referralClick = asyncHandler(async (req, res) => {
  let code;
  try { code = authService.normalizeReferralCode(req.body.code); } catch { return success(res, { counted: false }); }
  const referrer = await prisma.user.findUnique({ where: { referralCode: code } });
  if (!referrer || referrer.status !== "ACTIVE") return success(res, { counted: false });

  const day = new Date().toISOString().slice(0, 10);
  const visitorHash = crypto.createHash("sha256")
    .update(`${req.ip}|${req.get("user-agent") || ""}|${day}`).digest("hex");
  const since = new Date(Date.now() - 24 * 3600 * 1000);
  const seen = await prisma.referralClick.findFirst({
    where: { referrerId: referrer.id, visitorHash, createdAt: { gte: since } },
    select: { id: true },
  });
  if (seen) return success(res, { counted: false });

  const path = typeof req.body.path === "string" ? req.body.path.slice(0, 200) : null;
  await prisma.$transaction([
    prisma.referralClick.create({ data: { referrerId: referrer.id, path, visitorHash } }),
    prisma.notification.create({
      data: {
        userId: referrer.id, type: "REFERRAL_CLICK",
        title: "Someone opened your referral link",
        body: path && path !== "/" ? `They visited ${path}` : "They visited the shop",
        data: { code, path },
      },
    }),
  ]);
  diamondProject.recordActivity({ dpUserId: referrer.dpUserId, kind: "referral_click", referralCode: code, detail: { path } });
  return success(res, { counted: true });
});

// ---------------------------------------------------------------------------
// The signed-in member's referral ID, stats and notifications
// ---------------------------------------------------------------------------

// PUT /network/me/referral-code { code }
exports.setMyReferralCode = asyncHandler(async (req, res) => {
  const code = authService.normalizeReferralCode(req.body.code);
  const taken = await prisma.user.findUnique({ where: { referralCode: code }, select: { id: true } });
  if (taken && taken.id !== req.user.id) throw ApiError.conflict("That referral ID is taken. Please choose another.");
  await prisma.user.update({ where: { id: req.user.id }, data: { referralCode: code } });
  return success(res, { referralCode: code }, "Referral ID saved");
});

// GET /network/me/referrals
exports.myReferrals = asyncHandler(async (req, res) => {
  const id = req.user.id;
  const weekAgo = new Date(Date.now() - 7 * 24 * 3600 * 1000);
  const [clicks, clicks7d, orders, paidAgg, recentOrders] = await Promise.all([
    prisma.referralClick.count({ where: { referrerId: id } }),
    prisma.referralClick.count({ where: { referrerId: id, createdAt: { gte: weekAgo } } }),
    prisma.order.count({ where: { referrerId: id } }),
    prisma.order.aggregate({ where: { referrerId: id, paymentStatus: "PAID" }, _sum: { total: true } }),
    prisma.order.findMany({
      where: { referrerId: id }, orderBy: { createdAt: "desc" }, take: 50,
      select: { id: true, orderNumber: true, customerName: true, total: true, status: true, paymentStatus: true, createdAt: true },
    }),
  ]);
  return success(res, {
    referralCode: req.user.referralCode,
    clicks, clicks7d, orders,
    salesPaid: num(paidAgg._sum.total),
    salesAll: recentOrders.reduce((s, o) => s + num(o.total), 0),
    recentOrders,
  });
});

// GET /network/me/notifications
exports.myNotifications = asyncHandler(async (req, res) => {
  const [items, unread] = await Promise.all([
    prisma.notification.findMany({ where: { userId: req.user.id }, orderBy: { createdAt: "desc" }, take: 50 }),
    prisma.notification.count({ where: { userId: req.user.id, readAt: null } }),
  ]);
  return success(res, { items, unread });
});

// POST /network/me/notifications/read
exports.markNotificationsRead = asyncHandler(async (req, res) => {
  await prisma.notification.updateMany({ where: { userId: req.user.id, readAt: null }, data: { readAt: new Date() } });
  return success(res, null, "Marked as read");
});

// ---------------------------------------------------------------------------
// Team views
// ---------------------------------------------------------------------------

// Sales per member: their own orders plus orders through their referral ID.
async function teamSales(memberIds) {
  const by = new Map();
  by.unique = { orders: 0, sales: 0, paid: 0 };
  if (memberIds.length === 0) return by;
  const orders = await prisma.order.findMany({
    where: { OR: [{ userId: { in: memberIds } }, { referrerId: { in: memberIds } }], status: { notIn: ["CANCELLED", "REFUNDED"] } },
    select: { id: true, userId: true, referrerId: true, total: true, paymentStatus: true },
  });
  for (const o of orders) {
    by.unique.orders += 1;
    by.unique.sales += num(o.total);
    if (o.paymentStatus === "PAID") by.unique.paid += num(o.total);
  }
  const add = (uid, o) => {
    if (!uid) return;
    const m = by.get(uid) || { orders: 0, sales: 0, paid: 0, seen: new Set() };
    if (m.seen.has(o.id)) return;
    m.seen.add(o.id);
    m.orders += 1;
    m.sales += num(o.total);
    if (o.paymentStatus === "PAID") m.paid += num(o.total);
    by.set(uid, m);
  };
  for (const o of orders) { add(o.userId, o); add(o.referrerId, o); }
  return by;
}

async function clicksBy(memberIds) {
  if (memberIds.length === 0) return new Map();
  const rows = await prisma.referralClick.groupBy({ by: ["referrerId"], where: { referrerId: { in: memberIds } }, _count: { _all: true } });
  return new Map(rows.map((r) => [r.referrerId, r._count._all]));
}

async function teamReport(members) {
  const ids = members.map((m) => m.id);
  const [sales, clicks] = await Promise.all([teamSales(ids), clicksBy(ids)]);
  const rows = members.map((m) => {
    const s = sales.get(m.id) || { orders: 0, sales: 0, paid: 0 };
    return {
      id: m.id, fullName: m.fullName, email: m.email, phone: m.phone, rank: m.rank,
      referralCode: m.referralCode, status: m.status,
      orders: s.orders, sales: s.sales, salesPaid: s.paid, clicks: clicks.get(m.id) || 0,
    };
  }).sort((a, b) => b.sales - a.sales || a.fullName.localeCompare(b.fullName));
  const byRank = {};
  for (const m of members) byRank[m.rank || "Not set"] = (byRank[m.rank || "Not set"] || 0) + 1;
  return {
    totals: {
      members: members.length,
      activeSellers: rows.filter((r) => r.orders > 0).length,
      // An order bought by one member through another's link counts once.
      orders: sales.unique.orders,
      sales: sales.unique.sales,
      salesPaid: sales.unique.paid,
      clicks: rows.reduce((s, r) => s + r.clicks, 0),
    },
    byRank,
    members: rows,
  };
}

const MEMBER_SELECT = { id: true, fullName: true, email: true, phone: true, rank: true, referralCode: true, status: true };

// GET /network/envoy/overview — the signed-in envoy's team.
// Admins may pass ?envoyId= to view any envoy.
exports.envoyOverview = asyncHandler(async (req, res) => {
  const isAdmin = req.user.role === "ADMIN" || req.user.role === "SUPER_ADMIN";
  const envoy = isAdmin && req.query.envoyId
    ? await prisma.envoy.findUnique({ where: { id: String(req.query.envoyId) }, include: { nation: { select: { name: true } } } })
    : await prisma.envoy.findUnique({ where: { userId: req.user.id }, include: { nation: { select: { name: true } } } });
  if (!envoy) throw ApiError.notFound("No envoy profile is linked to this account");

  const members = await prisma.user.findMany({ where: { envoyId: envoy.id }, select: MEMBER_SELECT });
  const report = await teamReport(members);
  return success(res, { envoy: { id: envoy.id, name: envoy.name, nation: envoy.nation?.name || null }, ...report });
});

// GET /leader/envoys — envoys of the leader's nation, with team totals.
exports.leaderEnvoys = asyncHandler(async (req, res) => {
  const nationId = req.scopedNationId;
  const envoys = await prisma.envoy.findMany({
    where: { nationId },
    select: { id: true, name: true, isActive: true, isG8Leader: true, userId: true },
    orderBy: { name: "asc" },
  });
  const members = await prisma.user.findMany({
    where: { envoyId: { in: envoys.map((e) => e.id) } },
    select: { id: true, envoyId: true },
  });
  const sales = await teamSales(members.map((m) => m.id));
  const per = new Map();
  for (const m of members) {
    const t = per.get(m.envoyId) || { members: 0, sellers: 0, orders: 0, sales: 0, salesPaid: 0 };
    const s = sales.get(m.id);
    t.members += 1;
    if (s) { t.sellers += 1; t.orders += s.orders; t.sales += s.sales; t.salesPaid += s.paid; }
    per.set(m.envoyId, t);
  }
  const rows = envoys.map((e) => ({ ...e, ...(per.get(e.id) || { members: 0, sellers: 0, orders: 0, sales: 0, salesPaid: 0 }) }))
    .sort((a, b) => b.sales - a.sales || b.members - a.members);
  return success(res, rows);
});
