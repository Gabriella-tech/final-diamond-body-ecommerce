"use strict";

const { PrismaClient } = require("@prisma/client");
const env = require("./env");
const { isWorker, getBinding } = require("./runtime");

const log = env.isDevelopment ? ["warn", "error"] : ["error"];

if (!isWorker) {
  // ---------- Node: one long-lived client and connection pool ----------
  // Connect through the `pg` driver (same as on Workers). Prisma's built-in
  // engine can fail to reach serverless hosts such as Neon from some networks.
  const { Pool } = require("pg");
  const { PrismaPg } = require("@prisma/adapter-pg");
  const pool = new Pool({ connectionString: env.DATABASE_URL || process.env.DATABASE_URL, max: 10 });
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool), log });

  process.on("beforeExit", async () => {
    try { await prisma.$disconnect(); } catch {}
  });

  prisma.requestScope = (_req, _res, next) => next();
  module.exports = prisma;
} else {
  // ---------- Cloudflare Workers: one client per request ----------
  // A Worker may not reuse a database socket opened by another request, so each
  // request gets its own client, connected through Hyperdrive (which does the
  // real pooling). Every module keeps importing this file as `prisma`; the proxy
  // below forwards each call to the client of the request in progress.
  const { AsyncLocalStorage } = require("node:async_hooks");
  const { Pool } = require("pg");
  const { PrismaPg } = require("@prisma/adapter-pg");

  const store = new AsyncLocalStorage();

  function createClient() {
    const connectionString = getBinding("HYPERDRIVE").connectionString;
    const pool = new Pool({ connectionString, max: 5 });
    return new PrismaClient({ adapter: new PrismaPg(pool), log });
  }

  function current() {
    const client = store.getStore();
    if (!client) throw new Error("Prisma used outside of a request scope");
    return client;
  }

  const prisma = new Proxy({}, {
    get(_target, prop) {
      if (prop === "requestScope") return requestScope;
      const client = current();
      const value = client[prop];
      return typeof value === "function" ? value.bind(client) : value;
    },
  });

  function requestScope(_req, res, next) {
    const client = createClient();
    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      client.$disconnect().catch(() => {});
    };
    res.once("finish", close);
    res.once("close", close);
    store.run(client, next);
  }

  module.exports = prisma;
}
