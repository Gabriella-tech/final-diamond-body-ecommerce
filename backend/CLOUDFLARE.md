# Deploying Diamond Body to Cloudflare

One Cloudflare Worker serves the whole site:

- the React frontend (the Vite build in `dist/`), as static assets
- the Express API under `/api/*`, through `backend/src/worker.mjs`
- payment proofs under `/uploads/*`, stored in R2

Postgres stays where it is (Render, Neon or any other host). Hyperdrive connects
the Worker to it. Configuration lives in `wrangler.jsonc` at the repo root.

## Requirements

- **Workers Paid plan ($5/month).** Password hashing with bcrypt takes far more
  CPU time per login than the free plan's 10 ms limit allows.
- A Postgres database that accepts connections from the internet over SSL.

## One-time setup

Run these from the repo root.

```bash
npx wrangler login

# 1. Database connection (Hyperdrive). Use the database's EXTERNAL connection string.
npx wrangler hyperdrive create diamond-body-db \
  --connection-string="postgresql://USER:PASSWORD@HOST:5432/DATABASE"
#    Paste the id it prints into wrangler.jsonc, replacing REPLACE_WITH_HYPERDRIVE_ID.

# 2. Bucket for payment proofs
npx wrangler r2 bucket create diamond-body-uploads

# 3. Secrets (each command prompts for the value)
npx wrangler secret put JWT_ACCESS_SECRET
npx wrangler secret put JWT_REFRESH_SECRET
npx wrangler secret put JWT_RESET_SECRET
npx wrangler secret put RESEND_API_KEY     # for password-reset emails
```

Generate each JWT secret with:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

To keep users logged in through the move, reuse the JWT secrets from the
current Render service. New secrets will log everyone out once.

Email: SMTP doesn't work on Workers, so mail goes through [Resend](https://resend.com).
Verify your domain there, and make sure `SMTP_FROM_EMAIL` in `wrangler.jsonc`
uses that domain. Without `RESEND_API_KEY`, emails are only logged.

## Deploy

```bash
npm run deploy
```

This builds the frontend, generates the Prisma client and uploads the Worker.
Before deploying, remove `VITE_API_URL` from the root `.env` (or leave it empty).
When it is unset, the frontend calls the API on its own domain.

## Custom domain

Cloudflare dashboard → Workers & Pages → `diamond-body` → Settings → Domains & Routes
→ Add → Custom domain: `thediamondbody.com`, then again for `www.thediamondbody.com`.
The domain's DNS must be on Cloudflare.

## Database schema and seed data

Run schema changes and the seed from your own machine against the database
directly, as before (Hyperdrive is only used by the Worker):

```bash
cd backend
DATABASE_URL="postgresql://..." npx prisma db push
DATABASE_URL="postgresql://..." npm run seed
```

## Local development

- **Plain Node, as before:** `cd backend && npm run dev`, then `npm run dev` at the
  root. The frontend calls `http://localhost:5000`.
- **Cloudflare runtime:** put secrets in `.dev.vars` at the root (same format as
  `.env`), then:

  ```bash
  export CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE="postgresql://localhost:5432/diamond_body"
  npm run cf:dev
  ```

  The site and API are on http://localhost:8787. R2 is simulated locally.

## Differences from the Node server

| | Node (`npm start`) | Cloudflare Worker |
|---|---|---|
| Database | `DATABASE_URL` | `HYPERDRIVE` binding |
| Uploads | `backend/uploads/` on disk | R2 bucket `diamond-body-uploads` |
| Email | SMTP or Resend | Resend |
| Rate limits | `express-rate-limit`, per process | Rate Limiting bindings: 100 API requests and 10 auth requests per minute per IP |

## Moving existing payment proofs

Proofs uploaded to the Render server are files on its disk. To keep them, copy
each one into the bucket under the same path:

```bash
npx wrangler r2 object put diamond-body-uploads/payment-proofs/FILENAME \
  --file=uploads/payment-proofs/FILENAME --remote
```

Database rows already point to `/uploads/payment-proofs/...`, so nothing else changes.
