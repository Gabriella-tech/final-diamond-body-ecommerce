"use strict";

const router = require("express").Router();
const { body } = require("express-validator");
const validate = require("../middleware/validate.middleware");
const { optionalAuth } = require("../middleware/auth.middleware");
const { uploadPaymentProof } = require("../services/upload.service");
const c = require("../controllers/order.controller");

// Create order — either as guest or as an authenticated member.
// optionalAuth links the order to the logged-in user when a token is sent;
// guest checkouts simply send no Authorization header.
router.post(
  "/",
  optionalAuth,
  [
    body("customerName").isString().trim().notEmpty(),
    body("email").isEmail().normalizeEmail(),
    body("phone").isString().trim().notEmpty(),
    body("deliveryMethod").isIn(["HOME_DELIVERY", "PICKUP_STATION"]),
    body("paymentMethod").isIn(["PAYSTACK", "BANK_TRANSFER"]),
    body("items").isArray({ min: 1 }),
    body("items.*.productId").isString().notEmpty(),
    body("items.*.quantity").isInt({ min: 1 }),
    body("nationSlug").optional().isString(),
    body("referralCode").optional().isString(),
    body("ref").optional().isString(),
    body("pickupStationId").optional().isString(),
    body("shippingStreet").optional().isString(),
    body("shippingCity").optional().isString(),
    body("shippingState").optional().isString(),
  ],
  validate,
  c.createOrder
);

// Upload payment proof: admins, the signed-in owner of the order, or the
// checkout holding the order's upload pass (see authorizeProofUpload).
router.post(
  "/:orderId/payment-proof",
  optionalAuth,
  c.authorizeProofUpload,
  uploadPaymentProof.single("proof"),
  c.uploadPaymentProof
);

module.exports = router;
