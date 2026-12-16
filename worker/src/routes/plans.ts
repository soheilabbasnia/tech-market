import { Hono } from 'hono';
import { logAudit } from '../lib/audit';
import type { AppContext, PlanRow } from '../types';

export const plansRoutes = new Hono<AppContext>();

interface PlanAdminView extends PlanRow {
  category_title: string;
  service_type_title: string | null;
  available_stock: number;
}

plansRoutes.get('/plans', async (c) => {
  const categoryIdParam = c.req.query('category_id');
  const serviceTypeIdParam = c.req.query('service_type_id');
  const bindings: number[] = [];
  const conditions: string[] = [];

  if (categoryIdParam !== undefined && categoryIdParam !== '') {
    const categoryId = Number(categoryIdParam);
    if (!Number.isInteger(categoryId) || categoryId <= 0) {
      return c.json({ error: 'Invalid category_id filter' }, 400);
    }
    conditions.push('p.category_id = ?');
    bindings.push(categoryId);
  }

  if (serviceTypeIdParam !== undefined && serviceTypeIdParam !== '') {
    const serviceTypeId = Number(serviceTypeIdParam);
    if (!Number.isInteger(serviceTypeId) || serviceTypeId <= 0) {
      return c.json({ error: 'Invalid service_type_id filter' }, 400);
    }
    conditions.push('p.service_type_id = ?');
    bindings.push(serviceTypeId);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  const { results } = await c.env.DB.prepare(
    `SELECT p.id, p.category_id, p.service_type_id, p.title, p.description, p.price_toman, p.delivery_type,
            p.gift_plan_id, p.stock_limit, p.is_active, p.sort_order,
            c.title AS category_title,
            st.title AS service_type_title,
            (SELECT COUNT(*) FROM inventory i WHERE i.plan_id = p.id AND i.status = 'available') AS available_stock
     FROM plans p
     JOIN categories c ON c.id = p.category_id
     LEFT JOIN service_types st ON st.id = p.service_type_id
     ${whereClause}
     ORDER BY p.sort_order ASC, p.id ASC`
  )
    .bind(...bindings)
    .all<PlanAdminView>();

  return c.json({ plans: results ?? [] });
});

plansRoutes.post('/plans', async (c) => {
  let body: Record<string, unknown>;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON payload' }, 400);
  }

  const serviceTypeId = Number(body.service_type_id);
  if (!Number.isInteger(serviceTypeId) || serviceTypeId <= 0) {
    return c.json({ error: 'Valid service_type_id is required' }, 400);
  }

  const serviceType = await c.env.DB.prepare(
    'SELECT id, category_id FROM service_types WHERE id = ?'
  )
    .bind(serviceTypeId)
    .first<{ id: number; category_id: number }>();
  if (!serviceType) {
    return c.json({ error: 'Service type not found' }, 404);
  }

  const categoryId = serviceType.category_id;

  const title = typeof body.title === 'string' ? body.title.trim() : '';
  if (!title) {
    return c.json({ error: 'Plan title is required' }, 400);
  }

  const description = typeof body.description === 'string' ? body.description.trim() : '';
  const priceToman = Number(body.price_toman);
  if (!Number.isInteger(priceToman) || priceToman < 0) {
    return c.json({ error: 'price_toman must be a non-negative integer' }, 400);
  }

  const deliveryType = body.delivery_type;
  if (deliveryType !== 'manual' && deliveryType !== 'auto_stock') {
    return c.json({ error: "delivery_type must be 'manual' or 'auto_stock'" }, 400);
  }

  let giftPlanId: number | null = null;
  if (body.gift_plan_id !== undefined && body.gift_plan_id !== null && body.gift_plan_id !== '') {
    const parsedGift = Number(body.gift_plan_id);
    if (!Number.isInteger(parsedGift) || parsedGift <= 0) {
      return c.json({ error: 'Invalid gift_plan_id' }, 400);
    }
    const giftPlan = await c.env.DB.prepare('SELECT id FROM plans WHERE id = ?')
      .bind(parsedGift)
      .first<{ id: number }>();
    if (!giftPlan) {
      return c.json({ error: 'Referenced gift_plan_id not found' }, 404);
    }
    giftPlanId = parsedGift;
  }

  const stockLimit =
    body.stock_limit !== undefined && Number.isInteger(Number(body.stock_limit))
      ? Number(body.stock_limit)
      : -1;
  const isActive = body.is_active === 0 || body.is_active === false ? 0 : 1;
  const sortOrder =
    body.sort_order !== undefined && Number.isInteger(Number(body.sort_order))
      ? Number(body.sort_order)
      : 0;

  const created = await c.env.DB.prepare(
    `INSERT INTO plans (
       category_id, service_type_id, title, description, price_toman, delivery_type,
       gift_plan_id, stock_limit, is_active, sort_order
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     RETURNING id, category_id, service_type_id, title, description, price_toman, delivery_type, gift_plan_id, stock_limit, is_active, sort_order`
  )
    .bind(
      categoryId,
      serviceTypeId,
      title,
      description,
      priceToman,
      deliveryType,
      giftPlanId,
      stockLimit,
      isActive,
      sortOrder
    )
    .first<PlanRow>();

  const admin = c.get('admin');
  await logAudit(c.env.DB, admin.username, 'CREATE_PLAN', {
    plan_id: created?.id ?? null,
    title,
    delivery_type: deliveryType,
    price_toman: priceToman,
  });

  return c.json({ ok: true, plan: created }, 201);
});

