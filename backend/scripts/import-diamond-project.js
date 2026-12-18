// Import Diamond Project members into Diamond Body.
//
//   node scripts/import-diamond-project.js            # import
//   node scripts/import-diamond-project.js --dry-run  # report only
//
// Reads DIAMOND_PROJECT_DATABASE_URL (read-only, except that it creates the
// dt_shop_activity table) and writes to DATABASE_URL:
//   - ranks, and each nation's Diamond Project id (matched by name)
//   - one account per Diamond Project user, password "diamond", flagged to
//     change it at first sign-in. Accounts that already exist (same email)
//     are linked, never given a new password.
//   - envoys, each member's envoy, and nation owners where the nation has none
//     or only a seeded placeholder (@diamondbody.com).
// Safe to run again: it updates links and adds new people only.
"use strict";

require("dotenv").config();
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const validator = require("validator");
const { Client } = require("pg");
const { CREATE_TABLE_SQL } = require("../src/services/diamondProject.service");

const DEFAULT_PASSWORD = "diamond";
const DRY = process.argv.includes("--dry-run");

const ROLE = { participant: "MEMBER", envoy: "ENVOY", nation_leader: "NATION_LEADER" }; // others: MEMBER

const nameKey = (s) => String(s || "").toLowerCase()
  .replace(/&/g, "and").replace(/creators?/g, "creation").replace(/[^a-z]/g, "");

function normEmail(e) {
  // Same normalisation the login and register routes apply.
  return (validator.normalizeEmail(String(e || "").trim()) || String(e || "").trim().toLowerCase()) || null;
}

