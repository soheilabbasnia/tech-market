import { escapeHtml, formatToman, generateOrderCode, toPersianDigits } from '../lib/format';
import type {
  InlineKeyboardButton,
  TelegramCallbackQuery,
  TelegramClient,
  TelegramMessage,
} from '../lib/telegram';
import type { BotSettingsRow, CategoryRow, PlanRow } from '../types';

interface PlanWithStock extends PlanRow {
  available_stock: number | null;
}

interface PendingOrderWithPlan {
  id: number;
  order_code: string;
  user_telegram_id: string;
  user_username: string | null;
  user_full_name: string | null;
  plan_id: number;
  amount_toman: number;
  plan_title: string;
}

async function getAvailableStock(db: D1Database, planId: number): Promise<number> {
  const row = await db
    .prepare("SELECT COUNT(*) AS count FROM inventory WHERE plan_id = ? AND status = 'available'")
    .bind(planId)
    .first<{ count: number }>();
  return row?.count ?? 0;
}

async function safeSendOrEdit(
  telegram: TelegramClient,
  chatId: number | string,
  text: string,
  editMessageId?: number,
  keyboard?: InlineKeyboardButton[][]
): Promise<void> {
  const options = keyboard ? { reply_markup: { inline_keyboard: keyboard } } : undefined;
  if (editMessageId !== undefined) {
    try {
      await telegram.editMessageText(chatId, editMessageId, text, options);
      return;
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('message is not modified')) {
        return;
      }
      throw err;
    }
  }
  await telegram.sendMessage(chatId, text, options);
}

export async function sendMainMenu(
  db: D1Database,
  telegram: TelegramClient,
  chatId: number | string,
  editMessageId?: number
): Promise<void> {
  const { results } = await db
    .prepare(
      'SELECT id, title, emoji, sort_order, is_active FROM categories WHERE is_active = 1 ORDER BY sort_order ASC, id ASC'
    )
    .all<CategoryRow>();

  const categories = results ?? [];

  if (categories.length === 0) {
    const emptyText =
      '🛒 <b>فروشگاه تک‌مارکت</b>\n\nدر حال حاضر هیچ دسته‌بندی فعالی برای نمایش وجود ندارد. لطفاً بعداً دوباره امتحان کنید.';
    await safeSendOrEdit(telegram, chatId, emptyText, editMessageId);
    return;
  }

  const keyboard: InlineKeyboardButton[][] = categories.map((cat) => [
    {
      text: `${cat.emoji ? `${cat.emoji} ` : ''}${cat.title}`,
      callback_data: `cat:${cat.id}`,
    },
  ]);

  const text = [
    '🛒 <b>به فروشگاه تک‌مارکت خوش آمدید!</b>',
    '',
    'لطفاً دسته‌بندی مورد نظر خود را انتخاب کنید:',
  ].join('\n');

  await safeSendOrEdit(telegram, chatId, text, editMessageId, keyboard);
}

export async function sendCategoryPlans(
  db: D1Database,
  telegram: TelegramClient,
  chatId: number | string,
  categoryId: number,
  editMessageId?: number
): Promise<void> {
  const category = await db
    .prepare('SELECT id, title, emoji FROM categories WHERE id = ? AND is_active = 1')
    .bind(categoryId)
    .first<Pick<CategoryRow, 'id' | 'title' | 'emoji'>>();

  if (!category) {
    await sendMainMenu(db, telegram, chatId, editMessageId);
    return;
  }

  const { results } = await db
    .prepare(
      `SELECT p.id, p.category_id, p.title, p.description, p.price_toman, p.delivery_type,
              p.gift_plan_id, p.stock_limit, p.is_active, p.sort_order,
              CASE WHEN p.delivery_type = 'auto_stock'
                THEN (SELECT COUNT(*) FROM inventory i WHERE i.plan_id = p.id AND i.status = 'available')
                ELSE NULL
              END AS available_stock
       FROM plans p
       WHERE p.category_id = ? AND p.is_active = 1
       ORDER BY p.sort_order ASC, p.id ASC`
    )
    .bind(categoryId)
    .all<PlanWithStock>();

  const plans = results ?? [];
  const keyboard: InlineKeyboardButton[][] = [];

  for (const plan of plans) {
    const priceLabel = formatToman(plan.price_toman);
    let label = `${plan.title} — ${priceLabel}`;
    if (plan.delivery_type === 'auto_stock') {
      const stock = plan.available_stock ?? 0;
      label += stock > 0 ? ` (موجودی: ${toPersianDigits(stock)})` : ' (ناموجود)';
    }
    keyboard.push([
      {
        text: label,
        callback_data: `plan:${plan.id}`,
      },
    ]);
  }

  keyboard.push([{ text: '🔙 بازگشت', callback_data: 'menu' }]);

  const header = `${category.emoji ? `${escapeHtml(category.emoji)} ` : ''}<b>${escapeHtml(category.title)}</b>`;
  const text =
    plans.length > 0
      ? `${header}\n\nلطفاً پلن مورد نظر خود را انتخاب کنید:`
      : `${header}\n\nدر حال حاضر پلن فعالی در این دسته‌بندی موجود نیست.`;

  await safeSendOrEdit(telegram, chatId, text, editMessageId, keyboard);
}

