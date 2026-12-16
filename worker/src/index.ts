import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { authMiddleware } from './middleware/auth';
import { accountRoutes } from './routes/account';
import { auditLogsRoutes } from './routes/auditLogs';
import { authRoutes } from './routes/auth';
import { botSettingsRoutes } from './routes/botSettings';
import { categoriesRoutes } from './routes/categories';
import { inventoryRoutes } from './routes/inventory';
import { ordersRoutes } from './routes/orders';
import { plansRoutes } from './routes/plans';
import { serviceTypesRoutes } from './routes/serviceTypes';
import { setupRoutes } from './routes/setup';
import { webhookRoutes } from './routes/webhook';
import type { AppContext } from './types';

const app = new Hono<AppContext>();

// Security headers
app.use('*', async (c, next) => {
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('X-Frame-Options', 'DENY');
  c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
  await next();
});

// CORS & no-store cache control for API routes
app.use('/api/*', async (c, next) => {
  const configured = c.env.ALLOWED_ORIGINS
    ? c.env.ALLOWED_ORIGINS.split(',').map((o) => o.trim()).filter(Boolean)
    : [];

  const originOption =
    configured.length > 0
      ? configured
      : c.env.ENVIRONMENT === 'development'
        ? '*'
        : [];

  const corsMiddleware = cors({
    origin: originOption,
    allowMethods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowHeaders: ['Content-Type', 'Authorization', 'X-Setup-Secret'],
    maxAge: 86400,
  });

  if (c.req.method !== 'OPTIONS') {
    c.header('Cache-Control', 'no-store');
  }
  return corsMiddleware(c, next);
});

// Health check
app.get('/health', (c) => {
  return c.json({
    status: 'ok',
    service: 'techmarket-worker',
    version: '0.6.0-beta',
  });
});

// Public / Setup / Auth routes
app.route('/api/setup', setupRoutes);
app.route('/api/auth', authRoutes);

// Protected Admin routes
app.use('/api/admin/*', authMiddleware);
app.route('/api/admin', botSettingsRoutes);
app.route('/api/admin', accountRoutes);
app.route('/api/admin', categoriesRoutes);
app.route('/api/admin', serviceTypesRoutes);
app.route('/api/admin', plansRoutes);
app.route('/api/admin', ordersRoutes);
app.route('/api/admin', inventoryRoutes);
app.route('/api/admin', auditLogsRoutes);

// Telegram Webhook
app.route('/webhook', webhookRoutes);

app.notFound((c) => c.json({ error: 'Not Found' }, 404));

app.onError((err, c) => {
  console.error('Unhandled worker error:', err instanceof Error ? err.message : 'Unknown error');
  return c.json({ error: 'Internal Server Error' }, 500);
});

export default app;
