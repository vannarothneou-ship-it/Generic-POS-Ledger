import crypto from 'node:crypto';
import type { TelegramBotType } from '../telegram-khqr-types';

export interface TelegramInlineKeyboardButton {
  text: string;
  callback_data: string;
}

export interface TelegramInlineKeyboardMarkup {
  inline_keyboard: TelegramInlineKeyboardButton[][];
}

export interface TelegramPhotoSize {
  file_id: string;
  width: number;
  height: number;
  file_size?: number;
}

export interface TelegramUser {
  id: number;
  first_name?: string;
  last_name?: string;
  username?: string;
}

export interface TelegramMessage {
  message_id: number;
  from?: TelegramUser;
  chat: {
    id: number | string;
    type?: string;
  };
  date?: number;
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

export interface TelegramApiCallResult<T = unknown> {
  ok: boolean;
  result?: T;
  description?: string;
}

export type TelegramTransport = (params: {
  botType: TelegramBotType;
  method: string;
  payload: Record<string, unknown>;
  photoBuffer?: Buffer;
  filename?: string;
}) => Promise<TelegramApiCallResult>;

let customTransport: TelegramTransport | null = null;

/**
 * Allows automated tests to intercept outgoing Telegram API calls cleanly.
 */
export function setTelegramTransportForTesting(transport: TelegramTransport | null): void {
  customTransport = transport;
}

export function getTelegramBotToken(botType: TelegramBotType): string {
  if (botType === 'CUSTOMER') {
    return (process.env.TELEGRAM_CUSTOMER_BOT_TOKEN || '').trim();
  }
  return (process.env.TELEGRAM_ADMIN_BOT_TOKEN || '').trim();
}

export function getTelegramWebhookSecret(botType: TelegramBotType): string {
  if (botType === 'CUSTOMER') {
    return (process.env.TELEGRAM_CUSTOMER_WEBHOOK_SECRET || '').trim();
  }
  return (process.env.TELEGRAM_ADMIN_WEBHOOK_SECRET || '').trim();
}

export function getTelegramAdminChatId(): string {
  return (process.env.TELEGRAM_ADMIN_CHAT_ID || '').trim();
}

export function timingSafeSecretEquals(provided: string, expected: string): boolean {
  const a = String(provided || '');
  const b = String(expected || '');
  if (!a || !b) return false;
  const hashA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const hashB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

export function verifyTelegramWebhookSecret(
  botType: TelegramBotType,
  providedHeader: string | string[] | undefined
): boolean {
  const expected = getTelegramWebhookSecret(botType);
  if (!expected) return false;
  const provided = Array.isArray(providedHeader) ? providedHeader[0] : providedHeader;
  if (!provided || typeof provided !== 'string') return false;
  return timingSafeSecretEquals(provided.trim(), expected);
}

export function escapeTelegramHtml(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

async function callTelegramJsonApi<T = unknown>(
  botType: TelegramBotType,
  method: string,
  payload: Record<string, unknown>
): Promise<TelegramApiCallResult<T>> {
  if (customTransport) {
    return (await customTransport({ botType, method, payload })) as TelegramApiCallResult<T>;
  }

  const token = getTelegramBotToken(botType);
  if (!token) {
    return {
      ok: false,
      description: `Missing ${botType === 'CUSTOMER' ? 'TELEGRAM_CUSTOMER_BOT_TOKEN' : 'TELEGRAM_ADMIN_BOT_TOKEN'}`,
    };
  }

  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(12_000),
    });
    const json = (await res.json()) as TelegramApiCallResult<T>;
    return json;
  } catch (err) {
    return {
      ok: false,
      description: err instanceof Error ? err.message : 'Telegram network request failed.',
    };
  }
}

export async function sendTelegramMessage(params: {
  botType: TelegramBotType;
  chatId: string | number;
  text: string;
  replyMarkup?: TelegramInlineKeyboardMarkup;
  parseMode?: 'HTML';
}): Promise<TelegramApiCallResult> {
  return callTelegramJsonApi(params.botType, 'sendMessage', {
    chat_id: String(params.chatId),
    text: params.text.slice(0, 4096),
    parse_mode: params.parseMode ?? 'HTML',
    disable_web_page_preview: true,
    ...(params.replyMarkup ? { reply_markup: params.replyMarkup } : {}),
  });
}