export async function sendPlanDetails(
  db: D1Database,
  telegram: TelegramClient,
  chatId: number | string,
  planId: number,
  editMessageId?: number
): Promise<void> {
  const plan = await db
    .prepare(
      'SELECT id, category_id, title, description, price_toman, delivery_type, stock_limit, is_active FROM plans WHERE id = ? AND is_active = 1'
    )
    .bind(planId)
    .first<PlanRow>();

  if (!plan) {
    await sendMainMenu(db, telegram, chatId, editMessageId);
    return;
  }

  let availableStock: number | null = null;
  if (plan.delivery_type === 'auto_stock') {
    availableStock = await getAvailableStock(db, plan.id);
  }

  const outOfStock = plan.delivery_type === 'auto_stock' && (availableStock ?? 0) <= 0;

  const lines = [
    `📦 <b>${escapeHtml(plan.title)}</b>`,
    '',
    ...(plan.description ? [escapeHtml(plan.description), ''] : []),
    `💰 قیمت: <b>${formatToman(plan.price_toman)}</b>`,
    ...(plan.delivery_type === 'auto_stock'
      ? [
          outOfStock
            ? '⚠️ وضعیت موجودی: <b>ناموجود</b>'
            : `📊 موجودی انبار: <b>${toPersianDigits(availableStock ?? 0)} عدد</b>`,
        ]
      : ['🚚 نحوه تحویل: <b>تحویل توسط پشتیبانی پس از تایید</b>']),
  ];

  const keyboard: InlineKeyboardButton[][] = [];
  if (!outOfStock) {
    keyboard.push([{ text: '✅ ثبت سفارش', callback_data: `order:${plan.id}` }]);
  }
  keyboard.push([{ text: '🔙 بازگشت', callback_data: `cat:${plan.category_id}` }]);

  const text = lines.join('\n');
  await safeSendOrEdit(telegram, chatId, text, editMessageId, keyboard);
}

export async function createPendingOrder(
  db: D1Database,
  telegram: TelegramClient,
  settings: BotSettingsRow,
  callbackQuery: TelegramCallbackQuery,
  planId: number
): Promise<void> {
  const user = callbackQuery.from;
  const chatId = callbackQuery.message?.chat.id ?? user.id;

  const plan = await db
    .prepare(
      'SELECT id, category_id, title, price_toman, delivery_type, is_active FROM plans WHERE id = ? AND is_active = 1'
    )
    .bind(planId)
    .first<PlanRow>();

  if (!plan) {
    await telegram.answerCallbackQuery(callbackQuery.id, {
      text: 'این پلن دیگر فعال نیست.',
      show_alert: true,
    });
    return;
  }

  if (plan.delivery_type === 'auto_stock') {
    const stock = await getAvailableStock(db, plan.id);
    if (stock <= 0) {
      await telegram.answerCallbackQuery(callbackQuery.id, {
        text: 'موجودی این پلن در حال حاضر به اتمام رسیده است.',
        show_alert: true,
      });
      return;
    }
  }

  const fullName = [user.first_name, user.last_name].filter(Boolean).join(' ').trim();
  const username = user.username ?? null;
  let orderCode = '';
  let inserted = false;

  for (let attempt = 0; attempt < 5; attempt++) {
    orderCode = generateOrderCode();
    try {
      await db
        .prepare(
          `INSERT INTO orders (
            order_code, user_telegram_id, user_username, user_full_name,
            plan_id, amount_toman, status
          ) VALUES (?, ?, ?, ?, ?, ?, 'pending_receipt')`
        )
        .bind(orderCode, String(user.id), username, fullName || null, plan.id, plan.price_toman)
        .run();
      inserted = true;
      break;
    } catch {
      // Retry on rare order_code collision
    }
  }

  if (!inserted) {
    await telegram.answerCallbackQuery(callbackQuery.id, {
      text: 'خطا در ثبت سفارش. لطفاً دوباره تلاش کنید.',
      show_alert: true,
    });
    return;
  }

  await telegram.answerCallbackQuery(callbackQuery.id, {
    text: `سفارش ${orderCode} ثبت شد.`,
  });

  const cardNumberDisplay = settings.card_number
    ? `<code>${escapeHtml(settings.card_number)}</code>`
    : '<i>تنظیم نشده (با پشتیبانی هماهنگ کنید)</i>';
  const cardOwnerDisplay = settings.card_owner
    ? escapeHtml(settings.card_owner)
    : '<i>تنظیم نشده</i>';

  const paymentText = [
    '🧾 <b>سفارش شما ثبت شد</b>',
    '',
    `کد سفارش: <code>${escapeHtml(orderCode)}</code>`,
    `محصول: <b>${escapeHtml(plan.title)}</b>`,
    `مبلغ قابل پرداخت: <b>${formatToman(plan.price_toman)}</b>`,
    '',
    '💳 <b>اطلاعات کارت جهت واریز:</b>',
    `شماره کارت: ${cardNumberDisplay}`,
    `به نام: <b>${cardOwnerDisplay}</b>`,
    '',
    '📸 لطفاً پس از واریز، <b>تصویر رسید پرداخت</b> را همینجا ارسال کنید تا توسط ادمین بررسی شود.',
  ].join('\n');

  await telegram.sendMessage(chatId, paymentText);
}

