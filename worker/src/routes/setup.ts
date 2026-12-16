import { Hono } from 'hono';
import { logAudit } from '../lib/audit';
import {
  constantTimeEqualString,
  generateRandomPassword,
  generateRandomSecret,
  hashPasswordPbkdf2,
} from '../lib/crypto';
import type { AppContext } from '../types';

export const setupRoutes = new Hono<AppContext>();

setupRoutes.get('/status', async (c) => {
  const countRow = await c.env.DB.prepare('SELECT COUNT(*) AS count FROM admins').first<{
    count: number;
  }>();

  return c.json({
    initialized: (countRow?.count ?? 0) > 0,
  });
});

setupRoutes.post('/init', async (c) => {
  const countRow = await c.env.DB.prepare('SELECT COUNT(*) AS count FROM admins').first<{
    count: number;
  }>();

  if ((countRow?.count ?? 0) > 0) {
    return c.json({ error: 'Forbidden: Setup has already been completed' }, 403);
  }

  const password1 = generateRandomPassword(16);
  const password2 = generateRandomPassword(16);

  const [hash1, hash2] = await Promise.all([
    hashPasswordPbkdf2(password1, 100_000),
    hashPasswordPbkdf2(password2, 100_000),
  ]);

  const statements: D1PreparedStatement[] = [
    c.env.DB.prepare('INSERT INTO admins (username, password_hash) VALUES (?, ?)').bind(
      'Admin1',
      hash1
    ),
    c.env.DB.prepare('INSERT INTO admins (username, password_hash) VALUES (?, ?)').bind(
      'Admin2',
      hash2
    ),
  ];

  // Auto-generate fallback JWT_SECRET in D1 if not bound via Wrangler secrets
  if (!c.env.JWT_SECRET || !c.env.JWT_SECRET.trim()) {
    const fallbackJwtSecret = generateRandomSecret(32);
    statements.push(
      c.env.DB.prepare(
        "INSERT OR IGNORE INTO system_secrets (key, value) VALUES ('jwt_secret', ?)"
      ).bind(fallbackJwtSecret)
    );
  }

  await c.env.DB.batch(statements);

  await logAudit(c.env.DB, 'system', 'SETUP_INIT_ADMINS', {
    admins_seeded: ['Admin1', 'Admin2'],
  });

  return c.json(
    {
      ok: true,
      admins: [
        { username: 'Admin1', password: password1 },
        { username: 'Admin2', password: password2 },
      ],
    },
    201
  );
});

setupRoutes.post('/bootstrap', async (c) => {
  if (c.env.SETUP_SECRET) {
    const providedSecret = c.req.header('X-Setup-Secret') ?? '';
    if (!providedSecret || !constantTimeEqualString(providedSecret, c.env.SETUP_SECRET)) {
      return c.json({ error: 'Unauthorized: Invalid setup secret' }, 401);
    }
  }

  const countRow = await c.env.DB.prepare('SELECT COUNT(*) AS count FROM admins').first<{
    count: number;
  }>();

  if ((countRow?.count ?? 0) > 0) {
    return c.json({ error: 'Forbidden: Bootstrap has already been completed' }, 403);
  }

  const admin1User = c.env.INIT_ADMIN_1_USER?.trim();
  const admin1Hash = c.env.INIT_ADMIN_1_HASH?.trim();
  const admin2User = c.env.INIT_ADMIN_2_USER?.trim();
  const admin2Hash = c.env.INIT_ADMIN_2_HASH?.trim();

  if (!admin1User || !admin1Hash || !admin2User || !admin2Hash) {
    return c.json(
      {
        error:
          'Server misconfiguration: INIT_ADMIN_1_USER, INIT_ADMIN_1_HASH, INIT_ADMIN_2_USER, and INIT_ADMIN_2_HASH secrets must be set',
      },
      500
    );
  }

  if (admin1User === admin2User) {
    return c.json({ error: 'Bootstrap error: Admin usernames must be distinct' }, 400);
  }

  const isSupportedHash = (h: string): boolean =>
    h.startsWith('pbkdf2_sha256$') ||
    h.startsWith('sha256$') ||
    /^[0-9a-fA-F]{64}$/.test(h);

  if (!isSupportedHash(admin1Hash) || !isSupportedHash(admin2Hash)) {
    return c.json(
      {
        error:
          'Bootstrap error: Admin hashes must use pbkdf2_sha256$... or sha256$... format (never plaintext)',
      },
      400
    );
  }

  await c.env.DB.batch([
    c.env.DB.prepare('INSERT INTO admins (username, password_hash) VALUES (?, ?)').bind(
      admin1User,
      admin1Hash
    ),
    c.env.DB.prepare('INSERT INTO admins (username, password_hash) VALUES (?, ?)').bind(
      admin2User,
      admin2Hash
    ),
  ]);

  await logAudit(c.env.DB, 'system', 'BOOTSTRAP_ADMINS', {
    admins_seeded: [admin1User, admin2User],
  });

  return c.json(
    {
      ok: true,
      message: 'Initial admins seeded successfully',
      admins: [admin1User, admin2User],
    },
    201
  );
});
