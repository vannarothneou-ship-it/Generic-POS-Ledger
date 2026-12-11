import React, { useEffect, useMemo, useState } from 'react';
import { Check, RefreshCw, Send, Sparkles } from 'lucide-react';
import type { LanguageMode } from '../types/pos';
import { bi, getTodayISO } from '../utils/formatters';
import {
  CAPTION_PLACEHOLDERS,
  formatTelegramCaption,
  type TelegramBotConfigRecord,
  type TelegramPostedDrawRecord,
} from '../utils/telegramCaption';
import {
  getDefaultBotConfig,
  loadTelegramBotStatus,
  saveTelegramBotConfig,
} from '../services/telegramResultBot';
import { emitAppToast } from './ToastHost';

interface TelegramBotSettingsCardProps {
  lang: LanguageMode;
}

export const TelegramBotSettingsCard: React.FC<TelegramBotSettingsCardProps> = ({ lang }) => {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [botConfigured, setBotConfigured] = useState(false);
  const [config, setConfig] = useState<TelegramBotConfigRecord>(getDefaultBotConfig);
  const [recentPosts, setRecentPosts] = useState<TelegramPostedDrawRecord[]>([]);
  const [activeTab, setActiveTab] = useState<'VN' | 'KH'>('VN');

  const refreshStatus = async () => {
    setLoading(true);
    try {
      const res = await loadTelegramBotStatus();
      setBotConfigured(res.botConfigured);
      setConfig(res.config);
      setRecentPosts(res.recentPosts);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void refreshStatus();
  }, []);

  const handleSave = async () => {
    setSaving(true);
    try {
      const res = await saveTelegramBotConfig(config);
      if (res.ok) {
        emitAppToast(
          bi(
            'Saved Telegram bot caption & settings to Cloud.',
            'បានរក្សាទុកអត្ថបទ និងការកំណត់ Telegram Bot ទៅ Cloud រួចរាល់។',
            lang
          ),
          'success'
        );
      } else {
        emitAppToast(
          res.error ||
            bi('Saved locally (sign in to Cloud to sync).', 'បានរក្សាទុកក្នុងម៉ាស៊ីន (សូមចូល Cloud ដើម្បីសមកាលកម្ម)។', lang),
          'info'
        );
      }
    } finally {
      setSaving(false);
    }
  };

  const insertPlaceholder = (token: string) => {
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
      session: activeTab === 'VN' ? 'VN_1314' : 'KH_NEW_1300',
      posts: samplePosts,
    });
  }, [activeTab, config.vn_caption_template, config.kh_caption_template]);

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
                  botConfigured
                    ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                    : 'bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300'
                }`}
              >
                {botConfigured
                  ? bi('Bot Token Ready', 'ភ្ជាប់ Bot រួចរាល់', lang)
                  : bi('Needs TELEGRAM_BOT_TOKEN on Vercel', 'ត្រូវបន្ថែម TELEGRAM_BOT_TOKEN លើ Vercel', lang)}
              </span>
            </div>
            <p className="km-label mt-0.5 text-xs text-[var(--text-muted)]">
              {bi(
                'Automatically posts crisp 1-table Arial results for all 17 VN & KH sessions to your Telegram channel with your editable caption.',
                'ផ្សាយរូបភាពតារាងលទ្ធផលធំច្បាស់ ១ តារាង (Arial) ដោយស្វ័យប្រវត្តិគ្រប់ ១៧ វគ្គ VN & ខ្មែរ ទៅកាន់ Channel Telegram ជាមួយអត្ថបទដែលអ្នកអាចកែបាន។',
                lang
              )}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void refreshStatus()}
          disabled={loading}
          className="apple-btn-press inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 text-xs font-semibold text-[var(--text-secondary)]"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          <span className="km-label">{bi('Refresh', 'ផ្ទុកឡើងវិញ', lang)}</span>
        </button>
      </div>

      {/* Channel ID + Image Format (Option A vs Option B 4-Up A4) + Auto-Post Switch */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div>
          <label className="km-label mb-1 block text-xs font-semibold text-[var(--text-secondary)]">
            {bi('Target Telegram Channel', 'Channel Telegram គោលដៅ', lang)}
          </label>
          <input
            type="text"
            value={config.channel_id}
            onChange={(e) => setConfig((prev) => ({ ...prev, channel_id: e.target.value }))}
            placeholder="@vnresult168"
            className="h-9 w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 font-mono-digits text-sm font-semibold text-[var(--text-primary)] focus:border-[#0265DC] focus:outline-none"
          />
        </div>

        <div>
          <span className="km-label mb-1 block text-xs font-semibold text-[var(--text-secondary)]">
            {bi('Telegram Image Layout', 'ទម្រង់រូបភាពផ្សាយ Telegram', lang)}
          </span>
          <div className="grid grid-cols-2 gap-1 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-0.5">
            <button
              type="button"
              aria-pressed={(config.image_layout ?? '4up') === '4up'}
              onClick={() => setConfig((prev) => ({ ...prev, image_layout: '4up' }))}
              className={`km-label h-8 rounded-lg text-[11px] font-bold transition-colors ${
                (config.image_layout ?? '4up') === '4up'
                  ? 'bg-[#0265DC] text-white shadow-xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {bi('4-Up A4', '៤ តារាង A4', lang)}
            </button>
            <button
              type="button"
              aria-pressed={config.image_layout === 'single'}
              onClick={() => setConfig((prev) => ({ ...prev, image_layout: 'single' }))}
              className={`km-label h-8 rounded-lg text-[11px] font-bold transition-colors ${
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
            aria-pressed={config.enabled}
            onClick={() => setConfig((prev) => ({ ...prev, enabled: !prev.enabled }))}
            className={`apple-btn-press km-label h-9 w-full inline-flex items-center justify-center gap-2 rounded-xl border px-3 text-xs font-bold transition-colors ${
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
                  ? bi('VN Caption Template', 'គំរូអត្ថបទ VN', lang)
                  : bi('KH Caption Template', 'គំរូអត្ថបទ ខ្មែរ', lang)}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-1">
            {CAPTION_PLACEHOLDERS.map((p) => (
              <button
                key={p.token}
                type="button"
                onClick={() => insertPlaceholder(p.token)}
                title={bi(p.en, p.km, lang)}
                className="apple-btn-press rounded-md border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono-digits text-[10.5px] font-bold text-[#0265DC] dark:text-blue-300 hover:border-[#0265DC]"
              >
                {p.token}
              </button>
            ))}
          </div>
        </div>

        <textarea
          rows={4}
          value={activeTab === 'VN' ? config.vn_caption_template : config.kh_caption_template}
          onChange={(e) => {
            const val = e.target.value;
            setConfig((prev) =>
              activeTab === 'VN'
                ? { ...prev, vn_caption_template: val }
                : { ...prev, kh_caption_template: val }
            );
          }}
          className="w-full rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3 text-sm leading-relaxed text-[var(--text-primary)] focus:border-[#0265DC] focus:outline-none"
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
            disabled={saving}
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

      {/* Recent Auto-Posted Draws Log */}
      {recentPosts.length > 0 && (
        <div className="border-t border-[var(--border-hairline)] pt-3 space-y-1.5">
          <div className="km-label text-xs font-bold text-[var(--text-secondary)]">
            {bi('Recent Channel Posts', 'ប្រវត្តិការផ្សាយទៅ Channel ថ្មីៗ', lang)} ({recentPosts.length})
          </div>
          <div className="max-h-36 overflow-y-auto divide-y divide-[var(--border-hairline)] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)]/50">
            {recentPosts.slice(0, 8).map((item) => (
              <div
                key={item.id}
                className="flex items-center justify-between gap-2 px-3 py-1.5 text-xs font-mono-digits"
              >
                <span className="font-bold text-[var(--text-primary)]">
                  {item.draw_date} · {item.session_id}
                </span>
                <span className="text-[11px] text-[var(--text-muted)]">
                  {item.channel_id} · ✓
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