plansRoutes.put('/plans/:id', async (c) => {
  const planId = Number(c.req.param('id'));
  if (!Number.isInteger(planId) || planId <= 0) {
    return c.json({ error: 'Invalid plan id' }, 400);
  }

  const existing = await c.env.DB.prepare(
    'SELECT id, category_id, service_type_id, title, description, price_toman, delivery_type, gift_plan_id, stock_limit, is_active, sort_order FROM plans WHERE id = ?'
  )
    .bind(planId)
    .first<PlanRow>();

  if (!existing) {
    return c.json({ error: 'Plan not found' }, 404);
  }

  let body: Record<string, unknown>;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON payload' }, 400);
  }

  let nextCategoryId = existing.category_id;
  let nextServiceTypeId = existing.service_type_id;

  if ('service_type_id' in body && body.service_type_id !== null && body.service_type_id !== '') {
    const parsedType = Number(body.service_type_id);
    if (!Number.isInteger(parsedType) || parsedType <= 0) {
      return c.json({ error: 'Invalid service_type_id' }, 400);
    }
    const st = await c.env.DB.prepare('SELECT id, category_id FROM service_types WHERE id = ?')
      .bind(parsedType)
      .first<{ id: number; category_id: number }>();
    if (!st) {
      return c.json({ error: 'Service type not found' }, 404);
    }
    nextServiceTypeId = st.id;
    nextCategoryId = st.category_id;
  } else if ('category_id' in body) {
    const parsedCat = Number(body.category_id);
    if (!Number.isInteger(parsedCat) || parsedCat <= 0) {
      return c.json({ error: 'Invalid category_id' }, 400);
    }
    const cat = await c.env.DB.prepare('SELECT id FROM categories WHERE id = ?')
      .bind(parsedCat)
      .first<{ id: number }>();
    if (!cat) {
      return c.json({ error: 'Category not found' }, 404);
    }
    nextCategoryId = parsedCat;
  }

  const nextTitle = typeof body.title === 'string' ? body.title.trim() : existing.title;
  if (!nextTitle) {
    return c.json({ error: 'Plan title cannot be empty' }, 400);
  }

  const nextDescription =
    typeof body.description === 'string' ? body.description.trim() : (existing.description ?? '');

  let nextPrice = existing.price_toman;
  if ('price_toman' in body) {
    const parsedPrice = Number(body.price_toman);
    if (!Number.isInteger(parsedPrice) || parsedPrice < 0) {
      return c.json({ error: 'price_toman must be a non-negative integer' }, 400);
    }
    nextPrice = parsedPrice;
  }

  let nextDeliveryType = existing.delivery_type;
  if ('delivery_type' in body) {
    if (body.delivery_type !== 'manual' && body.delivery_type !== 'auto_stock') {
      return c.json({ error: "delivery_type must be 'manual' or 'auto_stock'" }, 400);
    }
    nextDeliveryType = body.delivery_type;
  }

  let nextGiftPlanId = existing.gift_plan_id;
  if ('gift_plan_id' in body) {
    if (body.gift_plan_id === null || body.gift_plan_id === '') {
      nextGiftPlanId = null;
    } else {
      const parsedGift = Number(body.gift_plan_id);
      if (!Number.isInteger(parsedGift) || parsedGift <= 0 || parsedGift === planId) {
        return c.json({ error: 'Invalid gift_plan_id' }, 400);
      }
      const giftPlan = await c.env.DB.prepare('SELECT id FROM plans WHERE id = ?')
        .bind(parsedGift)
        .first<{ id: number }>();
      if (!giftPlan) {
        return c.json({ error: 'Referenced gift_plan_id not found' }, 404);
      }
      nextGiftPlanId = parsedGift;
    }
  }

  const nextStockLimit =
    'stock_limit' in body && Number.isInteger(Number(body.stock_limit))
      ? Number(body.stock_limit)
      : existing.stock_limit;
  const nextIsActive =
    'is_active' in body
      ? body.is_active === 0 || body.is_active === false
        ? 0
        : 1
      : existing.is_active;
  const nextSortOrder =
    'sort_order' in body && Number.isInteger(Number(body.sort_order))
      ? Number(body.sort_order)
      : existing.sort_order;

  const updated = await c.env.DB.prepare(
    `UPDATE plans
     SET category_id = ?, service_type_id = ?, title = ?, description = ?, price_toman = ?,
         delivery_type = ?, gift_plan_id = ?, stock_limit = ?, is_active = ?, sort_order = ?
     WHERE id = ?
     RETURNING id, category_id, service_type_id, title, description, price_toman, delivery_type, gift_plan_id, stock_limit, is_active, sort_order`
  )
    .bind(
      nextCategoryId,
      nextServiceTypeId,
      nextTitle,
      nextDescription,
      nextPrice,
      nextDeliveryType,
      nextGiftPlanId,
      nextStockLimit,
      nextIsActive,
      nextSortOrder,
      planId
    )
    .first<PlanRow>();

  const admin = c.get('admin');
  await logAudit(c.env.DB, admin.username, 'UPDATE_PLAN', {
    plan_id: planId,
    title: nextTitle,
    is_active: nextIsActive,
  });

  return c.json({ ok: true, plan: updated });
});

