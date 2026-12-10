"use strict";

const fs = require("fs");
const path = require("path");
const multer = require("multer");
const crypto = require("crypto");
const env = require("../config/env");
const { isWorker, getBinding } = require("../config/runtime");
const ApiError = require("../utils/ApiError");

// Storage backends:
//   - Node:               files on disk under UPLOAD_DIR, served by express.static
//   - Cloudflare Workers: files in the R2 bucket bound as UPLOADS, served by serveUpload()
// Either way a file's public URL is /uploads/payment-proofs/<filename>.

const uploadRoot = path.resolve(process.cwd(), env.UPLOAD_DIR);
const proofsDir = path.join(uploadRoot, "payment-proofs");
if (!isWorker) {
  for (const dir of [uploadRoot, proofsDir]) {
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  }
}

const ALLOWED_MIME = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "application/pdf",
]);

function fileFilter(_req, file, cb) {
  if (!ALLOWED_MIME.has(file.mimetype)) {
    return cb(ApiError.badRequest("Only JPG, PNG, WEBP or PDF files are allowed"));
  }
  cb(null, true);
}

function generateFilename(originalname) {
  const ext = path.extname(originalname).toLowerCase() || ".bin";
  const safe = crypto.randomBytes(16).toString("hex");
  return `${Date.now()}-${safe}${ext}`;
}

const storage = isWorker
  ? multer.memoryStorage()
  : multer.diskStorage({
      destination: (_req, _file, cb) => cb(null, proofsDir),
      filename: (_req, file, cb) => cb(null, generateFilename(file.originalname)),
    });

const multerUpload = multer({
  storage,
  fileFilter,
  limits: { fileSize: env.MAX_UPLOAD_SIZE_MB * 1024 * 1024, files: 1 },
});

// On Workers, move the in-memory file into R2 and give it a filename, so the
// controller sees the same req.file shape as with disk storage.
async function persistToR2(req, _res, next) {
  if (!req.file) return next();
  try {
    const filename = generateFilename(req.file.originalname);
    await getBinding("UPLOADS").put(`payment-proofs/${filename}`, req.file.buffer, {
      httpMetadata: { contentType: req.file.mimetype },
    });
    req.file.filename = filename;
    delete req.file.buffer;
    next();
  } catch (err) {
    next(err);
  }
}

const uploadPaymentProof = {
  single(field) {
    const parse = multerUpload.single(field);
    return isWorker ? [parse, persistToR2] : parse;
  },
};

/**
 * Build a public URL for a stored payment proof file.
 */
function paymentProofPublicUrl(filename) {
  return `/uploads/payment-proofs/${filename}`;
}

function deleteFileByUrl(publicUrl) {
  if (!publicUrl || typeof publicUrl !== "string") return;
  if (!publicUrl.startsWith("/uploads/")) return;
  if (isWorker) {
    const key = publicUrl.replace(/^\/uploads\//, "");
    return getBinding("UPLOADS").delete(key).catch(() => {});
  }
  const abs = path.resolve(process.cwd(), publicUrl.replace(/^\//, ""));
  fs.promises.unlink(abs).catch(() => {});
}

/**
 * Workers only: serve GET /uploads/<key> from R2.
 */
async function serveUpload(req, res, next) {
  try {
    // Mounted as app.get("/uploads/*"), so params[0] is the R2 key.
    const key = req.params[0];
    if (!key || key.includes("..")) return next();
    const object = await getBinding("UPLOADS").get(key);
    if (!object) return next();

    const body = Buffer.from(await object.arrayBuffer());
    res.setHeader("Content-Type", object.httpMetadata?.contentType || "application/octet-stream");
    res.setHeader("Content-Length", body.length);
    res.setHeader("Cache-Control", "public, max-age=86400");
    res.setHeader("ETag", object.httpEtag);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.end(body);
  } catch (err) {
    next(err);
  }
}

module.exports = {
  uploadPaymentProof,
  paymentProofPublicUrl,
  deleteFileByUrl,
  serveUpload,
  uploadRoot,
};
