# Security Policy

## Public Repository Rules

This repository is public. **Never** commit any of the following to Git:
- `wrangler.toml` containing real `database_id`s or environment variables
- `.env`, `.dev.vars`, or any local secret files
- Real admin usernames, password hashes, Telegram Bot Tokens, or Telegram user/group IDs

Use `wrangler.example.toml` as a template and configure all sensitive values using `npx wrangler secret put <SECRET_NAME>`.

## Implemented Security Controls

> Security checklist adapted from [`cloudflare/security-audit-skill`](https://github.com/cloudflare/security-audit-skill). See [docs/references/cloudflare-security-checklist.md](docs/references/cloudflare-security-checklist.md).

1. **SQL Injection Prevention:** All Cloudflare D1 queries strictly use parameterized `.bind()` statements.
2. **Password Storage:** Admin passwords are verified using Web Crypto `PBKDF2-SHA256` (or `SHA-256`) with constant-time byte comparison.
3. **JWT Authentication:** Admin routes (`/api/admin/*`) require a valid `HMAC-SHA256` Bearer JWT signed with `JWT_SECRET` (24-hour expiration).
4. **Telegram Webhook Verification:** `POST /webhook/telegram` validates the `X-Telegram-Bot-Api-Secret-Token` header against a cryptographically random `webhook_secret` stored in `bot_settings` using constant-time comparison.
5. **Token Masking & Audit Logging:** `bot_token` is masked on `GET /api/admin/bot-settings`, and sensitive actions (bootstrap, logins, settings updates, webhook connections) are recorded in `audit_logs` without logging raw secrets.

## Reporting a Vulnerability

If you discover a security vulnerability, please **do not** open a public GitHub issue. Contact the repository maintainers privately with reproduction details so a fix can be deployed before public disclosure.
