import { Hono } from 'hono';
import { logAudit } from '../lib/audit';
import type { AppContext, InventoryRow, PlanRow } from '../types';

export const inventoryRoutes = new Hono<AppContext>();

inventoryRoutes.get('/inventory', async (c) => {
  const planIdParam = c.req.query('plan_id');
  const statusParam = c.req.query('status');
  const limitParam = Number(c.req.query('limit') ?? '50');
  const offsetParam = Number(c.req.query('offset') ?? '0');

  const limit = Number.isInteger(limitParam) ? Math.min(Math.max(limitParam, 1), 200) : 50;
  const offset = Number.isInteger(offsetParam) ? Math.max(offsetParam, 0) : 0;

  const conditions: string[] = [];
  const bindings: (string | number)[] = [];

  if (planIdParam !== undefined && planIdParam !== '') {
    const planId = Number(planIdParam);
    if (!Number.isInteger(planId) || planId <= 0) {
      return c.json({ error: 'Invalid plan_id filter' }, 400);
    }
    conditions.push('i.plan_id = ?');
    bindings.push(planId);
  }

  if (statusParam !== undefined && statusParam !== '') {
    if (statusParam !== 'available' && statusParam !== 'sold') {
      return c.json({ error: 'Invalid status filter (must be available or sold)' }, 400);
    }
    conditions.push('i.status = ?');
    bindings.push(statusParam);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  const { results } = await c.env.DB.prepare(
    `SELECT i.id, i.plan_id, i.content, i.status, i.order_id, i.added_by, i.created_at,
            p.title AS plan_title
     FROM inventory i
     JOIN plans p ON p.id = i.plan_id
     ${whereClause}
     ORDER BY i.id DESC
     LIMIT ? OFFSET ?`
  )
    .bind(...bindings, limit, offset)
    .all<InventoryRow & { plan_title: string }>();

  const summary = await c.env.DB.prepare(
    `SELECT
       SUM(CASE WHEN i.status = 'available' THEN 1 ELSE 0 END) AS available,
       SUM(CASE WHEN i.status = 'sold' THEN 1 ELSE 0 END) AS sold,
       COUNT(*) AS total
     FROM inventory i
     ${whereClause}`
  )
    .bind(...bindings)
    .first<{ available: number | null; sold: number | null; total: number }>();

  return c.json({
    items: results ?? [],
    summary: {
      available: summary?.available ?? 0,
      sold: summary?.sold ?? 0,
      total: summary?.total ?? 0,
    },
    pagination: { limit, offset },
  });
});

inventoryRoutes.post('/inventory/bulk', async (c) => {
  let body: { plan_id?: unknown; items?: unknown; raw_text?: unknown };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON payload' }, 400);
  }

  const planId = Number(body.plan_id);
  if (!Number.isInteger(planId) || planId <= 0) {
    return c.json({ error: 'Valid plan_id is required' }, 400);
  }

  const plan = await c.env.DB.prepare(
    'SELECT id, title, delivery_type FROM plans WHERE id = ?'
  )
    .bind(planId)
    .first<Pick<PlanRow, 'id' | 'title' | 'delivery_type'>>();

  if (!plan) {
    return c.json({ error: 'Plan not found' }, 404);
  }

  if (plan.delivery_type !== 'auto_stock') {
    return c.json(
      { error: 'Inventory items can only be added to plans with delivery_type = auto_stock' },
      400
    );
  }

  let entries: string[] = [];
  if (Array.isArray(body.items)) {
    entries = body.items
      .filter((x): x is string => typeof x === 'string')
      .map((s) => s.trim())
      .filter(Boolean);
  } else if (typeof body.raw_text === 'string') {
    entries = body.raw_text
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
  }

  if (entries.length === 0) {
    return c.json({ error: 'No valid inventory items provided' }, 400);
  }

  if (entries.length > 500) {
    return c.json({ error: 'Maximum 500 items per bulk upload' }, 400);
  }

  const admin = c.get('admin');
  const chunkSize = 50;
  for (let i = 0; i < entries.length; i += chunkSize) {
    const chunk = entries.slice(i, i + chunkSize);
    const statements = chunk.map((content) =>
      c.env.DB.prepare(
        "INSERT INTO inventory (plan_id, content, status, added_by) VALUES (?, ?, 'available', ?)"
      ).bind(planId, content, admin.username)
    );
    await c.env.DB.batch(statements);
  }

  await logAudit(c.env.DB, admin.username, 'BULK_ADD_INVENTORY', {
    plan_id: planId,
    plan_title: plan.title,
    added_count: entries.length,
  });

  return c.json(
    {
      ok: true,
      plan_id: planId,
      added_count: entries.length,
    },
    201
  );
});

