# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.6.0-beta] - 2026-12-16

### Added
- **3-Level Catalog Hierarchy (`0003_three_level_and_wallet.sql`):**
  - Added `service_types` table (Level 2) between `categories` (Level 1) and `plans` (Level 3, linked via `service_type_id`).
  - Added `GET/POST/PUT /api/admin/service-types` and updated `/api/admin/plans` and `/web` Catalog UI to manage all 3 levels.
- **Bot Users, Wallet & Instant Payment:**
  - Added `bot_users` and `wallet_topups` tables plus `payment_method` (`card` | `wallet`) on `orders`.
  - Upgraded `/start` main menu with direct Level-1 categories, `💰 کیف پول`, `👤 پروفایل`, and `🎧 پشتیبانی`.
  - Added wallet top-up flow (preset & custom amounts, receipt upload, `topup_approve:` / `topup_reject:` admin group callbacks with atomic balance crediting) and instant wallet checkout (`order_wallet:<plan_id>`) with immediate `deliverOrderItems()`.
  - Added user profile view (stats, recent orders, re-viewing delivered items) and configurable support info (`support_text`, `support_username`).
- **Orders KPI Summary Bar (`/web` & `GET /api/admin/orders`):**
  - Displays total bot users, approved orders count, and total approved sales in Toman with Persian numerals (`۰-۹`).

## [0.5.0-beta] - 2026-12-16

### Added
- **One-Click First-Time Setup (`GET /api/setup/status`, `POST /api/setup/init`, `0002_system_secrets.sql`):**
  - Automatically detects uninitialized D1 databases and displays a Setup Wizard in `/web`.
  - Generates two high-entropy random 16-character passwords for `Admin1` and `Admin2` (hashed with `PBKDF2-SHA256`, 100,000 iterations), stores an auto-generated fallback `JWT_SECRET` in `system_secrets` if not bound via Wrangler secrets, returns credentials once, and permanently locks `/api/setup/init`.
- **Admin Account Self-Service (`POST /api/admin/account`):**
  - Allows authenticated admins to change their `username` and/or `new_password` (requiring `current_password` verification), issues a fresh JWT, and logs `UPDATE_ADMIN_ACCOUNT` in `audit_logs`.
  - Added "تغییر نام کاربری و رمز عبور" card in `/web` Settings tab.
- **Full Category & Plan Editing in Web Admin (`/web`):**
  - Added full edit mode for Categories (`title`, `emoji`, `sort_order`, `is_active` via `PUT /api/admin/categories/:id`) and Plans (`category_id`, `title`, `description`, `price_toman`, `delivery_type`, `gift_plan_id`, `stock_limit`, `is_active`, `sort_order` via `PUT /api/admin/plans/:id`) with cancel-edit controls.
- **Beta Testing Checklist (`README.md`):**
  - Documented end-to-end verification steps for D1 migrations, secrets, `connect-webhook`, store/receipt/delivery flow, concurrent admin click race protection, and out-of-stock handling.
  - Synced `README.md` repository structure and `/web` status with the current codebase.

### Fixed
- **Receipt Modal Memory Leak (`web/assets/app.js`):**
  - Added `closeReceiptModal()` to revoke `currentReceiptObjectUrl` (`URL.revokeObjectURL`), clear it, and empty modal contents when closing via button, backdrop click, or `Escape` key.

## [0.4.0-alpha] - 2026-12-16

### Added
- **Admin REST APIs (`/api/admin/*`, JWT-protected):**
  - `GET/POST/PUT /api/admin/categories`: Category management with `audit_logs` recording.
  - `GET/POST/PUT /api/admin/plans`: Plan management including live `available_stock` counts, `manual`/`auto_stock` delivery types, and optional `gift_plan_id`.
  - `GET /api/admin/orders` & `GET /api/admin/orders/:id/receipt`: Order listing with status filters and an authenticated Telegram `getFile` receipt image proxy (`Cache-Control: no-store`).
  - `GET /api/admin/audit-logs`: Paginated audit log viewer.
- **Full Responsive Web Admin Dashboard (`/web` for Cloudflare Pages):**
  - Admin login screen (`POST /api/auth/login`) with `sessionStorage` JWT handling and automatic `401` session expiration recovery.
  - Responsive RTL layout with mobile hamburger drawer, dark + cobalt low-radius (`2px`–`4px`) aesthetic, and Persian numerals (`۰-۹`).
  - Complete management views for **Orders** (with receipt modal), **Categories & Plans**, **Inventory** (bulk upload & delete), **Bot & Card Settings** (with one-click `connect-webhook`), and **Audit Logs**.

## [0.3.0-alpha] - 2026-12-16

### Added
- **Reference Standards (`docs/references/`):**
  - `telegram-patterns.md` (attributed to `serejaris/telegram-skills`)
  - `cloudflare-security-checklist.md` (attributed to `cloudflare/security-audit-skill`)
  - `ui-ux-design-system.md` (attributed to `nextlevelbuilder/ui-ux-pro-max-skill`)
