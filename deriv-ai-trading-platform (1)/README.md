# NEXUS // Deriv Quant60 Algorithmic Trading & Real Deriv Order Bridge

Full-stack **Next.js 16 (App Router)** + **PostgreSQL (Drizzle ORM)** trading suite featuring **60 specialized Deriv Synthetic Index bots**, autonomous **Selected Armed-Bot AI Calibration**, **Real Deriv WebSocket v3 Order Execution (`authorize → balance → proposal → buy → proposal_open_contract`)**, **AES-256-GCM Token Vault**, and **Strict Virtual `VRTC` Pre-Verification**.

---

## Real Deriv API Order Bridge Architecture

1. **AES-256-GCM Token Vault (`src/lib/crypto-vault.ts`)**:
   - Encrypts Deriv API tokens server-side with **AES-256-GCM** (`96-bit IV` + `128-bit authentication tag`) derived from `DERIV_TOKEN_SECRET`.
   - Raw tokens and ciphertexts never leave the server (`sanitizeAccountForClient` strips ciphertext from all SSR & API payloads).
2. **Strict Virtual `VRTC` Verification First (`src/lib/deriv-ws-bridge.ts` & `/api/deriv/bridge`)**:
   - Before any real-money `CR` account can ever be connected, you **must** authorize and verify a **Virtual `VRTC` Demo API token** (`is_virtual === true` and `loginid` starting with `VRTC`) with `Read` + `Trade` scopes.
   - `Strict VRTC-Only Safety Guard` stays locked by default and requires both prior `VRTC` verification and typing `"UNLOCK REAL CR"` to change.
3. **Live Order Pipeline (`authorize → balance → proposal → buy → proposal_open_contract`)**:
   - Every live order authenticates on `wss://ws.derivws.com/websockets/v3`, verifies real-time account balance, requests a live `proposal` quote, executes `buy`, streams `proposal_open_contract` until settled, records the real Deriv `contract_id`, `proposal_id`, and `transaction_id` in PostgreSQL, and syncs authoritative `balance_after`.

---

## Production Environment Variables

Generate a 256-bit encryption key before deploying:
```bash
openssl rand -hex 32
```

Set these environment variables on **Railway**, **Vercel**, **Render**, or `.env`:
- `DATABASE_URL` — PostgreSQL connection string (`postgresql://...`)
- `DATABASE_SSL` — `true` for cloud PostgreSQL providers (Neon, Supabase, Render)
- `DERIV_TOKEN_SECRET` — 64-char hex secret from `openssl rand -hex 32`
- `DERIV_APP_ID` — *(Optional)* Your registered Deriv App ID from `api.deriv.com` (defaults to `1089`)
- `DERIV_WS_ENDPOINT` — *(Optional)* Defaults to `wss://ws.derivws.com/websockets/v3`

*(Note: Notice in `Dockerfile`, `/public` is optional—Next.js builds cleanly whether `public/` exists or not.)*

---

## Deploy in Minutes

### Option A: Railway (App + PostgreSQL Together — Recommended for 24/7 Autotrading)
1. Push this repo to GitHub.
2. On [railway.app](https://railway.app), click **New Project → Deploy from GitHub repo**.
3. Click **+ New → Database → Add PostgreSQL**.
4. In your web service **Variables**, add:
   - `DATABASE_URL` = `${{Postgres.DATABASE_URL}}`
   - `DERIV_TOKEN_SECRET` = *(output of `openssl rand -hex 32`)*
5. Generate a public domain under **Settings → Networking**. Tables and all 60 bots seed automatically on first boot.

### Option B: Vercel + Neon / Supabase
1. Create a PostgreSQL database at [neon.tech](https://neon.tech) and copy `DATABASE_URL`.
2. Import your GitHub repo at [vercel.com/new](https://vercel.com/new) and set `DATABASE_URL`, `DATABASE_SSL=true`, and `DERIV_TOKEN_SECRET`.
3. Deploy!

### Option C: Docker Compose on Any VPS
```bash
DERIV_TOKEN_SECRET=$(openssl rand -hex 32) docker compose up -d --build
```

---

## Going Live Safely (VRTC First Workflow)

1. Open your deployed app and click **`DERIV ORDER BRIDGE (VRTC)`** in the top bar.
2. Create a **Demo (`VRTC`)** API token with **Read + Trade** scopes at [app.deriv.com/account/api-token](https://app.deriv.com/account/api-token).
3. Paste your `VRTC` token and click **Dry-Run Proposal Test (No Buy)** to verify `authorize → balance → proposal` latency and live Deriv pricing.
4. Click **Verify VRTC, Encrypt & Save** — your token is encrypted with **AES-256-GCM**, `VRTC` verification passes, and live order routing activates on your Deriv Demo account.
