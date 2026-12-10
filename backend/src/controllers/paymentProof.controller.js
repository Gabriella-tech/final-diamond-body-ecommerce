"use strict";

const asyncHandler = require("../utils/asyncHandler");
const prisma = require("../config/prisma");
const ApiError = require("../utils/ApiError");
const uploadService = require("../services/upload.service");

// ============================================================================
// GET /payment-proofs/:id/file — the only way to open a payment proof.
// Allowed: admins (ADMIN, SUPER_ADMIN), the user who uploaded it, and the
// customer whose order it belongs to. Everyone else gets 404, so the response
// doesn't reveal whether a proof exists.
// ============================================================================

const SAFE_TYPES = new Set(["image/jpeg", "image/jpg", "image/png", "image/webp", "application/pdf"]);

exports.getPaymentProofFile = asyncHandler(async (req, res) => {
  const proof = await prisma.paymentProof.findUnique({
    where: { id: req.params.id },
    include: { order: { select: { userId: true } } },
  });

  const user = req.user;
  const allowed =
    proof &&
    (user.role === "ADMIN" ||
      user.role === "SUPER_ADMIN" ||
      (proof.uploadedById && proof.uploadedById === user.id) ||
      (proof.order.userId && proof.order.userId === user.id));
  if (!allowed) throw ApiError.notFound("Payment proof not found");

  const file = await uploadService.readStoredFile(uploadService.storageKeyOf(proof));
  if (!file) throw ApiError.notFound("Payment proof file is missing");

  // Only ever serve the types uploads are limited to; anything else downloads.
  const type = SAFE_TYPES.has(proof.mimeType) ? proof.mimeType : "application/octet-stream";
  const name = String(proof.fileName || "payment-proof").replace(/[^\w.\- ]+/g, "_");

  res.setHeader("Content-Type", type);
  res.setHeader("Content-Length", file.body.length);
  res.setHeader("Content-Disposition", `inline; filename="${name}"`);
  // Personal financial document: never stored by browsers or shared caches.
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Security-Policy", "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox");
  res.end(file.body);
});
