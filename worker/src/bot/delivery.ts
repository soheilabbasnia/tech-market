import { logAudit } from '../lib/audit';
import { escapeHtml } from '../lib/format';
import type { TelegramClient } from '../lib/telegram';
import type { BotSettingsRow, Env, OrderRow } from '../types';

export interface DeliverableOrder extends OrderRow {
  plan_title: string;
  delivery_type: 'manual' | 'auto_stock';
  gift_plan_id: number | null;
}

interface ClaimedInventoryItem {
  id: number;
  content: string;
}

/**
 * Atomically claims one `available` inventory item for `planId` and links it to `orderId`.
 * Retries up to 3 times if another concurrent transaction claimed the candidate row first.
 */
async function claimAvailableInventory(
  db: D1Database,
  planId: number,
  orderId: number
): Promise<ClaimedInventoryItem | null> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const candidate = await db
      .prepare(
        "SELECT id FROM inventory WHERE plan_id = ? AND status = 'available' ORDER BY id ASC LIMIT 1"
      )
      .bind(planId)
      .first<{ id: number }>();

    if (!candidate) {
      return null;
    }

    const claimed = await db
      .prepare(
        `UPDATE inventory
         SET status = 'sold',
             order_id = ?
         WHERE id = ? AND status = 'available'
         RETURNING id, content`
      )
      .bind(orderId, candidate.id)
      .first<ClaimedInventoryItem>();

    if (claimed) {
      return claimed;
    }
  }

  return null;
}

async function notifyAdminOutOfStock(
  telegram: TelegramClient,
  settings: BotSettingsRow,
  order: DeliverableOrder,
  contextLabel: string
): Promise<void> {
  if (!settings.admin_group_id) {
    return;
  }

  const alertText = [
    '⚠️ <b>هشدار اتمام موجودی انبار</b>',
    '',
    `🧾 کد سفارش: <code>${escapeHtml(order.order_code)}</code>`,
    `📦 بخش: <b>${escapeHtml(contextLabel)}</b>`,
    `👤 کاربر: <code>${escapeHtml(order.user_telegram_id)}</code>`,
    '',
    'لطفاً موجودی این پلن را شارژ کرده و سفارش را به صورت دستی به کاربر تحویل دهید.',
  ].join('\n');

  try {
    await telegram.sendMessage(settings.admin_group_id, alertText);
  } catch (err) {
    console.error(
      'Failed to send out-of-stock alert to admin group:',
      err instanceof Error ? err.message : 'Unknown error'
    );
  }
}

/**
 * Phase 3 Auto-Delivery & Gift Engine.
 * - Claims `auto_stock` inventory atomically on order approval
 * - Claims `gift_plan_id` bonus inventory atomically if configured
 * - Handles `manual` plans cleanly and alerts admins if stock unexpectedly runs out
 */
export async function deliverOrderItems(
  env: Env,
  telegram: TelegramClient,
  order: DeliverableOrder,
  settings: BotSettingsRow
): Promise<void> {
  if (order.delivery_type === 'auto_stock') {
    const claimed = await claimAvailableInventory(env.DB, order.plan_id, order.id);

    if (claimed) {
      await logAudit(env.DB, 'system', 'AUTO_DELIVERY_CLAIMED', {
        order_id: order.id,
        order_code: order.order_code,
        plan_id: order.plan_id,
        inventory_id: claimed.id,
      });

      const deliveryText = [
        '✅ <b>پرداخت شما تایید و سفارش تحویل داده شد!</b>',
        '',
        `🧾 کد سفارش: <code>${escapeHtml(order.order_code)}</code>`,
        `📦 محصول: <b>${escapeHtml(order.plan_title)}</b>`,
        '',
        '🔑 <b>اطلاعات سرویس / اکانت شما:</b>',
        `<pre>${escapeHtml(claimed.content)}</pre>`,
        '',
        'در صورت هرگونه سوال با پشتیبانی در ارتباط باشید.',
      ].join('\n');

      await telegram.sendMessage(order.user_telegram_id, deliveryText);
    } else {
      await logAudit(env.DB, 'system', 'AUTO_DELIVERY_OUT_OF_STOCK', {
        order_id: order.id,
        order_code: order.order_code,
        plan_id: order.plan_id,
      });

      const fallbackText = [
        '✅ <b>پرداخت شما تایید شد!</b>',
        '',
        `🧾 کد سفارش: <code>${escapeHtml(order.order_code)}</code>`,
        `📦 محصول: <b>${escapeHtml(order.plan_title)}</b>`,
        '',
        '⚠️ موجودی تحویل آنی این پلن هم‌اکنون به اتمام رسیده است. همکاران پشتیبانی به صورت دستی سفارش شما را در کوتاه‌ترین زمان ارسال می‌کنند.',
      ].join('\n');

      await telegram.sendMessage(order.user_telegram_id, fallbackText);
      await notifyAdminOutOfStock(telegram, settings, order, order.plan_title);
    }
  } else {
    await logAudit(env.DB, 'system', 'MANUAL_DELIVERY_CONFIRMED', {
      order_id: order.id,
      order_code: order.order_code,
      plan_id: order.plan_id,
    });

    const manualText = [
      '✅ <b>پرداخت شما تایید شد!</b>',
      '',
      `🧾 کد سفارش: <code>${escapeHtml(order.order_code)}</code>`,
      `📦 پلن: <b>${escapeHtml(order.plan_title)}</b>`,
      '',
      'سفارش شما با موفقیت تایید شد. برای فعال‌سازی و تحویل سرویس، لطفاً با پشتیبانی / ادمین در ارتباط باشید.',
    ].join('\n');

    await telegram.sendMessage(order.user_telegram_id, manualText);
  }

  // Optional gift item delivery
  if (order.gift_plan_id !== null) {
    const giftPlan = await env.DB.prepare('SELECT id, title FROM plans WHERE id = ?')
      .bind(order.gift_plan_id)
      .first<{ id: number; title: string }>();

    const giftTitle = giftPlan?.title ?? `پلن هدیه #${order.gift_plan_id}`;
    const claimedGift = await claimAvailableInventory(env.DB, order.gift_plan_id, order.id);

    if (claimedGift) {
      await logAudit(env.DB, 'system', 'GIFT_DELIVERY_CLAIMED', {
        order_id: order.id,
        order_code: order.order_code,
        gift_plan_id: order.gift_plan_id,
        inventory_id: claimedGift.id,
      });

      const giftText = [
        '🎁 <b>هدیه ویژه سفارش شما!</b>',
        '',
        `📦 عنوان هدیه: <b>${escapeHtml(giftTitle)}</b>`,
        `<pre>${escapeHtml(claimedGift.content)}</pre>`,
      ].join('\n');

      await telegram.sendMessage(order.user_telegram_id, giftText);
    } else {
      await logAudit(env.DB, 'system', 'GIFT_DELIVERY_OUT_OF_STOCK', {
        order_id: order.id,
        order_code: order.order_code,
        gift_plan_id: order.gift_plan_id,
      });
      await notifyAdminOutOfStock(telegram, settings, order, `هدیه: ${giftTitle}`);
    }
  }
}
