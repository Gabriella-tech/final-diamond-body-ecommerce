// ============================================================================
// Diamond Body API — Cloudflare Workers entry point
// Runs the same Express app as src/server.js, behind Workers' Node.js HTTP
// server support. Static frontend files are served by Workers assets; only
// /api/* and /uploads/* reach this code (see run_worker_first in wrangler.jsonc).
// ============================================================================

import { env } from "cloudflare:workers";
import { httpServerHandler } from "cloudflare:node";
import runtime from "./config/runtime.js";
import app from "./app.js";

runtime.setBindings(env);

const PORT = 8080; // virtual port that links app.listen() to the fetch handler
app.listen(PORT);

export default httpServerHandler({ port: PORT });
