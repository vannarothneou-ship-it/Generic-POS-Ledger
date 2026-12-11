import { supabaseBrowserRuntime } from './supabaseBrowser';
import {
  DEFAULT_KH_CAPTION_TEMPLATE,
  DEFAULT_TELEGRAM_CHANNEL,
  DEFAULT_VN_CAPTION_TEMPLATE,
  formatTelegramCaption,
  type TelegramBotConfigRecord,
  type TelegramPostedDrawRecord,
} from '../utils/telegramCaption';
import {
  isKhmerSession,
  type ChannelMatrixMap,
  type SessionId,
} from '../types/pos';
import {
  renderOptionASingleTablePngBase64,
  renderOptionB4UpPngBase64,
  type A4SlipPdfOptions,
} from '../utils/a4PdfGenerator';

const LOCAL_CONFIG_KEY = 'pos_telegram_bot_config_v1';

export function getDefaultBotConfig(): TelegramBotConfigRecord {
  return {
    id: 'default',
    channel_id: DEFAULT_TELEGRAM_CHANNEL,
    enabled: true,
    image_layout: '4up',
    vn_caption_template: DEFAULT_VN_CAPTION_TEMPLATE,
    kh_caption_template: DEFAULT_KH_CAPTION_TEMPLATE,
  };
}

function readLocalBotConfig(): TelegramBotConfigRecord {
  try {
    const raw = window.localStorage.getItem(LOCAL_CONFIG_KEY);
    if (!raw) return getDefaultBotConfig();
    const parsed = JSON.parse(raw) as Partial<TelegramBotConfigRecord>;
    return { ...getDefaultBotConfig(), ...parsed };
  } catch {
    return getDefaultBotConfig();
  }
}

function writeLocalBotConfig(cfg: TelegramBotConfigRecord): void {
  try {
    window.localStorage.setItem(LOCAL_CONFIG_KEY, JSON.stringify(cfg));
  } catch {
    // ignore storage errors
  }
}

async function getAuthBearer(): Promise<string | undefined> {
  const client = supabaseBrowserRuntime.client;
  if (!client) return undefined;
  const { data } = await client.auth.getSession();
  return data.session?.access_token ? `Bearer ${data.session.access_token}` : undefined;
}

export async function loadTelegramBotStatus(): Promise<{
  botConfigured: boolean;
  config: TelegramBotConfigRecord;
  recentPosts: TelegramPostedDrawRecord[];
}> {
  const localCfg = readLocalBotConfig();
  const auth = await getAuthBearer();
  try {
    const resp = await fetch('/api/telegram-result-bot?action=status', {
      headers: auth ? { Authorization: auth } : undefined,
    });
    if (resp.ok) {
      const json = (await resp.json()) as {
        ok?: boolean;
        botConfigured?: boolean;
        config?: TelegramBotConfigRecord;
        recentPosts?: TelegramPostedDrawRecord[];
      };
      if (json.ok && json.config) {
        writeLocalBotConfig(json.config);
        return {
          botConfigured: Boolean(json.botConfigured),
          config: json.config,
          recentPosts: Array.isArray(json.recentPosts) ? json.recentPosts : [],
        };
      }
    }
  } catch {
    // fallback to local config
  }
  return {
    botConfigured: false,
    config: localCfg,
    recentPosts: [],
  };
}

export async function saveTelegramBotConfig(
  patch: Partial<TelegramBotConfigRecord>
): Promise<{ ok: boolean; config: TelegramBotConfigRecord; error?: string }> {
  const merged: TelegramBotConfigRecord = {
    ...readLocalBotConfig(),
    ...patch,
    id: 'default',
    channel_id: (patch.channel_id ?? readLocalBotConfig().channel_id).trim() || DEFAULT_TELEGRAM_CHANNEL,
    updated_at: new Date().toISOString(),
  };
  writeLocalBotConfig(merged);

  const client = supabaseBrowserRuntime.client;
  if (!client) {
    return { ok: true, config: merged };
  }
  const { error } = await client.from('telegram_bot_config').upsert(
    {
      id: 'default',
      channel_id: merged.channel_id,
      enabled: merged.enabled,
      image_layout: merged.image_layout ?? '4up',
      vn_caption_template: merged.vn_caption_template,
      kh_caption_template: merged.kh_caption_template,
      updated_at: merged.updated_at,
    },
    { onConflict: 'id' }
  );
  if (error) {
    return { ok: false, config: merged, error: error.message };
  }
  return { ok: true, config: merged };
}

export async function postResultOptionAToTelegram(params: {
  slipOpts: A4SlipPdfOptions;
  posts?: ChannelMatrixMap;
  captionOverride?: string;
}): Promise<{ ok: boolean; channelId?: string; messageId?: string | null; error?: string }> {
  const cfg = readLocalBotConfig();
  const session: SessionId = params.slipOpts.selectedSession;
  const template = isKhmerSession(session) ? cfg.kh_caption_template : cfg.vn_caption_template;
  const caption =
    params.captionOverride?.trim() ||
    formatTelegramCaption({
      template,
      dateISO: params.slipOpts.selectedDate,
      session,
      posts: params.posts ?? params.slipOpts.effectivePosts,
    });

  const useSingle = cfg.image_layout === 'single';
  const imageBase64 = useSingle
    ? await renderOptionASingleTablePngBase64(params.slipOpts)
    : await renderOptionB4UpPngBase64(params.slipOpts);
  const auth = await getAuthBearer();

  const resp = await fetch('/api/telegram-result-bot', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(auth ? { Authorization: auth } : {}),
    },
    body: JSON.stringify({
      action: 'post-now',
      date: params.slipOpts.selectedDate,
      session,
      channelId: cfg.channel_id,
      caption,
      imageBase64,
    }),
  });
  const json = (await resp.json().catch(() => ({}))) as {
    ok?: boolean;
    channelId?: string;
    messageId?: string | null;
    error?: string;
  };
  if (!resp.ok || !json.ok) {
    return { ok: false, error: json.error || `HTTP ${resp.status}` };
  }
  return { ok: true, channelId: json.channelId, messageId: json.messageId };
}
