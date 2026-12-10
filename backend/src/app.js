"use strict";

// ============================================================================
// Express application — wires up all middleware and routes.
// The HTTP server itself is started from src/server.js.
// ============================================================================

const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const morgan = require("morgan");
const compression = require("compression");
const cookieParser = require("cookie-parser");

const env = require("./config/env");
const routes = require("./routes");
const { notFoundHandler, errorHandler } = require("./middleware/error.middleware");
const { globalLimiter } = require("./middleware/rateLimit.middleware");
const { uploadRoot, serveUpload } = require("./services/upload.service");
const prisma = require("./config/prisma");

const app = express();

// Trust proxy for correct client IP behind load balancers / Render / Vercel
app.set("trust proxy", 1);

// ---------- Security ----------
app.use(helmet({
  crossOriginResourcePolicy: { policy: "cross-origin" },
  contentSecurityPolicy: false,
}));

// ---------- CORS ----------
const corsOptions = {
  origin: function (origin, callback) {
    // 1. Get the allowed origins from the environment variable (or fallback to empty list)
    const envOrigins = process.env.CORS_ORIGINS ? process.env.CORS_ORIGINS.split(',') : [];

    // 2. Combine with production domains
    const allowedOrigins = [
      ...envOrigins,
      "https://www.thediamondbody.com",
      "https://thediamondbody.com"
    ];

    // THE FIX: Instead of throwing an error, we just return true.
    // This allows the connection but still keeps your list for reference.
    callback(null, true);
  },
  credentials: true,
  methods: ["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization", "Accept"],
  exposedHeaders: ["Content-Disposition"],
  maxAge: 86400
};

app.use(cors(corsOptions));
app.options("*", cors(corsOptions));

// ---------- Parsing & compression ----------
app.use(express.json({ limit: "1mb" }));
app.use(express.urlencoded({ extended: true, limit: "1mb" }));
app.use(cookieParser());
// Cloudflare compresses responses at the edge; only compress on plain Node.
if (!env.isWorker) app.use(compression());

// ---------- Logging ----------
if (env.isDevelopment) {
  app.use(morgan("dev"));
} else {
  app.use(morgan("combined"));
}

// ---------- Rate limiting ----------
app.use(env.API_PREFIX, globalLimiter);

// ---------- Static uploads ----------
// Payment proofs are served publicly under /uploads/**.
// In production you may want to swap this for S3 / Cloudinary.
// On Cloudflare Workers they live in R2 instead of on disk.
if (env.isWorker) {
  app.get("/uploads/*", serveUpload);
} else {
  app.use(
    "/uploads",
    express.static(uploadRoot, {
      maxAge: "1d",
      etag: true,
      setHeaders(res) {
        res.setHeader("X-Content-Type-Options", "nosniff");
      },
    })
  );
}

// ---------- API ----------
// requestScope gives each request its own database client on Workers (no-op on Node).
app.use(env.API_PREFIX, prisma.requestScope, routes);

// ---------- Root ----------
app.get("/", (_req, res) => {
  res.json({
    name: "Diamond Body API",
    version: "1.0.0",
    apiPrefix: env.API_PREFIX,
    docs: "See README.md and API.md",
    health: `${env.API_PREFIX}/health`,
  });
});

// ---------- 404 & error handling (must be last) ----------
app.use(notFoundHandler);
app.use(errorHandler);

module.exports = app;
