export interface Env {
  DB: D1Database;
  JWT_SECRET?: string;
  INIT_ADMIN_1_USER?: string;
  INIT_ADMIN_1_HASH?: string;
  INIT_ADMIN_2_USER?: string;
  INIT_ADMIN_2_HASH?: string;
  SETUP_SECRET?: string;
  ENVIRONMENT?: string;
  ALLOWED_ORIGINS?: string;
}

export interface JWTPayload {
  sub: number;
  username: string;
  iat: number;
  exp: number;
}

export interface AppVariables {
  admin: JWTPayload;
}

export type AppContext = {
  Bindings: Env;
  Variables: AppVariables;
};

export interface AdminRow {
  id: number;
  username: string;
  password_hash: string;
  telegram_id: string | null;
  created_at: string;
}

export interface BotSettingsRow {
  id: number;
  bot_token: string | null;
  webhook_secret: string | null;
  admin_group_id: string | null;
  admin_1_id: string | null;
  admin_2_id: string | null;
  card_number: string | null;
  card_owner: string | null;
  support_text: string | null;
  support_username: string | null;
  updated_at: string;
}

export interface CategoryRow {
  id: number;
  title: string;
  emoji: string | null;
  sort_order: number;
  is_active: number;
}

export interface ServiceTypeRow {
  id: number;
  category_id: number;
  title: string;
  emoji: string | null;
  sort_order: number;
  is_active: number;
}

export interface PlanRow {
  id: number;
  category_id: number;
  service_type_id: number | null;
  title: string;
  description: string | null;
  price_toman: number;
  delivery_type: 'manual' | 'auto_stock';
  gift_plan_id: number | null;
  stock_limit: number;
  is_active: number;
  sort_order: number;
}

export type OrderStatus = 'pending_receipt' | 'pending_approval' | 'approved' | 'rejected';

export interface OrderRow {
  id: number;
  order_code: string;
  user_telegram_id: string;
  user_username: string | null;
  user_full_name: string | null;
  plan_id: number;
  amount_toman: number;
  payment_method: 'card' | 'wallet';
  receipt_file_id: string | null;
  status: OrderStatus;
  reviewed_by_admin_id: number | null;
  group_message_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface BotUserRow {
  telegram_id: string;
  username: string | null;
  full_name: string | null;
  wallet_balance_toman: number;
  created_at: string;
  last_seen_at: string;
}

export interface WalletTopupRow {
  id: number;
  topup_code: string;
  user_telegram_id: string;
  amount_toman: number;
  receipt_file_id: string | null;
  status: OrderStatus;
  reviewed_by_admin_id: number | null;
  group_message_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface InventoryRow {
  id: number;
  plan_id: number;
  content: string;
  status: 'available' | 'sold';
  order_id: number | null;
  added_by: string;
  created_at: string;
}
