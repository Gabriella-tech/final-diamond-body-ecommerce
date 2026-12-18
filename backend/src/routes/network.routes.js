"use strict";

const router = require("express").Router();
const { body } = require("express-validator");
const validate = require("../middleware/validate.middleware");
const { requireAuth, requireRole } = require("../middleware/auth.middleware");
const { authLimiter } = require("../middleware/rateLimit.middleware");
const c = require("../controllers/network.controller");

// Public
router.get("/registration-options", c.registrationOptions);
router.post("/referral-click", authLimiter, body("code").isString(), validate, c.referralClick);

// Signed-in member
router.put("/me/referral-code", requireAuth, body("code").isString(), validate, c.setMyReferralCode);
router.get("/me/referrals", requireAuth, c.myReferrals);
router.get("/me/notifications", requireAuth, c.myNotifications);
router.post("/me/notifications/read", requireAuth, c.markNotificationsRead);

// Envoy team view
router.get("/envoy/overview", requireAuth, requireRole("ENVOY", "ADMIN"), c.envoyOverview);

module.exports = router;
