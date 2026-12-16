import { logAudit } from '../lib/audit';
import { escapeHtml, formatToman } from '../lib/format';
import type { TelegramCallbackQuery, TelegramClient } from '../lib/telegram';
import type { BotSettingsRow, Env, WalletTopupRow } from '../types';
import { deliverOrderItems, type DeliverableOrder } from './delivery';

async function verifyAdminGroupActor(
  env: Env,
  telegram: TelegramClient,
  settings: BotSettingsRow,
  callbackQuery: TelegramCallbackQuery
): Promise<{ actorTelegramId: string; adminId: number | null; adminLabel: string; auditActor: string } | null> {
  const msg = callbackQuery.message;
  if (!msg) {
    return null;
  }

  if (!settings.admin_group_id || String(msg.chat.id) !== String(settings.admin_group_id)) {
    await telegram.answerCallbackQuery(callbackQuery.id, {
      text: 'این عملیات فقط در گروه ادمین مجاز است.',
      show_alert: true,
    });
    return null;
  }

  const actorTelegramId = String(callbackQuery.from.id);
  const configuredAdmins = [settings.admin_1_id, settings.admin_2_id]
    .map((id) => id?.trim())
    .filter((id): id is string => Boolean(id));

  if (configuredAdmins.length > 0 && !configuredAdmins.includes(actorTelegramId)) {
    await telegram.answerCallbackQuery(callbackQuery.id, {
      text: 'شما دسترسی ادمین برای تایید یا رد را ندارید.',
      show_alert: true,
    });
    return null;
  }

  const adminRow = await env.DB.prepare('SELECT id, username FROM admins WHERE telegram_id = ?')
    .bind(actorTelegramId)
    .first<{ id: number; username: string }>();

  const actorDisplayName = [callbackQuery.from.first_name, callbackQuery.from.last_name]
    .filter(Boolean)
    .join(' ')
    .trim();
  const actorTag = callbackQuery.from.username
    ? `@${callbackQuery.from.username}`
    : actorDisplayName || actorTelegramId;

  return {
    actorTelegramId,
    adminId: adminRow?.id ?? null,
    adminLabel: `${actorDisplayName || actorTag} (${actorTelegramId})`,
    auditActor: adminRow?.username ?? `tg:${actorTelegramId}`,
  };
}