- **Inventory & Bulk Stock API (`worker/src/routes/inventory.ts`):**
  - `GET /api/admin/inventory` with `plan_id`/`status` filtering, pagination, and stock summary.
  - `POST /api/admin/inventory/bulk` supporting array or newline-delimited bulk stock uploads for `auto_stock` plans, chunked in D1 batches with audit logging.
  - `DELETE /api/admin/inventory/:id` for removing unsold (`available`) inventory items.
- **Auto-Delivery & Gift Engine (`worker/src/bot/delivery.ts`):**
  - Atomic inventory claiming (`UPDATE ... WHERE id = ? AND status = 'available' RETURNING id, content`) for `auto_stock` plans on order approval.
  - Automatic `gift_plan_id` bonus item claiming and delivery alongside main order confirmation.
  - Graceful out-of-stock handling with admin group alerts and `audit_logs` tracking.
- **Responsive Web Admin Foundation (`/web`):**
  - Swiss/Linear dark + cobalt palette (`2px`–`4px` radius), RTL layout, mobile hamburger drawer, and Persian numerals (`۰-۹`) formatting utilities.

### Security & Hardening (Phase 1/2 Audit)
- Enforced JWT header `alg === 'HS256'` check in `verifyJwt()` (`worker/src/lib/crypto.ts`).
- Hardened `/api/*` CORS defaults (disallowing wildcard cross-origin in production unless `ALLOWED_ORIGINS` is configured) and added `Cache-Control: no-store` (`worker/src/index.ts`).
- Validated bootstrap admin password hash formats in `POST /api/setup/bootstrap` (`worker/src/routes/setup.ts`).
- Handled benign Telegram `"message is not modified"` errors in inline menu edits and ensured `callback_query` acknowledgement on invalid `order:` IDs.

## [0.2.0-alpha] - 2026-12-16

### Added
- **Telegram Bot API Client (`worker/src/lib/telegram.ts`) & Persian Formatting (`worker/src/lib/format.ts`):** Added typed wrappers for `sendMessage`, `editMessageText`, `editMessageCaption`, `sendPhoto`, `answerCallbackQuery`, Persian digit/Toman formatting, HTML escaping, and random `TM-XXXXXX` order code generation.
- **Customer Store UX (`worker/src/bot/store.ts`):**
  - `/start` main menu listing active `categories` ordered by `sort_order`.
  - Category view listing active `plans` with formatted Toman pricing and live `available` inventory counts for `auto_stock` plans.
  - Plan detail view with `ثبت سفارش` and `بازگشت` inline buttons, disabling checkout when `auto_stock` inventory is 0.
  - Pending order creation (`pending_receipt`) with card-to-card payment instructions from `bot_settings`.
  - Receipt photo handler transitioning orders to `pending_approval` and forwarding the receipt photo + summary + `✅ تایید` / `❌ رد` inline buttons to `admin_group_id`.
- **Admin Group Approval & Race-Condition Protection (`worker/src/bot/adminGroup.ts` & `worker/src/bot/delivery.ts`):**
  - Verified callbacks originate from `admin_group_id` and configured admins (`admin_1_id` / `admin_2_id`).
  - Implemented atomic conditional D1 `UPDATE ... WHERE id = ? AND status = 'pending_approval'` so concurrent admin clicks cannot double-approve or double-reject an order.
  - Added `deliverOrderItems(env, telegram, order)` hook for Phase 3 auto-stock & gift expansion.
  - Added group message button removal + status annotation, customer notifications, and `audit_logs` entries.

## [0.1.0-alpha] - 2026-12-16

### Added
- **Monorepo Structure:** Initialized `/worker` (Hono + TypeScript), `/web` (Cloudflare Pages placeholder), and `/migrations` (Cloudflare D1).
- **D1 Database Schema (`0001_initial.sql`):** Added `admins`, `bot_settings` (single-row constrained), `categories`, `plans`, `inventory`, `orders`, and `audit_logs` tables with indexes and foreign keys.
- **Bootstrap & Authentication:**
  - `POST /api/setup/bootstrap` one-time admin seeding from Cloudflare Secrets (`INIT_ADMIN_1_*`, `INIT_ADMIN_2_*`), optionally guarded by `SETUP_SECRET`.
  - `POST /api/auth/login` with constant-time `PBKDF2-SHA256` / `SHA-256` password verification and 24-hour `HMAC-SHA256` JWT issuance.
  - Bearer JWT middleware protecting `/api/admin/*` routes.
- **Bot Settings & Webhook Management:**
  - `GET /api/admin/bot-settings` returning masked `bot_token` and configuration state.
  - `PUT /api/admin/bot-settings` updating bot configuration and recording changes in `audit_logs`.
  - `POST /api/admin/bot-settings/connect-webhook` generating a cryptographic `webhook_secret`, calling Telegram `setWebhook` + `getMe`, and persisting the secret.
  - `POST /webhook/telegram` placeholder validating `X-Telegram-Bot-Api-Secret-Token` with constant-time comparison.
- **Documentation & Security Hygiene:** Added `wrangler.example.toml`, `.gitignore`, `README.md`, `CHANGELOG.md`, and `SECURITY.md`.
