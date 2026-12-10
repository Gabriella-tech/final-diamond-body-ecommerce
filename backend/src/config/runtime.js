"use strict";

// ============================================================================
// Runtime detection + Cloudflare bindings.
// The same Express app runs on plain Node (local dev, `npm start`) and on
// Cloudflare Workers (src/worker.mjs). Bindings such as R2 and Hyperdrive are
// objects, not strings, so they never appear in process.env: the Worker entry
// hands them over through setBindings().
// ============================================================================

const isWorker =
  typeof navigator !== "undefined" && navigator.userAgent === "Cloudflare-Workers";

let bindings = {};

function setBindings(env) {
  bindings = env || {};
}

function getBinding(name) {
  const value = bindings[name];
  if (!value) throw new Error(`Cloudflare binding "${name}" is not configured`);
  return value;
}

module.exports = { isWorker, setBindings, getBinding };
