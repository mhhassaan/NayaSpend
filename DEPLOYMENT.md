# Deploying NayaSpend to nayaspend.app

Layout: the React app is a static site on **Cloudflare Pages** at `https://nayaspend.app`; the API is a **Cloudflare Worker** (D1 database, queue, cron triggers) at `https://api.nayaspend.app`. Both share the registrable domain, so the `SameSite=None; Secure` session cookie and CORS (`FRONTEND_BASE_URL`) work as configured.

Everything below is a one-time setup, in order. Steps marked **(you)** need your accounts; the rest are commands.

## 0. Put the domain on Cloudflare (you)
1. Cloudflare dashboard -> Add a site -> `nayaspend.app` -> Free plan.
2. At your registrar, replace the nameservers with the two Cloudflare gives you. Wait until the site shows **Active** (minutes to a few hours). Custom domains for the Worker and Pages cannot attach before this.

## 1. Log in and create the resources
```bash
cd backend
npx wrangler login
npx wrangler d1 create nayaspend        # copy the printed database_id into wrangler.toml (database_id)
npx wrangler queues create capture-retry
npx wrangler d1 migrations apply nayaspend --remote   # applies 0001-0006
```
(Wrangler 3.114 works; `npm i -D wrangler@4` is recommended but optional.)

## 2. Google Cloud Console (you)
Open the OAuth client used for NayaSpend (APIs & Services -> Credentials):
- **Authorized redirect URIs** (add both):
  - `https://api.nayaspend.app/auth/google/callback`
  - `https://api.nayaspend.app/auth/gmail/callback`
- **Authorized JavaScript origins**: `https://nayaspend.app`
- **OAuth consent screen -> Publishing status**: if it says *Testing*, Google expires refresh tokens after **7 days**, which silently breaks Gmail capture every week. Click *Publish app*. The Gmail read-only scope is "sensitive", so an unverified published app shows a warning screen and is capped at 100 users: fine for personal use; submit for verification later if you open it up.

## 3. Secrets
Run each and paste the value when prompted (nothing is stored in files):
```bash
cd backend
npx wrangler secret put GMAIL_CLIENT_ID
npx wrangler secret put GMAIL_CLIENT_SECRET
npx wrangler secret put RESEND_API_KEY
npx wrangler secret put NOTIFICATION_EMAIL      # your own email
npx wrangler secret put DEEPSEEK_API_KEY        # optional; without it AI suggestions are skipped
# Generate and set the token-encryption key in one go (the value is never shown):
openssl rand -base64 32 | npx wrangler secret put TOKEN_ENCRYPTION_KEY
```
Do not reuse the local `.dev.vars` DeepSeek key if it was ever pasted into chat: create a fresh one at platform.deepseek.com and use that.

Non-secret config (`FRONTEND_BASE_URL`, `GMAIL_REDIRECT_URI`, `DEEPSEEK_MODEL`, and the email settings `EMAIL_FROM`, `APP_URL`, `ENV_NAME`) is already in `backend/wrangler.toml` `[vars]` (and `[env.dev.vars]` for dev).

### Email templates (Resend)
Alert emails (capture problems, recoveries, budget alerts, bill reminders) are Resend templates whose sources live in `backend/src/emails/templates/` (`<alias>.html`, `<alias>.txt`) with the manifest in `backend/src/emails/templates.ts`. If Resend rejects a template, the Worker sends the same alert as plain text, so nothing is lost, but the styled version only appears once the templates are published.

Publish (or update) them once per Resend account, and again whenever a template changes. `RESEND_API_KEY` is read from your shell environment and is never printed or stored:
```bash
cd backend
npm run email:templates -- --dry-run     # prints what would be sent, calls nothing
RESEND_API_KEY=<your key> npm run email:templates   # creates/updates and publishes each template
```
Use an API key that has full access (templates need more than send-only access). On PowerShell: `$env:RESEND_API_KEY = "<your key>"; npm run email:templates`.

