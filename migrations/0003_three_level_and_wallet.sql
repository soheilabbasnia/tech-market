-- TechMarket (تک‌مارکت) — v0.6.0-beta Migration
-- Adds 3-level catalog (service_types), bot_users, wallet_topups, payment_method, and support settings.

CREATE TABLE IF NOT EXISTS service_types (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  category_id INTEGER NOT NULL,
  title TEXT NOT NULL,
  emoji TEXT DEFAULT '🔹',
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_service_types_cat_active ON service_types(category_id, is_active, sort_order);

ALTER TABLE plans ADD COLUMN service_type_id INTEGER REFERENCES service_types(id) ON DELETE RESTRICT;
CREATE INDEX IF NOT EXISTS idx_plans_service_type_id ON plans(service_type_id);

CREATE TABLE IF NOT EXISTS bot_users (
  telegram_id TEXT PRIMARY KEY,
  username TEXT,
  full_name TEXT,
  wallet_balance_toman INTEGER NOT NULL DEFAULT 0 CHECK (wallet_balance_toman >= 0),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  last_seen_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS wallet_topups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  topup_code TEXT NOT NULL UNIQUE,
  user_telegram_id TEXT NOT NULL,
  amount_toman INTEGER NOT NULL CHECK (amount_toman > 0),
  receipt_file_id TEXT,
  status TEXT NOT NULL DEFAULT 'pending_receipt'
    CHECK (status IN ('pending_receipt', 'pending_approval', 'approved', 'rejected')),
  reviewed_by_admin_id INTEGER,
  group_message_id TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (reviewed_by_admin_id) REFERENCES admins(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_wallet_topups_user_status ON wallet_topups(user_telegram_id, status);

ALTER TABLE orders ADD COLUMN payment_method TEXT NOT NULL DEFAULT 'card' CHECK (payment_method IN ('card', 'wallet'));

ALTER TABLE bot_settings ADD COLUMN support_text TEXT;
ALTER TABLE bot_settings ADD COLUMN support_username TEXT;
