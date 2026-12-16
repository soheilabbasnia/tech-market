import { Hono } from 'hono';
import { logAudit } from '../lib/audit';
import type { AppContext, ServiceTypeRow } from '../types';

export const serviceTypesRoutes = new Hono<AppContext>();

interface ServiceTypeAdminView extends ServiceTypeRow {
  category_title: string;
}

serviceTypesRoutes.get('/service-types', async (c) => {
  const categoryIdParam = c.req.query('category_id');
  const bindings: number[] = [];
  let whereClause = '';

  if (categoryIdParam !== undefined && categoryIdParam !== '') {
    const categoryId = Number(categoryIdParam);
    if (!Number.isInteger(categoryId) || categoryId <= 0) {
      return c.json({ error: 'Invalid category_id filter' }, 400);
    }
    whereClause = 'WHERE st.category_id = ?';
    bindings.push(categoryId);
  }

  const { results } = await c.env.DB.prepare(
    `SELECT st.id, st.category_id, st.title, st.emoji, st.sort_order, st.is_active,
            c.title AS category_title
     FROM service_types st
     JOIN categories c ON c.id = st.category_id
     ${whereClause}
     ORDER BY st.sort_order ASC, st.id ASC`
  )
    .bind(...bindings)
    .all<ServiceTypeAdminView>();

  return c.json({ service_types: results ?? [] });
});

serviceTypesRoutes.post('/service-types', async (c) => {
  let body: {
    category_id?: unknown;
    title?: unknown;
    emoji?: unknown;
    sort_order?: unknown;
    is_active?: unknown;
  };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON payload' }, 400);
  }

  const categoryId = Number(body.category_id);
  if (!Number.isInteger(categoryId) || categoryId <= 0) {
    return c.json({ error: 'Valid category_id is required' }, 400);
  }

  const cat = await c.env.DB.prepare('SELECT id FROM categories WHERE id = ?')
    .bind(categoryId)
    .first<{ id: number }>();
  if (!cat) {
    return c.json({ error: 'Category not found' }, 404);
  }

  const title = typeof body.title === 'string' ? body.title.trim() : '';
  if (!title) {
    return c.json({ error: 'Service type title is required' }, 400);
  }

  const emoji = typeof body.emoji === 'string' && body.emoji.trim() ? body.emoji.trim() : '🔹';
  const sortOrder = Number.isInteger(Number(body.sort_order)) ? Number(body.sort_order) : 0;
  const isActive = body.is_active === 0 || body.is_active === false ? 0 : 1;

  const created = await c.env.DB.prepare(
    'INSERT INTO service_types (category_id, title, emoji, sort_order, is_active) VALUES (?, ?, ?, ?, ?) RETURNING id, category_id, title, emoji, sort_order, is_active'
  )
    .bind(categoryId, title, emoji, sortOrder, isActive)
    .first<ServiceTypeRow>();

  const admin = c.get('admin');
  await logAudit(c.env.DB, admin.username, 'CREATE_SERVICE_TYPE', {
    service_type_id: created?.id ?? null,
    category_id: categoryId,
    title,
  });

  return c.json({ ok: true, service_type: created }, 201);
});

