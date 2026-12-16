import { Hono } from 'hono';
import { logAudit } from '../lib/audit';
import type { AppContext, OrderRow, OrderStatus } from '../types';

export const ordersRoutes = new Hono<AppContext>();

const VALID_STATUSES: ReadonlySet<OrderStatus> = new Set([
  'pending_receipt',
  'pending_approval',
  'approved',
  'rejected',
]);

interface OrderAdminView extends OrderRow {
  plan_title: string;
  delivery_type: 'manual' | 'auto_stock';
  reviewed_by_username: string | null;
}

interface TelegramGetFileResponse {
  ok: boolean;
  result?: {
    file_id: string;
    file_path?: string;
  };
  description?: string;
}

ordersRoutes.get('/orders', async (c) => {
  const statusParam = c.req.query('status');
  const limitParam = Number(c.req.query('limit') ?? '50');
  const offsetParam = Number(c.req.query('offset') ?? '0');

  const limit = Number.isInteger(limitParam) ? Math.min(Math.max(limitParam, 1), 200) : 50;
  const offset = Number.isInteger(offsetParam) ? Math.max(offsetParam, 0) : 0;

  const bindings: (string | number)[] = [];
  let whereClause = '';

  if (statusParam !== undefined && statusParam !== '') {
    if (!VALID_STATUSES.has(statusParam as OrderStatus)) {
      return c.json({ error: 'Invalid order status filter' }, 400);
    }
    whereClause = 'WHERE o.status = ?';
    bindings.push(statusParam);
  }

  const { results } = await c.env.DB.prepare(
    `SELECT o.id, o.order_code, o.user_telegram_id, o.user_username, o.user_full_name,
            o.plan_id, o.amount_toman, o.payment_method, o.receipt_file_id, o.status,
            o.reviewed_by_admin_id, o.group_message_id, o.created_at, o.updated_at,
            p.title AS plan_title, p.delivery_type,
            a.username AS reviewed_by_username
     FROM orders o
     JOIN plans p ON p.id = o.plan_id
     LEFT JOIN admins a ON a.id = o.reviewed_by_admin_id
     ${whereClause}
     ORDER BY o.id DESC
     LIMIT ? OFFSET ?`
  )
    .bind(...bindings, limit, offset)
    .all<OrderAdminView>();

  const [usersAgg, salesAgg] = await Promise.all([
    c.env.DB.prepare('SELECT COUNT(*) AS total_users FROM bot_users').first<{
      total_users: number;
    }>(),
    c.env.DB.prepare(
      "SELECT COUNT(*) AS approved_orders, COALESCE(SUM(amount_toman), 0) AS total_sales_toman FROM orders WHERE status = 'approved'"
    ).first<{ approved_orders: number; total_sales_toman: number }>(),
  ]);

  return c.json({
    orders: results ?? [],
    kpis: {
      total_users: usersAgg?.total_users ?? 0,
      approved_orders: salesAgg?.approved_orders ?? 0,
      total_sales_toman: salesAgg?.total_sales_toman ?? 0,
    },
    pagination: { limit, offset },
  });
});

ordersRoutes.get('/orders/:id/receipt', async (c) => {
  const orderId = Number(c.req.param('id'));
  if (!Number.isInteger(orderId) || orderId <= 0) {
    return c.json({ error: 'Invalid order id' }, 400);
  }

  const order = await c.env.DB.prepare('SELECT id, receipt_file_id FROM orders WHERE id = ?')
    .bind(orderId)
    .first<{ id: number; receipt_file_id: string | null }>();

  if (!order) {
    return c.json({ error: 'Order not found' }, 404);
  }

  if (!order.receipt_file_id) {
    return c.json({ error: 'Receipt photo not uploaded for this order' }, 404);
  }

  const settings = await c.env.DB.prepare('SELECT bot_token FROM bot_settings WHERE id = 1').first<{
    bot_token: string | null;
  }>();

  if (!settings?.bot_token) {
    return c.json({ error: 'Bot token is not configured' }, 503);
  }

  const getFileRes = await fetch(
    `https://api.telegram.org/bot${settings.bot_token}/getFile?file_id=${encodeURIComponent(order.receipt_file_id)}`
  );
  const getFileData = (await getFileRes.json()) as TelegramGetFileResponse;

  if (!getFileRes.ok || !getFileData.ok || !getFileData.result?.file_path) {
    return c.json({ error: 'Failed to resolve receipt file from Telegram' }, 502);
  }

  const fileRes = await fetch(
    `https://api.telegram.org/file/bot${settings.bot_token}/${getFileData.result.file_path}`
  );

  if (!fileRes.ok || !fileRes.body) {
    return c.json({ error: 'Failed to download receipt image from Telegram' }, 502);
  }

  const contentType = fileRes.headers.get('Content-Type') ?? 'image/jpeg';

  return new Response(fileRes.body, {
    status: 200,
    headers: {
      'Content-Type': contentType,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
});

ordersRoutes.delete('/orders/:id', async (c) => {
  const orderId = Number(c.req.param('id'));
  if (!Number.isInteger(orderId) || orderId <= 0) {
    return c.json({ error: 'Invalid order id' }, 400);
  }

  const existing = await c.env.DB.prepare(
    'SELECT id, order_code, status FROM orders WHERE id = ?'
  )
    .bind(orderId)
    .first<{ id: number; order_code: string; status: OrderStatus }>();

  if (!existing) {
    return c.json({ error: 'سفارش یافت نشد' }, 404);
  }

  if (existing.status === 'approved') {
    return c.json({ error: 'سفارش تاییدشده قابل حذف نیست' }, 409);
  }

  await c.env.DB.prepare('DELETE FROM orders WHERE id = ?').bind(orderId).run();

  const admin = c.get('admin');
  await logAudit(c.env.DB, admin.username, 'DELETE_ORDER', {
    order_id: orderId,
    order_code: existing.order_code,
    status: existing.status,
  });

  return c.json({ ok: true, deleted_id: orderId });
});

ordersRoutes.post('/orders/bulk', async (c) => {
  let body: { ids?: unknown; action?: unknown };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON payload' }, 400);
  }

  const ids = Array.isArray(body.ids)
    ? [...new Set(body.ids.map(Number).filter((n) => Number.isInteger(n) && n > 0))]
    : [];

  if (ids.length === 0 || ids.length > 100) {
    return c.json({ error: 'بین ۱ تا ۱۰۰ شناسه معتبر انتخاب کنید' }, 400);
  }
  if (body.action !== 'delete') {
    return c.json({ error: 'عملیات نامعتبر است' }, 400);
  }

  const res = await c.env.DB.batch(
    ids.map((id) =>
      c.env.DB.prepare("DELETE FROM orders WHERE id = ? AND status != 'approved'").bind(id)
    )
  );
  const deletedCount = res.reduce((sum, r) => sum + (r.meta.changes ?? 0), 0);

  const admin = c.get('admin');
  await logAudit(c.env.DB, admin.username, 'BULK_DELETE_ORDERS', {
    requested_count: ids.length,
    deleted_count: deletedCount,
  });

  return c.json({
    ok: true,
    deleted_count: deletedCount,
    skipped_count: ids.length - deletedCount,
  });
});
