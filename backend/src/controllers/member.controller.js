"use strict";

const asyncHandler = require("../utils/asyncHandler");
const { success, paginated } = require("../utils/response");
const prisma = require("../config/prisma");
const ApiError = require("../utils/ApiError");
const { getPagination } = require("../utils/pagination");

// ============================================================================
// MEMBER SELF-SERVICE
// ============================================================================

// GET /members/me
exports.getMyProfile = asyncHandler(async (req, res) => {
  const user = await prisma.user.findUnique({
    where: { id: req.user.id },
    select: {
      id: true, email: true, fullName: true, phone: true, role: true, status: true,
      nation: { select: { id: true, code: true, slug: true, name: true } },
      addresses: true,
      createdAt: true,
    },
  });
  return success(res, user);
});

// PATCH /members/me
exports.updateMyProfile = asyncHandler(async (req, res) => {
  const { fullName, phone } = req.body;
  const updated = await prisma.user.update({
    where: { id: req.user.id },
    data: {
      ...(fullName !== undefined ? { fullName } : {}),
      ...(phone !== undefined ? { phone } : {}),
    },
    select: { id: true, email: true, fullName: true, phone: true, role: true },
  });
  return success(res, updated, "Profile updated");
});

// GET /members/me/orders
exports.myOrders = asyncHandler(async (req, res) => {
  const { page, limit, skip } = getPagination(req);
  // Orders placed while logged out (or on another device without a session)
  // carry only the email. Claim them for this account so the history is the
  // same on every device.
  await prisma.order.updateMany({
    where: { userId: null, email: { equals: req.user.email, mode: "insensitive" } },
    data: { userId: req.user.id },
  });
  const [items, total] = await Promise.all([
    prisma.order.findMany({
      where: { userId: req.user.id },
      orderBy: { createdAt: "desc" },
      skip, take: limit,
      include: { items: true, paymentProofs: true },
    }),
    prisma.order.count({ where: { userId: req.user.id } }),
  ]);
  return paginated(res, items, page, limit, total);
});

// GET /members/me/orders/:id
exports.myOrderDetail = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const order = await prisma.order.findUnique({
    where: { id },
    include: { items: true, paymentProofs: true, pickupStation: true },
  });
  if (!order || order.userId !== req.user.id) throw ApiError.notFound("Order not found");
  return success(res, order);
});

// ============================================================================
// ADDRESSES
// ============================================================================

exports.listAddresses = asyncHandler(async (req, res) => {
  const list = await prisma.address.findMany({
    where: { userId: req.user.id },
    orderBy: [{ isDefault: "desc" }, { createdAt: "desc" }],
  });
  return success(res, list);
});

exports.addAddress = asyncHandler(async (req, res) => {
  const { label, fullName, phone, street, city, state, country, isDefault } = req.body;
  const addr = await prisma.$transaction(async (tx) => {
    if (isDefault) {
      await tx.address.updateMany({ where: { userId: req.user.id }, data: { isDefault: false } });
    }
    return tx.address.create({
      data: {
        userId: req.user.id,
        label: label || "Home",
        fullName, phone, street, city, state,
        country: country || "Nigeria",
        isDefault: !!isDefault,
      },
    });
  });
  return success(res, addr, "Address added", 201);
});

exports.deleteAddress = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const found = await prisma.address.findUnique({ where: { id } });
  if (!found || found.userId !== req.user.id) throw ApiError.notFound("Address not found");
  await prisma.address.delete({ where: { id } });
  return success(res, null, "Address deleted");
});

// ============================================================================
// SUPER ADMIN — list all members
// ============================================================================

