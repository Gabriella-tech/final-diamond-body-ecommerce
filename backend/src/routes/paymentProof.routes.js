"use strict";

const router = require("express").Router();
const { requireAuth } = require("../middleware/auth.middleware");
const c = require("../controllers/paymentProof.controller");

// Admins and the order's customer only (checked in the controller).
router.get("/:id/file", requireAuth, c.getPaymentProofFile);

module.exports = router;
