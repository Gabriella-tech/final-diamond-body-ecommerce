"use strict";

// Sends referral activity (link clicks, orders) to the Diamond Project
// database, table dt_shop_activity, so its dashboards can show it.
// Off unless DIAMOND_PROJECT_DATABASE_URL is set. Never throws: a failure here
// must not break checkout or a referral click.

const { Pool } = require("pg");

let pool = null;
function getPool() {
  const url = process.env.DIAMOND_PROJECT_DATABASE_URL;
  if (!url) return null;
  if (!pool) pool = new Pool({ connectionString: url, max: 3 });
  return pool;
}

const CREATE_TABLE_SQL = `
CREATE TABLE IF NOT EXISTS dt_shop_activity (
  id            BIGSERIAL PRIMARY KEY,
  user_id       INTEGER REFERENCES dt_users(id) ON DELETE CASCADE,
  kind          TEXT NOT NULL,            -- 'referral_click' | 'referral_order'
  referral_code TEXT,
  order_number  TEXT,
  amount        NUMERIC(12,2),
  detail        JSONB,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS dt_shop_activity_user_idx ON dt_shop_activity (user_id, created_at DESC);
`;

/**
 * @param {{ dpUserId?: number|null, kind: string, referralCode?: string|null,
 *           orderNumber?: string|null, amount?: number|null, detail?: object }} a
 */
async function recordActivity(a) {
  const p = getPool();
  if (!p || !a.dpUserId) return;
  try {
    await p.query(
      `INSERT INTO dt_shop_activity (user_id, kind, referral_code, order_number, amount, detail)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [a.dpUserId, a.kind, a.referralCode || null, a.orderNumber || null, a.amount ?? null, a.detail ? JSON.stringify(a.detail) : null]
    );
  } catch (err) {
    console.error("[diamond-project] could not record activity:", err.message);
  }
}

module.exports = { recordActivity, CREATE_TABLE_SQL };
