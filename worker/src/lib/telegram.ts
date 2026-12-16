export interface TelegramUser {
  id: number;
  is_bot: boolean;
  first_name: string;
  last_name?: string;
  username?: string;
}

export interface TelegramChat {
  id: number;
  type: 'private' | 'group' | 'supergroup' | 'channel';
  title?: string;
  username?: string;
}

export interface TelegramPhotoSize {
  file_id: string;
  file_unique_id: string;
  width: number;
  height: number;
  file_size?: number;
}

export interface TelegramMessage {
  message_id: number;
  from?: TelegramUser;
  chat: TelegramChat;
  date: number;
  text?: string;
  caption?: string;
  photo?: TelegramPhotoSize[];
}

export interface TelegramCallbackQuery {
  id: string;
  from: TelegramUser;
  message?: TelegramMessage;
  data?: string;
}

export interface TelegramUpdate {
  update_id: number;
  message?: TelegramMessage;
  callback_query?: TelegramCallbackQuery;
}

export interface InlineKeyboardButton {
  text: string;
  callback_data?: string;
  url?: string;
}

export interface InlineKeyboardMarkup {
  inline_keyboard: InlineKeyboardButton[][];
}

interface TelegramApiResponse<T> {
  ok: boolean;
  result?: T;
  description?: string;
}

export class TelegramClient {
  private readonly baseUrl: string;

  constructor(botToken: string) {
    this.baseUrl = `https://api.telegram.org/bot${botToken}`;
  }

  private async call<T>(method: string, payload: Record<string, unknown>): Promise<T> {
    const res = await fetch(`${this.baseUrl}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    const data = (await res.json()) as TelegramApiResponse<T>;
    if (!res.ok || !data.ok || data.result === undefined) {
      throw new Error(`Telegram API ${method} failed: ${data.description ?? res.statusText}`);
    }
    return data.result;
  }

  async sendMessage(
    chatId: string | number,
    text: string,
    options?: {
      reply_markup?: InlineKeyboardMarkup;
      parse_mode?: 'HTML';
    }
  ): Promise<TelegramMessage> {
    return this.call<TelegramMessage>('sendMessage', {
      chat_id: chatId,
      text,
      parse_mode: options?.parse_mode ?? 'HTML',
      ...(options?.reply_markup ? { reply_markup: options.reply_markup } : {}),
    });
  }

  async editMessageText(
    chatId: string | number,
    messageId: number,
    text: string,
    options?: {
      reply_markup?: InlineKeyboardMarkup;
      parse_mode?: 'HTML';
    }
  ): Promise<TelegramMessage | boolean> {
    return this.call<TelegramMessage | boolean>('editMessageText', {
      chat_id: chatId,
      message_id: messageId,
      text,
      parse_mode: options?.parse_mode ?? 'HTML',
      ...(options?.reply_markup ? { reply_markup: options.reply_markup } : {}),
    });
  }

  async editMessageCaption(
    chatId: string | number,
    messageId: number,
    caption: string,
    options?: {
      reply_markup?: InlineKeyboardMarkup;
      parse_mode?: 'HTML';
    }
  ): Promise<TelegramMessage | boolean> {
    return this.call<TelegramMessage | boolean>('editMessageCaption', {
      chat_id: chatId,
      message_id: messageId,
      caption,
      parse_mode: options?.parse_mode ?? 'HTML',
      ...(options?.reply_markup ? { reply_markup: options.reply_markup } : {}),
    });
  }

  async sendPhoto(
    chatId: string | number,
    photoFileId: string,
    caption: string,
    options?: {
      reply_markup?: InlineKeyboardMarkup;
      parse_mode?: 'HTML';
    }
  ): Promise<TelegramMessage> {
    return this.call<TelegramMessage>('sendPhoto', {
      chat_id: chatId,
      photo: photoFileId,
      caption,
      parse_mode: options?.parse_mode ?? 'HTML',
      ...(options?.reply_markup ? { reply_markup: options.reply_markup } : {}),
    });
  }

  async answerCallbackQuery(
    callbackQueryId: string,
    options?: {
      text?: string;
      show_alert?: boolean;
    }
  ): Promise<boolean> {
    return this.call<boolean>('answerCallbackQuery', {
      callback_query_id: callbackQueryId,
      ...(options?.text ? { text: options.text } : {}),
      ...(options?.show_alert !== undefined ? { show_alert: options.show_alert } : {}),
    });
  }
}
