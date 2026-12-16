import { createMiddleware } from 'hono/factory';
import { resolveJwtSecret, verifyJwt } from '../lib/crypto';
import type { AppContext } from '../types';

export const authMiddleware = createMiddleware<AppContext>(async (c, next) => {
  const authHeader = c.req.header('Authorization');
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return c.json({ error: 'Unauthorized: Missing bearer token' }, 401);
  }

  const token = authHeader.slice(7).trim();
  if (!token) {
    return c.json({ error: 'Unauthorized: Empty token' }, 401);
  }

  const jwtSecret = await resolveJwtSecret(c.env);
  if (!jwtSecret) {
    return c.json({ error: 'Server misconfiguration: JWT_SECRET not set' }, 500);
  }

  const payload = await verifyJwt(token, jwtSecret);
  if (!payload) {
    return c.json({ error: 'Unauthorized: Invalid or expired token' }, 401);
  }

  c.set('admin', payload);
  await next();
});