async function main() {
  if (!process.env.DIAMOND_PROJECT_DATABASE_URL) throw new Error("Set DIAMOND_PROJECT_DATABASE_URL in backend/.env");
  const dp = new Client({ connectionString: process.env.DIAMOND_PROJECT_DATABASE_URL });
  const db = new Client({ connectionString: process.env.DATABASE_URL });
  await dp.connect();
  await db.connect();

  const [dpNations, dpRanks, dpEnvoys, dpUsers] = await Promise.all([
    dp.query("select id, name from dt_nations"),
    dp.query("select name, sort_order, is_active from dt_ranks"),
    dp.query("select id, name, nation_id, is_g8_leader, is_active, user_id from dt_envoys"),
    dp.query("select id, email, name, phone, role, nation_id, rank, envoy_id, disabled from dt_users order by id"),
  ]).then((r) => r.map((x) => x.rows));

  // ---- Nations ----
  const bodyNations = (await db.query(`select id, name, "leaderId" from "Nation"`)).rows;
  const nationByKey = new Map(bodyNations.map((n) => [nameKey(n.name), n]));
  const nationOf = new Map(); // dp nation id -> body nation id
  for (const n of dpNations) {
    const b = nationByKey.get(nameKey(n.name));
    if (!b) throw new Error(`No Diamond Body nation matches "${n.name}"`);
    nationOf.set(n.id, b.id);
  }

  // ---- Users ----
  const seen = new Set();
  const people = [];
  let skippedDup = 0;
  for (const u of dpUsers) {
    const email = normEmail(u.email);
    if (!email || seen.has(email)) { skippedDup++; continue; }
    seen.add(email);
    people.push({
      dpId: u.id, email, name: (u.name || email.split("@")[0]).trim(), phone: u.phone || null,
      role: ROLE[u.role] || "MEMBER", status: u.disabled ? "DISABLED" : "ACTIVE",
      nationId: nationOf.get(u.nation_id) || null, rank: u.rank || null, dpEnvoyId: u.envoy_id,
    });
  }
  const existing = new Set((await db.query(`select email from "User" where email = any($1)`, [people.map((p) => p.email)])).rows.map((r) => r.email));

  console.log(`Diamond Project: ${dpUsers.length} users, ${dpEnvoys.length} envoys, ${dpRanks.length} ranks, ${dpNations.length} nations`);
  console.log(`To create: ${people.length - existing.size}   already in Diamond Body (linked, password kept): ${existing.size}   duplicate emails skipped: ${skippedDup}`);
  if (DRY) { await dp.end(); await db.end(); console.log("Dry run: nothing written."); return; }

  const hash = await bcrypt.hash(DEFAULT_PASSWORD, Number(process.env.BCRYPT_ROUNDS || 12));

  await db.query("BEGIN");
  try {
    for (const r of dpRanks) {
      await db.query(
        `insert into "Rank"(id, name, "sortOrder", "isActive") values ($1,$2,$3,$4)
         on conflict (name) do update set "sortOrder" = excluded."sortOrder", "isActive" = excluded."isActive"`,
        [crypto.randomUUID(), r.name, r.sort_order, r.is_active]);
    }
    for (const n of dpNations) {
      await db.query(`update "Nation" set "dpNationId" = $1 where id = $2`, [n.id, nationOf.get(n.id)]);
    }

    for (let i = 0; i < people.length; i += 500) {
      const b = people.slice(i, i + 500);
      await db.query(
        `insert into "User"(id, email, "passwordHash", "fullName", phone, role, status, "nationId", rank, "dpUserId",
                            "mustChangePassword", "emailVerified", "createdAt", "updatedAt")
         select id, email, $3, "fullName", phone, role::"UserRole", status::"UserStatus", "nationId", rank, "dpUserId",
                true, false, now(), now()
         from unnest($1::text[], $2::text[], $4::text[], $5::text[], $6::text[], $7::text[], $8::text[], $9::text[], $10::int[])
           as t(id, email, "fullName", phone, role, status, "nationId", rank, "dpUserId")
         on conflict (email) do update set
           "dpUserId" = excluded."dpUserId",
           rank       = coalesce("User".rank, excluded.rank),
           "nationId" = coalesce("User"."nationId", excluded."nationId"),
           role       = case when "User".role = 'MEMBER' then excluded.role else "User".role end,
           "updatedAt" = now()`,
        [b.map(() => crypto.randomUUID()), b.map((p) => p.email), hash, b.map((p) => p.name), b.map((p) => p.phone),
         b.map((p) => p.role), b.map((p) => p.status), b.map((p) => p.nationId), b.map((p) => p.rank), b.map((p) => p.dpId)]);
      process.stdout.write(`\rUsers: ${Math.min(i + 500, people.length)}/${people.length}`);
    }
    console.log();

    // ---- Envoys ----
    const userOfDp = new Map((await db.query(`select id, "dpUserId" from "User" where "dpUserId" is not null`)).rows.map((r) => [r.dpUserId, r.id]));
    const usedUser = new Set();
    for (const e of dpEnvoys) {
      let userId = userOfDp.get(e.user_id) || null;
      if (userId && usedUser.has(userId)) userId = null;
      if (userId) usedUser.add(userId);
      await db.query(
        `insert into "Envoy"(id, "dpEnvoyId", name, "nationId", "userId", "isG8Leader", "isActive", "createdAt", "updatedAt")
         values ($1,$2,$3,$4,$5,$6,$7, now(), now())
         on conflict ("dpEnvoyId") do update set name = excluded.name, "nationId" = excluded."nationId",
           "userId" = excluded."userId", "isG8Leader" = excluded."isG8Leader", "isActive" = excluded."isActive", "updatedAt" = now()`,
        [crypto.randomUUID(), e.id, e.name, nationOf.get(e.nation_id) || null, userId, !!e.is_g8_leader, !!e.is_active]);
    }
    const linked = people.filter((p) => p.dpEnvoyId);
    const upd = await db.query(
      `update "User" u set "envoyId" = e.id
       from unnest($1::int[], $2::int[]) as v(dp_user, dp_envoy)
       join "Envoy" e on e."dpEnvoyId" = v.dp_envoy
       where u."dpUserId" = v.dp_user and u."envoyId" is distinct from e.id`,
      [linked.map((p) => p.dpId), linked.map((p) => p.dpEnvoyId)]);
    console.log(`Envoys: ${dpEnvoys.length}   members linked to an envoy: ${upd.rowCount}`);

    // ---- Nation owners ----
    const leaders = people.filter((p) => p.role === "NATION_LEADER" && p.nationId);
    for (const n of bodyNations) {
      const cur = n.leaderId ? (await db.query(`select email from "User" where id = $1`, [n.leaderId])).rows[0] : null;
      if (cur && !/@diamondbody\.com$/i.test(cur.email)) continue; // a real owner is already set
      const l = leaders.find((p) => p.nationId === n.id);
      if (!l) continue;
      const uid = userOfDp.get(l.dpId);
      const owns = (await db.query(`select 1 from "Nation" where "leaderId" = $1`, [uid])).rowCount;
      if (!owns) {
        await db.query(`update "Nation" set "leaderId" = $1 where id = $2`, [uid, n.id]);
        console.log(`Nation owner set: ${n.name}`);
      }
    }
    await db.query("COMMIT");
  } catch (e) {
    await db.query("ROLLBACK").catch(() => {});
    throw e;
  }

  // Table the Diamond Project dashboards read shop activity from.
  await dp.query(CREATE_TABLE_SQL);
  console.log("Diamond Project: dt_shop_activity ready");

  await dp.end();
  await db.end();
  console.log(`Done. New accounts sign in with password "${DEFAULT_PASSWORD}" and are asked to change it.`);
}

main().catch((e) => { console.error("\nFAILED:", e.message); process.exit(1); });
