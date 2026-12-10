"use strict";

const env = require("../config/env");
const { isWorker, getBinding } = require("../config/runtime");

// Behind Cloudflare the client's address arrives in CF-Connecting-IP.
const clientKey = (req) => req.get("cf-connecting-ip") || req.ip || "unknown";

const globalMessage = { success: false, message: "Too many requests, please slow down." };
const authMessage = { success: false, message: "Too many auth attempts. Try again later." };

let globalLimiter;
let authLimiter;

if (isWorker) {
  // Cloudflare Workers: the Rate Limiting bindings declared in wrangler.jsonc
  // (API_RATE_LIMITER, AUTH_RATE_LIMITER). Counters are shared across the edge.
  const cloudflareLimiter = (bindingName, message) => async (req, res, next) => {
    try {
      const { success } = await getBinding(bindingName).limit({ key: clientKey(req) });
      if (!success) return res.status(429).json(message);
      next();
    } catch (err) {
      next(err);
    }
  };
  globalLimiter = cloudflareLimiter("API_RATE_LIMITER", globalMessage);
  authLimiter = cloudflareLimiter("AUTH_RATE_LIMITER", authMessage);
} else {
  // Plain Node: in-memory counters per process.
  const rateLimit = require("express-rate-limit");

  globalLimiter = rateLimit({
    windowMs: env.RATE_LIMIT_WINDOW_MINUTES * 60 * 1000,
    max: env.RATE_LIMIT_MAX_REQUESTS,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: clientKey,
    message: globalMessage,
  });

  authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 20,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: clientKey,
    message: authMessage,
  });
}

module.exports = { globalLimiter, authLimiter };
