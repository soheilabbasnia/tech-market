import { Hono } from 'hono';
import { logAudit } from '../lib/audit';
import { generateRandomSecret, maskBotToken } from '../lib/crypto';
import type { AppContext, BotSettingsRow } from '../types';

export const botSettingsRoutes = new Hono<AppContext>();

interface TelegramApiResponse<T> {
  ok: boolean;
  result?: T;
  description?: string;
}

interface TelegramBotInfo {
  id: number;
  is_bot: boolean;
  first_name: string;
  username: string;
}

async function ensureBotSettingsRow(db: D1Database): Promise<BotSettingsRow> {
  await db.prepare('INSERT OR IGNORE INTO bot_settings (id) VALUES (1)').run();
  const row = await db
    .prepare(
      'SELECT id, bot_token, webhook_secret, admin_group_id, admin_1_id, admin_2_id, card_number, card_owner, support_text, support_username, updated_at FROM bot_settings WHERE id = 1'
    )
    .first<BotSettingsRow>();

  if (!row) {
    throw new Error('Failed to load bot_settings row');
  }
  return row;
}

function serializeSettings(row: BotSettingsRow) {
  return {
    bot_token_masked: maskBotToken(row.bot_token),
    bot_token_configured: Boolean(row.bot_token),
    webhook_configured: Boolean(row.webhook_secret),
    admin_group_id: row.admin_group_id,
    admin_1_id: row.admin_1_id,
    admin_2_id: row.admin_2_id,
    card_number: row.card_number,
    card_owner: row.card_owner,
    support_text: row.support_text,
    support_username: row.support_username,
    updated_at: row.updated_at,
  };
}

botSettingsRoutes.get('/bot-settings', async (c) => {
  const row = await ensureBotSettingsRow(c.env.DB);
  return c.json({ settings: serializeSettings(row) });
});

botSettingsRoutes.put('/bot-settings', async (c) => {
  let body: Record<string, unknown>;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON payload' }, 400);
  }

  const current = await ensureBotSettingsRow(c.env.DB);
  const admin = c.get('admin');

  const changedFields: string[] = [];

  let nextBotToken = current.bot_token;
  if (typeof body.bot_token === 'string') {
    const trimmedToken = body.bot_token.trim();
    if (trimmedToken && !trimmedToken.includes('...')) {
      nextBotToken = trimmedToken;
      changedFields.push('bot_token');
    }
  }

  const normalizeOptionalField = (
    key:
      | 'admin_group_id'
      | 'admin_1_id'
      | 'admin_2_id'
      | 'card_number'
      | 'card_owner'
      | 'support_text'
      | 'support_username',
    currentValue: string | null
  ): string | null => {
    if (!(key in body)) {
      return currentValue;
    }
    const raw = body[key];
    if (raw === null) {
      if (currentValue !== null) changedFields.push(key);
      return null;
    }
    if (typeof raw === 'string') {
      const trimmed = raw.trim();
      const nextVal = trimmed === '' ? null : trimmed;
      if (nextVal !== currentValue) changedFields.push(key);
      return nextVal;
    }
    return currentValue;
  };

  const nextAdminGroupId = normalizeOptionalField('admin_group_id', current.admin_group_id);
  const nextAdmin1Id = normalizeOptionalField('admin_1_id', current.admin_1_id);
  const nextAdmin2Id = normalizeOptionalField('admin_2_id', current.admin_2_id);
  const nextCardNumber = normalizeOptionalField('card_number', current.card_number);
  const nextCardOwner = normalizeOptionalField('card_owner', current.card_owner);
  const nextSupportText = normalizeOptionalField('support_text', current.support_text);
  const nextSupportUsername = normalizeOptionalField('support_username', current.support_username);

  await c.env.DB.prepare(
    `UPDATE bot_settings
     SET bot_token = ?,
         admin_group_id = ?,
         admin_1_id = ?,
         admin_2_id = ?,
         card_number = ?,
         card_owner = ?,
         support_text = ?,
         support_username = ?,
         updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     WHERE id = 1`
  )
    .bind(
      nextBotToken,
      nextAdminGroupId,
      nextAdmin1Id,
      nextAdmin2Id,
      nextCardNumber,
      nextCardOwner,
      nextSupportText,
      nextSupportUsername
    )
    .run();

  await logAudit(c.env.DB, admin.username, 'UPDATE_BOT_SETTINGS', {
    updated_fields: changedFields,
  });

  const updated = await ensureBotSettingsRow(c.env.DB);
  return c.json({
    ok: true,
    settings: serializeSettings(updated),
  });
});

botSettingsRoutes.post('/bot-settings/connect-webhook', async (c) => {
  const settings = await ensureBotSettingsRow(c.env.DB);
  if (!settings.bot_token) {
    return c.json({ error: 'Bot token is not configured in bot_settings' }, 400);
  }

  let workerOrigin = new URL(c.req.url).origin;
  try {
    const body = (await c.req.json().catch(() => ({}))) as { worker_url?: unknown };
    if (typeof body.worker_url === 'string' && body.worker_url.trim()) {
      const parsed = new URL(body.worker_url.trim());
      if (parsed.protocol !== 'https:') {
        return c.json({ error: 'worker_url must use HTTPS' }, 400);
      }
      workerOrigin = parsed.origin;
    }
  } catch {
    return c.json({ error: 'Invalid worker_url' }, 400);
  }

  const webhookUrl = `${workerOrigin}/webhook/telegram`;
  const webhookSecret = generateRandomSecret(32);

  const setWebhookRes = await fetch(
    `https://api.telegram.org/bot${settings.bot_token}/setWebhook`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url: webhookUrl,
        secret_token: webhookSecret,
        allowed_updates: ['message', 'callback_query'],
      }),
    }
  );

  const setWebhookData = (await setWebhookRes.json()) as TelegramApiResponse<boolean>;
  if (!setWebhookRes.ok || !setWebhookData.ok) {
    return c.json(
      {
        error: 'Failed to set Telegram webhook',
        telegram_description: setWebhookData.description ?? 'Unknown Telegram API error',
      },
      502
    );
  }

  const getMeRes = await fetch(`https://api.telegram.org/bot${settings.bot_token}/getMe`);
  const getMeData = (await getMeRes.json()) as TelegramApiResponse<TelegramBotInfo>;

  if (!getMeRes.ok || !getMeData.ok || !getMeData.result) {
    return c.json(
      {
        error: 'Webhook set, but failed to fetch bot info via getMe',
        telegram_description: getMeData.description ?? 'Unknown Telegram API error',
      },
      502
    );
  }

  await c.env.DB.prepare(
    `UPDATE bot_settings
     SET webhook_secret = ?,
         updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     WHERE id = 1`
  )
    .bind(webhookSecret)
    .run();

  const admin = c.get('admin');
  await logAudit(c.env.DB, admin.username, 'CONNECT_WEBHOOK', {
    webhook_url: webhookUrl,
    bot_username: getMeData.result.username,
  });

  return c.json({
    connected: true,
    webhook_url: webhookUrl,
    bot: {
      id: getMeData.result.id,
      username: getMeData.result.username,
      first_name: getMeData.result.first_name,
    },
  });
});