plansRoutes.delete('/plans/:id', async (c) => {
  const planId = Number(c.req.param('id'));
  if (!Number.isInteger(planId) || planId <= 0) {
    return c.json({ error: 'Invalid plan id' }, 400);
  }

  const existing = await c.env.DB.prepare('SELECT id, title FROM plans WHERE id = ?')
    .bind(planId)
    .first<{ id: number; title: string }>();

  if (!existing) {
    return c.json({ error: 'پلن یافت نشد' }, 404);
  }

  const orderCount = await c.env.DB.prepare(
    'SELECT COUNT(*) AS count FROM orders WHERE plan_id = ?'
  )
    .bind(planId)
    .first<{ count: number }>();

  if ((orderCount?.count ?? 0) > 0) {
    return c.json(
      { error: 'این پلن دارای سفارش ثبت‌شده است و قابل حذف نیست؛ می‌توانید آن را غیرفعال کنید' },
      409
    );
  }

  await c.env.DB.batch([
    c.env.DB.prepare('UPDATE plans SET gift_plan_id = NULL WHERE gift_plan_id = ?').bind(planId),
    c.env.DB.prepare('DELETE FROM plans WHERE id = ?').bind(planId),
  ]);

  const admin = c.get('admin');
  await logAudit(c.env.DB, admin.username, 'DELETE_PLAN', {
    plan_id: planId,
    title: existing.title,
  });

  return c.json({ ok: true, deleted_id: planId });
});

plansRoutes.post('/plans/bulk', async (c) => {
  let body: { ids?: unknown; action?: unknown };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON payload' }, 400);
  }

  const ids = Array.isArray(body.ids)
    ? [...new Set(body.ids.map(Number).filter((n) => Number.isInteger(n) && n > 0))]
    : [];
  const action = body.action;

  if (ids.length === 0 || ids.length > 100) {
    return c.json({ error: 'بین ۱ تا ۱۰۰ شناسه معتبر انتخاب کنید' }, 400);
  }
  if (action !== 'activate' && action !== 'deactivate' && action !== 'delete') {
    return c.json({ error: 'عملیات نامعتبر است' }, 400);
  }

  let affected = 0;
  let skipped = 0;

  if (action === 'activate' || action === 'deactivate') {
    const val = action === 'activate' ? 1 : 0;
    const res = await c.env.DB.batch(
      ids.map((id) => c.env.DB.prepare('UPDATE plans SET is_active = ? WHERE id = ?').bind(val, id))
    );
    affected = res.reduce((sum, r) => sum + (r.meta.changes ?? 0), 0);
  } else {
    for (const id of ids) {
      const orderCount = await c.env.DB.prepare(
        'SELECT COUNT(*) AS count FROM orders WHERE plan_id = ?'
      )
        .bind(id)
        .first<{ count: number }>();
      if ((orderCount?.count ?? 0) > 0) {
        skipped++;
        continue;
      }
      await c.env.DB.batch([
        c.env.DB.prepare('UPDATE plans SET gift_plan_id = NULL WHERE gift_plan_id = ?').bind(id),
        c.env.DB.prepare('DELETE FROM plans WHERE id = ?').bind(id),
      ]);
      affected++;
    }
  }

  const admin = c.get('admin');
  await logAudit(c.env.DB, admin.username, 'BULK_PLANS_ACTION', {
    action,
    requested_count: ids.length,
    affected_count: affected,
    skipped_count: skipped,
  });

  return c.json({ ok: true, affected_count: affected, skipped_count: skipped });
});