export async function handleAdminCallback(
  env: Env,
  telegram: TelegramClient,
  settings: BotSettingsRow,
  callbackQuery: TelegramCallbackQuery,
  action: 'approve' | 'reject',
  orderId: number
): Promise<void> {
  const msg = callbackQuery.message;
  if (!msg) return;

  const actor = await verifyAdminGroupActor(env, telegram, settings, callbackQuery);
  if (!actor) return;

  const targetStatus = action === 'approve' ? 'approved' : 'rejected';

  // Atomic conditional update to prevent double-approval/rejection race conditions
  const updateResult = await env.DB.prepare(
    `UPDATE orders
     SET status = ?,
         reviewed_by_admin_id = ?,
         updated_at = datetime('now')
     WHERE id = ? AND status = 'pending_approval'`
  )
    .bind(targetStatus, actor.adminId, orderId)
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

  const statusLine =
    action === 'approve'
      ? `✅ <b>تایید شده توسط ادمین:</b> ${escapeHtml(actor.adminLabel)}`
      : `❌ <b>رد شده توسط ادمین:</b> ${escapeHtml(actor.adminLabel)}`;

  const userNameText = order.user_full_name || 'نامشخص';
  const usernamePart = order.user_username
    ? `@${escapeHtml(order.user_username)}`
    : `<code>${escapeHtml(order.user_telegram_id)}</code>`;

  const updatedCaption = [
    action === 'approve' ? '✅ <b>سفارش تایید شد</b>' : '❌ <b>سفارش رد شد</b>',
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

  if (action === 'approve') {
    await deliverOrderItems(env, telegram, order, settings);
    await logAudit(env.DB, actor.auditActor, 'ORDER_APPROVED', {
      order_id: order.id,
      order_code: order.order_code,
      admin_telegram_id: actor.actorTelegramId,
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
    await logAudit(env.DB, actor.auditActor, 'ORDER_REJECTED', {
      order_id: order.id,
      order_code: order.order_code,
      admin_telegram_id: actor.actorTelegramId,
    });
    await telegram.answerCallbackQuery(callbackQuery.id, {
      text: `سفارش ${order.order_code} رد شد.`,
    });
  }
}

export async function handleTopupAdminCallback(
  env: Env,
  telegram: TelegramClient,
  settings: BotSettingsRow,
  callbackQuery: TelegramCallbackQuery,
  action: 'approve' | 'reject',
  topupId: number
): Promise<void> {
  const msg = callbackQuery.message;
  if (!msg) return;

  const actor = await verifyAdminGroupActor(env, telegram, settings, callbackQuery);
  if (!actor) return;

  const targetStatus = action === 'approve' ? 'approved' : 'rejected';

  const updateResult = await env.DB.prepare(
    `UPDATE wallet_topups
     SET status = ?,
         reviewed_by_admin_id = ?,
         updated_at = datetime('now')
     WHERE id = ? AND status = 'pending_approval'`
  )
    .bind(targetStatus, actor.adminId, topupId)
    .run();

  if ((updateResult.meta.changes ?? 0) === 0) {
    await telegram.answerCallbackQuery(callbackQuery.id, {
      text: 'این درخواست قبلاً بررسی شده است',
      show_alert: true,
    });
    return;
  }

  const topup = await env.DB.prepare('SELECT * FROM wallet_topups WHERE id = ?')
    .bind(topupId)
    .first<WalletTopupRow>();

  if (!topup) {
    await telegram.answerCallbackQuery(callbackQuery.id, {
      text: 'درخواست شارژ یافت نشد.',
      show_alert: true,
    });
    return;
  }

  const statusLine =
    action === 'approve'
      ? `✅ <b>تایید شده توسط ادمین:</b> ${escapeHtml(actor.adminLabel)}`
      : `❌ <b>رد شده توسط ادمین:</b> ${escapeHtml(actor.adminLabel)}`;

  const updatedCaption = [
    action === 'approve'
      ? '✅ <b>شارژ کیف پول تایید شد</b>'
      : '❌ <b>شارژ کیف پول رد شد</b>',
    '',
    `🧾 کد پیگیری: <code>${escapeHtml(topup.topup_code)}</code>`,
    `🆔 شناسه کاربر: <code>${escapeHtml(topup.user_telegram_id)}</code>`,
    `💵 مبلغ: <b>${formatToman(topup.amount_toman)}</b>`,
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

  if (action === 'approve') {
    await env.DB.prepare(
      `INSERT INTO bot_users (telegram_id, wallet_balance_toman)
       VALUES (?, ?)
       ON CONFLICT(telegram_id) DO UPDATE SET
         wallet_balance_toman = wallet_balance_toman + excluded.wallet_balance_toman`
    )
      .bind(topup.user_telegram_id, topup.amount_toman)
      .run();

    const userRow = await env.DB.prepare(
      'SELECT wallet_balance_toman FROM bot_users WHERE telegram_id = ?'
    )
      .bind(topup.user_telegram_id)
      .first<{ wallet_balance_toman: number }>();

    await telegram.sendMessage(
      topup.user_telegram_id,
      [
        '✅ <b>کیف پول شما شارژ شد!</b>',
        '',
        `🧾 کد پیگیری: <code>${escapeHtml(topup.topup_code)}</code>`,
        `💵 مبلغ افزوده‌شده: <b>${formatToman(topup.amount_toman)}</b>`,
        `💰 موجودی فعلی: <b>${formatToman(userRow?.wallet_balance_toman ?? topup.amount_toman)}</b>`,
      ].join('\n')
    );

    await logAudit(env.DB, actor.auditActor, 'TOPUP_APPROVED', {
      topup_id: topup.id,
      topup_code: topup.topup_code,
      amount_toman: topup.amount_toman,
    });

    await telegram.answerCallbackQuery(callbackQuery.id, {
      text: `شارژ ${topup.topup_code} تایید شد.`,
    });
  } else {
    await telegram.sendMessage(
      topup.user_telegram_id,
      [
        '❌ <b>درخواست شارژ کیف پول رد شد</b>',
        '',
        `🧾 کد پیگیری: <code>${escapeHtml(topup.topup_code)}</code>`,
        'در صورت نیاز می‌توانید مجدداً اقدام کنید یا با پشتیبانی در ارتباط باشید.',
      ].join('\n')
    );

    await logAudit(env.DB, actor.auditActor, 'TOPUP_REJECTED', {
      topup_id: topup.id,
      topup_code: topup.topup_code,
    });

    await telegram.answerCallbackQuery(callbackQuery.id, {
      text: `شارژ ${topup.topup_code} رد شد.`,
    });
  }
}
