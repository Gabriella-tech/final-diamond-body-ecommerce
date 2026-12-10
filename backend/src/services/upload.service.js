"use strict";

const fs = require("fs");
const path = require("path");
const multer = require("multer");
const crypto = require("crypto");
const env = require("../config/env");
const { isWorker, getBinding } = require("../config/runtime");
const ApiError = require("../utils/ApiError");

// Payment proofs are private. They are stored under a key like
// "payment-proofs/<random>.png":
//   - Node:               on disk under UPLOAD_DIR
//   - Cloudflare Workers: in the R2 bucket bound as UPLOADS (not public)
// They are only ever served through GET /api/v1/payment-proofs/:id/file,
// which checks who is asking (see paymentProof.controller.js).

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
    req.file.storageKey = `payment-proofs/${filename}`;
    delete req.file.buffer;
    next();
  } catch (err) {
    next(err);
  }
}

// On Node, multer has already written the file; record its key.
function recordDiskKey(req, _res, next) {
  if (req.file) req.file.storageKey = `payment-proofs/${req.file.filename}`;
  next();
}

const uploadPaymentProof = {
  single(field) {
    const parse = multerUpload.single(field);
    return [parse, isWorker ? persistToR2 : recordDiskKey];
  },
};

// Storage key of a proof row. Rows from before private storage only have the
// old public URL (/uploads/<key>).
function storageKeyOf(proof) {
  if (proof.storageKey) return proof.storageKey;
  if (typeof proof.fileUrl === "string" && proof.fileUrl.startsWith("/uploads/")) {
    return proof.fileUrl.slice("/uploads/".length);
  }
  return null;
}

function safeDiskPath(key) {
  const abs = path.resolve(uploadRoot, key);
  return abs.startsWith(uploadRoot + path.sep) ? abs : null;
}

/** Read a stored file: { body: Buffer, contentType } or null if missing. */
async function readStoredFile(key) {
  if (!key || key.includes("..")) return null;
  if (isWorker) {
    const object = await getBinding("UPLOADS").get(key);
    if (!object) return null;
    return {
      body: Buffer.from(await object.arrayBuffer()),
      contentType: object.httpMetadata?.contentType || "application/octet-stream",
    };
  }
  const abs = safeDiskPath(key);
  if (!abs) return null;
  try {
    return { body: await fs.promises.readFile(abs), contentType: null };
  } catch {
    return null;
  }
}

/** Delete a stored file; missing files are ignored. */
async function deleteStoredFile(key) {
  if (!key || key.includes("..")) return;
  try {
    if (isWorker) await getBinding("UPLOADS").delete(key);
    else {
      const abs = safeDiskPath(key);
      if (abs) await fs.promises.unlink(abs);
    }
  } catch {}
}

module.exports = {
  uploadPaymentProof,
  storageKeyOf,
  readStoredFile,
  deleteStoredFile,
  uploadRoot,
};
