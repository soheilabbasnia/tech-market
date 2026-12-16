import { TelegramClient, type TelegramUpdate } from '../lib/telegram';
import type { BotSettingsRow, Env } from '../types';
import { handleAdminCallback, handleTopupAdminCallback } from './adminGroup';
import {
  createPendingCardOrder,
  createPendingTopup,
  handleReceiptPhoto,
  payOrderWithWallet,
  sendCategoryServiceTypes,
  sendMainMenu,
  sendOrderDeliveredItems,
  sendPlanDetails,
  sendProfile,
  sendServiceTypePlans,
  sendSupport,
  sendWalletMenu,
  upsertBotUser,
} from './store';

function normalizeDigitsToAscii(input: string): string {
  const persian = '۰۱۲۳۴۵۶۷۸۹';
  const arabic = '٠١٢٣٤٥٦٧٨٩';
  return input.replace(/[۰-۹٠-٩]/g, (ch) => {
    const pIdx = persian.indexOf(ch);
    if (pIdx !== -1) return String(pIdx);
    const aIdx = arabic.indexOf(ch);
    if (aIdx !== -1) return String(aIdx);
    return ch;
  });
}

export async function handleTelegramUpdate(env: Env, update: TelegramUpdate): Promise<void> {
  const settings = await env.DB.prepare(
    'SELECT id, bot_token, webhook_secret, admin_group_id, admin_1_id, admin_2_id, card_number, card_owner, support_text, support_username, updated_at FROM bot_settings WHERE id = 1'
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

    if (data.startsWith('topup_approve:') || data.startsWith('topup_reject:')) {
      const [actionRaw, rawId] = data.split(':');
      const topupId = Number(rawId);
      const action = actionRaw === 'topup_approve' ? 'approve' : 'reject';
      if (Number.isInteger(topupId) && topupId > 0) {
        await handleTopupAdminCallback(env, telegram, settings, cq, action, topupId);
        return;
      }
    }

    await upsertBotUser(env.DB, cq.from);

    const chatId = cq.message?.chat.id ?? cq.from.id;
    const userId = String(cq.from.id);
    const messageId = cq.message?.message_id;

    if (data === 'menu') {
      await telegram.answerCallbackQuery(cq.id);
      await sendMainMenu(env.DB, telegram, chatId, userId, messageId);
      return;
    }

    if (data === 'wallet') {
      await telegram.answerCallbackQuery(cq.id);
      await sendWalletMenu(env.DB, telegram, chatId, userId, messageId);
      return;
    }

    if (data === 'profile') {
      await telegram.answerCallbackQuery(cq.id);
      await sendProfile(env.DB, telegram, chatId, userId, messageId);
      return;
    }

    if (data === 'support') {
      await telegram.answerCallbackQuery(cq.id);
      await sendSupport(telegram, settings, chatId, messageId);
      return;
    }

    if (data.startsWith('cat:')) {
      const categoryId = Number(data.slice(4));
      await telegram.answerCallbackQuery(cq.id);
      if (Number.isInteger(categoryId) && categoryId > 0) {
        await sendCategoryServiceTypes(env.DB, telegram, chatId, userId, categoryId, messageId);
      }
      return;
    }

    if (data.startsWith('type:')) {
      const serviceTypeId = Number(data.slice(5));
      await telegram.answerCallbackQuery(cq.id);
      if (Number.isInteger(serviceTypeId) && serviceTypeId > 0) {
        await sendServiceTypePlans(env.DB, telegram, chatId, userId, serviceTypeId, messageId);
      }
      return;
    }

    if (data.startsWith('plan:')) {
      const planId = Number(data.slice(5));
      await telegram.answerCallbackQuery(cq.id);
      if (Number.isInteger(planId) && planId > 0) {
        await sendPlanDetails(env.DB, telegram, chatId, userId, planId, messageId);
      }
      return;
    }

    if (data.startsWith('order_card:') || data.startsWith('order:')) {
      const rawId = data.startsWith('order_card:') ? data.slice(11) : data.slice(6);
      const planId = Number(rawId);
      if (Number.isInteger(planId) && planId > 0) {
        await createPendingCardOrder(env.DB, telegram, settings, cq, planId);
        return;
      }
      await telegram.answerCallbackQuery(cq.id, { text: 'شناسه پلن نامعتبر است.', show_alert: true });
      return;
    }

    if (data.startsWith('order_wallet:')) {
      const planId = Number(data.slice(13));
      if (Number.isInteger(planId) && planId > 0) {
        await payOrderWithWallet(env, telegram, settings, cq, planId);
        return;
      }
      await telegram.answerCallbackQuery(cq.id, { text: 'شناسه پلن نامعتبر است.', show_alert: true });
      return;
    }

    if (data.startsWith('topup_amt:')) {
      const amount = Number(data.slice(10));
      if (Number.isInteger(amount) && amount >= 10000) {
        await telegram.answerCallbackQuery(cq.id);
        await createPendingTopup(env.DB, telegram, settings, chatId, userId, amount);
        return;
      }
    }

    if (data === 'topup_custom') {
      await telegram.answerCallbackQuery(cq.id);
      await telegram.sendMessage(
        chatId,
        '✏️ لطفاً مبلغ شارژ مورد نظر خود را به <b>تومان</b> ارسال کنید (مثلاً: <code>150000</code> یا <code>۱۵۰۰۰۰</code>):'
      );
      return;
    }

    if (data.startsWith('view_order:')) {
      const orderId = Number(data.slice(11));
      if (Number.isInteger(orderId) && orderId > 0) {
        await sendOrderDeliveredItems(env.DB, telegram, cq, orderId);
        return;
      }
    }

    await telegram.answerCallbackQuery(cq.id);
    return;
  }

  if (update.message) {
    const msg = update.message;
    if (msg.chat.type !== 'private' || !msg.from) {
      return;
    }

    await upsertBotUser(env.DB, msg.from);
    const userId = String(msg.from.id);
    const text = msg.text?.trim() ?? '';

    if (text === '/start' || text.startsWith('/start ')) {
      await sendMainMenu(env.DB, telegram, msg.chat.id, userId);
      return;
    }

    if (msg.photo && msg.photo.length > 0) {
      await handleReceiptPhoto(env.DB, telegram, settings, msg);
      return;
    }

    // Handle custom wallet top-up amount typed as digits
    const asciiDigits = normalizeDigitsToAscii(text).replace(/[,،\s]/g, '');
    if (/^\d{5,9}$/.test(asciiDigits)) {
      const amount = Number(asciiDigits);
      if (amount >= 10000 && amount <= 100_000_000) {
        await createPendingTopup(env.DB, telegram, settings, msg.chat.id, userId, amount);
        return;
      }
    }

    await telegram.sendMessage(
      msg.chat.id,
      'برای مشاهده منوی فروشگاه و ثبت سفارش، دستور /start را ارسال کنید.'
    );
  }
}