export async function handleReceiptPhoto(
  db: D1Database,
  telegram: TelegramClient,
  settings: BotSettingsRow,
  message: TelegramMessage
): Promise<void> {
  if (!message.from || !message.photo || message.photo.length === 0) {
    return;
  }

  const userId = String(message.from.id);
  const pendingOrder = await db
    .prepare(
      `SELECT o.id, o.order_code, o.user_telegram_id, o.user_username, o.user_full_name,
              o.plan_id, o.amount_toman, p.title AS plan_title
       FROM orders o
       JOIN plans p ON p.id = o.plan_id
       WHERE o.user_telegram_id = ? AND o.status = 'pending_receipt'
       ORDER BY o.id DESC
       LIMIT 1`
    )
    .bind(userId)
    .first<PendingOrderWithPlan>();

  if (!pendingOrder) {
    await telegram.sendMessage(
      message.chat.id,
      '⚠️ شما سفارش در انتظار پرداخت فعالی ندارید. برای ثبت سفارش جدید دستور /start را ارسال کنید.'
    );
    return;
  }

  const highestResPhoto = message.photo[message.photo.length - 1]!;
  const updateRes = await db
    .prepare(
      `UPDATE orders
       SET receipt_file_id = ?,
           status = 'pending_approval',
           updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       WHERE id = ? AND status = 'pending_receipt'`
    )
    .bind(highestResPhoto.file_id, pendingOrder.id)
    .run();

  if ((updateRes.meta.changes ?? 0) === 0) {
    await telegram.sendMessage(
      message.chat.id,
      '⚠️ وضعیت این سفارش قبلاً تغییر کرده است. برای سفارش جدید /start را ارسال کنید.'
    );
    return;
  }

  const userFullName =
    pendingOrder.user_full_name ||
    [message.from.first_name, message.from.last_name].filter(Boolean).join(' ').trim() ||
    'نامشخص';
  const usernamePart = pendingOrder.user_username
    ? `@${escapeHtml(pendingOrder.user_username)}`
    : `<code>${escapeHtml(pendingOrder.user_telegram_id)}</code>`;

  if (settings.admin_group_id) {
    const adminCaption = [
      '📥 <b>سفارش جدید — در انتظار تایید</b>',
      '',
      `🧾 کد سفارش: <code>${escapeHtml(pendingOrder.order_code)}</code>`,
      `👤 کاربر: <b>${escapeHtml(userFullName)}</b> (${usernamePart})`,
      `🆔 شناسه کاربر: <code>${escapeHtml(pendingOrder.user_telegram_id)}</code>`,
      `📦 پلن: <b>${escapeHtml(pendingOrder.plan_title)}</b>`,
      `💰 مبلغ: <b>${formatToman(pendingOrder.amount_toman)}</b>`,
      '📌 وضعیت: <b>در انتظار تایید</b>',
    ].join('\n');

    const groupMsg = await telegram.sendPhoto(
      settings.admin_group_id,
      highestResPhoto.file_id,
      adminCaption,
      {
        reply_markup: {
          inline_keyboard: [
            [
              { text: '✅ تایید', callback_data: `approve:${pendingOrder.id}` },
              { text: '❌ رد', callback_data: `reject:${pendingOrder.id}` },
            ],
          ],
        },
      }
    );

    await db
      .prepare('UPDATE orders SET group_message_id = ? WHERE id = ?')
      .bind(String(groupMsg.message_id), pendingOrder.id)
      .run();
  }

  await telegram.sendMessage(
    message.chat.id,
    [
      '✅ <b>رسید شما دریافت شد!</b>',
      '',
      `🧾 کد سفارش: <code>${escapeHtml(pendingOrder.order_code)}</code>`,
      'رسید پرداخت شما برای بررسی به تیم پشتیبانی ارسال شد. نتیجه پس از تایید به شما اطلاع داده می‌شود.',
    ].join('\n')
  );
}
