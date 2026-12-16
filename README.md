# TechMarket (تک‌مارکت)

A serverless Telegram store bot for AI subscriptions and digital configs with a separate web admin dashboard, running 100% on the Cloudflare Edge (**Workers**, **D1**, and **Pages**).

**Current Version:** `v0.5.0-beta` (Beta Readiness: Full Admin UI, Bot Store, Atomic Delivery & Security Hardening)

## Reference Guidelines & Attribution

This project incorporates architectural, security, and UI/UX patterns adapted from:
- [`serejaris/telegram-skills`](https://github.com/serejaris/telegram-skills) — see [docs/references/telegram-patterns.md](docs/references/telegram-patterns.md)
- [`cloudflare/security-audit-skill`](https://github.com/cloudflare/security-audit-skill) — see [docs/references/cloudflare-security-checklist.md](docs/references/cloudflare-security-checklist.md)
- [`nextlevelbuilder/ui-ux-pro-max-skill`](https://github.com/nextlevelbuilder/ui-ux-pro-max-skill) — see [docs/references/ui-ux-design-system.md](docs/references/ui-ux-design-system.md)

---

## Architecture

```
+--------------------+        HTTPS (JWT)        +---------------------------+
|  Admin Dashboard   | <-----------------------> |  Cloudflare Worker (Hono) |
| (Cloudflare Pages) |                           |                           |
+--------------------+                           |  - /api/setup/bootstrap   |
                                                 |  - /api/auth/login        |
+--------------------+    Webhook + Secret       |  - /api/admin/*           |
|   Telegram API     | ------------------------> |  - /webhook/telegram      |
+--------------------+                           +-------------+-------------+
                                                               |
                                                               | Parameterized SQL (.bind)
                                                               v
                                                 +---------------------------+
                                                 |     Cloudflare D1 (SQL)   |
                                                 |  admins, bot_settings,    |
                                                 |  categories, plans,       |
                                                 |  inventory, orders,       |
                                                 |  audit_logs               |
                                                 +---------------------------+
```

## Tech Stack

- **Runtime:** Cloudflare Workers
- **Framework:** Hono + TypeScript (strict mode)
- **Database:** Cloudflare D1 (SQLite at the edge)
- **Cryptography:** Web Crypto API (`PBKDF2-SHA256`, `HMAC-SHA256` JWTs, `crypto.getRandomValues`)
- **Frontend:** Cloudflare Pages (`/web`, responsive RTL dashboard with Persian numerals)

## Repository Structure

```
.
├── docs/references/           # Adapted Telegram, Cloudflare security & UI/UX guides
├── migrations/
│   └── 0001_initial.sql       # Initial D1 schema
├── worker/
│   ├── src/
│   │   ├── bot/
│   │   │   ├── adminGroup.ts  # Atomic admin group approve/reject callbacks
│   │   │   ├── delivery.ts    # Auto-stock & gift delivery engine
│   │   │   ├── router.ts      # Telegram update dispatcher
│   │   │   └── store.ts       # Customer store UX & receipt flow
│   │   ├── lib/
│   │   │   ├── audit.ts       # Audit log helper
│   │   │   ├── crypto.ts      # PBKDF2/SHA-256, HS256 JWT, constant-time compare
│   │   │   ├── format.ts      # Persian digits, Toman formatting, HTML escape
│   │   │   └── telegram.ts    # Typed Telegram Bot API client
│   │   ├── middleware/
│   │   │   └── auth.ts        # Bearer JWT middleware
│   │   ├── routes/
│   │   │   ├── auditLogs.ts   # GET /api/admin/audit-logs
│   │   │   ├── auth.ts        # POST /api/auth/login
│   │   │   ├── botSettings.ts # GET/PUT /api/admin/bot-settings & connect-webhook
│   │   │   ├── categories.ts  # GET/POST/PUT /api/admin/categories
│   │   │   ├── inventory.ts   # GET/POST(bulk)/DELETE /api/admin/inventory
│   │   │   ├── orders.ts      # GET /api/admin/orders & /:id/receipt proxy
│   │   │   ├── plans.ts       # GET/POST/PUT /api/admin/plans
│   │   │   ├── setup.ts       # POST /api/setup/bootstrap
│   │   │   └── webhook.ts     # POST /webhook/telegram
│   │   ├── index.ts           # Hono app entrypoint
│   │   └── types.ts           # Env & DB types
│   ├── package.json
│   └── tsconfig.json
├── web/                       # Cloudflare Pages responsive admin dashboard
│   ├── assets/
│   │   ├── api.js             # Authenticated API & receipt blob fetcher
│   │   ├── app.js             # Dashboard views, CRUD forms & hamburger drawer
│   │   ├── persian.js         # Persian numerals & date formatting
│   │   └── styles.css         # Dark + cobalt low-radius responsive styles
│   ├── index.html
│   └── README.md
├── wrangler.example.toml      # Template config (copy to gitignored wrangler.toml)
├── CHANGELOG.md
├── SECURITY.md
└── README.md
```

---

## راهنمای سریع راه‌اندازی و دیپلوی (فارسی — Plug & Play)

### گام ۱: ورود به حساب کلودفلر
```bash
npm install
npx wrangler login
```
با اجرای `npx wrangler login` یک لینک در ترمینال/مرورگر باز می‌شود؛ با یک کلیک دسترسی کلودفلر را تایید کنید.

### گام ۲: ساخت دیتابیس D1، اعمال مایگریشن و دیپلوی Worker و Pages
```bash
cp wrangler.example.toml wrangler.toml
npx wrangler d1 create techmarket-db
```
مقدار `database_id` چاپ‌شده را در فایل محلی `wrangler.toml` (که در `.gitignore` است) جایگزین کنید، سپس:
```bash
npm run db:migrate:remote
npm run deploy
npx wrangler pages deploy web --project-name techmarket-web
```
*(نکته: آدرس پنل Pages را در `ALLOWED_ORIGINS` داخل `wrangler.toml` قرار دهید و یک بار دیگر `npm run deploy` بزنید.)*

### گام ۳: راه‌اندازی تک‌کلیک از طریق پنل وب
1. آدرس پنل وب (`/web`) را باز کنید؛ ویزارد **راه‌اندازی اولیه** به‌صورت خودکار نمایش داده می‌شود.
2. روی دکمه **«راه‌اندازی اولیه و ساخت حساب ادمین‌ها»** کلیک کنید.
3. رمزهای عبور تصادفی ساخته‌شده برای `Admin1` و `Admin2` را کپی کنید (این رمزها فقط یک بار نمایش داده می‌شوند و `JWT_SECRET` نیز خودکار در D1 ذخیره می‌شود).
4. وارد پنل شوید، در بخش **«تنظیمات بات و کارت»** ابتدا از کارت **«تغییر نام کاربری و رمز عبور»** نام کاربری و رمز هر دو ادمین را شخصی‌سازی کنید.
5. توکن ربات تلگرام، شناسه گروه ادمین و شماره کارت را ذخیره کرده و دکمه **«اتصال وب‌هوک تلگرام»** را بزنید.

---

## Step-by-Step Deployment Guide (CLI / Advanced)

### 1. Install Dependencies

```bash
npm install
```

### 2. Create Cloudflare D1 Database & Configure `wrangler.toml`

```bash
cp wrangler.example.toml wrangler.toml
npx wrangler d1 create techmarket-db
```

Copy the generated `database_id` from the CLI output into your local `wrangler.toml` (which is gitignored).

### 3. Apply D1 Migrations

```bash
# Local testing
npm run db:migrate:local

# Production (remote)
npm run db:migrate:remote
```

### 4. Generate Password Hashes Safely

Never store plaintext passwords or commit hashes to Git. Generate a `PBKDF2-SHA256` hash locally using Node.js:

```bash
node -e '
const crypto = require("crypto");
const password = process.argv[1];
if (!password) { console.error("Usage: node -e ... <password>"); process.exit(1); }
const iterations = 100000;
const salt = crypto.randomBytes(16).toString("hex");
const hash = crypto.pbkdf2Sync(password, Buffer.from(salt, "hex"), iterations, 32, "sha256").toString("hex");
console.log(`pbkdf2_sha256$${iterations}$${salt}$${hash}`);
' "YOUR_STRONG_PASSWORD"
```

Alternatively, if you prefer a simple SHA-256 hex digest (`sha256$<hex>`):

```bash
printf '%s' 'YOUR_STRONG_PASSWORD' | openssl dgst -sha256 | awk '{print "sha256$"$2}'
```

### 5. Set Cloudflare Secrets

Generate a strong `JWT_SECRET` and set all required secrets via `wrangler secret put`:

```bash
openssl rand -hex 32 | npx wrangler secret put JWT_SECRET
npx wrangler secret put INIT_ADMIN_1_USER
npx wrangler secret put INIT_ADMIN_1_HASH
npx wrangler secret put INIT_ADMIN_2_USER
npx wrangler secret put INIT_ADMIN_2_HASH

# Optional: protect /api/setup/bootstrap with a one-time header secret
openssl rand -hex 24 | npx wrangler secret put SETUP_SECRET
```

### 6. Deploy the Worker

```bash
npm run typecheck
npm run deploy
```

### 7. Bootstrap Initial Admins

Call the one-time bootstrap endpoint (this endpoint permanently locks once `admins` is populated):

```bash
curl -X POST https://your-worker.workers.dev/api/setup/bootstrap \
  -H "X-Setup-Secret: YOUR_SETUP_SECRET"
```

### 8. Login & Connect Telegram Webhook

```bash
# 1. Login to receive a 24h Bearer JWT
curl -X POST https://your-worker.workers.dev/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"username":"admin1","password":"YOUR_STRONG_PASSWORD"}'

# 2. Save bot token & settings
curl -X PUT https://your-worker.workers.dev/api/admin/bot-settings \
  -H "Authorization: Bearer <JWT>" \
  -H "Content-Type: application/json" \
  -d '{"bot_token":"123456:ABC...","admin_group_id":"-1001234567890","card_number":"6037-...","card_owner":"..."}'

# 3. Auto-generate webhook_secret and register webhook with Telegram
curl -X POST https://your-worker.workers.dev/api/admin/bot-settings/connect-webhook \
  -H "Authorization: Bearer <JWT>"
```

---

## Beta Testing Checklist (`v0.5.0-beta`)

1. **Database & Secrets:**
   - Apply `0001_initial.sql` via `npm run db:migrate:remote`.
   - Set `JWT_SECRET`, `INIT_ADMIN_1_USER`, `INIT_ADMIN_1_HASH`, `INIT_ADMIN_2_USER`, `INIT_ADMIN_2_HASH`, and `SETUP_SECRET` via `wrangler secret put`.
   - Set `ALLOWED_ORIGINS` in `wrangler.toml` to your Cloudflare Pages dashboard URL.
   - Run `POST /api/setup/bootstrap` once and verify subsequent calls return `403`.
2. **Bot & Webhook Connection:**
   - Login on `/web`, open **تنظیمات بات و کارت**, save `bot_token`, `admin_group_id`, `admin_1_id`, `admin_2_id`, `card_number`, and `card_owner`.
   - Click **اتصال وب‌هوک تلگرام** and confirm bot `@username` is returned.
3. **End-to-End Store, Receipt & Delivery Flow:**
   - Create a category and an `auto_stock` plan (optionally linked to a `gift_plan_id`), then bulk-upload stock in **انبار کانفیگ و گیفت**.
   - In Telegram, send `/start` -> select category -> select plan -> tap `ثبت سفارش` (`pending_receipt`) -> upload a receipt photo (`pending_approval`).
   - Verify the receipt photo + summary + `✅ تایید` / `❌ رد` buttons appear in `admin_group_id`.
   - Tap `✅ تایید` and confirm:
     - Group buttons are removed and admin name is appended.
     - Customer receives the claimed `auto_stock` item (and gift item if configured).
     - Order status is `approved` and receipt image loads in **سفارش‌ها** via `/api/admin/orders/:id/receipt`.
4. **Concurrency & Out-of-Stock Edge Cases:**
   - Have two admins tap `✅ تایید` / `❌ رد` simultaneously on the same pending order: verify only one succeeds and the second sees `این سفارش قبلاً بررسی شده است`.
   - Approve an `auto_stock` order (or gift) when inventory is `0`: verify the Worker does not crash, notifies the customer of manual follow-up, alerts `admin_group_id`, and logs `AUTO_DELIVERY_OUT_OF_STOCK` / `GIFT_DELIVERY_OUT_OF_STOCK` in `audit_logs`.
