import { Hono } from 'hono';
import type { AppContext } from '../types';

export const auditLogsRoutes = new Hono<AppContext>();

interface AuditLogRow {
  id: number;
  actor: string;
  action: string;
  details: string | null;
  created_at: string;
}

auditLogsRoutes.get('/audit-logs', async (c) => {
  const limitParam = Number(c.req.query('limit') ?? '50');
  const offsetParam = Number(c.req.query('offset') ?? '0');

  const limit = Number.isInteger(limitParam) ? Math.min(Math.max(limitParam, 1), 200) : 50;
  const offset = Number.isInteger(offsetParam) ? Math.max(offsetParam, 0) : 0;

  const { results } = await c.env.DB.prepare(
    'SELECT id, actor, action, details, created_at FROM audit_logs ORDER BY id DESC LIMIT ? OFFSET ?'
  )
    .bind(limit, offset)
    .all<AuditLogRow>();

  return c.json({
    logs: results ?? [],
    pagination: { limit, offset },
  });
});
