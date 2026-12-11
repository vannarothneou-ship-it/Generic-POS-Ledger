import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  ALL_SESSIONS,
  isKhmerSession,
  SESSION_CONFIGS,
  type SessionId,
  type WindowReferenceRecord,
} from '../src/types/pos.ts';
import {
  DEFAULT_KH_CAPTION_TEMPLATE,
  DEFAULT_TELEGRAM_CHANNEL,
  DEFAULT_VN_CAPTION_TEMPLATE,
  formatTelegramCaption,
  type TelegramBotConfigRecord,
} from '../src/utils/telegramCaption.ts';
import { getOfficialResults, todayPhnomPenh } from './officialResultsService.ts';

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(JSON.stringify(body));
}

async function readJsonBody(req: IncomingMessage, maxBytes = 4_500_000): Promise<Record<string, unknown>> {
  const preParsed = (req as IncomingMessage & { body?: unknown }).body;
  if (preParsed && typeof preParsed === 'object' && !Buffer.isBuffer(preParsed)) {
    return preParsed as Record<string, unknown>;
  }
  if (typeof preParsed === 'string' && preParsed.trim()) {
    return JSON.parse(preParsed) as Record<string, unknown>;
  }
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      throw new Error('Request payload too large.');
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  return JSON.parse(raw) as Record<string, unknown>;
}

function getSupabaseRestConfig(): { url: string; serviceKey: string } | null {
  const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim().replace(/\/$/, '');
  const serviceKey = (
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    ''
  ).trim();
  if (!url || !serviceKey) return null;
  return { url, serviceKey };
}

async function fetchBotConfig(authHeader?: string): Promise<TelegramBotConfigRecord> {
  const fallback: TelegramBotConfigRecord = {
    id: 'default',
    channel_id: process.env.TELEGRAM_CHANNEL_ID?.trim() || DEFAULT_TELEGRAM_CHANNEL,
    enabled: true,
    vn_caption_template: DEFAULT_VN_CAPTION_TEMPLATE,
    kh_caption_template: DEFAULT_KH_CAPTION_TEMPLATE,
  };
  const sb = getSupabaseRestConfig();
  if (!sb) return fallback;
  try {
    const headers: Record<string, string> = {
      apikey: sb.serviceKey,
      Authorization: authHeader || `Bearer ${sb.serviceKey}`,
    };
    const r = await fetch(`${sb.url}/rest/v1/telegram_bot_config?id=eq.default&limit=1`, {
      headers,
      signal: AbortSignal.timeout(5000),
    });
    if (!r.ok) return fallback;
    const rows = (await r.json()) as TelegramBotConfigRecord[];
    if (Array.isArray(rows) && rows[0]) {
      return {
        ...fallback,
        ...rows[0],
        channel_id: rows[0].channel_id?.trim() || fallback.channel_id,
      };
    }
    return fallback;
  } catch {
    return fallback;
  }
}

async function fetchRecentPosts(authHeader?: string) {
  const sb = getSupabaseRestConfig();
  if (!sb) return [];
  try {
    const r = await fetch(
      `${sb.url}/rest/v1/telegram_posted_draws?order=posted_at.desc&limit=25`,
      {
        headers: {
          apikey: sb.serviceKey,
          Authorization: authHeader || `Bearer ${sb.serviceKey}`,
        },
        signal: AbortSignal.timeout(5000),
      }
    );
    if (!r.ok) return [];
    return (await r.json()) as Array<Record<string, unknown>>;
  } catch {
    return [];
  }
}

