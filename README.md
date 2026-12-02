<div align="center">

<img src=".github/readme/logo.svg" alt="NayaSpend logo" width="72" height="72">

# NayaSpend

**Your monthly NayaPay spending, sorted for you.**

NayaSpend reads your NayaPay receipt emails from Gmail (read-only) and turns them into a calm monthly view of what is left, what is due and what renews. Statement CSV upload and manual entry fill the gaps.

[![CI](https://github.com/mhhassaan/NayaSpend/actions/workflows/ci.yml/badge.svg)](https://github.com/mhhassaan/NayaSpend/actions/workflows/ci.yml)

<br>

<img src=".github/readme/hero-desktop.webp" alt="NayaSpend landing page with the sample dashboard" width="860">

</div>

> The screenshots in this README come from the public landing page at `/welcome`, which shows sample data only.

## What it does

| | Page | What you get |
| :-: | --- | --- |
| <img src="frontend/src/assets/landing/ic-wallet.webp" width="40" alt=""> | **Dashboard** | A sentence that sums up the month ("Rs 9,650 left for food, broadband is due in 3 days"), a month switcher, category progress and latest payments. |
| <img src="frontend/src/assets/landing/ic-cart.webp" width="40" alt=""> | **Transactions** | Everything captured, sorted into categories by rules. Fix a merchant once and it is remembered. Optional AI category suggestions for uncategorised rows. Manual entry and statement CSV upload are reachable from here. |
| <img src="frontend/src/assets/landing/ic-cloud.webp" width="40" alt=""> | **Dedup Review** | When an email and a statement line describe the same purchase, matches are grouped by confidence so you can confirm or separate them. |
| <img src="frontend/src/assets/landing/ic-cafe.webp" width="40" alt=""> | **Budgets** | A limit per category and a bar that moves with every purchase. Alerts at 80% and 100%. |
| <img src="frontend/src/assets/landing/ic-cal.webp" width="40" alt=""> | **Bills** | Upcoming bills with reminders, and a "looks paid" prompt when a matching payment shows up. |
| <img src="frontend/src/assets/landing/ic-stream.webp" width="40" alt=""> | **Subscriptions** | Recurring charges and free trials found in your payments, with reminders before they renew. |
| <img src="frontend/src/assets/landing/ic-wifi.webp" width="40" alt=""> | **Capture Health** | Connect Gmail, see the last email read, and run "Check now". If capture stops you get an email, and another when it recovers. |
| <img src="frontend/src/assets/landing/ic-lock.webp" width="40" alt=""> | **Account** | Notification settings, sessions, learned category rules, Gmail disconnect, data export and delete-all-data. |

The public landing page is at `/welcome`. Sign-in is Google only.

<p align="center">
  <img src=".github/readme/tour.webp" alt="The 'Your month, done for you' tour cards" width="760">
</p>

<p align="center">
  <img src=".github/readme/features.webp" alt="Feature tiles: budget alerts, capture alerts, manual entry, subscription reminders" width="760">
</p>

<p align="center">
  <img src=".github/readme/hero-mobile.webp" alt="The landing hero at phone width" width="260">
</p>

## How capture works

```mermaid
flowchart TD
    G[("Gmail<br/>read-only")]
    H["Hourly sweep<br/>(cron, :00)"] --> S
    C["Check now<br/>(Capture Health)"] --> S
    S["Search<br/>from:nayapay.com after:..."] --> G
    G --> R{"Scope rule<br/>nayapay.com sender,<br/>Gmail DKIM/DMARC pass,<br/>known subject"}
    R -- "out of scope" --> K["Skip record<br/>(reason kept)"]
    R -- "in scope" --> P["Parser<br/>spent, sent, got, top-up,<br/>cash withdrawal, card authorisation"]
    P -- "confident" --> T[("Transactions<br/>committed")]
    P -- "unclear" --> Q["Review queue<br/>pending_review"]
    P -- "failed attempt,<br/>bill notice" --> K
    Q -- "you confirm" --> T
    U["Statement CSV upload"] --> D
    M["Manual entry"] --> T
    T --> D["Dedup against statements"]
    D --> PG["Dashboard, Budgets, Bills,<br/>Subscriptions, Dedup Review"]
```

Notes:

- **Read-only.** The only Gmail scope requested is `gmail.readonly`. NayaSpend cannot send, edit or delete mail.
- **NayaPay emails only.** The sweep searches for `from:nayapay.com`, and one scope rule (sender domain, Gmail's own DKIM/DMARC verdict when present, and a recognised subject) is applied to every message, so lookalike senders are rejected. Everything else in the inbox is ignored.
- **Encrypted token.** The Gmail token is encrypted at rest with AES-256-GCM.
- **Self-healing.** Each sweep reads up to 20 new emails, and a watchdog (cron, :30) emails you when capture goes quiet or drifts. Failed runs can be retried through a queue.
- **Yours to take.** From Account you can export your data, disconnect Gmail, or delete your data.

<p align="center">
  <img src=".github/readme/trust.webp" alt="Trust cards: read-only Gmail, NayaPay emails only, yours to take" width="760">
</p>

## Architecture

```mermaid
flowchart LR
    U(("You"))
    subgraph CF["Cloudflare"]
      FE["Frontend<br/>React + Vite<br/>(Pages)"]
      W["Worker API<br/>Hono + Drizzle"]
      D1[("D1")]
      Q["Queue<br/>capture-retry"]
      CR["Cron triggers<br/>hourly capture, :30 watchdog,<br/>6-hourly budgets and bills"]
    end
    U --> FE
    FE -- "HTTPS, session cookie" --> W
    U -. "Google sign-in" .-> W
    W <--> D1
    CR --> W
    W <--> Q
    W -- "gmail.readonly" --> GM["Gmail API"]
    W -- "alerts, reminders" --> RS["Resend"]
    W -- "optional suggestions" --> DS["DeepSeek"]
    W -- "GET /logos<br/>(PNG only, cached)" --> NL["NayaPay email logos"]
```

In local development Vite proxies `/api/*` to the Worker on port 8787. In production the frontend calls the API host directly (`VITE_API_BASE_URL`, committed in `frontend/.env.production`).

## Tech stack

| Layer | Tools |
| --- | --- |
| Frontend | React 18, Vite, TypeScript, TanStack Query, React Router, Tailwind CSS, Motion, Lenis, Sonner |
| Backend | Cloudflare Workers, Hono, Drizzle ORM, D1, Queues, Cron Triggers, Papaparse (CSV) |
| Integrations | Google OAuth and Gmail API (read-only), Resend (email and templates), DeepSeek (optional category suggestions) |
| Quality | Vitest (jsdom for the frontend, Workers pool for the backend), ESLint, GitHub Actions |
| Hosting | Cloudflare Pages (frontend) and Workers (API), deployed through Cloudflare's Git integration |

## Project structure

```text
NayaSpend/
├── backend/
│   ├── src/
│   │   ├── adapters/     Gmail client, NayaPay parser, scope rule, statement CSV, manual entry
│   │   ├── routes/       account, auth, capture, transactions, budgets, bills, subscriptions, logos
│   │   ├── services/     capture scheduler, watchdog, dedup, categorisation, notifications
│   │   ├── emails/       Resend template sources and manifest
│   │   └── db/schema.ts  Drizzle schema
│   ├── migrations/       D1 migrations (0000 to 0012)
│   ├── test/             Vitest suites and redacted email fixtures
│   └── wrangler.toml     Worker, D1, queue, cron triggers (production and [env.dev])
├── frontend/
│   ├── src/
│   │   ├── pages/        Dashboard, Transactions, DedupReview, Budgets, Bills, Subscriptions, ...
│   │   ├── components/   shared UI plus landing/, dashboard/, capture/ and more
│   │   └── assets/       illustrations and icons
│   └── public/           _headers, _redirects, favicon, sitemap
├── shared/               category definitions used by both sides
├── .github/workflows/    CI (typecheck and tests)
└── DEPLOYMENT.md         production and dev environment runbook
```

## Local development

Requires Node.js (CI uses 22). A Cloudflare account is only needed to deploy: local development runs against a simulated D1.

### 1. Backend

```bash
cd backend
npm install
cp .dev.vars.example .dev.vars          # gitignored; fill in values
npx wrangler d1 migrations apply nayaspend --local
npx wrangler dev                        # API on http://127.0.0.1:8787
```

Variables in `.dev.vars` (`.dev.vars.example` explains each one):

| Variable | Needed for |
| --- | --- |
| `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`, `GMAIL_REDIRECT_URI` | Google sign-in and Gmail connect |
| `RESEND_API_KEY` | Alert and reminder emails |
| `TOKEN_ENCRYPTION_KEY` | Encrypting the Gmail token (`openssl rand -base64 32`) |
| `NOTIFICATION_EMAIL` | Owner notifications |
| `FRONTEND_BASE_URL` | Redirect back into the app (Vite's default is `http://localhost:5173`) |
| `DEEPSEEK_API_KEY`, `DEEPSEEK_MODEL` | Optional AI category suggestions (leave unset to disable) |

`EMAIL_FROM`, `APP_URL` and `ENV_NAME` are optional and set in `wrangler.toml` for deployed environments.

### 2. Frontend

```bash
cd frontend
npm install
npm run dev                             # http://localhost:5173
```

### 3. Tests and checks

```bash
cd backend  && npm test                 # Vitest in a simulated Worker + D1
cd backend  && npm run build            # tsc --noEmit
cd frontend && npm test                 # Vitest, jsdom
cd frontend && npx tsc --noEmit
```

CI runs the backend typecheck, the frontend typecheck and the frontend tests. The backend suite is not in CI yet.

On Windows, running the whole backend suite in one go can exhaust local ports (sockets left in `TIME_WAIT`). If it fails oddly, run it in batches, for example `npx vitest run test/budgets.test.ts`.

## Deployment

The full runbook is in [`DEPLOYMENT.md`](DEPLOYMENT.md). In short:

- Two long-lived branches: `main` (production) and `dev`. Work is pushed to `dev`, checked, then merged to `main`.
- **Frontend:** Cloudflare Pages builds from Git (root `frontend`, output `dist`). `main` is production and other branches get preview builds.
- **API:** the Worker's Git build runs `npx wrangler@4 d1 migrations apply nayaspend --remote && npx wrangler@4 deploy` on every push to `main`, so migrations ship with the code. A separate dev Worker does the same for `dev` against its own database.
- Worker secrets live in Cloudflare and are untouched by deploys. Resend email templates are published separately with `npm run email:templates`.
- Merchant logos live in R2 (`nayaspend-logos`, `nayaspend-logos-dev`) because NayaPay blocks Workers; fill them from your PC with `npm run logos:seed` (see "R2 logo store" in `DEPLOYMENT.md`).
- GitHub Actions only runs checks. It does not deploy.

## Design notes

The look is warm and calm: soft gradients, rounded cards and clay-style illustrations, with orange kept for the one thing that matters on screen.

<img src=".github/readme/palette.svg" alt="Palette: blackberry, electric orange, vivid violet, bubblegum, silver frost" width="480">

| Token | Hex |
| --- | --- |
| Blackberry (primary dark) | `#381d2a` |
| Electric orange (brand) | `#ff5018` |
| Vivid violet | `#c4b8ff` |
| Bubblegum | `#ffc6d4` |
| Silver frost (light neutral) | `#f0eaed` |

## Disclaimer

NayaSpend is an independent project. It is not affiliated with, endorsed by or connected to NayaPay. NayaPay and other brand names belong to their owners.
