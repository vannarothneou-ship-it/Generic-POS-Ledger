import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Check,
  Copy,
  ExternalLink,
  Image as ImageIcon,
  Lock,
  MessageSquareText,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import type { LanguageMode } from '../types/pos';
import { bi, getTodayISO } from '../utils/formatters';
import {
  CAPTION_PLACEHOLDERS,
  formatTelegramCaption,
  type TelegramBotConfigRecord,
  type TelegramDrawPostStatus,
  type TelegramPostedDrawRecord,
} from '../utils/telegramCaption';
import {
  claimTelegramBotAdmin,
  getDefaultBotConfig,
  loadTelegramBotStatus,
  saveTelegramBotConfig,
  triggerTelegramAutoPushTick,
  type TelegramBotStatusResult,
  type TelegramServerEnvChecklist,
} from '../services/telegramResultBot';
import { supabaseBrowserRuntime } from '../services/supabaseBrowser';
import { emitAppToast } from './ToastHost';

interface TelegramBotSettingsCardProps {
  lang: LanguageMode;
}

function formatPhnomPenhTime(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return '—';
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Phnom_Penh',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(d);
}

function formatLatency(latencyMs?: number | null): string {
  if (latencyMs == null || !Number.isFinite(latencyMs)) return '—';
  if (latencyMs < 1000) return `${Math.round(latencyMs)}ms`;
  const sec = latencyMs / 1000;
  return sec < 60 ? `${sec.toFixed(1)}s` : `${Math.floor(sec / 60)}m ${Math.round(sec % 60)}s`;
}

function formatRelativeAge(iso?: string | null): { label: string; stale: boolean } {
  if (!iso) return { label: 'Never', stale: true };
  const ms = Date.now() - Date.parse(iso);
  if (!Number.isFinite(ms) || ms < 0) return { label: 'Just now', stale: false };
  const sec = Math.floor(ms / 1000);
  if (sec < 60) return { label: `${sec}s ago`, stale: false };
  const min = Math.floor(sec / 60);
  if (min < 60) return { label: `${min}m ago`, stale: min > 10 };
  const hrs = Math.floor(min / 60);
  return { label: `${hrs}h ${min % 60}m ago`, stale: true };
}

function statusBadgeStyle(status?: TelegramDrawPostStatus): { text: string; cls: string } {
  switch (status) {
    case 'posted':
      return {
        text: 'POSTED',
        cls: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300',
      };
    case 'observing':
      return {
        text: 'VERIFYING',
        cls: 'bg-sky-50 text-sky-700 dark:bg-sky-950/40 dark:text-sky-300',
      };
    case 'claiming':
      return {
        text: 'SENDING',
        cls: 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/40 dark:text-indigo-300',
      };
    case 'failed':
      return {
        text: 'RETRYING',
        cls: 'bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300',
      };
    case 'skipped_late':
      return {
        text: 'SKIPPED LATE',
        cls: 'bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300',
      };
    case 'partial_alerted':
      return {
        text: 'PARTIAL ALERT',
        cls: 'bg-orange-50 text-orange-700 dark:bg-orange-950/40 dark:text-orange-300',
      };
    default:
      return {
        text: 'POSTED',
        cls: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300',
      };
  }
}