async function recordPostedDraw(
  params: {
    drawDate: string;
    sessionId: string;
    channelId: string;
    messageId: string | null;
    caption: string;
  },
  authHeader?: string
): Promise<void> {
  const sb = getSupabaseRestConfig();
  if (!sb) return;
  try {
    await fetch(`${sb.url}/rest/v1/telegram_posted_draws?on_conflict=draw_date,session_id,channel_id`, {
      method: 'POST',
      headers: {
        apikey: sb.serviceKey,
        Authorization: authHeader || `Bearer ${sb.serviceKey}`,
        'Content-Type': 'application/json',
        Prefer: 'resolution=merge-duplicates',
      },
      body: JSON.stringify({
        draw_date: params.drawDate,
        session_id: params.sessionId,
        channel_id: params.channelId,
        telegram_message_id: params.messageId,
        caption_used: params.caption,
        posted_at: new Date().toISOString(),
      }),
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    // Non-fatal logging error
  }
}

async function sendTelegramPhoto(params: {
  botToken: string;
  channelId: string;
  pngBuffer: Buffer;
  filename: string;
  caption: string;
}): Promise<{ ok: boolean; messageId: string | null; error?: string }> {
  const form = new FormData();
  form.append('chat_id', params.channelId);
  form.append('caption', params.caption);
  const blob = new Blob([new Uint8Array(params.pngBuffer)], { type: 'image/png' });
  form.append('photo', blob, params.filename);

  const resp = await fetch(`https://api.telegram.org/bot${params.botToken}/sendPhoto`, {
    method: 'POST',
    body: form,
    signal: AbortSignal.timeout(12_000),
  });
  const data = (await resp.json().catch(() => ({}))) as {
    ok?: boolean;
    description?: string;
    result?: { message_id?: number };
  };
  if (!resp.ok || !data.ok) {
    return {
      ok: false,
      messageId: null,
      error: data.description || `Telegram HTTP ${resp.status}`,
    };
  }
  return {
    ok: true,
    messageId: data.result?.message_id != null ? String(data.result.message_id) : null,
  };
}

async function sendTelegramMessage(params: {
  botToken: string;
  channelId: string;
  text: string;
}): Promise<{ ok: boolean; messageId: string | null; error?: string }> {
  const resp = await fetch(`https://api.telegram.org/bot${params.botToken}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: params.channelId,
      text: params.text,
      disable_web_page_preview: true,
    }),
    signal: AbortSignal.timeout(10_000),
  });
  const data = (await resp.json().catch(() => ({}))) as {
    ok?: boolean;
    description?: string;
    result?: { message_id?: number };
  };
  if (!resp.ok || !data.ok) {
    return {
      ok: false,
      messageId: null,
      error: data.description || `Telegram HTTP ${resp.status}`,
    };
  }
  return {
    ok: true,
    messageId: data.result?.message_id != null ? String(data.result.message_id) : null,
  };
}

function buildTextResultFallback(record: WindowReferenceRecord, caption: string): string {
  const lines: string[] = [caption, ''];
  for (const p of ['A', 'B', 'C', 'D', 'F', 'I', 'N', 'K', 'P', 'O', 'Z'] as const) {
    const c = record.posts?.[p];
    if (c && (c.twoDigit || c.threeDigit)) {
      lines.push(`${p}: ${c.twoDigit || '••'} - ${c.threeDigit || '•••'}`);
    }
  }
  return lines.join('\n').slice(0, 4000);
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? '/', 'http://localhost');
  const queryAction = url.searchParams.get('action') || '';
  const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim() || '';
  const authHeader =
    typeof req.headers.authorization === 'string' ? req.headers.authorization : undefined;

  if (req.method === 'GET' && queryAction === 'status') {
    const config = await fetchBotConfig(authHeader);
    const recentPosts = await fetchRecentPosts(authHeader);
    sendJson(res, 200, {
      ok: true,
      botConfigured: Boolean(botToken),
      config,
      recentPosts,
    });
    return;
  }

  // Cron trigger (used by GitHub Actions / Vercel Cron for 24/7 auto-posting)
  if (queryAction === 'cron') {
    const expectedSecret = process.env.TELEGRAM_CRON_SECRET?.trim() || process.env.CRON_SECRET?.trim();
    const providedSecret =
      (typeof req.headers['x-cron-secret'] === 'string' ? req.headers['x-cron-secret'] : '') ||
      url.searchParams.get('secret') ||
      '';
    if (expectedSecret && providedSecret !== expectedSecret) {
      sendJson(res, 401, { ok: false, error: 'Unauthorized cron call.' });
      return;
    }
    if (!botToken) {
      sendJson(res, 503, { ok: false, error: 'TELEGRAM_BOT_TOKEN is not configured on Vercel.' });
      return;
    }
    const config = await fetchBotConfig();
    if (!config.enabled) {
      sendJson(res, 200, { ok: true, skipped: true, reason: 'Bot is paused in settings.' });
      return;
    }
    const today = todayPhnomPenh();
    const recent = await fetchRecentPosts();
    const alreadyPosted = new Set(
      recent
        .filter((r) => r.draw_date === today && r.channel_id === config.channel_id)
        .map((r) => String(r.session_id))
    );

    const posted: string[] = [];
    for (const session of ALL_SESSIONS) {
      if (alreadyPosted.has(session)) continue;
      const result = await getOfficialResults({ date: today, session, refresh: false });
      if (!result.record || result.status === 'UNAVAILABLE' || !result.complete) continue;
      const template = isKhmerSession(session)
        ? config.kh_caption_template
        : config.vn_caption_template;
      const caption = formatTelegramCaption({
        template,
        dateISO: today,
        session,
        posts: result.record.posts,
      });
      const sent = await sendTelegramMessage({
        botToken,
        channelId: config.channel_id,
        text: buildTextResultFallback(result.record, caption),
      });
      if (sent.ok) {
        posted.push(session);
        await recordPostedDraw({
          drawDate: today,
          sessionId: session,
          channelId: config.channel_id,
          messageId: sent.messageId,
          caption,
        });
      }
    }
    sendJson(res, 200, { ok: true, date: today, channelId: config.channel_id, posted });
    return;
  }

  if (req.method !== 'POST') {
    sendJson(res, 405, { ok: false, error: 'Method not allowed.' });
    return;
  }

  let body: Record<string, unknown>;
  try {
    body = await readJsonBody(req);
  } catch (err) {
    sendJson(res, 400, {
      ok: false,
      error: err instanceof Error ? err.message : 'Invalid JSON body.',
    });
    return;
  }

  const action = String(body.action || queryAction || 'post-now');

  if (action === 'post-now') {
    if (!botToken) {
      sendJson(res, 503, {
        ok: false,
        error:
          'TELEGRAM_BOT_TOKEN is not set on Vercel yet. Add TELEGRAM_BOT_TOKEN in Vercel → Settings → Environment Variables.',
      });
      return;
    }

    const session = String(body.session || 'PM_1630') as SessionId;
    const date = String(body.date || todayPhnomPenh());
    if (!(session in SESSION_CONFIGS)) {
      sendJson(res, 400, { ok: false, error: 'Invalid session.' });
      return;
    }

    const config = await fetchBotConfig(authHeader);
    const channelId =
      typeof body.channelId === 'string' && body.channelId.trim()
        ? body.channelId.trim()
        : config.channel_id;
    const captionOverride =
      typeof body.caption === 'string' && body.caption.trim() ? body.caption.trim() : null;
    const imageBase64 = typeof body.imageBase64 === 'string' ? body.imageBase64.trim() : '';

    let caption = captionOverride;
    if (!caption) {
      const template = isKhmerSession(session)
        ? config.kh_caption_template
        : config.vn_caption_template;
      const official = await getOfficialResults({ date, session, refresh: false }).catch(() => null);
      caption = formatTelegramCaption({
        template,
        dateISO: date,
        session,
        posts: official?.record?.posts,
      });
    }

    const sent = imageBase64
      ? await sendTelegramPhoto({
          botToken,
          channelId,
          pngBuffer: Buffer.from(imageBase64, 'base64'),
          filename: `result-${date}-${session}.png`,
          caption,
        })
      : await sendTelegramMessage({
          botToken,
          channelId,
          text: caption,
        });

    if (!sent.ok) {
      sendJson(res, 502, { ok: false, error: sent.error || 'Telegram rejected the post.' });
      return;
    }

    await recordPostedDraw(
      {
        drawDate: date,
        sessionId: session,
        channelId,
        messageId: sent.messageId,
        caption,
      },
      authHeader
    );

    sendJson(res, 200, {
      ok: true,
      channelId,
      messageId: sent.messageId,
      caption,
    });
    return;
  }

  sendJson(res, 400, { ok: false, error: `Unknown action: ${action}` });
}
