import { Hono } from 'hono';
import { logAudit } from '../lib/audit';
import type { AppContext, CategoryRow } from '../types';

export const categoriesRoutes = new Hono<AppContext>();

categoriesRoutes.get('/categories', async (c) => {
  const { results } = await c.env.DB.prepare(
    'SELECT id, title, emoji, sort_order, is_active FROM categories ORDER BY sort_order ASC, id ASC'
  ).all<CategoryRow>();

  return c.json({ categories: results ?? [] });
});

categoriesRoutes.post('/categories', async (c) => {
  let body: { title?: unknown; emoji?: unknown; sort_order?: unknown; is_active?: unknown };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON payload' }, 400);
  }

  const title = typeof body.title === 'string' ? body.title.trim() : '';
  if (!title) {
    return c.json({ error: 'Category title is required' }, 400);
  }

  const emoji = typeof body.emoji === 'string' && body.emoji.trim() ? body.emoji.trim() : '📦';
  const sortOrder = Number.isInteger(Number(body.sort_order)) ? Number(body.sort_order) : 0;
  const isActive = body.is_active === 0 || body.is_active === false ? 0 : 1;

  const created = await c.env.DB.prepare(
    'INSERT INTO categories (title, emoji, sort_order, is_active) VALUES (?, ?, ?, ?) RETURNING id, title, emoji, sort_order, is_active'
  )
    .bind(title, emoji, sortOrder, isActive)
    .first<CategoryRow>();

  const admin = c.get('admin');
  await logAudit(c.env.DB, admin.username, 'CREATE_CATEGORY', {
    category_id: created?.id ?? null,
    title,
  });

  return c.json({ ok: true, category: created }, 201);
});

categoriesRoutes.put('/categories/:id', async (c) => {
  const categoryId = Number(c.req.param('id'));
  if (!Number.isInteger(categoryId) || categoryId <= 0) {
    return c.json({ error: 'Invalid category id' }, 400);
  }

  const existing = await c.env.DB.prepare(
    'SELECT id, title, emoji, sort_order, is_active FROM categories WHERE id = ?'
  )
    .bind(categoryId)
    .first<CategoryRow>();

  if (!existing) {
    return c.json({ error: 'Category not found' }, 404);
  }

  let body: { title?: unknown; emoji?: unknown; sort_order?: unknown; is_active?: unknown };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON payload' }, 400);
  }

  const nextTitle =
    typeof body.title === 'string' ? body.title.trim() : existing.title;
  if (!nextTitle) {
    return c.json({ error: 'Category title cannot be empty' }, 400);
  }

  const nextEmoji =
    typeof body.emoji === 'string' ? (body.emoji.trim() || '📦') : existing.emoji;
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
    'UPDATE categories SET title = ?, emoji = ?, sort_order = ?, is_active = ? WHERE id = ? RETURNING id, title, emoji, sort_order, is_active'
  )
    .bind(nextTitle, nextEmoji, nextSortOrder, nextIsActive, categoryId)
    .first<CategoryRow>();

  const admin = c.get('admin');
  await logAudit(c.env.DB, admin.username, 'UPDATE_CATEGORY', {
    category_id: categoryId,
    title: nextTitle,
    is_active: nextIsActive,
  });

  return c.json({ ok: true, category: updated });
});

categoriesRoutes.delete('/categories/:id', async (c) => {
  const categoryId = Number(c.req.param('id'));
  if (!Number.isInteger(categoryId) || categoryId <= 0) {
    return c.json({ error: 'Invalid category id' }, 400);
  }

  const existing = await c.env.DB.prepare('SELECT id, title FROM categories WHERE id = ?')
    .bind(categoryId)
    .first<{ id: number; title: string }>();

  if (!existing) {
    return c.json({ error: 'دسته‌بندی یافت نشد' }, 404);
  }

  const [stCount, planCount] = await Promise.all([
    c.env.DB.prepare('SELECT COUNT(*) AS count FROM service_types WHERE category_id = ?')
      .bind(categoryId)
      .first<{ count: number }>(),
    c.env.DB.prepare('SELECT COUNT(*) AS count FROM plans WHERE category_id = ?')
      .bind(categoryId)
      .first<{ count: number }>(),
  ]);

  if ((stCount?.count ?? 0) > 0 || (planCount?.count ?? 0) > 0) {
    return c.json(
      { error: 'ابتدا انواع سرویس و پلن‌های زیرمجموعه این دسته‌بندی را حذف کنید' },
      409
    );
  }

  await c.env.DB.prepare('DELETE FROM categories WHERE id = ?').bind(categoryId).run();

  const admin = c.get('admin');
  await logAudit(c.env.DB, admin.username, 'DELETE_CATEGORY', {
    category_id: categoryId,
    title: existing.title,
  });

  return c.json({ ok: true, deleted_id: categoryId });
});

categoriesRoutes.post('/categories/bulk', async (c) => {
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
        c.env.DB.prepare('UPDATE categories SET is_active = ? WHERE id = ?').bind(val, id)
      )
    );
    affected = res.reduce((sum, r) => sum + (r.meta.changes ?? 0), 0);
  } else {
    for (const id of ids) {
      const [stCount, planCount] = await Promise.all([
        c.env.DB.prepare('SELECT COUNT(*) AS count FROM service_types WHERE category_id = ?')
          .bind(id)
          .first<{ count: number }>(),
        c.env.DB.prepare('SELECT COUNT(*) AS count FROM plans WHERE category_id = ?')
          .bind(id)
          .first<{ count: number }>(),
      ]);
      if ((stCount?.count ?? 0) > 0 || (planCount?.count ?? 0) > 0) {
        skipped++;
        continue;
      }
      const delRes = await c.env.DB.prepare('DELETE FROM categories WHERE id = ?').bind(id).run();
      if ((delRes.meta.changes ?? 0) > 0) affected++;
    }
  }

  const admin = c.get('admin');
  await logAudit(c.env.DB, admin.username, 'BULK_CATEGORIES_ACTION', {
    action,
    requested_count: ids.length,
    affected_count: affected,
    skipped_count: skipped,
  });

  return c.json({ ok: true, affected_count: affected, skipped_count: skipped });
});
