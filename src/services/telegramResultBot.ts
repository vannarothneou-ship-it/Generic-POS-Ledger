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

export interface TelegramServerEnvChecklist {
  telegramBotToken: boolean;
  supabaseServiceRoleKey: boolean;
  telegramAdminUserIds: boolean;
  telegramCronSecret: boolean;
  telegramOwnerChatId: boolean;
}

export interface TelegramBotStatusResult {
  botConfigured: boolean;
  cronSecretConfigured: boolean;
  ownerAlertConfigured: boolean;
  storageConfigured: boolean;
  schemaNeedsMigration?: boolean;
  schemaErrorDetail?: string;
  authStatus: 'ok' | 'unauthenticated' | 'forbidden' | 'unavailable';
  authError?: string;
  needsAdminClaim?: boolean;
  currentUserId?: string;
  currentUserEmail?: string | null;
  envChecklist?: TelegramServerEnvChecklist;
  deliveryMode: {
    serverCron: '4up' | 'single' | 'text_only';
    openAppManual: '4up' | 'single';
  };
  config: TelegramBotConfigRecord;
  recentPosts: TelegramPostedDrawRecord[];
}

export function getDefaultBotConfig(): TelegramBotConfigRecord {
  return {
    id: 'default',
    channel_id: DEFAULT_TELEGRAM_CHANNEL,
    enabled: true,
    image_layout: '4up',
    vn_caption_template: DEFAULT_VN_CAPTION_TEMPLATE,
    kh_caption_template: DEFAULT_KH_CAPTION_TEMPLATE,
    last_cron_at: null,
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

export async function loadTelegramBotStatus(): Promise<TelegramBotStatusResult> {
  const localCfg = readLocalBotConfig();
  const auth = await getAuthBearer();
  const fallback: TelegramBotStatusResult = {
    botConfigured: false,
    cronSecretConfigured: false,
    ownerAlertConfigured: false,
    storageConfigured: false,
    authStatus: auth ? 'unavailable' : 'unauthenticated',
    deliveryMode: {
      serverCron: localCfg.image_layout === 'single' ? 'single' : '4up',
      openAppManual: localCfg.image_layout === 'single' ? 'single' : '4up',
    },
    config: localCfg,
    recentPosts: [],
  };

  if (!auth) {
    return {
      ...fallback,
      authError: 'Sign in with an allow-listed admin account to view and manage Telegram bot settings.',
    };
  }

  try {
    const resp = await fetch('/api/telegram-result-bot?action=status', {
      headers: { Authorization: auth },
    });
    const json = (await resp.json().catch(() => ({}))) as {
      ok?: boolean;
      error?: string;
      needsAdminClaim?: boolean;
      currentUserId?: string;
      currentUserEmail?: string | null;
      envChecklist?: TelegramServerEnvChecklist;
      botConfigured?: boolean;
      cronSecretConfigured?: boolean;
      ownerAlertConfigured?: boolean;
      storageConfigured?: boolean;
      schemaNeedsMigration?: boolean;
      schemaErrorDetail?: string;
      deliveryMode?: { serverCron: '4up' | 'single' | 'text_only'; openAppManual: '4up' | 'single' };
      config?: TelegramBotConfigRecord;
      recentPosts?: TelegramPostedDrawRecord[];
    };

    const identityMeta = {
      needsAdminClaim: Boolean(json.needsAdminClaim),
      currentUserId: json.currentUserId,
      currentUserEmail: json.currentUserEmail ?? null,
      envChecklist: json.envChecklist,
      botConfigured: Boolean(json.botConfigured),
      cronSecretConfigured: Boolean(json.cronSecretConfigured),
    };

    if (resp.status === 401) {
      return { ...fallback, authStatus: 'unauthenticated', authError: json.error };
    }
    if (resp.status === 403) {
      return { ...fallback, ...identityMeta, authStatus: 'forbidden', authError: json.error };
    }
    if (resp.ok && json.ok && json.config) {
      writeLocalBotConfig(json.config);
      return {
        botConfigured: Boolean(json.botConfigured),
        cronSecretConfigured: Boolean(json.cronSecretConfigured),
        ownerAlertConfigured: Boolean(json.ownerAlertConfigured),
        storageConfigured: json.storageConfigured !== false,
        schemaNeedsMigration: Boolean(json.schemaNeedsMigration),
        schemaErrorDetail: json.schemaErrorDetail,
        authStatus: 'ok',
        envChecklist: json.envChecklist,
        deliveryMode: json.deliveryMode ?? {
          serverCron: json.config.image_layout === 'single' ? 'single' : '4up',
          openAppManual: json.config.image_layout === 'single' ? 'single' : '4up',
        },
        config: json.config,
        recentPosts: Array.isArray(json.recentPosts) ? json.recentPosts : [],
      };
    }
    return { ...fallback, ...identityMeta, authStatus: 'unavailable', authError: json.error };
  } catch {
    return fallback;
  }
}

export async function claimTelegramBotAdmin(): Promise<{
  ok: boolean;
  claimedUserId?: string;
  error?: string;
}> {
  const auth = await getAuthBearer();
  if (!auth) {
    return { ok: false, error: 'Please sign in first to claim admin access.' };
  }
  try {
    const resp = await fetch('/api/telegram-result-bot', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: auth,
      },
      body: JSON.stringify({ action: 'claim-admin' }),
    });
    const json = (await resp.json().catch(() => ({}))) as {
      ok?: boolean;
      claimedUserId?: string;
      error?: string;
    };
    if (!resp.ok || !json.ok) {
      return { ok: false, error: json.error || `HTTP ${resp.status}` };
    }
    return { ok: true, claimedUserId: json.claimedUserId };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Network error claiming admin access.',
    };
  }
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

  const auth = await getAuthBearer();
  if (!auth) {
    return {
      ok: false,
      config: merged,
      error: 'Admin sign-in is required to save Telegram bot settings to the server.',
    };
  }

  try {
    const resp = await fetch('/api/telegram-result-bot', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: auth,
      },
      body: JSON.stringify({
        action: 'save-config',
        channel_id: merged.channel_id,
        enabled: merged.enabled,
        image_layout: merged.image_layout ?? '4up',
        vn_caption_template: merged.vn_caption_template,
        kh_caption_template: merged.kh_caption_template,
      }),
    });
    const json = (await resp.json().catch(() => ({}))) as {
      ok?: boolean;
      config?: TelegramBotConfigRecord;
      error?: string;
    };
    if (!resp.ok || !json.ok) {
      return { ok: false, config: merged, error: json.error || `HTTP ${resp.status}` };
    }
    const saved = json.config ?? merged;
    writeLocalBotConfig(saved);
    return { ok: true, config: saved };
  } catch (err) {
    return {
      ok: false,
      config: merged,
      error: err instanceof Error ? err.message : 'Network error saving bot settings.',
    };
  }
}

