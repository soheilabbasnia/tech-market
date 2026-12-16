import { Hono } from 'hono';
import { logAudit } from '../lib/audit';
import {
  hashPasswordPbkdf2,
  resolveJwtSecret,
  signJwt,
  verifyPassword,
} from '../lib/crypto';
import type { AdminRow, AppContext } from '../types';

export const accountRoutes = new Hono<AppContext>();

const JWT_TTL_SECONDS = 86400;

accountRoutes.post('/account', async (c) => {
  let body: {
    current_password?: unknown;
    username?: unknown;
    new_password?: unknown;
  };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON payload' }, 400);
  }

  const currentPassword =
    typeof body.current_password === 'string' ? body.current_password : '';
  const requestedUsername =
    typeof body.username === 'string' ? body.username.trim() : '';
  const newPassword =
    typeof body.new_password === 'string' ? body.new_password : '';

  if (!currentPassword) {
    return c.json({ error: 'رمز عبور فعلی الزامی است' }, 400);
  }

  if (!requestedUsername && !newPassword) {
    return c.json({ error: 'نام کاربری جدید یا رمز عبور جدید را وارد کنید' }, 400);
  }

  const adminPayload = c.get('admin');
  const adminRow = await c.env.DB.prepare(
    'SELECT id, username, password_hash FROM admins WHERE id = ?'
  )
    .bind(adminPayload.sub)
    .first<Pick<AdminRow, 'id' | 'username' | 'password_hash'>>();

  if (!adminRow) {
    return c.json({ error: 'Admin account not found' }, 404);
  }

  const passwordMatches = await verifyPassword(currentPassword, adminRow.password_hash);
  if (!passwordMatches) {
    return c.json({ error: 'رمز عبور فعلی نادرست است' }, 401);
  }

  let nextUsername = adminRow.username;
  if (requestedUsername) {
    if (requestedUsername.length < 3 || requestedUsername.length > 32) {
      return c.json({ error: 'نام کاربری باید بین ۳ تا ۳۲ کاراکتر باشد' }, 400);
    }
    const existing = await c.env.DB.prepare(
      'SELECT id FROM admins WHERE username = ? AND id != ?'
    )
      .bind(requestedUsername, adminRow.id)
      .first<{ id: number }>();
    if (existing) {
      return c.json({ error: 'این نام کاربری قبلاً انتخاب شده است' }, 409);
    }
    nextUsername = requestedUsername;
  }

  let nextHash = adminRow.password_hash;
  if (newPassword) {
    if (newPassword.length < 8) {
      return c.json({ error: 'رمز عبور جدید باید حداقل ۸ کاراکتر باشد' }, 400);
    }
    nextHash = await hashPasswordPbkdf2(newPassword, 100_000);
  }

  await c.env.DB.prepare('UPDATE admins SET username = ?, password_hash = ? WHERE id = ?')
    .bind(nextUsername, nextHash, adminRow.id)
    .run();

  await logAudit(c.env.DB, nextUsername, 'UPDATE_ADMIN_ACCOUNT', {
    previous_username: adminRow.username,
    username_changed: nextUsername !== adminRow.username,
    password_changed: Boolean(newPassword),
  });

  const jwtSecret = await resolveJwtSecret(c.env);
  if (!jwtSecret) {
    return c.json({ error: 'Server misconfiguration: JWT_SECRET not set' }, 500);
  }

  const freshToken = await signJwt(
    { sub: adminRow.id, username: nextUsername },
    jwtSecret,
    JWT_TTL_SECONDS
  );

  return c.json({
    ok: true,
    token: freshToken,
    token_type: 'Bearer',
    expires_in: JWT_TTL_SECONDS,
    admin: {
      id: adminRow.id,
      username: nextUsername,
    },
  });
});
