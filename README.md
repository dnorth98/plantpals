# PlantPals (`plantpals.fromthenorth.ca`)

Hub-free, Wi-Fi-connected plant soil moisture and ambient light monitoring system built on **Cloudflare Workers**, **Cloudflare D1** (SQLite), and a mobile-first **PWA**.

- **Round 1 (This Repo):** Full-stack TypeScript Worker API, D1 schema & migrations, multi-tenant household auth & email invites, plant photo AI auto-recognition, PWA dashboard, Vitest test suite, and GitHub Actions CI/CD.
- **Round 2 (Upcoming):** Seeed Studio XIAO ESP32-C6 firmware built against [`docs/DEVICE_API.md`](docs/DEVICE_API.md).

---

## Local Development & Verification

```powershell
# 1. Install dependencies
npm install

# 2. Generate PWA PNG icons from the PlantPals SVG emblem
npm run icons

# 3. Run linting, typechecking, and unit/integration tests
npm run lint
npm run typecheck
npm test

# 4. Apply D1 migrations locally & start Wrangler dev server
npm run db:migrate:local
npm run dev
```

### Device Simulator (No Hardware Required)
Once `npm run dev` is running and you have claimed a device ID (e.g. `a4cf12fe8901`) in the web UI:
```powershell
node scripts/simulate-device.mjs --url http://localhost:8787 --device-id a4cf12fe8901 --claim-code 123456
```

---

## Cloudflare Setup (`plantpals.fromthenorth.ca`)

1. **Create D1 Database:**
   ```powershell
   npx wrangler d1 create plantpals-db
   ```
   Copy the returned `database_id` into your GitHub Actions secret `CLOUDFLARE_D1_ID`.

2. **Optional R2 Bucket (for plant photos):**
   ```powershell
   npx wrangler r2 bucket create plantpals-photos
   ```
   Set `CLOUDFLARE_R2_BUCKET=plantpals-photos` in GitHub Actions secrets if enabled.

3. **Worker Secrets (`npx wrangler secret put <NAME>`):**
   - `COOKIE_SECRET` — random 32+ char secret for HMAC-signed session cookies.
   - `RESEND_API_KEY` — Resend API key for household invite, password reset, and alert emails.
   - `EMAIL_FROM` — e.g. `PlantPals <noreply@plantpals.fromthenorth.ca>`.
   - `GEMINI_API_KEY` or `OPENAI_API_KEY` — optional vision AI key for plant auto-recognition.
   - `VAPID_PUBLIC_KEY` — optional Web Push VAPID public key.
   - `SITE_ADMIN_EMAILS` — optional comma-separated list of admin emails for the global `🛡️ Site Admin` overview.

4. **Custom Domain DNS:**
   In Cloudflare Dashboard -> Workers & Pages -> `plantpals` -> Settings -> Domains & Routes, ensure `plantpals.fromthenorth.ca` is bound (configured in `wrangler.toml` `routes`).

5. **GitHub Actions Secrets:**
   - `CLOUDFLARE_API_TOKEN`
   - `CLOUDFLARE_ACCOUNT_ID`
   - `CLOUDFLARE_D1_ID`
   - `CLOUDFLARE_R2_BUCKET` *(optional)*
