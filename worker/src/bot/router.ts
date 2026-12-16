import { TelegramClient, type TelegramUpdate } from '../lib/telegram';
import type { BotSettingsRow, Env } from '../types';
import { handleAdminCallback } from './adminGroup';
import {
  createPendingOrder,
  handleReceiptPhoto,
  sendCategoryPlans,
  sendMainMenu,
  sendPlanDetails,
} from './store';

export async function handleTelegramUpdate(env: Env, update: TelegramUpdate): Promise<void> {
  const settings = await env.DB.prepare(
    'SELECT id, bot_token, webhook_secret, admin_group_id, admin_1_id, admin_2_id, card_number, card_owner, updated_at FROM bot_settings WHERE id = 1'
  ).first<BotSettingsRow>();

  if (!settings?.bot_token) {
    throw new Error('Bot token is not configured in bot_settings');
  }

  const telegram = new TelegramClient(settings.bot_token);

  if (update.callback_query) {
    const cq = update.callback_query;
    const data = cq.data ?? '';

    if (data.startsWith('approve:') || data.startsWith('reject:')) {
      const [action, rawId] = data.split(':');
      const orderId = Number(rawId);
      if ((action === 'approve' || action === 'reject') && Number.isInteger(orderId) && orderId > 0) {
        await handleAdminCallback(env, telegram, settings, cq, action, orderId);
        return;
      }
    }

    const chatId = cq.message?.chat.id ?? cq.from.id;
    const messageId = cq.message?.message_id;

    if (data === 'menu') {
      await telegram.answerCallbackQuery(cq.id);
      await sendMainMenu(env.DB, telegram, chatId, messageId);
      return;
    }

    if (data.startsWith('cat:')) {
      const categoryId = Number(data.slice(4));
      await telegram.answerCallbackQuery(cq.id);
      if (Number.isInteger(categoryId) && categoryId > 0) {
        await sendCategoryPlans(env.DB, telegram, chatId, categoryId, messageId);
      }
      return;
    }

    if (data.startsWith('plan:')) {
      const planId = Number(data.slice(5));
      await telegram.answerCallbackQuery(cq.id);
      if (Number.isInteger(planId) && planId > 0) {
        await sendPlanDetails(env.DB, telegram, chatId, planId, messageId);
      }
      return;
    }

    if (data.startsWith('order:')) {
      const planId = Number(data.slice(6));
      if (Number.isInteger(planId) && planId > 0) {
        await createPendingOrder(env.DB, telegram, settings, cq, planId);
        return;
      }
      await telegram.answerCallbackQuery(cq.id, { text: 'شناسه پلن نامعتبر است.', show_alert: true });
      return;
    }

    await telegram.answerCallbackQuery(cq.id);
    return;
  }

  if (update.message) {
    const msg = update.message;
    if (msg.chat.type !== 'private') {
      return;
    }

    const text = msg.text?.trim() ?? '';
    if (text === '/start' || text.startsWith('/start ')) {
      await sendMainMenu(env.DB, telegram, msg.chat.id);
      return;
    }

    if (msg.photo && msg.photo.length > 0) {
      await handleReceiptPhoto(env.DB, telegram, settings, msg);
      return;
    }

    await telegram.sendMessage(
      msg.chat.id,
      'برای مشاهده منوی فروشگاه و ثبت سفارش، دستور /start را ارسال کنید.'
    );
  }
}