**Who gets what.** Each user gets their own budget alerts, bill reminders and the capture problems they can fix at their account address (`users.email`), subject to their notification settings. The owner (`NOTIFICATION_EMAIL`) gets every capture problem with the technical detail. A problem is announced when it changes and then at most once every 24 hours; a recovery is announced once.

**Sender.** `EMAIL_FROM` is `NayaSpend <alerts@nayaspend.app>` in `backend/wrangler.toml` (both `[vars]` and `[env.dev.vars]`); the `nayaspend.app` domain is verified in Resend -> Domains. If `EMAIL_FROM` is unset the code falls back to Resend's shared `NayaSpend <alerts@resend.dev>` sender. Changing the sender needs no template changes.

## 4. Deploy the API
```bash
cd backend
npx wrangler deploy
```
Wrangler attaches `api.nayaspend.app` as a custom domain automatically (needs step 0). Check: `https://api.nayaspend.app/trends` should answer `401`, which means the Worker is up and the auth gate is on.

## 5. Deploy the frontend
```bash
cd frontend
npm ci
npm run build                      # picks up frontend/.env.production -> VITE_API_BASE_URL=https://api.nayaspend.app
npx wrangler pages project create nayaspend --production-branch main   # first time only
npx wrangler pages deploy dist --project-name nayaspend
```
Then Cloudflare dashboard -> Workers & Pages -> `nayaspend` -> Custom domains -> add `nayaspend.app` (and `www.nayaspend.app` if you want a redirect).
`public/_redirects` gives the SPA fallback; `public/_headers` sets security and cache headers.

## 6. Smoke test
- `https://nayaspend.app/welcome` loads; view-source shows the canonical + Open Graph tags.
- Sign in with Google completes and lands on the dashboard (cookie `session` set on `api.nayaspend.app`).
- Capture Health -> Connect Gmail completes and returns to the app.
- Trigger a capture and confirm a transaction appears; with `DEEPSEEK_API_KEY` set, an Uncategorized row gets a suggestion.
- Cron triggers: dashboard -> Workers -> `nayaspend-backend` -> Triggers shows the three schedules.

## Automatic deploys (Cloudflare Git integration)
Push to `main` -> Cloudflare builds and deploys. `.github/workflows/ci.yml` only runs typechecks and tests (also on pull requests).

**Frontend** (Workers & Pages -> `nayaspend` -> Connect to Git):
- Repository `NayaSpend`, production branch `main`
- Framework preset: React (Vite) - Build command: `npm --prefix ../backend ci && npm ci && npm run build` - Output directory: `dist` - Root directory: `frontend`
- Environment variable (Production): `NODE_VERSION` = `22`
(The frontend imports types from the backend, so the build installs both. `VITE_API_BASE_URL` comes from the committed `frontend/.env.production`.)

**API** (Workers & Pages -> `nayaspend-backend` -> Settings -> Builds -> Connect):
- Repository `NayaSpend`, production branch `main`, Root directory `backend`
- Build command: `npm ci`
- Deploy command: `npx wrangler@4 d1 migrations apply nayaspend --remote && npx wrangler@4 deploy`
- Environment variable: `NODE_VERSION` = `22`
Worker secrets live in Cloudflare and are untouched by deploys. Backend integration tests are not part of CI yet.