export async function sendTelegramPhoto(params: {
  botType: TelegramBotType;
  chatId: string | number;
  photoBuffer: Buffer;
  filename?: string;
  caption?: string;
  replyMarkup?: TelegramInlineKeyboardMarkup;
  parseMode?: 'HTML';
}): Promise<TelegramApiCallResult> {
  if (customTransport) {
    return customTransport({
      botType: params.botType,
      method: 'sendPhoto',
      payload: {
        chat_id: String(params.chatId),
        caption: params.caption ?? '',
        parse_mode: params.parseMode ?? 'HTML',
        ...(params.replyMarkup ? { reply_markup: params.replyMarkup } : {}),
      },
      photoBuffer: params.photoBuffer,
      filename: params.filename ?? 'khqr.png',
    });
  }

  const token = getTelegramBotToken(params.botType);
  if (!token) {
    return {
      ok: false,
      description: `Missing ${params.botType === 'CUSTOMER' ? 'TELEGRAM_CUSTOMER_BOT_TOKEN' : 'TELEGRAM_ADMIN_BOT_TOKEN'}`,
    };
  }

  try {
    const form = new FormData();
    form.append('chat_id', String(params.chatId));
    form.append(
      'photo',
      new Blob([new Uint8Array(params.photoBuffer)], { type: 'image/png' }),
      params.filename ?? 'khqr.png'
    );
    if (params.caption) {
      form.append('caption', params.caption.slice(0, 1024));
      form.append('parse_mode', params.parseMode ?? 'HTML');
    }
    if (params.replyMarkup) {
      form.append('reply_markup', JSON.stringify(params.replyMarkup));
    }

    const res = await fetch(`https://api.telegram.org/bot${token}/sendPhoto`, {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(15_000),
    });
    return (await res.json()) as TelegramApiCallResult;
  } catch (err) {
    return {
      ok: false,
      description: err instanceof Error ? err.message : 'Telegram sendPhoto failed.',
    };
  }
}

export async function answerTelegramCallbackQuery(params: {
  botType: TelegramBotType;
  callbackQueryId: string;
  text?: string;
  showAlert?: boolean;
}): Promise<TelegramApiCallResult> {
  return callTelegramJsonApi(params.botType, 'answerCallbackQuery', {
    callback_query_id: params.callbackQueryId,
    ...(params.text ? { text: params.text.slice(0, 200) } : {}),
    ...(params.showAlert ? { show_alert: true } : {}),
  });
}

export async function getTelegramFileBuffer(params: {
  botType: TelegramBotType;
  fileId: string;
  maxBytes?: number;
}): Promise<{ buffer: Buffer; mimeType: string } | null> {
  const maxBytes = params.maxBytes ?? 5 * 1024 * 1024;
  const fileInfo = await callTelegramJsonApi<{ file_path?: string; file_size?: number }>(
    params.botType,
    'getFile',
    { file_id: params.fileId }
  );
  if (!fileInfo.ok || !fileInfo.result?.file_path) return null;
  if (fileInfo.result.file_size && fileInfo.result.file_size > maxBytes) {
    throw new Error('Slip image exceeds maximum allowed size (5 MB).');
  }

  if (customTransport) {
    return { buffer: Buffer.from('mock-image'), mimeType: 'image/jpeg' };
  }

  const token = getTelegramBotToken(params.botType);
  if (!token) return null;

  const filePath = fileInfo.result.file_path.replace(/^\/+/, '');
  const res = await fetch(`https://api.telegram.org/file/bot${token}/${filePath}`, {
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) return null;

  const arrBuf = await res.arrayBuffer();
  if (arrBuf.byteLength > maxBytes) {
    throw new Error('Slip image exceeds maximum allowed size (5 MB).');
  }

  const ext = filePath.split('.').pop()?.toLowerCase();
  const mimeType =
    ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg';

  return { buffer: Buffer.from(arrBuf), mimeType };
}
