-- TechMarket — System Secrets fallback table (for zero-friction setup when JWT_SECRET is not set via Wrangler secret)
CREATE TABLE IF NOT EXISTS system_secrets (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