## Dev environment and release flow
Two long-lived branches only: `main` (production) and `dev`. All work is committed and pushed to `dev`; when it is verified on the dev site, merge `dev` into `main` (PR: https://github.com/mhhassaan/NayaSpend/compare/main...dev) and production deploys itself. After a release, bring dev up to date: `git checkout dev && git merge main && git push`.

| | Production (`main`) | Dev (`dev`) |
|---|---|---|
| Site | nayaspend.app | dev.nayaspend.app |
| API | api.nayaspend.app (Worker `nayaspend-backend`) | api-dev.nayaspend.app (Worker `nayaspend-backend-dev`) |
| Database | D1 `nayaspend` | D1 `nayaspend-dev` (separate data) |
| Queue | `capture-retry` | `capture-retry-dev` |

Dev config lives in `backend/wrangler.toml` under `[env.dev]` (deploy by hand with `npx wrangler@4 deploy --env dev`; secrets with `secret put NAME --env dev`). Dev runs only two of the three cron triggers because the free plan allows 5 per account.

**Dev Worker auto-deploy** (Workers & Pages -> Create -> Import a repository, or open `nayaspend-backend-dev` -> Settings -> Builds -> Connect): repository `NayaSpend`, production branch `dev`, root directory `backend`, build command `npm ci`, deploy command `npx wrangler@4 d1 migrations apply nayaspend-dev --remote --env dev && npx wrangler@4 deploy --env dev`, variable `NODE_VERSION` = `22`.

**Dev frontend**: the Pages project already builds every non-production branch as a preview, so pushing `dev` publishes `dev.nayaspend.pages.dev`. In Pages -> Settings -> Variables and secrets add, for the **Preview** environment only, `VITE_API_BASE_URL` = `https://api-dev.nayaspend.app` and `NODE_VERSION` = `22`. Then point `dev.nayaspend.app` at it: Cloudflare DNS, CNAME `dev` -> `dev.nayaspend.pages.dev` (proxied), and add `dev.nayaspend.app` under the Pages project's custom domains if Cloudflare asks for it.

**Google Cloud Console** (same OAuth client): add redirect URIs `https://api-dev.nayaspend.app/auth/google/callback` and `https://api-dev.nayaspend.app/auth/gmail/callback`, and `https://dev.nayaspend.app` as an authorized origin.

**Migrations are the one thing that does not roll back.** They apply to the production database on every deploy of `main`, so a migration always reaches the dev database first (on a `dev` deploy) and gets checked there before the release merge.

## R2 logo store
NayaPay refuses requests that come from Cloudflare Workers, so the Worker cannot fetch merchant logos itself. Each logo is stored once in Cloudflare R2 and served to every user by `GET /logos?f=<fileId>`.

| | Bucket | Binding |
|---|---|---|
| Production | `nayaspend-logos` | `LOGOS` (top level of `backend/wrangler.toml`) |
| Dev | `nayaspend-logos-dev` | `LOGOS` (`[env.dev]`) |

**Serving order:** Workers cache -> R2 -> NayaPay (works only when NayaPay allows it). A NayaPay success is copied into R2. A failure leaves an empty marker object `missing/<fileId>` in the bucket and the request answers 404 (the app shows its placeholder). Without the `LOGOS` binding the route behaves as before.

**Seeding (run on your PC, where NayaPay answers).** Needs `npx wrangler login` once. From `backend/`:
```bash
npm run logos:seed -- --dry-run                  # production: what would be uploaded
npm run logos:seed                               # production: upload
npm run logos:seed -- --env dev --dry-run        # dev bucket and database
```
Flags: `--env dev|prod` (default `prod`), `--dry-run`, `--limit N`, `--force` (re-upload ids already in the bucket). The script reads the distinct `logo_file_id` values from D1 (`--remote`), skips ids already in the bucket, validates each id, downloads it from NayaPay (PNG, at most 200 KB), uploads it with `wrangler r2 object put`, and prints counts only. It uses 2 workers with a short pause between downloads.

**When to re-run:** after the first deploy, and any time new merchants have appeared (new capture or a statement import), for example weekly or when logos show the placeholder. It is safe to repeat. `wrangler r2 object` cannot list a bucket, so the `missing/` markers are visible in the Cloudflare dashboard (R2 -> bucket -> `missing/`) but the script relies on the D1 list.

## Known follow-ups
- Notification emails are sent from `alerts@nayaspend.app` (domain verified in Resend); `EMAIL_FROM` in `backend/wrangler.toml` sets it (see Email templates above).
- No `og:image` yet: add a 1200x630 image and `<meta property="og:image">` for link previews.
- Rotate any key that was pasted into chat or logs.