export const TelegramBotSettingsCard: React.FC<TelegramBotSettingsCardProps> = ({ lang }) => {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [runningAutoTick, setRunningAutoTick] = useState(false);
  const [claiming, setClaiming] = useState(false);
  const [isDirty, setIsDirty] = useState(false);
  const [copiedId, setCopiedId] = useState(false);
  const [copiedSql, setCopiedSql] = useState(false);
  const [botConfigured, setBotConfigured] = useState(false);
  const [cronSecretConfigured, setCronSecretConfigured] = useState(false);
  const [storageConfigured, setStorageConfigured] = useState(true);
  const [schemaNeedsMigration, setSchemaNeedsMigration] = useState(false);
  const [schemaErrorDetail, setSchemaErrorDetail] = useState<string | undefined>(undefined);
  const [authStatus, setAuthStatus] = useState<TelegramBotStatusResult['authStatus']>('ok');
  const [authError, setAuthError] = useState<string | undefined>(undefined);
  const [needsAdminClaim, setNeedsAdminClaim] = useState(false);
  const [currentUserId, setCurrentUserId] = useState<string | undefined>(undefined);
  const [currentUserEmail, setCurrentUserEmail] = useState<string | null>(null);
  const [envChecklist, setEnvChecklist] = useState<TelegramServerEnvChecklist | undefined>(undefined);
  const [config, setConfig] = useState<TelegramBotConfigRecord>(getDefaultBotConfig);
  const [recentPosts, setRecentPosts] = useState<TelegramPostedDrawRecord[]>([]);
  const [activeTab, setActiveTab] = useState<'VN' | 'KH'>('VN');
  const isDirtyRef = React.useRef(false);
  isDirtyRef.current = isDirty;

  const supabaseSqlEditorUrl = useMemo(() => {
    const rawUrl = String(
      (import.meta as ImportMeta & { env?: Record<string, unknown> }).env?.VITE_SUPABASE_URL ?? ''
    ).trim();
    const match = rawUrl.match(/^https:\/\/([a-z0-9-]+)\.supabase\.co/i);
    return match
      ? `https://supabase.com/dashboard/project/${match[1]}/sql/new`
      : 'https://supabase.com/dashboard/projects';
  }, []);

  const refreshStatus = async (preserveDraft = false) => {
    setLoading(true);
    try {
      const res = await loadTelegramBotStatus();
      setBotConfigured(res.botConfigured);
      setCronSecretConfigured(res.cronSecretConfigured);
      setStorageConfigured(res.storageConfigured);
      setSchemaNeedsMigration(Boolean(res.schemaNeedsMigration));
      setSchemaErrorDetail(res.schemaErrorDetail);
      setAuthStatus(res.authStatus);
      setAuthError(res.authError);
      setNeedsAdminClaim(Boolean(res.needsAdminClaim));
      setCurrentUserId(res.currentUserId);
      setCurrentUserEmail(res.currentUserEmail ?? null);
      setEnvChecklist(res.envChecklist);
      if (!preserveDraft || !isDirtyRef.current) {
        setConfig(res.config);
        setIsDirty(false);
      }
      setRecentPosts(res.recentPosts);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void refreshStatus(false);

    // Re-sync saved premade descriptions from Supabase whenever auth hydrates
    // on mobile/tablet OR when returning to this device after editing on another.
    const client = supabaseBrowserRuntime.client;
    const authSub = client?.auth.onAuthStateChange(() => {
      void refreshStatus(true);
    });
    const handleFocusOrResume = () => {
      if (document.visibilityState === 'visible') {
        void refreshStatus(true);
      }
    };
    window.addEventListener('focus', handleFocusOrResume);
    document.addEventListener('visibilitychange', handleFocusOrResume);

    return () => {
      authSub?.data.subscription.unsubscribe();
      window.removeEventListener('focus', handleFocusOrResume);
      document.removeEventListener('visibilitychange', handleFocusOrResume);
    };
  }, []);

  const handleRunAutoTick = async () => {
    setRunningAutoTick(true);
    try {
      const res = await triggerTelegramAutoPushTick();
      if (!res.ok) {
        emitAppToast(
          res.error ||
            bi('Auto-push check failed.', 'ការពិនិត្យផ្សាយស្វ័យប្រវត្តិបរាជ័យ។', lang),
          'error'
        );
      } else if (res.skipped) {
        emitAppToast(
          bi('Auto-post is paused. Turn it ON and save first.', 'ការផ្សាយស្វ័យប្រវត្តិកំពុងផ្អាក។ សូមបើក និងរក្សាទុកជាមុនសិន។', lang),
          'info'
        );
      } else if (res.posted && res.posted.length > 0) {
        emitAppToast(
          bi(
            `Auto-posted ${res.posted.join(', ')} to ${res.channelId ?? '@vnresult168'}!`,
            `បានផ្សាយស្វ័យប្រវត្តិ ${res.posted.join(', ')} ទៅ ${res.channelId ?? '@vnresult168'} រួចរាល់!`,
            lang
          ),
          'success'
        );
      } else if (res.observing && res.observing.length > 0) {
        emitAppToast(
          bi(
            `Verified Poll #1 for ${res.observing.join(', ')} — confirming stability in 11s & posting automatically…`,
            `បានផ្ទៀងផ្ទាត់លើកទី១ (${res.observing.join(', ')}) — កំពុងរង់ចាំ ១១ វិនាទីដើម្បីផ្សាយស្វ័យប្រវត្តិ…`,
            lang
          ),
          'info'
        );
        await refreshStatus(true);
        await new Promise((resolve) => window.setTimeout(resolve, 11_000));
        const res2 = await triggerTelegramAutoPushTick();
        if (res2.ok && res2.posted && res2.posted.length > 0) {
          emitAppToast(
            bi(
              `Auto-posted ${res2.posted.join(', ')} to ${res2.channelId ?? '@vnresult168'}!`,
              `បានផ្សាយស្វ័យប្រវត្តិ ${res2.posted.join(', ')} ទៅ ${res2.channelId ?? '@vnresult168'} រួចរាល់!`,
              lang
            ),
            'success'
          );
        } else if (res2.failed && res2.failed.length > 0) {
          emitAppToast(
            `${res2.failed[0].session}: ${res2.failed[0].error}`,
            'error'
          );
        }
      } else if (res.failed && res.failed.length > 0) {
        emitAppToast(
          `${res.failed[0].session}: ${res.failed[0].error}`,
          'error'
        );
      } else {
        emitAppToast(
          bi(
            'Checked all 18 sessions — no new completed draw waiting right now.',
            'បានពិនិត្យគ្រប់ ១៨ វគ្គរួចរាល់ — មិនទាន់មានលទ្ធផលថ្មីពេញលេញត្រូវផ្សាយនៅឡើយទេ។',
            lang
          ),
          'success'
        );
      }
      await refreshStatus(true);
    } finally {
      setRunningAutoTick(false);
    }
  };

  const handleClaimAdmin = async () => {
    setClaiming(true);
    try {
      const res = await claimTelegramBotAdmin();
      if (res.ok) {
        window.dispatchEvent(new CustomEvent('pos:telegram-config-updated'));
        emitAppToast(
          bi(
            'Admin access claimed for this account.',
            'បានកំណត់គណនីនេះជា Admin រួចរាល់។',
            lang
          ),
          'success'
        );
        await refreshStatus();
      } else {
        emitAppToast(
          res.error ||
            bi(
              'Unable to claim admin access. Add your User ID to TELEGRAM_ADMIN_USER_IDS on the server.',
              'មិនអាចទទួលសិទ្ធិ Admin បានទេ។ សូមដាក់ User ID ក្នុង TELEGRAM_ADMIN_USER_IDS នៅលើម៉ាស៊ីនមេ។',
              lang
            ),
          'error'
        );
      }
    } finally {
      setClaiming(false);
    }
  };

  const handleCopyUserId = async () => {
    if (!currentUserId) return;
    try {
      await navigator.clipboard.writeText(currentUserId);
      setCopiedId(true);
      emitAppToast(
        bi('Copied User ID to clipboard.', 'បានចម្លង User ID រួចរាល់។', lang),
        'success'
      );
      window.setTimeout(() => setCopiedId(false), 2000);
    } catch {
      emitAppToast(
        bi('Could not copy automatically — select and copy the ID.', 'សូមជ្រើសរើស និងចម្លង User ID ដោយដៃ។', lang),
        'info'
      );
    }
  };

  const handleCopyMigrationSql = async () => {
    const sql = [
      `create table if not exists public.telegram_bot_config (`,
      `  id text primary key default 'default',`,
      `  channel_id text not null default '@vnresult168',`,
      `  enabled boolean not null default true,`,
      `  image_layout text not null default '4up',`,
      `  vn_caption_template text not null default E'🔴 លទ្ធផលឆ្នោត {market} · {time}\\n📅 ថ្ងៃទី {date}\\n🏆 A: {A} | B: {B} | C: {C} | D: {D}\\n👉 តាមដានលទ្ធផលរហ័ស៖ https://t.me/vnresult168',`,
      `  kh_caption_template text not null default E'🔵 លទ្ធផលឆ្នោតខ្មែរថ្មី · {time}\\n📅 ថ្ងៃទី {date}\\n🏆 A: {A} | B: {B} | C: {C} | D: {D}\\n👉 តាមដានលទ្ធផលរហ័ស៖ https://t.me/vnresult168',`,
      `  updated_at timestamptz not null default now(),`,
      `  last_cron_at timestamptz,`,
      `  last_heartbeat_alert_at timestamptz,`,
      `  admin_user_ids text[] not null default '{}'`,
      `);`,
      `alter table public.telegram_bot_config`,
      `  add column if not exists image_layout text not null default '4up',`,
      `  add column if not exists last_cron_at timestamptz,`,
      `  add column if not exists last_heartbeat_alert_at timestamptz,`,
      `  add column if not exists admin_user_ids text[] not null default '{}';`,
      `insert into public.telegram_bot_config (id, channel_id, enabled) values ('default', '@vnresult168', true) on conflict (id) do nothing;`,
      `create table if not exists public.telegram_posted_draws (`,
      `  id uuid primary key default gen_random_uuid(),`,
      `  draw_date text not null,`,
      `  session_id text not null,`,
      `  channel_id text not null default '@vnresult168',`,
      `  telegram_message_id text,`,
      `  caption_used text,`,
      `  posted_at timestamptz,`,
      `  status text not null default 'posted',`,
      `  attempts integer not null default 0,`,
      `  next_retry_at timestamptz,`,
      `  last_error text,`,
      `  payload_hash text,`,
      `  result_detected_at timestamptz,`,
      `  latency_ms integer,`,
      `  partial_alerted_at timestamptz,`,
      `  updated_at timestamptz not null default now(),`,
      `  constraint telegram_posted_draws_unique unique (draw_date, session_id, channel_id)`,
      `);`,
      `alter table public.telegram_posted_draws`,
      `  add column if not exists status text not null default 'posted',`,
      `  add column if not exists attempts integer not null default 0,`,
      `  add column if not exists next_retry_at timestamptz,`,
      `  add column if not exists last_error text,`,
      `  add column if not exists payload_hash text,`,
      `  add column if not exists result_detected_at timestamptz,`,
      `  add column if not exists latency_ms integer,`,
      `  add column if not exists partial_alerted_at timestamptz,`,
      `  add column if not exists updated_at timestamptz not null default now();`,
      `alter table public.telegram_posted_draws alter column posted_at drop not null, alter column posted_at drop default;`,
      `alter table public.telegram_bot_config enable row level security;`,
      `alter table public.telegram_posted_draws enable row level security;`,
      `drop policy if exists "authenticated_read_telegram_bot_config" on public.telegram_bot_config;`,
      `drop policy if exists "authenticated_write_telegram_bot_config" on public.telegram_bot_config;`,
      `drop policy if exists "authenticated_read_telegram_posted_draws" on public.telegram_posted_draws;`,
      `drop policy if exists "authenticated_write_telegram_posted_draws" on public.telegram_posted_draws;`,
      `revoke all on table public.telegram_bot_config from anon, authenticated;`,
      `revoke all on table public.telegram_posted_draws from anon, authenticated;`,
      `grant usage on schema public to service_role;`,
      `grant all on table public.telegram_bot_config to service_role;`,
      `grant all on table public.telegram_posted_draws to service_role;`,
      `notify pgrst, 'reload schema';`,
    ].join('\n');
    try {
      await navigator.clipboard.writeText(sql);
      setCopiedSql(true);
      emitAppToast(
        bi(
          'Copied SQL setup script. Paste and run it in Supabase SQL Editor, then click Refresh.',
          'បានចម្លង SQL រួចរាល់។ សូមយកទៅ Run ក្នុង Supabase SQL Editor រួចចុចផ្ទុកឡើងវិញ។',
          lang
        ),
        'success'
      );
      window.setTimeout(() => setCopiedSql(false), 3000);
    } catch {
      emitAppToast(
        bi('Could not copy SQL automatically.', 'មិនអាចចម្លង SQL ដោយស្វ័យប្រវត្តិបានទេ។', lang),
        'error'
      );
    }
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const res = await saveTelegramBotConfig(config);
      if (res.ok) {
        setConfig(res.config);
        setIsDirty(false);
        window.dispatchEvent(new CustomEvent('pos:telegram-config-updated'));
        emitAppToast(
          bi(
            'Saved Telegram bot caption & settings to server (synced across all devices).',
            'បានរក្សាទុកអត្ថបទ និងការកំណត់ Telegram Bot ទៅម៉ាស៊ីនមេ (ធ្វើសមកាលកម្មគ្រប់ឧបករណ៍)។',
            lang
          ),
          'success'
        );
      } else {
        emitAppToast(
          res.error ||
            bi(
              'Admin sign-in required to sync Telegram bot settings.',
              'ត្រូវការគណនី Admin ដើម្បីរក្សាទុកការកំណត់ Telegram Bot។',
              lang
            ),
          'error'
        );
      }
    } finally {
      setSaving(false);
    }
  };

  const insertPlaceholder = (token: string) => {
    setIsDirty(true);
    if (activeTab === 'VN') {
      setConfig((prev) => ({
        ...prev,
        vn_caption_template: `${prev.vn_caption_template}${prev.vn_caption_template.endsWith(' ') ? '' : ' '}${token}`,
      }));
    } else {
      setConfig((prev) => ({
        ...prev,
        kh_caption_template: `${prev.kh_caption_template}${prev.kh_caption_template.endsWith(' ') ? '' : ' '}${token}`,
      }));
    }
  };

  const livePreview = useMemo(() => {
    const today = getTodayISO();
    const samplePosts = {
      A: { twoDigit: '40', threeDigit: '570' },
      B: { twoDigit: '82', threeDigit: '613' },
      C: { twoDigit: '13', threeDigit: '826' },
      D: { twoDigit: '83', threeDigit: '261' },
      F: { twoDigit: '', threeDigit: '' },
      I: { twoDigit: '', threeDigit: '' },
      N: { twoDigit: '', threeDigit: '' },
      K: { twoDigit: '', threeDigit: '' },
      P: { twoDigit: '', threeDigit: '' },
      O: { twoDigit: '', threeDigit: '' },
      Z: { twoDigit: '', threeDigit: '' },
    };
    return formatTelegramCaption({
      template: activeTab === 'VN' ? config.vn_caption_template : config.kh_caption_template,
      dateISO: today,
      session: activeTab === 'VN' ? 'VN_1530' : 'KH_NEW_1300',
      posts: samplePosts,
    });
  }, [activeTab, config.vn_caption_template, config.kh_caption_template]);

  const heartbeat = formatRelativeAge(config.last_cron_at);
  const canEdit = authStatus === 'ok';

  return (
    <div className="ledger-card rounded-[16px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border-hairline)] pb-3">
        <div className="flex items-start gap-2.5">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-sky-500/12 text-sky-600 dark:text-sky-400">
            <Send className="h-5 w-5" aria-hidden="true" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="apple-display km-label text-base font-bold text-[var(--text-primary)]">
                {bi('Telegram Auto-Post Bot', 'Telegram Bot ផ្សាយលទ្ធផលស្វ័យប្រវត្តិ', lang)}
              </h3>
              <span
                className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10.5px] font-bold ${
                  botConfigured && cronSecretConfigured
                    ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                    : 'bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300'
                }`}
              >
                {botConfigured && cronSecretConfigured
                  ? bi('Bot & Cron Ready', 'ភ្ជាប់ Bot & Cron រួចរាល់', lang)
                  : bi('Check Server Env Vars', 'ពិនិត្យការកំណត់ Server Env', lang)}
              </span>
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-mono-digits text-[10.5px] font-bold ${
                  !heartbeat.stale
                    ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                    : 'bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300'
                }`}
                title={config.last_cron_at ? `Last cron ping: ${config.last_cron_at}` : 'No scheduler ping recorded yet'}
              >
                <Activity className="h-3 w-3" aria-hidden="true" />
                <span>
                  {bi('Last Ping:', 'Cron ចុងក្រោយ៖', lang)} {heartbeat.label}
                  {config.last_cron_at ? ` (${formatPhnomPenhTime(config.last_cron_at)})` : ''}
                </span>
              </span>
            </div>
            <p className="km-label mt-0.5 text-xs text-[var(--text-muted)]">
              {bi(
                'Posts each VN & KH session once immediately after full results stabilize (2 identical polls, atomic dedupe, 20m late-skip guard).',
                'ផ្សាយលទ្ធផលគ្រប់វគ្គ យួន & ខ្មែរ ម្តងគត់ភ្លាមៗបន្ទាប់ពីលេខចេញពេញលេញ និងស្ថិរភាព (ផ្ទៀងផ្ទាត់ ២ ដងជាប់គ្នា)។',
                lang
              )}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {canEdit && botConfigured && storageConfigured && (
            <button
              type="button"
              onClick={() => void handleRunAutoTick()}
              disabled={runningAutoTick || loading}
              className="apple-btn-press inline-flex h-8 items-center gap-1.5 rounded-lg border border-sky-300 dark:border-sky-700/60 bg-sky-50/80 dark:bg-sky-950/40 px-2.5 text-xs font-semibold text-sky-700 dark:text-sky-300 disabled:opacity-60"
            >
              <Send className={`h-3.5 w-3.5 ${runningAutoTick ? 'animate-pulse' : ''}`} aria-hidden="true" />
              <span className="km-label">
                {runningAutoTick
                  ? bi('Checking…', 'កំពុងពិនិត្យ…', lang)
                  : bi('Check & Push Now', 'ពិនិត្យ & ផ្សាយឥឡូវ', lang)}
              </span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void refreshStatus(false)}
            disabled={loading}
            className="apple-btn-press inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 text-xs font-semibold text-[var(--text-secondary)]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span className="km-label">{bi('Refresh', 'ផ្ទុកឡើងវិញ', lang)}</span>
          </button>
        </div>
      </div>

      {/* Admin Auth / First-Run Claim Notice */}
      {authStatus !== 'ok' && (
        <div className="rounded-xl border border-amber-300/70 bg-amber-50/75 p-3.5 text-xs text-amber-950 dark:border-amber-800/60 dark:bg-amber-950/30 dark:text-amber-100 space-y-3">
          <div className="flex items-start gap-2.5">
            {needsAdminClaim ? (
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden="true" />
            ) : (
              <Lock className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden="true" />
            )}
            <div className="min-w-0 flex-1 space-y-1">
              <div className="km-label font-bold">
                {needsAdminClaim
                  ? bi(
                      'First-Run Admin Setup Required',
                      'ត្រូវកំណត់គណនី Admin លើកដំបូង',
                      lang
                    )
                  : authStatus === 'forbidden'
                    ? bi('Admin Access Required', 'ត្រូវការសិទ្ធិ Admin', lang)
                    : bi('Sign In Required for Live Status', 'ត្រូវចូលគណនី Admin ដើម្បីមើលស្ថានភាពពិត', lang)}
              </div>
              <p className="leading-relaxed opacity-90">
                {needsAdminClaim
                  ? bi(
                      'No Telegram bot admin is configured yet. Click below to bind admin access to your signed-in account (locks automatically after first claim), or add your User ID to TELEGRAM_ADMIN_USER_IDS in your server environment.',
                      'មិនទាន់មានគណនី Admin សម្រាប់ Telegram Bot នៅឡើយទេ។ ចុចប៊ូតុងខាងក្រោមដើម្បីកំណត់គណនីដែលអ្នកកំពុងចូលជា Admin (ចាក់សោស្វ័យប្រវត្តិក្រោយកំណត់ម្តង) ឬដាក់ User ID ក្នុង TELEGRAM_ADMIN_USER_IDS នៅលើម៉ាស៊ីនមេ។',
                      lang
                    )
                  : authError ||
                    bi(
                      'Only allow-listed admin accounts (TELEGRAM_ADMIN_USER_IDS) can view templates, scheduler logs, or change bot settings.',
                      'មានតែគណនី Admin ដែលបានអនុញ្ញាតប៉ុណ្ណោះទើបអាចមើល និងកែការកំណត់ Telegram Bot បាន។',
                      lang
                    )}
              </p>
            </div>
          </div>

          {(needsAdminClaim || currentUserId) && (
            <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-amber-300/50 pt-2.5 dark:border-amber-800/50">
              {currentUserId && (
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <span className="km-label text-[11px] font-semibold opacity-80">
                    {currentUserEmail
                      ? `${currentUserEmail} · `
                      : ''}
                    {bi('Your User ID:', 'User ID របស់អ្នក៖', lang)}
                  </span>
                  <code className="lottery-digits rounded-md border border-amber-300/70 bg-white/80 px-2 py-0.5 text-[11px] font-semibold text-amber-950 dark:border-amber-800/70 dark:bg-black/30 dark:text-amber-100 select-all">
                    {currentUserId}
                  </code>
                  <button
                    type="button"
                    onClick={() => void handleCopyUserId()}
                    className="apple-btn-press km-label inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-amber-400/70 bg-white/90 px-2.5 text-[11px] font-bold text-amber-900 hover:bg-white dark:border-amber-700/70 dark:bg-amber-950/60 dark:text-amber-100"
                  >
                    {copiedId ? (
                      <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    <span>{copiedId ? bi('Copied', 'បានចម្លង', lang) : bi('Copy ID', 'ចម្លង ID', lang)}</span>
                  </button>
                </div>
              )}

              {needsAdminClaim && (
                <button
                  type="button"
                  disabled={claiming}
                  onClick={() => void handleClaimAdmin()}
                  className="apple-btn-primary km-label inline-flex min-h-[40px] items-center gap-1.5 rounded-xl px-4 text-xs font-bold disabled:opacity-60"
                >
                  <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                  <span>
                    {claiming
                      ? bi('Claiming Admin…', 'កំពុងកំណត់ Admin…', lang)
                      : bi('Claim Admin Access for This Account', 'ទទួលសិទ្ធិ Admin សម្រាប់គណនីនេះ', lang)}
                  </span>
                </button>
              )}
            </div>
          )}

          {envChecklist && (
            <div className="border-t border-amber-300/50 pt-2.5 dark:border-amber-800/50">
              <div className="km-label mb-1.5 text-[11px] font-bold opacity-85">
                {bi(
                  'Server Environment Variables Status (set in Vercel / Host Settings, then redeploy):',
                  'ស្ថានភាពអថេរម៉ាស៊ីនមេ (កំណត់ក្នុង Vercel / Server Settings រួច Redeploy)៖',
                  lang
                )}
              </div>
              <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                {(
                  [
                    ['TELEGRAM_BOT_TOKEN', envChecklist.telegramBotToken],
                    ['TELEGRAM_ADMIN_USER_IDS', envChecklist.telegramAdminUserIds],
                    ['SUPABASE_SERVICE_ROLE_KEY', envChecklist.supabaseServiceRoleKey],
                    ['TELEGRAM_CRON_SECRET', envChecklist.telegramCronSecret],
                  ] as const
                ).map(([varName, isSet]) => (
                  <div
                    key={varName}
                    className="flex items-center justify-between gap-2 rounded-lg border border-amber-300/50 bg-white/75 px-2.5 py-1.5 dark:border-amber-800/50 dark:bg-black/25"
                  >
                    <code className="lottery-digits text-[11px] font-semibold text-amber-950 dark:text-amber-100">
                      {varName}
                    </code>
                    <span
                      className={`inline-flex items-center gap-1 text-[10.5px] font-bold ${
                        isSet
                          ? 'text-emerald-700 dark:text-emerald-300'
                          : 'text-rose-700 dark:text-rose-300'
                      }`}
                    >
                      {isSet ? (
                        <Check className="h-3 w-3" aria-hidden="true" />
                      ) : (
                        <X className="h-3 w-3" aria-hidden="true" />
                      )}
                      {isSet ? bi('SET', 'មានហើយ', lang) : bi('MISSING', 'មិនទាន់មាន', lang)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {authStatus === 'ok' && !storageConfigured && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300/70 bg-amber-50/75 p-3.5 text-xs text-amber-950 dark:border-amber-800/60 dark:bg-amber-950/30 dark:text-amber-100">
          <div className="flex items-start gap-2.5 min-w-0 flex-1">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden="true" />
            <div className="space-y-0.5">
              <div className="km-label font-bold">
                {schemaNeedsMigration
                  ? bi(
                      'Manual Push Ready · Run 1-Time SQL in Supabase for 24/7 Auto-Post',
                      'អាចចុចផ្សាយដោយដៃបានហើយ · សូម Run SQL ម្តងក្នុង Supabase សម្រាប់ផ្សាយស្វ័យប្រវត្តិ 24/7',
                      lang
                    )
                  : bi(
                      'Manual Push Ready · Add SUPABASE_SERVICE_ROLE_KEY for 24/7 Auto-Post',
                      'អាចចុចផ្សាយដោយដៃបានហើយ · បន្ថែម SUPABASE_SERVICE_ROLE_KEY ដើម្បីបើកផ្សាយស្វ័យប្រវត្តិ 24/7',
                      lang
                    )}
              </div>
              <p className="km-label opacity-90">
                {schemaNeedsMigration
                  ? bi(
                      'All 4 server variables are ready! Step 1: Tap Copy Supabase SQL. Step 2: Tap Open Supabase SQL Editor, paste, and tap Run. Step 3: Return here and tap Refresh.',
                      'អថេរម៉ាស៊ីនមេទាំង ៤ រួចរាល់ហើយ! ជំហានទី១៖ ចុច «ចម្លង SQL»។ ជំហានទី២៖ ចុច «បើក Supabase SQL Editor» រួច Paste និងចុច Run។ ជំហានទី៣៖ ត្រឡប់មកវិញ រួចចុច «ផ្ទុកឡើងវិញ»។',
                      lang
                    )
                  : bi(
                      'Manual Post to Telegram uses TELEGRAM_CHANNEL_ID. Add SUPABASE_SERVICE_ROLE_KEY to save custom templates and enable 24/7 cron dedupe.',
                      'ការចុចផ្សាយដោយដៃប្រើ TELEGRAM_CHANNEL_ID។ សូមបន្ថែម SUPABASE_SERVICE_ROLE_KEY ដើម្បីរក្សាទុកគំរូអត្ថបទ និងដំណើរការផ្សាយស្វ័យប្រវត្តិ 24/7។',
                      lang
                    )}
              </p>
              {schemaNeedsMigration && schemaErrorDetail && (
                <p className="mt-1 rounded-lg bg-amber-100/80 dark:bg-black/30 px-2 py-1 font-mono-digits text-[10.5px] text-amber-900 dark:text-amber-200 break-all">
                  {schemaErrorDetail}
                </p>
              )}
            </div>
          </div>

          {schemaNeedsMigration && (
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => void handleCopyMigrationSql()}
                className="apple-btn-primary km-label inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-xl px-3.5 text-xs font-bold"
              >
                {copiedSql ? (
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>
                  {copiedSql
                    ? bi('Copied SQL', 'បានចម្លង SQL', lang)
                    : bi('Copy Supabase SQL', 'ចម្លង SQL សម្រាប់ Supabase', lang)}
                </span>
              </button>
              <a
                href={supabaseSqlEditorUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="apple-btn-press km-label inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-xl border border-amber-400/80 bg-white/90 dark:border-amber-700/70 dark:bg-amber-950/60 px-3.5 text-xs font-bold text-amber-950 dark:text-amber-100"
              >
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{bi('Open Supabase SQL Editor', 'បើក Supabase SQL Editor', lang)}</span>
              </a>
            </div>
          )}
        </div>
      )}

      {/* Active Delivery Mode Banner */}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <div className="flex items-start gap-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)]/70 p-2.5 text-xs">
          <ImageIcon className="mt-0.5 h-4 w-4 shrink-0 text-sky-600 dark:text-sky-400" aria-hidden="true" />
          <div>
            <div className="km-label font-bold text-[var(--text-primary)]">
              {bi(
                `Auto-Post All 18 Sessions: ${(config.image_layout ?? '4up') === 'single' ? '1-Table PNG' : '4-Up A4 Slip PNG'} + Caption`,
                `ផ្សាយស្វ័យប្រវត្តិគ្រប់ ១៨ វគ្គ៖ ${(config.image_layout ?? '4up') === 'single' ? 'រូបភាព ១ តារាងធំ' : 'រូបភាពសន្លឹក A4 (៤ តារាង)'} + ខ្លឹមសារគំរូ`,
                lang
              )}
            </div>
            <p className="km-label text-[11px] text-[var(--text-muted)]">
              {bi(
                'Sends the crisp A4 result slip PNG with your premade caption as soon as each draw completes (checked automatically + 24/7 cron).',
                'ផ្ញើរូបភាពសន្លឹកលទ្ធផល A4 ច្បាស់ស្អាត ភ្ជាប់ខ្លឹមសារគំរូភ្លាមៗពេលលេខចេញពេញលេញ (ពិនិត្យស្វ័យប្រវត្តិ + 24/7 Cron)។',
                lang
              )}
            </p>
          </div>
        </div>
        <div className="flex items-start gap-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)]/70 p-2.5 text-xs">
          <MessageSquareText className="mt-0.5 h-4 w-4 shrink-0 text-violet-600 dark:text-violet-400" aria-hidden="true" />
          <div>
            <div className="km-label font-bold text-[var(--text-primary)]">
              {bi(
                `Synced Across All Devices: ${(config.image_layout ?? '4up') === 'single' ? '1-Table PNG' : '4-Up A4 PNG'}`,
                `សមកាលកម្មគ្រប់ឧបករណ៍៖ ${(config.image_layout ?? '4up') === 'single' ? 'រូបភាព ១ តារាងធំ' : 'រូបភាព ៤ តារាង A4'}`,
                lang
              )}
            </div>
            <p className="km-label text-[11px] text-[var(--text-muted)]">
              {bi(
                'Selected slip layout and VN/KH premade captions apply to both 24/7 auto-push and manual posting on Desktop, Mobile, and Tablet.',
                'ទម្រង់រូបភាព និងខ្លឹមសារគំរូ យួន/ខ្មែរ អនុវត្តទាំងការផ្សាយស្វ័យប្រវត្តិ 24/7 និងការផ្សាយដោយដៃលើកុំព្យូទ័រ ទូរស័ព្ទ និងថេប្លេត។',
                lang
              )}
            </p>
          </div>
        </div>
      </div>

      {/* Channel ID + Slip Image Layout + Auto-Post Switch */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div>
          <label className="km-label mb-1 block text-xs font-semibold text-[var(--text-secondary)]">
            {bi('Target Telegram Channel', 'Channel Telegram គោលដៅ', lang)}
          </label>
          <input
            type="text"
            value={config.channel_id}
            disabled={!canEdit}
            onChange={(e) => {
              setIsDirty(true);
              setConfig((prev) => ({ ...prev, channel_id: e.target.value }));
            }}
            placeholder="@vnresult168"
            className="h-9 w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 font-mono-digits text-sm font-semibold text-[var(--text-primary)] focus:border-[#0265DC] focus:outline-none disabled:opacity-60"
          />
        </div>

        <div>
          <span className="km-label mb-1 block text-xs font-semibold text-[var(--text-secondary)]">
            {bi('Slip Image Layout (Auto & Manual)', 'ទម្រង់រូបភាពសន្លឹកលទ្ធផល (ស្វ័យប្រវត្តិ & ដៃ)', lang)}
          </span>
          <div className="grid grid-cols-2 gap-1 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-0.5">
            <button
              type="button"
              disabled={!canEdit}
              aria-pressed={(config.image_layout ?? '4up') === '4up'}
              onClick={() => {
                setIsDirty(true);
                setConfig((prev) => ({ ...prev, image_layout: '4up' }));
              }}
              className={`km-label h-8 rounded-lg text-[11px] font-bold transition-colors disabled:opacity-60 ${
                (config.image_layout ?? '4up') === '4up'
                  ? 'bg-[#0265DC] text-white shadow-xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {bi('4-Up A4', '៤ តារាង A4', lang)}
            </button>
            <button
              type="button"
              disabled={!canEdit}
              aria-pressed={config.image_layout === 'single'}
              onClick={() => {
                setIsDirty(true);
                setConfig((prev) => ({ ...prev, image_layout: 'single' }));
              }}
              className={`km-label h-8 rounded-lg text-[11px] font-bold transition-colors disabled:opacity-60 ${
                config.image_layout === 'single'
                  ? 'bg-[#0265DC] text-white shadow-xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {bi('1-Table', '១ តារាងធំ', lang)}
            </button>
          </div>
        </div>

        <div className="flex items-end">
          <button
            type="button"
            disabled={!canEdit}
            aria-pressed={config.enabled}
            onClick={() => {
              setIsDirty(true);
              setConfig((prev) => ({ ...prev, enabled: !prev.enabled }));
            }}
            className={`apple-btn-press km-label h-9 w-full inline-flex items-center justify-center gap-2 rounded-xl border px-3 text-xs font-bold transition-colors disabled:opacity-60 ${
              config.enabled
                ? 'border-emerald-500 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                : 'border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-muted)]'
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full ${config.enabled ? 'bg-emerald-500' : 'bg-slate-400'}`}
            />
            <span>
              {config.enabled
                ? bi('24/7 Auto-Post: ON', 'ផ្សាយស្វ័យប្រវត្តិ 24/7៖ បើក', lang)
                : bi('24/7 Auto-Post: PAUSED', 'ផ្សាយស្វ័យប្រវត្តិ 24/7៖ ផ្អាក', lang)}
            </span>
          </button>
        </div>
      </div>

      {/* Editable Premade Caption Templates (VN & KH Tabs) */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-0.5">
            {(['VN', 'KH'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setActiveTab(tab)}
                className={`km-label h-7 rounded-md px-3 text-xs font-bold transition-colors ${
                  activeTab === tab
                    ? 'bg-[#0265DC] text-white shadow-xs'
                    : 'text-[var(--text-secondary)]'
                }`}
              >
                {tab === 'VN'
                  ? bi('VN Caption Template', 'គំរូអត្ថបទ យួន', lang)
                  : bi('KH Caption Template', 'គំរូអត្ថបទ ខ្មែរ', lang)}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-1">
            {CAPTION_PLACEHOLDERS.map((p) => (
              <button
                key={p.token}
                type="button"
                disabled={!canEdit}
                onClick={() => insertPlaceholder(p.token)}
                title={bi(p.en, p.km, lang)}
                className="apple-btn-press rounded-md border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono-digits text-[10.5px] font-bold text-[#0265DC] dark:text-blue-300 hover:border-[#0265DC] disabled:opacity-50"
              >
                {p.token}
              </button>
            ))}
          </div>
        </div>

        <textarea
          rows={4}
          disabled={!canEdit}
          value={activeTab === 'VN' ? config.vn_caption_template : config.kh_caption_template}
          onChange={(e) => {
            const val = e.target.value;
            setIsDirty(true);
            setConfig((prev) =>
              activeTab === 'VN'
                ? { ...prev, vn_caption_template: val }
                : { ...prev, kh_caption_template: val }
            );
          }}
          className="w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3 text-sm leading-relaxed text-[var(--text-primary)] focus:border-[#0265DC] focus:outline-none disabled:opacity-60"
        />

        {/* Live Caption Preview */}
        <div className="rounded-xl border border-dashed border-sky-300 dark:border-sky-800/60 bg-sky-50/50 dark:bg-sky-950/20 p-3">
          <div className="km-label mb-1 flex items-center gap-1 text-[11px] font-bold text-sky-700 dark:text-sky-300">
            <Sparkles className="h-3 w-3" aria-hidden="true" />
            <span>{bi('Live Caption Preview', 'មើលគំរូអត្ថបទជាក់ស្តែង', lang)}</span>
          </div>
          <pre className="whitespace-pre-wrap font-sans text-xs leading-relaxed text-[var(--text-primary)]">
            {livePreview}
          </pre>
        </div>

        <div className="flex justify-end">
          <button
            type="button"
            disabled={saving || !canEdit}
            onClick={() => void handleSave()}
            className="apple-btn-primary km-label h-9 inline-flex items-center gap-1.5 rounded-xl px-4 text-xs font-bold disabled:opacity-60"
          >
            <Check className="h-3.5 w-3.5" aria-hidden="true" />
            <span>
              {saving
                ? bi('Saving…', 'កំពុងរក្សាទុក…', lang)
                : bi('Save Bot Settings', 'រក្សាទុកការកំណត់ Bot', lang)}
            </span>
          </button>
        </div>
      </div>

      {/* Per-Session Observability Table */}
      {recentPosts.length > 0 && (
        <div className="border-t border-[var(--border-hairline)] pt-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="km-label text-xs font-bold text-[var(--text-secondary)]">
              {bi('Per-Session Post Status & Latency', 'ស្ថានភាព និងល្បឿនផ្សាយតាមវគ្គនីមួយៗ', lang)} ({recentPosts.length})
            </div>
            <span className="font-mono-digits text-[10.5px] text-[var(--text-muted)]">UTC+7</span>
          </div>
          <div className="max-h-60 overflow-auto rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)]/50">
            <table className="w-full text-left text-xs font-mono-digits">
              <thead className="sticky top-0 bg-[var(--bg-subtle)] text-[10.5px] uppercase text-[var(--text-muted)] border-b border-[var(--border-hairline)]">
                <tr>
                  <th className="px-2.5 py-1.5">{bi('Session', 'វគ្គ', lang)}</th>
                  <th className="px-2.5 py-1.5">{bi('Status', 'ស្ថានភាព', lang)}</th>
                  <th className="px-2.5 py-1.5">{bi('Detected', 'រកឃើញ', lang)}</th>
                  <th className="px-2.5 py-1.5">{bi('Posted', 'បានផ្សាយ', lang)}</th>
                  <th className="px-2.5 py-1.5 text-right">{bi('Latency', 'រយៈពេល', lang)}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)]">
                {recentPosts.slice(0, 20).map((item) => {
                  const badge = statusBadgeStyle(item.status);
                  return (
                    <tr key={item.id} className="hover:bg-[var(--bg-surface)]/70">
                      <td className="px-2.5 py-1.5">
                        <div className="font-bold text-[var(--text-primary)]">{item.session_id}</div>
                        <div className="text-[10px] text-[var(--text-muted)]">{item.draw_date}</div>
                      </td>
                      <td className="px-2.5 py-1.5">
                        <span
                          className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-bold ${badge.cls}`}
                          title={item.last_error || undefined}
                        >
                          {item.status === 'failed' && (
                            <AlertTriangle className="h-2.5 w-2.5" aria-hidden="true" />
                          )}
                          {badge.text}
                          {item.attempts && item.attempts > 1 ? ` ×${item.attempts}` : ''}
                        </span>
                        {item.last_error && (
                          <div className="mt-0.5 max-w-[200px] truncate text-[10px] font-sans text-rose-600 dark:text-rose-400">
                            {item.last_error}
                          </div>
                        )}
                      </td>
                      <td className="px-2.5 py-1.5 text-[var(--text-secondary)]">
                        {formatPhnomPenhTime(item.result_detected_at)}
                      </td>
                      <td className="px-2.5 py-1.5 text-[var(--text-secondary)]">
                        {formatPhnomPenhTime(item.posted_at)}
                      </td>
                      <td className="px-2.5 py-1.5 text-right font-semibold text-[var(--text-primary)]">
                        {formatLatency(item.latency_ms)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
