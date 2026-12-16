import { Hono } from 'hono';
import { handleTelegramUpdate } from '../bot/router';
import { constantTimeEqualString } from '../lib/crypto';
import type { TelegramUpdate } from '../lib/telegram';
import type { AppContext } from '../types';

export const webhookRoutes = new Hono<AppContext>();

webhookRoutes.post('/telegram', async (c) => {
  const headerSecret = c.req.header('X-Telegram-Bot-Api-Secret-Token') ?? '';
  if (!headerSecret) {
    return c.json({ error: 'Unauthorized: Missing secret token' }, 401);
  }

  const row = await c.env.DB.prepare('SELECT webhook_secret FROM bot_settings WHERE id = 1').first<{
    webhook_secret: string | null;
  }>();

  if (!row?.webhook_secret || !constantTimeEqualString(headerSecret, row.webhook_secret)) {
    return c.json({ error: 'Unauthorized: Invalid secret token' }, 401);
  }

  let update: TelegramUpdate;
  try {
    update = (await c.req.json()) as TelegramUpdate;
  } catch {
    return c.json({ error: 'Bad Request: Invalid JSON update' }, 400);
  }

  try {
    await handleTelegramUpdate(c.env, update);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Telegram update processing failed';
    console.error('Telegram webhook error:', message);
    if (message.includes('Bot token is not configured')) {
      return c.json({ error: message }, 503);
    }
    return c.json({ error: 'Failed to process Telegram update' }, 500);
  }

  return c.json({ ok: true }, 200);
});
