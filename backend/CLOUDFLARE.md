# Deploying Diamond Body to Cloudflare

Two Cloudflare Workers:

| Worker | Config | What it does |
|---|---|---|
| `diamond-body-frontend` | `wrangler.jsonc` (repo root) | Serves the React build (`dist/`). Forwards `/api/*` and `/uploads/*` to the API through a service binding (`cloudflare/frontend-worker.js`). |
| `diamond-body-api` | `backend/wrangler.jsonc` | The Express API (`backend/src/worker.mjs`). Postgres through Hyperdrive, payment proofs in R2. |

Visitors only use the frontend's domain, so the site and API share one origin
(no CORS, and `/uploads/...` links work). Postgres is hosted outside Cloudflare
(currently Neon); Hyperdrive connects the API to it.

## Requirements

- **Workers Paid plan ($5/month).** Password hashing with bcrypt takes far more
  CPU time per login than the free plan's 10 ms limit allows.
- A Postgres database that accepts connections from the internet over SSL.

## One-time setup

Run these from the repo root. Everything below belongs to the API Worker,
hence `-c backend/wrangler.jsonc`.

```bash
npx wrangler login

# 1. Database connection (Hyperdrive). Use the database's EXTERNAL connection string.
npx wrangler hyperdrive create diamond-body-db \
  --connection-string="postgresql://USER:PASSWORD@HOST:5432/DATABASE"
#    Paste the id it prints into backend/wrangler.jsonc ("hyperdrive" → "id").

# 2. Bucket for payment proofs
npx wrangler r2 bucket create diamond-body-uploads

# 3. Secrets (each command prompts for the value)
npx wrangler secret put JWT_ACCESS_SECRET  -c backend/wrangler.jsonc
npx wrangler secret put JWT_REFRESH_SECRET -c backend/wrangler.jsonc
npx wrangler secret put JWT_RESET_SECRET   -c backend/wrangler.jsonc
npx wrangler secret put RESEND_API_KEY     -c backend/wrangler.jsonc   # password-reset emails
```

Generate each JWT secret with:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

To keep users logged in through the move, reuse the JWT secrets from the
current Render service. New secrets will log everyone out once.

Email: SMTP doesn't work on Workers, so mail goes through [Resend](https://resend.com).
Verify your domain there, and make sure `SMTP_FROM_EMAIL` in `backend/wrangler.jsonc`
uses that domain. Without `RESEND_API_KEY`, emails are only logged.

## Deploy

```bash
npm run deploy            # API first, then frontend
npm run deploy:api        # only the API
npm run deploy:frontend   # only the site
```

The API must exist before the frontend is first deployed, because the
frontend's service binding points to it.
Before deploying, remove `VITE_API_URL` from the root `.env` (or leave it empty).
When it is unset, the frontend calls the API on its own domain.

## Custom domains

Declared in the wrangler configs as `routes` with `custom_domain: true`, so
every deploy keeps them (DNS for thediamondbody.com is on this Cloudflare account):

| Domain | Worker |
|---|---|
| `thediamondbody.com` | `diamond-body-frontend` (also on its workers.dev URL) |
| `prod.thediamondbody.com` | `diamond-body-api` (workers.dev is turned off) |

The site calls the API on its own domain (`/api/...`), forwarded internally to
the API Worker, so `prod.thediamondbody.com` is only for direct API access.
`npm run deploy:frontend` builds with `VITE_API_URL` empty for this reason,
whatever the local `.env` says.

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

  This runs both Workers. The site and API are on http://localhost:8787.
  R2 is simulated locally.

## Differences from the Node server

| | Node (`npm start`) | Cloudflare Worker |
|---|---|---|
| Database | `DATABASE_URL` | `HYPERDRIVE` binding |
| Uploads | `backend/uploads/` on disk | R2 bucket `diamond-body-uploads` |
| Email | SMTP or Resend | Resend |
| Rate limits | `express-rate-limit`, per process | Rate Limiting bindings: 100 API requests and 10 auth requests per minute per IP |

## Payment proofs are private

Proofs are stored in the R2 bucket `diamond-body-uploads`, which has no public
access (no r2.dev URL, no custom domain). The only way to open one is
`GET /api/v1/payment-proofs/:id/file`, which requires a login and serves the
file only to admins (ADMIN, SUPER_ADMIN) and the customer whose order it is.
Anyone else gets 404. Responses are marked `Cache-Control: private, no-store`.

Uploads (`POST /api/v1/orders/:orderId/payment-proof`) are accepted from admins,
the signed-in owner of the order, or the checkout that placed it: placing a
bank-transfer order returns a `proofUploadToken`, valid for 2 hours and only for
that order, sent back in the `X-Upload-Token` header. This is how guests attach
a proof; afterwards only admins can view a guest's proof.

## Moving existing payment proofs

Proofs uploaded to the old Render server are files on its disk. To keep them,
copy each one into the bucket under the same path (`payment-proofs/<file>`):

```bash
npx wrangler r2 object put diamond-body-uploads/payment-proofs/FILENAME \
  --file=uploads/payment-proofs/FILENAME --remote
```

Rows from before private storage still have `fileUrl` `/uploads/payment-proofs/...`;
the API reads the file from that path, but the dashboards link to the protected
address only for new uploads, so update old rows' `fileUrl` to
`/api/v1/payment-proofs/<id>/file` if you migrate them.
