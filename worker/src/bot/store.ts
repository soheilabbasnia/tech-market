import { logAudit } from '../lib/audit';
import {
  escapeHtml,
  formatToman,
  generateOrderCode,
  rtl,
  rtlIsolate,
  toPersianDigits,
} from '../lib/format';
import type {
  InlineKeyboardButton,
  TelegramCallbackQuery,
  TelegramClient,
  TelegramMessage,
  TelegramUser,
} from '../lib/telegram';
import type {
  BotSettingsRow,
  BotUserRow,
  CategoryRow,
  Env,
  PlanRow,
  ServiceTypeRow,
} from '../types';
import { deliverOrderItems, type DeliverableOrder } from './delivery';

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
  created_at: string;
}

interface PendingTopupRow {
  id: number;
  topup_code: string;
  user_telegram_id: string;
  amount_toman: number;
  created_at: string;
}

export async function upsertBotUser(db: D1Database, user: TelegramUser): Promise<BotUserRow> {
  const fullName = [user.first_name, user.last_name].filter(Boolean).join(' ').trim() || null;
  const username = user.username ?? null;
  const tgId = String(user.id);

  await db
    .prepare(
      `INSERT INTO bot_users (telegram_id, username, full_name, last_seen_at)
       VALUES (?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
       ON CONFLICT(telegram_id) DO UPDATE SET
         username = excluded.username,
         full_name = excluded.full_name,
         last_seen_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`
    )
    .bind(tgId, username, fullName)
    .run();

  const row = await db
    .prepare(
      'SELECT telegram_id, username, full_name, wallet_balance_toman, created_at, last_seen_at FROM bot_users WHERE telegram_id = ?'
    )
    .bind(tgId)
    .first<BotUserRow>();

  return (
    row ?? {
      telegram_id: tgId,
      username,
      full_name: fullName,
      wallet_balance_toman: 0,
      created_at: new Date().toISOString(),
      last_seen_at: new Date().toISOString(),
    }
  );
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
  userId: string,
  editMessageId?: number
): Promise<void> {
  const [{ results }, userRow] = await Promise.all([
    db
      .prepare(
        'SELECT id, title, emoji, sort_order, is_active FROM categories WHERE is_active = 1 ORDER BY sort_order ASC, id ASC'
      )
      .all<CategoryRow>(),
    db
      .prepare('SELECT wallet_balance_toman FROM bot_users WHERE telegram_id = ?')
      .bind(userId)
      .first<{ wallet_balance_toman: number }>(),
  ]);

  const categories = results ?? [];
  const balance = userRow?.wallet_balance_toman ?? 0;

  const keyboard: InlineKeyboardButton[][] = categories.map((cat) => [
    {
      text: rtl(`${cat.emoji ? `${cat.emoji} ` : ''}${rtlIsolate(cat.title)}`),
      callback_data: `cat:${cat.id}`,
    },
  ]);

  keyboard.push([
    { text: rtl(`💰 کیف پول (موجودی: ${formatToman(balance)})`), callback_data: 'wallet' },
  ]);
  keyboard.push([
    { text: rtl('👤 پروفایل'), callback_data: 'profile' },
    { text: rtl('🎧 پشتیبانی'), callback_data: 'support' },
  ]);

  const text = [
    '🛒 <b>به فروشگاه تک‌مارکت خوش آمدید!</b>',
    '',
    categories.length > 0
      ? 'لطفاً دسته‌بندی یا بخش مورد نظر خود را انتخاب کنید:'
      : 'در حال حاضر دسته‌بندی فعالی ثبت نشده است. می‌توانید از بخش کیف پول یا پشتیبانی استفاده کنید:',
  ].join('\n');

  await safeSendOrEdit(telegram, chatId, text, editMessageId, keyboard);
}

