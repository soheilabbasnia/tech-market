import { logAudit } from '../lib/audit';
import { escapeHtml, formatToman } from '../lib/format';
import type { TelegramCallbackQuery, TelegramClient } from '../lib/telegram';
import type { BotSettingsRow, Env } from '../types';
import { deliverOrderItems, type DeliverableOrder } from './delivery';

export async function handleAdminCallback(
  env: Env,
  telegram: TelegramClient,
  settings: BotSettingsRow,
  callbackQuery: TelegramCallbackQuery,
  action: 'approve' | 'reject',
  orderId: number
): Promise<void> {
  const msg = callbackQuery.message;
  if (!msg) {
    return;
  }

  // Verify callback originates from configured admin_group_id
  if (!settings.admin_group_id || String(msg.chat.id) !== String(settings.admin_group_id)) {
    await telegram.answerCallbackQuery(callbackQuery.id, {
      text: 'این عملیات فقط در گروه ادمین مجاز است.',
      show_alert: true,
    });
    return;
  }

  // Verify actor is one of configured admins (when admin_1_id or admin_2_id is set)
  const actorTelegramId = String(callbackQuery.from.id);
  const configuredAdmins = [settings.admin_1_id, settings.admin_2_id]
    .map((id) => id?.trim())
    .filter((id): id is string => Boolean(id));

  if (configuredAdmins.length > 0 && !configuredAdmins.includes(actorTelegramId)) {
    await telegram.answerCallbackQuery(callbackQuery.id, {
      text: 'شما دسترسی ادمین برای تایید یا رد سفارش را ندارید.',
      show_alert: true,
    });
    return;
  }

  // Resolve optional FK to admins.id (null if admin's telegram_id is not linked yet)
  const adminRow = await env.DB.prepare('SELECT id, username FROM admins WHERE telegram_id = ?')
    .bind(actorTelegramId)
    .first<{ id: number; username: string }>();

  const targetStatus = action === 'approve' ? 'approved' : 'rejected';

  // Atomic conditional update to prevent double-approval/rejection race conditions
  const updateResult = await env.DB.prepare(
    `UPDATE orders
     SET status = ?,
         reviewed_by_admin_id = ?,
         updated_at = datetime('now')
     WHERE id = ? AND status = 'pending_approval'`
  )
    .bind(targetStatus, adminRow?.id ?? null, orderId)
    .run();

  if ((updateResult.meta.changes ?? 0) === 0) {
    await telegram.answerCallbackQuery(callbackQuery.id, {
      text: 'این سفارش قبلاً بررسی شده است',
      show_alert: true,
    });
    return;
  }

  const order = await env.DB.prepare(
    `SELECT o.*, p.title AS plan_title, p.delivery_type, p.gift_plan_id
     FROM orders o
     JOIN plans p ON p.id = o.plan_id
     WHERE o.id = ?`
  )
    .bind(orderId)
    .first<DeliverableOrder>();

  if (!order) {
    await telegram.answerCallbackQuery(callbackQuery.id, {
      text: 'سفارش یافت نشد.',
      show_alert: true,
    });
    return;
  }

  const actorDisplayName = [callbackQuery.from.first_name, callbackQuery.from.last_name]
    .filter(Boolean)
    .join(' ')
    .trim();
  const actorTag = callbackQuery.from.username
    ? `@${callbackQuery.from.username}`
    : actorDisplayName || actorTelegramId;
  const adminLabel = `${actorDisplayName || actorTag} (${actorTelegramId})`;

  const statusLine =
    action === 'approve'
      ? `✅ <b>تایید شده توسط ادمین:</b> ${escapeHtml(adminLabel)}`
      : `❌ <b>رد شده توسط ادمین:</b> ${escapeHtml(adminLabel)}`;

  const userNameText = order.user_full_name || 'نامشخص';
  const usernamePart = order.user_username
    ? `@${escapeHtml(order.user_username)}`
    : `<code>${escapeHtml(order.user_telegram_id)}</code>`;

  const updatedCaption = [
    action === 'approve'
      ? '✅ <b>سفارش تایید شد</b>'
      : '❌ <b>سفارش رد شد</b>',
    '',
    `🧾 کد سفارش: <code>${escapeHtml(order.order_code)}</code>`,
    `👤 کاربر: <b>${escapeHtml(userNameText)}</b> (${usernamePart})`,
    `🆔 شناسه کاربر: <code>${escapeHtml(order.user_telegram_id)}</code>`,
    `📦 پلن: <b>${escapeHtml(order.plan_title)}</b>`,
    `💰 مبلغ: <b>${formatToman(order.amount_toman)}</b>`,
    '',
    statusLine,
  ].join('\n');

  if (msg.photo && msg.photo.length > 0) {
    await telegram.editMessageCaption(msg.chat.id, msg.message_id, updatedCaption, {
      reply_markup: { inline_keyboard: [] },
    });
  } else {
    await telegram.editMessageText(msg.chat.id, msg.message_id, updatedCaption, {
      reply_markup: { inline_keyboard: [] },
    });
  }

  const auditActor = adminRow?.username ?? `tg:${actorTelegramId}`;

  if (action === 'approve') {
    await deliverOrderItems(env, telegram, order, settings);
    await logAudit(env.DB, auditActor, 'ORDER_APPROVED', {
      order_id: order.id,
      order_code: order.order_code,
      admin_telegram_id: actorTelegramId,
    });
    await telegram.answerCallbackQuery(callbackQuery.id, {
      text: `سفارش ${order.order_code} تایید شد.`,
    });
  } else {
    const rejectText = [
      '❌ <b>سفارش شما تایید نشد</b>',
      '',
      `🧾 کد سفارش: <code>${escapeHtml(order.order_code)}</code>`,
      `📦 پلن: <b>${escapeHtml(order.plan_title)}</b>`,
      '',
      'متاسفانه رسید پرداخت شما توسط ادمین رد شد. در صورت نیاز می‌توانید مجدداً با /start سفارش ثبت کنید یا با پشتیبانی در ارتباط باشید.',
    ].join('\n');

    await telegram.sendMessage(order.user_telegram_id, rejectText);
    await logAudit(env.DB, auditActor, 'ORDER_REJECTED', {
      order_id: order.id,
      order_code: order.order_code,
      admin_telegram_id: actorTelegramId,
    });
    await telegram.answerCallbackQuery(callbackQuery.id, {
      text: `سفارش ${order.order_code} رد شد.`,
    });
  }
}
