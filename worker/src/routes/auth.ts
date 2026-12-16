import { Hono } from 'hono';
import { logAudit } from '../lib/audit';
import { resolveJwtSecret, signJwt, verifyPassword } from '../lib/crypto';
import type { AdminRow, AppContext } from '../types';

export const authRoutes = new Hono<AppContext>();

const JWT_TTL_SECONDS = 86400; // 24 hours

authRoutes.post('/login', async (c) => {
  let body: { username?: unknown; password?: unknown };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON payload' }, 400);
  }

  const username = typeof body.username === 'string' ? body.username.trim() : '';
  const password = typeof body.password === 'string' ? body.password : '';

  if (!username || !password) {
    return c.json({ error: 'Username and password are required' }, 400);
  }

  const jwtSecret = await resolveJwtSecret(c.env);
  if (!jwtSecret) {
    return c.json({ error: 'Server misconfiguration: JWT_SECRET not set' }, 500);
  }

  const admin = await c.env.DB.prepare(
    'SELECT id, username, password_hash FROM admins WHERE username = ?'
  )
    .bind(username)
    .first<Pick<AdminRow, 'id' | 'username' | 'password_hash'>>();

  if (!admin) {
    return c.json({ error: 'Invalid credentials' }, 401);
  }

  const isValid = await verifyPassword(password, admin.password_hash);
  if (!isValid) {
    return c.json({ error: 'Invalid credentials' }, 401);
  }

  const token = await signJwt({ sub: admin.id, username: admin.username }, jwtSecret, JWT_TTL_SECONDS);

  await logAudit(c.env.DB, admin.username, 'LOGIN_SUCCESS');

  return c.json({
    token,
    token_type: 'Bearer',
    expires_in: JWT_TTL_SECONDS,
    admin: {
      id: admin.id,
      username: admin.username,
    },
  });
});