export async function sendCategoryServiceTypes(
  db: D1Database,
  telegram: TelegramClient,
  chatId: number | string,
  userId: string,
  categoryId: number,
  editMessageId?: number
): Promise<void> {
  const category = await db
    .prepare('SELECT id, title, emoji FROM categories WHERE id = ? AND is_active = 1')
    .bind(categoryId)
    .first<Pick<CategoryRow, 'id' | 'title' | 'emoji'>>();

  if (!category) {
    await sendMainMenu(db, telegram, chatId, userId, editMessageId);
    return;
  }

  const { results } = await db
    .prepare(
      'SELECT id, category_id, title, emoji, sort_order, is_active FROM service_types WHERE category_id = ? AND is_active = 1 ORDER BY sort_order ASC, id ASC'
    )
    .bind(categoryId)
    .all<ServiceTypeRow>();

  const types = results ?? [];
  const keyboard: InlineKeyboardButton[][] = types.map((t) => [
    {
      text: rtl(`${t.emoji ? `${t.emoji} ` : ''}${rtlIsolate(t.title)}`),
      callback_data: `type:${t.id}`,
    },
  ]);

  keyboard.push([{ text: rtl('🔙 بازگشت'), callback_data: 'menu' }]);

  const header = rtl(
    `${category.emoji ? `${escapeHtml(category.emoji)} ` : ''}<b>${rtlIsolate(escapeHtml(category.title))}</b>`
  );
  const text =
    types.length > 0
      ? `${header}\n\nلطفاً نوع سرویس مورد نظر را انتخاب کنید:`
      : `${header}\n\nدر حال حاضر سرویسی در این دسته‌بندی فعال نیست.`;

  await safeSendOrEdit(telegram, chatId, text, editMessageId, keyboard);
}

export async function sendServiceTypePlans(
  db: D1Database,
  telegram: TelegramClient,
  chatId: number | string,
  userId: string,
  serviceTypeId: number,
  editMessageId?: number
): Promise<void> {
  const serviceType = await db
    .prepare(
      `SELECT st.id, st.category_id, st.title, st.emoji
       FROM service_types st
       JOIN categories c ON c.id = st.category_id
       WHERE st.id = ? AND st.is_active = 1 AND c.is_active = 1`
    )
    .bind(serviceTypeId)
    .first<Pick<ServiceTypeRow, 'id' | 'category_id' | 'title' | 'emoji'>>();

  if (!serviceType) {
    await sendMainMenu(db, telegram, chatId, userId, editMessageId);
    return;
  }

  const { results } = await db
    .prepare(
      `SELECT p.id, p.category_id, p.service_type_id, p.title, p.description, p.price_toman,
              p.delivery_type, p.gift_plan_id, p.stock_limit, p.is_active, p.sort_order,
              CASE WHEN p.delivery_type = 'auto_stock'
                THEN (SELECT COUNT(*) FROM inventory i WHERE i.plan_id = p.id AND i.status = 'available')
                ELSE NULL
              END AS available_stock
       FROM plans p
       WHERE p.service_type_id = ? AND p.is_active = 1
       ORDER BY p.sort_order ASC, p.id ASC`
    )
    .bind(serviceTypeId)
    .all<PlanWithStock>();

  const plans = results ?? [];
  const keyboard: InlineKeyboardButton[][] = [];

  for (const plan of plans) {
    const priceLabel = formatToman(plan.price_toman);
    let label = `${rtlIsolate(plan.title)} \u200F— ${rtlIsolate(priceLabel)}`;
    if (plan.delivery_type === 'auto_stock') {
      const stock = plan.available_stock ?? 0;
      label += stock > 0 ? ` (موجودی: ${toPersianDigits(stock)})` : ' (ناموجود)';
    }
    keyboard.push([{ text: rtl(label), callback_data: `plan:${plan.id}` }]);
  }

  keyboard.push([{ text: rtl('🔙 بازگشت'), callback_data: `cat:${serviceType.category_id}` }]);

  const header = rtl(
    `${serviceType.emoji ? `${escapeHtml(serviceType.emoji)} ` : ''}<b>${rtlIsolate(escapeHtml(serviceType.title))}</b>`
  );
  const text =
    plans.length > 0
      ? `${header}\n\nلطفاً پلن مورد نظر خود را انتخاب کنید:`
      : `${header}\n\nدر حال حاضر پلن فعالی برای این سرویس موجود نیست.`;

  await safeSendOrEdit(telegram, chatId, text, editMessageId, keyboard);
}

