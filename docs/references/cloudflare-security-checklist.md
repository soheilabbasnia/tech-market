# Cloudflare Workers & D1 Security Audit Checklist

> **Attribution:** Adapted from Cloudflare edge security checklists in [`cloudflare/security-audit-skill`](https://github.com/cloudflare/security-audit-skill).

## Applied Hardening in TechMarket

1. **Zero Hardcoded Secrets & Public Repo Hygiene:**
   - All secrets (`JWT_SECRET`, `INIT_ADMIN_*`, `SETUP_SECRET`) are bound via `wrangler secret put`.
   - `wrangler.toml`, `.env`, and `.dev.vars` are gitignored; `wrangler.example.toml` uses placeholders only.

2. **Parameterized SQL Everywhere:**
   - Every D1 query uses `.prepare(...).bind(...)`. No string interpolation of user input in SQL.

3. **Constant-Time Secret & Hash Verification:**
   - `X-Telegram-Bot-Api-Secret-Token`, `X-Setup-Secret`, and password hashes (`PBKDF2-SHA256` / `SHA-256`) are compared using constant-time byte comparison.
   - JWTs validate `alg === 'HS256'`, signature, and `exp` strictly.

4. **Strict CORS & Security Headers:**
   - `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, and `Cache-Control: no-store` on sensitive auth/admin API responses.
   - CORS defaults to restrictive same-origin unless `ALLOWED_ORIGINS` is explicitly configured (wildcard `*` only when explicitly opted in or in local dev).

5. **Safe Error Handling (No Stack/Token Leaks):**
   - Upstream Telegram API errors and unhandled Worker exceptions are sanitized before returning JSON responses; `bot_token` is never logged or returned unmasked.
