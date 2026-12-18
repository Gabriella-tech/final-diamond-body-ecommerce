// Apply a .sql file to DATABASE_URL in one transaction.
// Usage: node scripts/apply-sql.js prisma/sql/<file>.sql
"use strict";
require("dotenv").config();
const fs = require("fs");
const { Client } = require("pg");

(async () => {
  const file = process.argv[2];
  if (!file) throw new Error("Usage: node scripts/apply-sql.js <file.sql>");
  const sql = fs.readFileSync(file, "utf8");
  const c = new Client({ connectionString: process.env.DATABASE_URL });
  await c.connect();
  try {
    await c.query("BEGIN");
    await c.query(sql);
    await c.query("COMMIT");
    console.log("Applied", file);
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    await c.end();
  }
})().catch((e) => { console.error("FAILED:", e.message); process.exit(1); });