export async function sendPlanDetails(
  db: D1Database,
  telegram: TelegramClient,
  chatId: number | string,
  userId: string,
  planId: number,
  editMessageId?: number
): Promise<void> {
  const [plan, userRow] = await Promise.all([
    db
      .prepare(
        'SELECT id, category_id, service_type_id, title, description, price_toman, delivery_type, stock_limit, is_active FROM plans WHERE id = ? AND is_active = 1'
      )
      .bind(planId)
      .first<PlanRow>(),
    db
      .prepare('SELECT wallet_balance_toman FROM bot_users WHERE telegram_id = ?')
      .bind(userId)
      .first<{ wallet_balance_toman: number }>(),
  ]);

  if (!plan) {
    await sendMainMenu(db, telegram, chatId, userId, editMessageId);
    return;
  }

  let availableStock: number | null = null;
  if (plan.delivery_type === 'auto_stock') {
    availableStock = await getAvailableStock(db, plan.id);
  }

  const outOfStock = plan.delivery_type === 'auto_stock' && (availableStock ?? 0) <= 0;
  const walletBalance = userRow?.wallet_balance_toman ?? 0;

  const lines = [
    rtl(`📦 <b>${rtlIsolate(escapeHtml(plan.title))}</b>`),
    '',
    ...(plan.description ? [rtl(escapeHtml(plan.description)), ''] : []),
    rtl(`💰 قیمت: <b>${formatToman(plan.price_toman)}</b>`),
    rtl(`👛 موجودی کیف پول شما: <b>${formatToman(walletBalance)}</b>`),
    ...(plan.delivery_type === 'auto_stock'
      ? [
          outOfStock
            ? rtl('⚠️ وضعیت موجودی: <b>ناموجود</b>')
            : rtl(`📊 موجودی انبار: <b>${toPersianDigits(availableStock ?? 0)} عدد</b>`),
        ]
      : [rtl('🚚 نحوه تحویل: <b>تحویل توسط پشتیبانی پس از تایید</b>')]),
  ];

  const keyboard: InlineKeyboardButton[][] = [];
  if (!outOfStock) {
    keyboard.push([{ text: rtl('💳 پرداخت کارت به کارت'), callback_data: `order_card:${plan.id}` }]);
    if (walletBalance >= plan.price_toman) {
      keyboard.push([{ text: rtl('💰 پرداخت آنی از کیف پول'), callback_data: `order_wallet:${plan.id}` }]);
    }
  }
  const backCallback = plan.service_type_id
    ? `type:${plan.service_type_id}`
    : `cat:${plan.category_id}`;
  keyboard.push([{ text: rtl('🔙 بازگشت'), callback_data: backCallback }]);

  await safeSendOrEdit(telegram, chatId, lines.join('\n'), editMessageId, keyboard);
}