inventoryRoutes.delete('/inventory/:id', async (c) => {
  const itemId = Number(c.req.param('id'));
  if (!Number.isInteger(itemId) || itemId <= 0) {
    return c.json({ error: 'Invalid inventory item id' }, 400);
  }

  const existing = await c.env.DB.prepare(
    'SELECT id, plan_id, status FROM inventory WHERE id = ?'
  )
    .bind(itemId)
    .first<Pick<InventoryRow, 'id' | 'plan_id' | 'status'>>();

  if (!existing) {
    return c.json({ error: 'Inventory item not found' }, 404);
  }

  if (existing.status === 'sold') {
    return c.json({ error: 'Cannot delete a sold inventory item' }, 409);
  }

  const res = await c.env.DB.prepare(
    "DELETE FROM inventory WHERE id = ? AND status = 'available'"
  )
    .bind(itemId)
    .run();

  if ((res.meta.changes ?? 0) === 0) {
    return c.json({ error: 'Inventory item could not be deleted' }, 409);
  }

  const admin = c.get('admin');
  await logAudit(c.env.DB, admin.username, 'DELETE_INVENTORY_ITEM', {
    inventory_id: itemId,
    plan_id: existing.plan_id,
  });

  return c.json({ ok: true, deleted_id: itemId });
});

inventoryRoutes.put('/inventory/:id', async (c) => {
  const itemId = Number(c.req.param('id'));
  if (!Number.isInteger(itemId) || itemId <= 0) {
    return c.json({ error: 'Invalid inventory item id' }, 400);
  }

  let body: { content?: unknown };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON payload' }, 400);
  }

  const content = typeof body.content === 'string' ? body.content.trim() : '';
  if (!content) {
    return c.json({ error: 'محتوای آیتم نمی‌تواند خالی باشد' }, 400);
  }

  const existing = await c.env.DB.prepare(
    'SELECT id, plan_id, status FROM inventory WHERE id = ?'
  )
    .bind(itemId)
    .first<Pick<InventoryRow, 'id' | 'plan_id' | 'status'>>();

  if (!existing) {
    return c.json({ error: 'آیتم انبار یافت نشد' }, 404);
  }

  if (existing.status === 'sold') {
    return c.json({ error: 'آیتم فروخته‌شده قابل ویرایش نیست' }, 409);
  }

  const updated = await c.env.DB.prepare(
    "UPDATE inventory SET content = ? WHERE id = ? AND status = 'available' RETURNING id, plan_id, content, status, order_id, added_by, created_at"
  )
    .bind(content, itemId)
    .first<InventoryRow>();

  const admin = c.get('admin');
  await logAudit(c.env.DB, admin.username, 'UPDATE_INVENTORY_ITEM', {
    inventory_id: itemId,
    plan_id: existing.plan_id,
  });

  return c.json({ ok: true, item: updated });
});

inventoryRoutes.post('/inventory/bulk-delete', async (c) => {
  let body: { ids?: unknown };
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

  const res = await c.env.DB.batch(
    ids.map((id) =>
      c.env.DB.prepare("DELETE FROM inventory WHERE id = ? AND status = 'available'").bind(id)
    )
  );
  const deletedCount = res.reduce((sum, r) => sum + (r.meta.changes ?? 0), 0);

  const admin = c.get('admin');
  await logAudit(c.env.DB, admin.username, 'BULK_DELETE_INVENTORY', {
    requested_count: ids.length,
    deleted_count: deletedCount,
  });

  return c.json({ ok: true, deleted_count: deletedCount });
});