exports.adminListMembers = asyncHandler(async (req, res) => {
  const { page, limit, skip } = getPagination(req);
  const { nationId, status, q } = req.query;

  const where = {
    role: "MEMBER",
    ...(nationId ? { nationId } : {}),
    ...(status ? { status } : {}),
    ...(q ? {
      OR: [
        { email: { contains: q, mode: "insensitive" } },
        { fullName: { contains: q, mode: "insensitive" } },
        { phone: { contains: q } },
      ],
    } : {}),
  };

  const [items, total] = await Promise.all([
    prisma.user.findMany({
      where, skip, take: limit,
      orderBy: { createdAt: "desc" },
      select: {
        id: true, email: true, fullName: true, phone: true, status: true, createdAt: true,
        nation: { select: { id: true, code: true, name: true } },
      },
    }),
    prisma.user.count({ where }),
  ]);
  return paginated(res, items, page, limit, total);
});

// ============================================================================
// CART & WISHLIST — saved to the account so they follow the user across
// devices. Items are keyed by product slug. PUT replaces the whole list with
// what the client sends; unknown or inactive products are dropped.
// ============================================================================

const MAX_CART_LINES = 100;
const MAX_QTY = 99;

async function activeSlugs(slugs) {
  if (slugs.length === 0) return new Set();
  const rows = await prisma.product.findMany({
    where: { slug: { in: slugs }, isActive: true },
    select: { slug: true },
  });
  return new Set(rows.map((r) => r.slug));
}

async function readCart(userId) {
  const rows = await prisma.cartItem.findMany({
    where: { userId },
    orderBy: { createdAt: "asc" },
    select: { productSlug: true, quantity: true },
  });
  return rows.map((r) => ({ slug: r.productSlug, quantity: r.quantity }));
}

async function readWishlist(userId) {
  const rows = await prisma.wishlistItem.findMany({
    where: { userId },
    orderBy: { createdAt: "asc" },
    select: { productSlug: true },
  });
  return rows.map((r) => r.productSlug);
}

// GET /members/me/cart
exports.getMyCart = asyncHandler(async (req, res) => {
  return success(res, { items: await readCart(req.user.id) });
});

// PUT /members/me/cart   { items: [{ slug, quantity }] }
exports.replaceMyCart = asyncHandler(async (req, res) => {
  const input = Array.isArray(req.body.items) ? req.body.items : [];
  if (input.length > MAX_CART_LINES) throw ApiError.badRequest("Too many items in cart");

  // One line per product; the last entry for a product wins.
  const wanted = new Map();
  for (const it of input) {
    const slug = typeof it?.slug === "string" ? it.slug.trim() : "";
    const qty = Math.min(MAX_QTY, Math.max(1, parseInt(it?.quantity, 10) || 1));
    if (slug) wanted.set(slug, qty);
  }
  const valid = await activeSlugs([...wanted.keys()]);
  const data = [...wanted]
    .filter(([slug]) => valid.has(slug))
    .map(([productSlug, quantity]) => ({ userId: req.user.id, productSlug, quantity }));

  await prisma.$transaction([
    prisma.cartItem.deleteMany({ where: { userId: req.user.id } }),
    prisma.cartItem.createMany({ data }),
  ]);
  return success(res, { items: await readCart(req.user.id) }, "Cart saved");
});

// GET /members/me/wishlist
exports.getMyWishlist = asyncHandler(async (req, res) => {
  return success(res, { slugs: await readWishlist(req.user.id) });
});

// PUT /members/me/wishlist   { slugs: ["rp-complete", ...] }
exports.replaceMyWishlist = asyncHandler(async (req, res) => {
  const input = Array.isArray(req.body.slugs) ? req.body.slugs : [];
  if (input.length > MAX_CART_LINES) throw ApiError.badRequest("Too many items in wishlist");

  const wanted = [...new Set(input.filter((s) => typeof s === "string").map((s) => s.trim()).filter(Boolean))];
  const valid = await activeSlugs(wanted);
  const data = wanted
    .filter((slug) => valid.has(slug))
    .map((productSlug) => ({ userId: req.user.id, productSlug }));

  await prisma.$transaction([
    prisma.wishlistItem.deleteMany({ where: { userId: req.user.id } }),
    prisma.wishlistItem.createMany({ data }),
  ]);
  return success(res, { slugs: await readWishlist(req.user.id) }, "Wishlist saved");
});