export interface TelegramAutoTickResult {
  ok: boolean;
  date?: string;
  channelId?: string;
  skipped?: boolean;
  reason?: string;
  posted?: string[];
  observing?: string[];
  skippedLate?: string[];
  partialAlerted?: string[];
  failed?: Array<{ session: string; error: string }>;
  error?: string;
}

export async function triggerTelegramAutoPushTick(
  session?: SessionId
): Promise<TelegramAutoTickResult> {
  const auth = await getAuthBearer();
  if (!auth) {
    return { ok: false, error: 'Admin sign-in is required to trigger auto-push.' };
  }
  try {
    const resp = await fetch('/api/telegram-result-bot?action=auto-tick', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: auth,
      },
      body: JSON.stringify({
        action: 'auto-tick',
        ...(session ? { session } : {}),
      }),
    });
    const json = (await resp.json().catch(() => ({}))) as TelegramAutoTickResult;
    if (!resp.ok || !json.ok) {
      return { ok: false, error: json.error || `HTTP ${resp.status}` };
    }
    return json;
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Network error triggering auto-push.',
    };
  }
}

export async function postResultOptionAToTelegram(params: {
  slipOpts: A4SlipPdfOptions;
  posts?: ChannelMatrixMap;
  captionOverride?: string;
  force?: boolean;
}): Promise<{
  ok: boolean;
  channelId?: string;
  messageId?: string | null;
  latencyMs?: number;
  error?: string;
}> {
  const auth = await getAuthBearer();
  if (!auth) {
    return { ok: false, error: 'Admin sign-in is required to post results to Telegram.' };
  }

  // Always pull the latest saved premade description & image layout from Supabase
  // so Desktop, Mobile, and Tablet produce the exact same description & layout.
  let cfg = readLocalBotConfig();
  try {
    const live = await loadTelegramBotStatus();
    if (live.authStatus === 'ok' && live.config) {
      cfg = live.config;
    }
  } catch {
    // Fall back to cached local config if status lookup temporarily fails
  }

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

  // Note: channelId is intentionally NOT sent in the request body;
  // the server resolves the target channel strictly from server-side config/env.
  const resp = await fetch('/api/telegram-result-bot', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: auth,
    },
    body: JSON.stringify({
      action: 'post-now',
      date: params.slipOpts.selectedDate,
      session,
      caption,
      imageBase64,
      force: Boolean(params.force),
    }),
  });
  const json = (await resp.json().catch(() => ({}))) as {
    ok?: boolean;
    channelId?: string;
    messageId?: string | null;
    latencyMs?: number;
    error?: string;
  };
  if (!resp.ok || !json.ok) {
    return { ok: false, error: json.error || `HTTP ${resp.status}` };
  }
  return {
    ok: true,
    channelId: json.channelId,
    messageId: json.messageId,
    latencyMs: json.latencyMs,
  };
}