export async function createPendingCardOrder(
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
            plan_id, amount_toman, payment_method, status
          ) VALUES (?, ?, ?, ?, ?, ?, 'card', 'pending_receipt')`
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

export async function payOrderWithWallet(
  env: Env,
  telegram: TelegramClient,
  settings: BotSettingsRow,
  callbackQuery: TelegramCallbackQuery,
  planId: number
): Promise<void> {
  const user = callbackQuery.from;
  const userId = String(user.id);

  const plan = await env.DB.prepare(
    'SELECT id, category_id, title, price_toman, delivery_type, gift_plan_id, is_active FROM plans WHERE id = ? AND is_active = 1'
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
    const stock = await getAvailableStock(env.DB, plan.id);
    if (stock <= 0) {
      await telegram.answerCallbackQuery(callbackQuery.id, {
        text: 'موجودی این پلن در حال حاضر به اتمام رسیده است.',
        show_alert: true,
      });
      return;
    }
  }

  // Atomic wallet balance deduction
  const deductRes = await env.DB.prepare(
    `UPDATE bot_users
     SET wallet_balance_toman = wallet_balance_toman - ?
     WHERE telegram_id = ? AND wallet_balance_toman >= ?`
  )
    .bind(plan.price_toman, userId, plan.price_toman)
    .run();

  if ((deductRes.meta.changes ?? 0) === 0) {
    await telegram.answerCallbackQuery(callbackQuery.id, {
      text: 'موجودی کیف پول شما کافی نیست.',
      show_alert: true,
    });
    return;
  }

  const fullName = [user.first_name, user.last_name].filter(Boolean).join(' ').trim();
  const username = user.username ?? null;
  let orderId: number | null = null;
  let orderCode = '';

  for (let attempt = 0; attempt < 5; attempt++) {
    orderCode = generateOrderCode();
    try {
      const created = await env.DB.prepare(
        `INSERT INTO orders (
          order_code, user_telegram_id, user_username, user_full_name,
          plan_id, amount_toman, payment_method, status
        ) VALUES (?, ?, ?, ?, ?, ?, 'wallet', 'approved')
        RETURNING id`
      )
        .bind(orderCode, userId, username, fullName || null, plan.id, plan.price_toman)
        .first<{ id: number }>();

      if (created) {
        orderId = created.id;
        break;
      }
    } catch {
      // Retry on rare order_code collision
    }
  }

  if (orderId === null) {
    // Refund wallet if insert failed
    await env.DB.prepare(
      'UPDATE bot_users SET wallet_balance_toman = wallet_balance_toman + ? WHERE telegram_id = ?'
    )
      .bind(plan.price_toman, userId)
      .run();

    await telegram.answerCallbackQuery(callbackQuery.id, {
      text: 'خطا در ثبت سفارش. مبلغ به کیف پول بازگشت.',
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

  await telegram.answerCallbackQuery(callbackQuery.id, {
    text: `سفارش ${orderCode} از کیف پول پرداخت شد.`,
  });

  if (order) {
    await deliverOrderItems(env, telegram, order, settings);
  }

  await logAudit(env.DB, `tg:${userId}`, 'ORDER_WALLET_PAID', {
    order_id: orderId,
    order_code: orderCode,
    plan_id: plan.id,
    amount_toman: plan.price_toman,
  });
}

// Wallet & Top-up Flow
export async function sendWalletMenu(
  db: D1Database,
  telegram: TelegramClient,
  chatId: number | string,
  userId: string,
  editMessageId?: number
): Promise<void> {
  const userRow = await db
    .prepare('SELECT wallet_balance_toman FROM bot_users WHERE telegram_id = ?')
    .bind(userId)
    .first<{ wallet_balance_toman: number }>();

  const balance = userRow?.wallet_balance_toman ?? 0;

  const text = [
    '💰 <b>کیف پول تک‌مارکت</b>',
    '',
    `موجودی فعلی شما: <b>${formatToman(balance)}</b>`,
    '',
    'برای شارژ کیف پول، یکی از مبالغ زیر را انتخاب کنید یا مبلغ دلخواه را وارد نمایید:',
  ].join('\n');

  const keyboard: InlineKeyboardButton[][] = [
    [
      { text: rtl('۱۰۰,۰۰۰ تومان'), callback_data: 'topup_amt:100000' },
      { text: rtl('۲۵۰,۰۰۰ تومان'), callback_data: 'topup_amt:250000' },
    ],
    [
      { text: rtl('۵۰۰,۰۰۰ تومان'), callback_data: 'topup_amt:500000' },
      { text: rtl('۱,۰۰۰,۰۰۰ تومان'), callback_data: 'topup_amt:1000000' },
    ],
    [{ text: rtl('✏️ مبلغ دلخواه'), callback_data: 'topup_custom' }],
    [{ text: rtl('🔙 بازگشت به منوی اصلی'), callback_data: 'menu' }],
  ];

  await safeSendOrEdit(telegram, chatId, text, editMessageId, keyboard);
}

export async function createPendingTopup(
  db: D1Database,
  telegram: TelegramClient,
  settings: BotSettingsRow,
  chatId: number | string,
  userId: string,
  amountToman: number
): Promise<void> {
  let topupCode = '';
  let inserted = false;

  for (let attempt = 0; attempt < 5; attempt++) {
    topupCode = `W-${generateOrderCode().slice(3)}`;
    try {
      await db
        .prepare(
          `INSERT INTO wallet_topups (topup_code, user_telegram_id, amount_toman, status)
           VALUES (?, ?, ?, 'pending_receipt')`
        )
        .bind(topupCode, userId, amountToman)
        .run();
      inserted = true;
      break;
    } catch {
      // Retry on rare collision
    }
  }

  if (!inserted) {
    await telegram.sendMessage(chatId, 'خطا در ثبت درخواست شارژ. لطفاً دوباره تلاش کنید.');
    return;
  }

  const cardNumberDisplay = settings.card_number
    ? `<code>${escapeHtml(settings.card_number)}</code>`
    : '<i>تنظیم نشده (با پشتیبانی هماهنگ کنید)</i>';
  const cardOwnerDisplay = settings.card_owner
    ? escapeHtml(settings.card_owner)
    : '<i>تنظیم نشده</i>';

  const text = [
    '💳 <b>درخواست شارژ کیف پول ثبت شد</b>',
    '',
    `کد پیگیری: <code>${escapeHtml(topupCode)}</code>`,
    `مبلغ شارژ: <b>${formatToman(amountToman)}</b>`,
    '',
    `شماره کارت: ${cardNumberDisplay}`,
    `به نام: <b>${cardOwnerDisplay}</b>`,
    '',
    '📸 لطفاً پس از واریز، <b>تصویر رسید پرداخت</b> را همینجا ارسال کنید.',
  ].join('\n');

  await telegram.sendMessage(chatId, text);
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

  const [pendingOrder, pendingTopup] = await Promise.all([
    db
      .prepare(
        `SELECT o.id, o.order_code, o.user_telegram_id, o.user_username, o.user_full_name,
                o.plan_id, o.amount_toman, o.created_at, p.title AS plan_title
         FROM orders o
         JOIN plans p ON p.id = o.plan_id
         WHERE o.user_telegram_id = ? AND o.status = 'pending_receipt'
         ORDER BY o.id DESC
         LIMIT 1`
      )
      .bind(userId)
      .first<PendingOrderWithPlan>(),
    db
      .prepare(
        `SELECT id, topup_code, user_telegram_id, amount_toman, created_at
         FROM wallet_topups
         WHERE user_telegram_id = ? AND status = 'pending_receipt'
         ORDER BY id DESC
         LIMIT 1`
      )
      .bind(userId)
      .first<PendingTopupRow>(),
  ]);

  if (!pendingOrder && !pendingTopup) {
    await telegram.sendMessage(
      message.chat.id,
      '⚠️ شما سفارش یا درخواست شارژ در انتظار پرداختی ندارید. برای شروع دستور /start را ارسال کنید.'
    );
    return;
  }

  const highestResPhoto = message.photo[message.photo.length - 1]!;
  const useTopup =
    pendingTopup &&
    (!pendingOrder || pendingTopup.created_at >= pendingOrder.created_at);

  const userFullName =
    [message.from.first_name, message.from.last_name].filter(Boolean).join(' ').trim() ||
    'نامشخص';
  const usernamePart = message.from.username
    ? `@${escapeHtml(message.from.username)}`
    : `<code>${escapeHtml(userId)}</code>`;

  if (useTopup && pendingTopup) {
    const updateRes = await db
      .prepare(
        `UPDATE wallet_topups
         SET receipt_file_id = ?,
             status = 'pending_approval',
             updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE id = ? AND status = 'pending_receipt'`
      )
      .bind(highestResPhoto.file_id, pendingTopup.id)
      .run();

    if ((updateRes.meta.changes ?? 0) === 0) {
      await telegram.sendMessage(message.chat.id, '⚠️ وضعیت این درخواست قبلاً تغییر کرده است.');
      return;
    }

    if (settings.admin_group_id) {
      const adminCaption = [
        '💰 <b>درخواست شارژ کیف پول — در انتظار تایید</b>',
        '',
        `🧾 کد پیگیری: <code>${escapeHtml(pendingTopup.topup_code)}</code>`,
        `👤 کاربر: <b>${escapeHtml(userFullName)}</b> (${usernamePart})`,
        `🆔 شناسه کاربر: <code>${escapeHtml(userId)}</code>`,
        `💵 مبلغ شارژ: <b>${formatToman(pendingTopup.amount_toman)}</b>`,
      ].join('\n');

      const groupMsg = await telegram.sendPhoto(
        settings.admin_group_id,
        highestResPhoto.file_id,
        adminCaption,
        {
          reply_markup: {
            inline_keyboard: [
              [
                { text: '✅ تایید شارژ', callback_data: `topup_approve:${pendingTopup.id}` },
                { text: '❌ رد', callback_data: `topup_reject:${pendingTopup.id}` },
              ],
            ],
          },
        }
      );

      await db
        .prepare('UPDATE wallet_topups SET group_message_id = ? WHERE id = ?')
        .bind(String(groupMsg.message_id), pendingTopup.id)
        .run();
    }

    await telegram.sendMessage(
      message.chat.id,
      [
        '✅ <b>رسید شارژ کیف پول دریافت شد!</b>',
        '',
        `🧾 کد پیگیری: <code>${escapeHtml(pendingTopup.topup_code)}</code>`,
        'پس از تایید ادمین، مبلغ به کیف پول شما اضافه خواهد شد.',
      ].join('\n')
    );
    return;
  }

  if (!pendingOrder) return;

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

  if (settings.admin_group_id) {
    const adminCaption = [
      '📥 <b>سفارش جدید — در انتظار تایید</b>',
      '',
      `🧾 کد سفارش: <code>${escapeHtml(pendingOrder.order_code)}</code>`,
      `👤 کاربر: <b>${escapeHtml(pendingOrder.user_full_name || userFullName)}</b> (${usernamePart})`,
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

// Profile & Support
export async function sendProfile(
  db: D1Database,
  telegram: TelegramClient,
  chatId: number | string,
  userId: string,
  editMessageId?: number
): Promise<void> {
  const [userRow, approvedAgg, recentOrdersRes] = await Promise.all([
    db
      .prepare(
        'SELECT telegram_id, username, full_name, wallet_balance_toman, created_at FROM bot_users WHERE telegram_id = ?'
      )
      .bind(userId)
      .first<BotUserRow>(),
    db
      .prepare("SELECT COUNT(*) AS count FROM orders WHERE user_telegram_id = ? AND status = 'approved'")
      .bind(userId)
      .first<{ count: number }>(),
    db
      .prepare(
        `SELECT o.id, o.order_code, o.amount_toman, o.status, p.title AS plan_title
         FROM orders o
         JOIN plans p ON p.id = o.plan_id
         WHERE o.user_telegram_id = ?
         ORDER BY o.id DESC
         LIMIT 5`
      )
      .bind(userId)
      .all<{ id: number; order_code: string; amount_toman: number; status: string; plan_title: string }>(),
  ]);

  const recentOrders = recentOrdersRes.results ?? [];
  const joinDate = userRow?.created_at
    ? toPersianDigits(userRow.created_at.slice(0, 10))
    : '—';

  const statusFa: Record<string, string> = {
    pending_receipt: 'در انتظار رسید',
    pending_approval: 'در انتظار تایید',
    approved: 'تاییدشده',
    rejected: 'ردشده',
  };

  const lines = [
    '👤 <b>پروفایل کاربری</b>',
    '',
    `نام: <b>${escapeHtml(userRow?.full_name || 'نامشخص')}</b>`,
    `شناسه تلگرام: <code>${escapeHtml(userId)}</code>`,
    `تاریخ عضویت: ${joinDate}`,
    `موجودی کیف پول: <b>${formatToman(userRow?.wallet_balance_toman ?? 0)}</b>`,
    `سفارش‌های تاییدشده: <b>${toPersianDigits(approvedAgg?.count ?? 0)}</b>`,
  ];

  const keyboard: InlineKeyboardButton[][] = [];
  if (recentOrders.length > 0) {
    lines.push('', '🧾 <b>آخرین سفارش‌ها:</b>');
    for (const o of recentOrders) {
      lines.push(
        `• <code>${escapeHtml(o.order_code)}</code> — ${escapeHtml(o.plan_title)} (${statusFa[o.status] ?? o.status})`
      );
      if (o.status === 'approved') {
        keyboard.push([
          { text: rtl(`🔑 مشاهده تحویل ${o.order_code}`), callback_data: `view_order:${o.id}` },
        ]);
      }
    }
  }

  keyboard.push([{ text: rtl('🔙 بازگشت به منوی اصلی'), callback_data: 'menu' }]);

  await safeSendOrEdit(telegram, chatId, lines.join('\n'), editMessageId, keyboard);
}

export async function sendOrderDeliveredItems(
  db: D1Database,
  telegram: TelegramClient,
  callbackQuery: TelegramCallbackQuery,
  orderId: number
): Promise<void> {
  const userId = String(callbackQuery.from.id);
  const order = await db
    .prepare(
      `SELECT o.id, o.order_code, p.title AS plan_title
       FROM orders o
       JOIN plans p ON p.id = o.plan_id
       WHERE o.id = ? AND o.user_telegram_id = ? AND o.status = 'approved'`
    )
    .bind(orderId, userId)
    .first<{ id: number; order_code: string; plan_title: string }>();

  if (!order) {
    await telegram.answerCallbackQuery(callbackQuery.id, {
      text: 'سفارش یافت نشد.',
      show_alert: true,
    });
    return;
  }

  const { results } = await db
    .prepare('SELECT content FROM inventory WHERE order_id = ? ORDER BY id ASC')
    .bind(order.id)
    .all<{ content: string }>();

  const items = results ?? [];
  await telegram.answerCallbackQuery(callbackQuery.id);

  if (items.length === 0) {
    await telegram.sendMessage(
      userId,
      `🧾 سفارش <code>${escapeHtml(order.order_code)}</code> (${escapeHtml(order.plan_title)}) به‌صورت دستی توسط پشتیبانی تحویل می‌شود.`
    );
    return;
  }

  const lines = [
    `🔑 <b>اطلاعات تحویل سفارش ${escapeHtml(order.order_code)}</b>`,
    `📦 پلن: <b>${escapeHtml(order.plan_title)}</b>`,
    '',
    ...items.map((item) => `<pre>${escapeHtml(item.content)}</pre>`),
  ];

  await telegram.sendMessage(userId, lines.join('\n'));
}

export async function sendSupport(
  telegram: TelegramClient,
  settings: BotSettingsRow,
  chatId: number | string,
  editMessageId?: number
): Promise<void> {
  const supportText = settings.support_text?.trim()
    ? escapeHtml(settings.support_text.trim())
    : 'برای پیگیری سفارش‌ها یا راهنمایی خرید، با تیم پشتیبانی در ارتباط باشید.';

  const usernameClean = settings.support_username?.trim().replace(/^@+/, '');

  const lines = [
    '🎧 <b>پشتیبانی تک‌مارکت</b>',
    '',
    supportText,
    ...(usernameClean ? ['', `💬 آیدی پشتیبانی: @${escapeHtml(usernameClean)}`] : []),
  ];

  const keyboard: InlineKeyboardButton[][] = [
    [{ text: rtl('🔙 بازگشت به منوی اصلی'), callback_data: 'menu' }],
  ];

  await safeSendOrEdit(telegram, chatId, lines.join('\n'), editMessageId, keyboard);
}