serviceTypesRoutes.put('/service-types/:id', async (c) => {
  const serviceTypeId = Number(c.req.param('id'));
  if (!Number.isInteger(serviceTypeId) || serviceTypeId <= 0) {
    return c.json({ error: 'Invalid service type id' }, 400);
  }

  const existing = await c.env.DB.prepare(
    'SELECT id, category_id, title, emoji, sort_order, is_active FROM service_types WHERE id = ?'
  )
    .bind(serviceTypeId)
    .first<ServiceTypeRow>();

  if (!existing) {
    return c.json({ error: 'Service type not found' }, 404);
  }

  let body: {
    category_id?: unknown;
    title?: unknown;
    emoji?: unknown;
    sort_order?: unknown;
    is_active?: unknown;
  };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON payload' }, 400);
  }

  let nextCategoryId = existing.category_id;
  if ('category_id' in body) {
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
    return c.json({ error: 'Service type title cannot be empty' }, 400);
  }

  const nextEmoji =
    typeof body.emoji === 'string' ? body.emoji.trim() || '🔹' : existing.emoji;
  const nextSortOrder =
    'sort_order' in body && Number.isInteger(Number(body.sort_order))
      ? Number(body.sort_order)
      : existing.sort_order;
  const nextIsActive =
    'is_active' in body
      ? body.is_active === 0 || body.is_active === false
        ? 0
        : 1
      : existing.is_active;

  const updated = await c.env.DB.prepare(
    'UPDATE service_types SET category_id = ?, title = ?, emoji = ?, sort_order = ?, is_active = ? WHERE id = ? RETURNING id, category_id, title, emoji, sort_order, is_active'
  )
    .bind(nextCategoryId, nextTitle, nextEmoji, nextSortOrder, nextIsActive, serviceTypeId)
    .first<ServiceTypeRow>();

  const admin = c.get('admin');
  await logAudit(c.env.DB, admin.username, 'UPDATE_SERVICE_TYPE', {
    service_type_id: serviceTypeId,
    category_id: nextCategoryId,
    title: nextTitle,
    is_active: nextIsActive,
  });

  return c.json({ ok: true, service_type: updated });
});

serviceTypesRoutes.delete('/service-types/:id', async (c) => {
  const serviceTypeId = Number(c.req.param('id'));
  if (!Number.isInteger(serviceTypeId) || serviceTypeId <= 0) {
    return c.json({ error: 'Invalid service type id' }, 400);
  }

  const existing = await c.env.DB.prepare('SELECT id, title FROM service_types WHERE id = ?')
    .bind(serviceTypeId)
    .first<{ id: number; title: string }>();

  if (!existing) {
    return c.json({ error: 'نوع سرویس یافت نشد' }, 404);
  }

  const planCount = await c.env.DB.prepare(
    'SELECT COUNT(*) AS count FROM plans WHERE service_type_id = ?'
  )
    .bind(serviceTypeId)
    .first<{ count: number }>();

  if ((planCount?.count ?? 0) > 0) {
    return c.json(
      { error: 'ابتدا پلن‌های زیرمجموعه این نوع سرویس را حذف کنید' },
      409
    );
  }

  await c.env.DB.prepare('DELETE FROM service_types WHERE id = ?').bind(serviceTypeId).run();

  const admin = c.get('admin');
  await logAudit(c.env.DB, admin.username, 'DELETE_SERVICE_TYPE', {
    service_type_id: serviceTypeId,
    title: existing.title,
  });

  return c.json({ ok: true, deleted_id: serviceTypeId });
});

serviceTypesRoutes.post('/service-types/bulk', async (c) => {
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
      ids.map((id) =>
        c.env.DB.prepare('UPDATE service_types SET is_active = ? WHERE id = ?').bind(val, id)
      )
    );
    affected = res.reduce((sum, r) => sum + (r.meta.changes ?? 0), 0);
  } else {
    for (const id of ids) {
      const planCount = await c.env.DB.prepare(
        'SELECT COUNT(*) AS count FROM plans WHERE service_type_id = ?'
      )
        .bind(id)
        .first<{ count: number }>();
      if ((planCount?.count ?? 0) > 0) {
        skipped++;
        continue;
      }
      const delRes = await c.env.DB.prepare('DELETE FROM service_types WHERE id = ?').bind(id).run();
      if ((delRes.meta.changes ?? 0) > 0) affected++;
    }
  }

  const admin = c.get('admin');
  await logAudit(c.env.DB, admin.username, 'BULK_SERVICE_TYPES_ACTION', {
    action,
    requested_count: ids.length,
    affected_count: affected,
    skipped_count: skipped,
  });

  return c.json({ ok: true, affected_count: affected, skipped_count: skipped });
});
