import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Cloud,
  Database,
  Download,
  Moon,
  RotateCcw,
  Share,
  Sliders,
  Smartphone,
  Sun,
  Upload,
  UserPlus,
  Users,
} from 'lucide-react';
import {
  AppSettings,
  BuyerProfile,
  CurrencyDisplay,
  DisplayScale,
  LanguageMode,
} from '../types/pos';
import { SUPABASE_SCHEMA_SQL } from '../types/supabase';
import { bi, formatKHR } from '../utils/formatters';
import { playKeyClick } from '../utils/soundFeedback';
import { BuyerEditorModal } from './BuyerEditorModal';
import { TelegramBotSettingsCard } from './TelegramBotSettingsCard';

interface BuyersSettingsModuleProps {
  buyers: BuyerProfile[];
  settings: AppSettings;
  onSaveBuyer: (buyer: BuyerProfile) => void;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onResetDemoData: () => void;
  onExportBackup: (passphrase?: string) => void | Promise<void>;
  onImportBackup: (raw: string, passphrase?: string) => Promise<void>;
  cloudAccessPanel?: React.ReactNode;
}

export const BuyersSettingsModule: React.FC<BuyersSettingsModuleProps> = ({
  buyers,
  settings,
  onSaveBuyer,
  onUpdateSettings,
  onResetDemoData,
  onExportBackup,
  onImportBackup,
  cloudAccessPanel,
}) => {
  const lang = settings.languageMode;
  const [settingsCategory, setSettingsCategory] = useState<'customers' | 'display' | 'data' | 'cloud'>('customers');

  const [buyerModalOpen, setBuyerModalOpen] = useState(false);
  const [editingBuyer, setEditingBuyer] = useState<BuyerProfile | null>(null);
  const [showSchema, setShowSchema] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [restoreBusy, setRestoreBusy] = useState(false);
  const [restoreMessage, setRestoreMessage] = useState<string | null>(null);
  const [backupPassphrase, setBackupPassphrase] = useState('');
  const [exchangeRateDraft, setExchangeRateDraft] = useState<string>(
    String(settings.exchangeRateKHRPerUSD)
  );
  const [nbcRateLoading, setNbcRateLoading] = useState(false);
  const [nbcRateNotice, setNbcRateNotice] = useState<string | null>(null);
  const [deferredInstallPrompt, setDeferredInstallPrompt] = useState<
    (Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> }) | null
  >(null);
  const [isStandaloneApp, setIsStandaloneApp] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const standalone =
      window.matchMedia?.('(display-mode: standalone)').matches ||
      Boolean((window.navigator as Navigator & { standalone?: boolean }).standalone);
    setIsStandaloneApp(standalone);

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredInstallPrompt(
        e as Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> }
      );
    };
    const onAppInstalled = () => {
      setDeferredInstallPrompt(null);
      setIsStandaloneApp(true);
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onAppInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onAppInstalled);
    };
  }, []);

  const handleInstallPwa = async () => {
    if (!deferredInstallPrompt) return;
    await deferredInstallPrompt.prompt();
    const choice = await deferredInstallPrompt.userChoice;
    if (choice.outcome === 'accepted') {
      setDeferredInstallPrompt(null);
    }
  };

  useEffect(() => {
    setExchangeRateDraft(String(settings.exchangeRateKHRPerUSD));
  }, [settings.exchangeRateKHRPerUSD]);

  const openNewBuyer = () => {
    setEditingBuyer(null);
    setBuyerModalOpen(true);
  };

  const openEditBuyer = (b: BuyerProfile) => {
    setEditingBuyer(b);
    setBuyerModalOpen(true);
  };

  const isDark = settings.themeMode === 'dark';

  return (
    <div className="space-y-4">
      {/* Clean 3-Category Segmented Settings Bar */}
      <div
        role="tablist"
        aria-label={bi('Settings categories', 'ប្រភេទការកំណត់', lang)}
        className="ledger-card flex flex-wrap items-center gap-1.5 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-1.5"
      >
        {(
          [
            {
              id: 'customers',
              labelEn: `Customers (${buyers.length})`,
              labelKm: `អតិថិជន & ភ្នាក់ងារ (${buyers.length})`,
              icon: Users,
            },
            {
              id: 'display',
              labelEn: 'Display & Rules',
              labelKm: 'អេក្រង់ & ច្បាប់គណនា',
              icon: Sliders,
            },
            {
              id: 'data',
              labelEn: 'Backup & Data',
              labelKm: 'ទិន្នន័យ & បម្រុងទុក',
              icon: Database,
            },
            ...(cloudAccessPanel
              ? [
                  {
                    id: 'cloud' as const,
                    labelEn: 'Ledger Account',
                    labelKm: 'គណនីសៀវភៅបញ្ជី',
                    icon: Cloud,
                  },
                ]
              : []),
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = settingsCategory === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setSettingsCategory(tab.id)}
              className={`apple-btn-press km-label flex-1 min-w-[120px] min-h-[40px] inline-flex items-center justify-center gap-2 rounded-xl px-3.5 py-2 text-xs sm:text-[13px] font-semibold transition-all ${
                active
                  ? 'bg-[#0265DC] text-white shadow-xs dark:bg-[#d4b170] dark:text-[#0b0e14]'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{bi(tab.labelEn, tab.labelKm, lang)}</span>
            </button>
          );
        })}
      </div>

      {/* Merged Cloud Ledger Account Tab */}
      {settingsCategory === 'cloud' && cloudAccessPanel && (
        <div className="motion-view-enter">{cloudAccessPanel}</div>
      )}

      {/* Display, Accessibility & Currency Preferences */}
      {settingsCategory === 'display' && (
      <section className="ledger-card motion-view-enter rounded-2xl border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] p-4 sm:p-5">
        <div className="border-b border-[#edf0f5] dark:border-[#262B36] pb-3.5">
          <h2 className="apple-display km-label text-base font-semibold text-[#111827] dark:text-[#F3F4F6]">
            {bi('Display Accessibility & Operator Settings', 'ការកំណត់អេក្រង់ និងប្រព័ន្ធប្រតិបត្តិករ', lang)}
          </h2>
          <p className="km-label mt-0.5 text-xs text-[#505056] dark:text-[#9CA3AF]">
            {bi(
              'Display scaling, light/dark theme, high-contrast ledger styling, FX rate, and default 2D / 3D payout multipliers.',
              'ការកំណត់ទំហំអក្សរ ពន្លឺអេក្រង់ កម្រិតច្បាស់ អត្រាប្តូរប្រាក់ និងមេគុណសង ២ លេខ / ៣ លេខលំនាំដើម។',
              lang
            )}
          </p>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-3">
          {/* Display Scale */}
          <div>
            <span className="km-label mb-1.5 block text-xs font-semibold text-[#374151] dark:text-[#D1D5DB]">
              {bi('Display Size (Auto-Adaptive)', 'ទំហំអេក្រង់ (សមាមាត្រគ្រប់ឧបករណ៍)', lang)}
            </span>
            <div className="grid grid-cols-2 gap-1.5">
              {(
                [
                  { id: '75', en: 'Compact 75%', km: 'តូចបង្រួម 75%' },
                  { id: '100', en: 'Standard 100%', km: 'ធម្មតា 100%' },
                  { id: '150', en: 'Large 150%', km: 'ធំ 150%' },
                  { id: '200', en: 'Extra Large 200%', km: 'ធំបំផុត 200%' },
                ] as Array<{ id: DisplayScale; en: string; km: string }>
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onUpdateSettings({ displayScale: opt.id })}
                  className={`apple-btn-press km-label h-9 rounded-[6px] border px-2.5 text-xs font-semibold tabular-nums ${
                    settings.displayScale === opt.id
                      ? 'border-[#0066cc] bg-[#0066cc] text-white dark:border-[#C9A86A] dark:bg-[rgba(201,168,106,0.14)] dark:text-[#C9A86A]'
                      : 'border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] text-[#374151] dark:text-[#D1D5DB]'
                  }`}
                >
                  {bi(opt.en, opt.km, lang)}
                </button>
              ))}
            </div>
          </div>

          {/* Theme Mode, High Contrast & Language */}
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2">
              <div>
                <span className="km-label mb-1.5 block text-xs font-semibold text-[#374151] dark:text-[#D1D5DB]">
                  {bi('Theme', 'ពន្លឺអេក្រង់', lang)}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateSettings({ themeMode: isDark ? 'light' : 'dark' })
                  }
                  className="apple-btn-press km-label h-9 w-full inline-flex items-center justify-center gap-1.5 rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] px-3 text-xs font-semibold text-[#111827] dark:text-[#F3F4F6]"
                >
                  {isDark ? (
                    <>
                      <Sun className="h-3.5 w-3.5 text-[#C9A86A]" />
                      <span>{bi('Dark', 'ងងឹត', lang)}</span>
                    </>
                  ) : (
                    <>
                      <Moon className="h-3.5 w-3.5 text-[#0066cc]" />
                      <span>{bi('Light', 'ភ្លឺ', lang)}</span>
                    </>
                  )}
                </button>
              </div>
              <div>
                <span className="km-label mb-1.5 block text-xs font-semibold text-[#374151] dark:text-[#D1D5DB]">
                  {bi('Contrast', 'កម្រិតច្បាស់', lang)}
                </span>
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ highContrast: !settings.highContrast })}
                  aria-pressed={settings.highContrast}
                  className={`apple-btn-press km-label h-9 w-full rounded-[6px] border px-3 text-xs font-semibold ${
                    settings.highContrast
                      ? 'border-[#111827] dark:border-[#F3F4F6] bg-[#111827] dark:bg-[#F3F4F6] text-white dark:text-[#0F1115]'
                      : 'border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] text-[#111827] dark:text-[#F3F4F6]'
                  }`}
                >
                  {settings.highContrast ? bi('High: ON', 'ច្បាស់ខ្លាំង៖ បើក', lang) : bi('Standard', 'ធម្មតា', lang)}
                </button>
              </div>
            </div>

            <div>
              <span className="km-label mb-1.5 block text-xs font-semibold text-[#374151] dark:text-[#D1D5DB]">
                {bi('Labels Language', 'ភាសាបង្ហាញ', lang)}
              </span>
              <div className="grid grid-cols-3 gap-0.5 rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#f4f6f9] dark:bg-[#1E232D] p-0.5">
                {(
                  [
                    { id: 'KM', label: 'ភាសាខ្មែរ' },
                    { id: 'EN', label: 'English' },
                    { id: 'BILINGUAL', label: 'EN + KM' },
                  ] as Array<{ id: LanguageMode; label: string }>
                ).map((lOpt) => (
                  <button
                    key={lOpt.id}
                    type="button"
                    onClick={() => onUpdateSettings({ languageMode: lOpt.id })}
                    className={`apple-btn-press km-label h-8 rounded-[5px] text-xs font-semibold ${
                      settings.languageMode === lOpt.id
                        ? 'bg-[#0066cc] text-white dark:bg-[rgba(201,168,106,0.14)] dark:text-[#C9A86A]'
                        : 'text-[#374151] dark:text-[#8B93A1]'
                    }`}
                  >
                    {lOpt.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Currency & Exchange Rate */}
          <div className="space-y-3">
            <div>
              <label
                htmlFor="settings-exchange-rate"
                className="km-label mb-1.5 block text-xs font-semibold text-[#374151] dark:text-[#D1D5DB]"
              >
                {bi('Exchange Rate (KHR per 1 USD)', 'អត្រាប្តូរប្រាក់ (រៀលក្នុង ១ ដុល្លារ)', lang)}
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="settings-exchange-rate"
                  type="number"
                  inputMode="numeric"
                  min={1000}
                  step={50}
                  value={exchangeRateDraft}
                  onChange={(e) => {
                    const raw = e.target.value;
                    setExchangeRateDraft(raw);
                    const v = Number(raw);
                    if (raw.trim() !== '' && Number.isFinite(v) && v >= 100) {
                      onUpdateSettings({ exchangeRateKHRPerUSD: v });
                    }
                  }}
                  onBlur={() => {
                    const v = Number(exchangeRateDraft);
                    if (!Number.isFinite(v) || v < 100) {
                      setExchangeRateDraft(String(settings.exchangeRateKHRPerUSD));
                    }
                  }}
                  className="h-9 min-w-0 flex-1 rounded-[6px] border border-[var(--border-strong)] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] px-3 font-mono-digits text-sm font-semibold text-[#111827] dark:text-[#F3F4F6] focus:border-[#0071e3] dark:focus:border-[#C9A86A] focus:outline-none"
                />
                <button
                  type="button"
                  disabled={nbcRateLoading}
                  onClick={async () => {
                    setNbcRateLoading(true);
                    setNbcRateNotice(null);
                    try {
                      const resp = await fetch('/api/fx-rate');
                      if (resp.ok) {
                        const data = (await resp.json()) as {
                          rateKHRPerUSD?: number;
                          date?: string;
                          source?: string;
                        };
                        if (typeof data.rateKHRPerUSD === 'number' && data.rateKHRPerUSD >= 1000) {
                          setExchangeRateDraft(String(data.rateKHRPerUSD));
                          onUpdateSettings({ exchangeRateKHRPerUSD: data.rateKHRPerUSD });
                          setNbcRateNotice(
                            data.source === 'nbc-live'
                              ? `NBC (${data.date ?? ''}): ${data.rateKHRPerUSD.toLocaleString()} ៛`
                              : bi(
                                  `Offline fallback: ${data.rateKHRPerUSD.toLocaleString()} ៛`,
                                  `អត្រាបម្រុង: ${data.rateKHRPerUSD.toLocaleString()} ៛`,
                                  lang
                                )
                          );
                        }
                      }
                    } catch {
                      setNbcRateNotice(
                        bi('Unable to reach NBC rate feed.', 'មិនអាចទាញអត្រា NBC បានទេ។', lang)
                      );
                    } finally {
                      setNbcRateLoading(false);
                    }
                  }}
                  className="km-label inline-flex h-9 shrink-0 items-center gap-1 rounded-[6px] border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-2.5 text-xs font-semibold text-[var(--text-primary)] hover:border-[var(--accent-primary)] hover:text-[var(--accent-primary)] disabled:opacity-50"
                >
                  {nbcRateLoading ? '…' : bi('NBC Rate', 'ទាញអត្រា NBC', lang)}
                </button>
              </div>
              {nbcRateNotice && (
                <p className="mt-1 text-[11px] font-medium text-[var(--text-muted)]">
                  {nbcRateNotice}
                </p>
              )}
            </div>

            <div>
              <span className="km-label mb-1.5 block text-xs font-semibold text-[#374151] dark:text-[#D1D5DB]">
                {bi('Currency Display', 'ការបង្ហាញរូបិយប័ណ្ណ', lang)}
              </span>
              <div className="grid grid-cols-3 gap-0.5 rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#f4f6f9] dark:bg-[#1E232D] p-0.5">
                {(['BOTH', 'KHR', 'USD'] as CurrencyDisplay[]).map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => onUpdateSettings({ currencyDisplay: c })}
                    className={`apple-btn-press h-8 rounded-[5px] text-xs font-semibold ${
                      settings.currencyDisplay === c
                        ? 'bg-[#0066cc] text-white dark:bg-[rgba(201,168,106,0.14)] dark:text-[#C9A86A]'
                        : 'text-[#374151] dark:text-[#8B93A1]'
                    }`}
                  >
                    {c}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* Operator Name & Rate Factors */}
        <div className="mt-4 grid grid-cols-1 gap-3 border-t border-[#edf0f5] dark:border-[#262B36] pt-4 sm:grid-cols-3">
          <div>
            <label
              htmlFor="settings-host-name"
              className="km-label mb-1 block text-xs font-medium text-[#374151] dark:text-[#D1D5DB]"
            >
              {bi('Operator / Receipt Header Name', 'ឈ្មោះហាង / ក្បាលវិក្កយបត្រ', lang)}
            </label>
            <input
              id="settings-host-name"
              type="text"
              value={settings.hostName}
              onChange={(e) => onUpdateSettings({ hostName: e.target.value })}
              className="h-9 w-full rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] px-3 text-[13px] font-semibold text-[#111827] dark:text-[#F3F4F6] focus:border-[#0071e3] dark:focus:border-[#C9A86A] focus:outline-none"
            />
          </div>
          <div>
            <label
              htmlFor="settings-rate-t2"
              className="km-label mb-1 block text-xs font-medium text-[#374151] dark:text-[#D1D5DB]"
            >
              {bi('Default 2D Payout Rate (x)', 'មេគុណសង ២ លេខលំនាំដើម (x)', lang)}
            </label>
            <input
              id="settings-rate-t2"
              type="number"
              value={settings.defaultRateFactorT2}
              onChange={(e) =>
                onUpdateSettings({ defaultRateFactorT2: Math.max(10, Number(e.target.value) || 80) })
              }
              className="h-9 w-full rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] px-3 font-mono-digits text-sm font-medium text-[#111827] dark:text-[#F3F4F6] focus:border-[#0071e3] dark:focus:border-[#C9A86A] focus:outline-none"
            />
          </div>
          <div>
            <label
              htmlFor="settings-rate-t3"
              className="km-label mb-1 block text-xs font-medium text-[#374151] dark:text-[#D1D5DB]"
            >
              {bi('Default 3D Payout Rate (x)', 'មេគុណសង ៣ លេខលំនាំដើម (x)', lang)}
            </label>
            <input
              id="settings-rate-t3"
              type="number"
              value={settings.defaultRateFactorT3}
              onChange={(e) =>
                onUpdateSettings({ defaultRateFactorT3: Math.max(100, Number(e.target.value) || 700) })
              }
              className="h-9 w-full rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] px-3 font-mono-digits text-sm font-medium text-[#111827] dark:text-[#F3F4F6] focus:border-[#0071e3] dark:focus:border-[#C9A86A] focus:outline-none"
            />
          </div>
        </div>

        {/* Typography, Security & Live Draw Operator Preferences */}
        <div className="mt-4 grid grid-cols-1 gap-4 border-t border-[#edf0f5] dark:border-[#262B36] pt-4 md:grid-cols-2 lg:grid-cols-4">
          {/* Arial Number Font Weight (Result Table, A4 Print, Invoice, POS Entry) */}
          <div>
            <span className="km-label mb-1.5 block text-xs font-semibold text-[#374151] dark:text-[#D1D5DB]">
              {bi('Lottery / Invoice Arial Weight', 'កម្រាស់លេខ Arial (តារាង/វិក្កយបត្រ)', lang)}
            </span>
            <div className="grid grid-cols-3 gap-1 rounded-lg border border-[#dce1e8] dark:border-[#262B36] bg-[#f4f6f9] dark:bg-[#1E232D] p-0.5">
              {([500, 600, 700] as const).map((w) => {
                const active = (settings.lotteryDigitWeight ?? 500) === w;
                return (
                  <button
                    key={w}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onUpdateSettings({ lotteryDigitWeight: w })}
                    className={`apple-btn-press h-8 rounded-md text-xs font-semibold tabular-nums transition-colors ${
                      active
                        ? 'bg-[#0265DC] text-white dark:bg-[rgba(201,168,106,0.2)] dark:text-[#C9A86A]'
                        : 'text-[#374151] dark:text-[#9CA3AF]'
                    }`}
                  >
                    {w}
                  </button>
                );
              })}
            </div>
            <div className="mt-1.5 rounded-md bg-[#f8fafc] dark:bg-[#1E232D] px-2.5 py-1 text-center lottery-digits text-sm text-[#111827] dark:text-[#F3F4F6]">
              63 · 7547 · 213x100B
            </div>
          </div>

          {/* Invoice Claim Expiry Window */}
          <div>
            <span className="km-label mb-1.5 block text-xs font-semibold text-[#374151] dark:text-[#D1D5DB]">
              {bi('Invoice Claim Expiry', 'សុពលភាពបើករង្វាន់វិក្កយបត្រ', lang)}
            </span>
            <div className="grid grid-cols-2 gap-1 rounded-lg border border-[#dce1e8] dark:border-[#262B36] bg-[#f4f6f9] dark:bg-[#1E232D] p-0.5">
              {(
                [
                  { hrs: 48 as const, label: '48h' },
                  { hrs: 72 as const, label: '72h' },
                ] as const
              ).map((opt) => {
                const active = (settings.claimWindowHours ?? 72) === opt.hrs;
                return (
                  <button
                    key={opt.hrs}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onUpdateSettings({ claimWindowHours: opt.hrs })}
                    className={`apple-btn-press h-8 rounded-md text-xs font-semibold tabular-nums transition-colors ${
                      active
                        ? 'bg-[#0265DC] text-white dark:bg-[rgba(201,168,106,0.2)] dark:text-[#C9A86A]'
                        : 'text-[#374151] dark:text-[#9CA3AF]'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
            <p className="km-label mt-1 text-[10.5px] text-[#505056] dark:text-[#9CA3AF]">
              {bi('Unclaimed tickets past this window expire in QR Verify.', 'សំបុត្រហួសកំណត់នេះនឹងផុតសុពលភាពពេលស្កេន QR។', lang)}
            </p>
          </div>

          {/* Live Draw Rolling Animation Speed */}
          <div>
            <span className="km-label mb-1.5 block text-xs font-semibold text-[#374151] dark:text-[#D1D5DB]">
              {bi('Live Draw Rolling Speed', 'ល្បឿនបង្វិលលេខផ្សាយផ្ទាល់', lang)}
            </span>
            <div className="grid grid-cols-3 gap-1 rounded-lg border border-[#dce1e8] dark:border-[#262B36] bg-[#f4f6f9] dark:bg-[#1E232D] p-0.5">
              {(
                [
                  { id: 'slow' as const, en: 'Slow', km: 'យឺត' },
                  { id: 'normal' as const, en: 'Normal', km: 'មធ្យម' },
                  { id: 'off' as const, en: 'Off', km: 'បិទ' },
                ] as const
              ).map((opt) => {
                const active = (settings.liveReelSpeed ?? 'normal') === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onUpdateSettings({ liveReelSpeed: opt.id })}
                    className={`apple-btn-press km-label h-8 rounded-md text-xs font-semibold transition-colors ${
                      active
                        ? 'bg-[#0265DC] text-white dark:bg-[rgba(201,168,106,0.2)] dark:text-[#C9A86A]'
                        : 'text-[#374151] dark:text-[#9CA3AF]'
                    }`}
                  >
                    {bi(opt.en, opt.km, lang)}
                  </button>
                );
              })}
            </div>
            <p className="km-label mt-1 text-[10.5px] text-[#505056] dark:text-[#9CA3AF]">
              {bi('Controls the 0–9 rolling reel on empty live draw slots.', 'កំណត់ល្បឿនបង្វិលលេខ 0–9 ពេលកំពុងរង់ចាំលទ្ធផល។', lang)}
            </p>
          </div>

          {/* Default Starting Screen */}
          <div>
            <span className="km-label mb-1.5 block text-xs font-semibold text-[#374151] dark:text-[#D1D5DB]">
              {bi('Default Start Tab', 'ទំព័រចាប់ផ្តើមលំនាំដើម', lang)}
            </span>
            <div className="grid grid-cols-2 gap-1 rounded-lg border border-[#dce1e8] dark:border-[#262B36] bg-[#f4f6f9] dark:bg-[#1E232D] p-0.5">
              {(
                [
                  { id: 'settlement' as const, en: 'Results', km: 'លទ្ធផល' },
                  { id: 'pos' as const, en: 'POS', km: 'ការលក់' },
                ] as const
              ).map((opt) => {
                const active = (settings.defaultStartModule ?? 'settlement') === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onUpdateSettings({ defaultStartModule: opt.id })}
                    className={`apple-btn-press km-label h-8 rounded-md text-xs font-semibold transition-colors ${
                      active
                        ? 'bg-[#0265DC] text-white dark:bg-[rgba(201,168,106,0.2)] dark:text-[#C9A86A]'
                        : 'text-[#374151] dark:text-[#9CA3AF]'
                    }`}
                  >
                    {bi(opt.en, opt.km, lang)}
                  </button>
                );
              })}
            </div>
            <p className="km-label mt-1 text-[10.5px] text-[#505056] dark:text-[#9CA3AF]">
              {bi('Tab opened automatically when refreshing the app.', 'ទំព័រដែលបើកដោយស្វ័យប្រវត្តិពេលផ្ទុកកម្មវិធីឡើងវិញ។', lang)}
            </p>
          </div>

          {/* Optional Web Audio Numpad / Order Commit Sound */}
          <div>
            <span className="km-label mb-1.5 block text-xs font-semibold text-[#374151] dark:text-[#D1D5DB]">
              {bi('POS Sound Feedback', 'សំឡេងបញ្ជាក់ការលក់ (POS)', lang)}
            </span>
            <div className="grid grid-cols-2 gap-1 rounded-lg border border-[#dce1e8] dark:border-[#262B36] bg-[#f4f6f9] dark:bg-[#1E232D] p-0.5">
              {(
                [
                  { id: false, en: 'Off', km: 'បិទ' },
                  { id: true, en: 'On', km: 'បើក' },
                ] as const
              ).map((opt) => {
                const active = Boolean(settings.soundFeedbackEnabled) === opt.id;
                return (
                  <button
                    key={String(opt.id)}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      onUpdateSettings({ soundFeedbackEnabled: opt.id });
                      if (opt.id) playKeyClick();
                    }}
                    className={`apple-btn-press km-label h-8 rounded-md text-xs font-semibold transition-colors ${
                      active
                        ? 'bg-[#0265DC] text-white dark:bg-[rgba(201,168,106,0.2)] dark:text-[#C9A86A]'
                        : 'text-[#374151] dark:text-[#9CA3AF]'
                    }`}
                  >
                    {bi(opt.en, opt.km, lang)}
                  </button>
                );
              })}
            </div>
            <p className="km-label mt-1 text-[10.5px] text-[#505056] dark:text-[#9CA3AF]">
              {bi('Plays a subtle chime when tickets are saved.', 'បន្លឺសំឡេងស្រាលៗពេលរក្សាទុកសំបុត្រជោគជ័យ។', lang)}
            </p>
          </div>
        </div>

        {/* Install as Full-Screen App (iPhone / iPad / Android Home Screen) */}
        <div className="mt-4 rounded-xl border border-blue-200/80 dark:border-blue-800/60 bg-blue-50/40 dark:bg-blue-950/20 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#0265DC] text-white">
                <Smartphone className="h-4.5 w-4.5" aria-hidden="true" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="km-label text-xs font-bold text-[#111827] dark:text-[#F3F4F6]">
                    {bi('Install as Full-Screen App (iPhone, iPad & Android)', 'ដំឡើងជាកម្មវិធីពេញអេក្រង់លើទូរស័ព្ទ / iPad', lang)}
                  </span>
                  {isStandaloneApp && (
                    <span className="km-label inline-flex items-center gap-1 rounded-full bg-emerald-100 dark:bg-emerald-950/60 px-2 py-0.5 text-[10.5px] font-bold text-emerald-700 dark:text-emerald-300">
                      <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                      {bi('App Mode Active', 'កំពុងប្រើក្នុងរបៀបកម្មវិធី', lang)}
                    </span>
                  )}
                </div>
                <p className="km-label mt-0.5 text-[11px] text-[#505056] dark:text-[#9CA3AF]">
                  {bi(
                    'Opens full-screen from your Home Screen with no Safari/Chrome address bar and works offline.',
                    'បើកពេញអេក្រង់ពីអេក្រង់ដើមដូចកម្មវិធីពិត គ្មានរបារ Safari/Chrome និងដំណើរការបានទោះគ្មានអ៊ីនធឺណិត។',
                    lang
                  )}
                </p>
              </div>
            </div>

            {!isStandaloneApp && deferredInstallPrompt && (
              <button
                type="button"
                onClick={() => void handleInstallPwa()}
                className="apple-btn-primary km-label h-9 inline-flex items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{bi('Install App', 'ដំឡើងកម្មវិធី', lang)}</span>
              </button>
            )}
          </div>

          {!isStandaloneApp && !deferredInstallPrompt && (
            <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2 text-[11px]">
              <div className="rounded-lg border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] px-3 py-2">
                <div className="km-label font-bold text-[#111827] dark:text-[#F3F4F6] flex items-center gap-1.5">
                  <Share className="h-3.5 w-3.5 text-[#0265DC]" aria-hidden="true" />
                  <span>iPhone / iPad (Safari)</span>
                </div>
                <p className="km-label mt-0.5 text-[#505056] dark:text-[#9CA3AF]">
                  {bi(
                    'Tap Share → "Add to Home Screen" → Add.',
                    '១. ចុចប៊ូតុង Share ⬆️ → ២. ចុច "Add to Home Screen" → Add។',
                    lang
                  )}
                </p>
              </div>
              <div className="rounded-lg border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] px-3 py-2">
                <div className="km-label font-bold text-[#111827] dark:text-[#F3F4F6] flex items-center gap-1.5">
                  <Download className="h-3.5 w-3.5 text-[#0265DC]" aria-hidden="true" />
                  <span>Android (Chrome)</span>
                </div>
                <p className="km-label mt-0.5 text-[#505056] dark:text-[#9CA3AF]">
                  {bi(
                    'Tap ⋮ Menu → "Install app" or "Add to Home screen".',
                    '១. ចុចម៉ឺនុយ ⋮ → ២. ចុច "Install app" ឬ "Add to Home screen"។',
                    lang
                  )}
                </p>
              </div>
            </div>
          )}
        </div>
      </section>
      )}

      {/* Customer & Partner Profiles */}
      {settingsCategory === 'customers' && (
      <section className="ledger-card motion-view-enter rounded-2xl border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#edf0f5] dark:border-[#262B36] pb-3.5">
          <div>
            <h3 className="apple-display km-label text-base font-semibold text-[#111827] dark:text-[#F3F4F6]">
              {bi('Customer & Partner Profiles', 'បញ្ជីអតិថិជន និងដៃគូ', lang)} ({buyers.length})
            </h3>
            <p className="km-label mt-0.5 text-xs text-[#505056] dark:text-[#9CA3AF]">
              {bi(
                'Each profile defines commission discount %, 2D / 3D payout multipliers, default Cash vs. Credit ledger, and session budget cap.',
                'គណនីនីមួយៗកំណត់ % កាត់ទឹក មេគុណសង ២ លេខ / ៣ លេខ វិធីទូទាត់លំនាំដើម និងកម្រិតថវិកាក្នុងមួយវគ្គ។',
                lang
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={openNewBuyer}
            className="apple-btn-primary km-label h-9 inline-flex items-center gap-1.5 px-4 text-xs font-semibold"
          >
            <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{bi('Add Customer / Partner', 'បន្ថែមអតិថិជន / ដៃគូ', lang)}</span>
          </button>
        </div>

        <div className="mt-3 overflow-x-auto" tabIndex={0} role="region" aria-label={bi('Customer and partner profiles table', 'តារាងអតិថិជន និងដៃគូ', lang)}>
          <table className="w-full min-w-[700px] text-left text-[13px]">
            <thead>
              <tr className="km-label border-b border-[#dce1e8] dark:border-[#262B36] text-[11px] font-semibold uppercase tracking-wider text-[#505056] dark:text-[#9CA3AF]">
                <th className="py-2 pr-3">{bi('Name', 'ឈ្មោះ', lang)}</th>
                <th className="py-2 pr-3">{bi('Role', 'តួនាទី', lang)}</th>
                <th className="py-2 pr-3 text-right">{bi('Discount', 'កាត់ទឹក', lang)}</th>
                <th className="py-2 pr-3 text-right">2D / 3D</th>
                <th className="py-2 pr-3 text-right">{bi('Budget Cap', 'កម្រិតថវិកា', lang)}</th>
                <th className="py-2 pr-3">{bi('Default Pay', 'ការទូទាត់លំនាំដើម', lang)}</th>
                <th className="py-2 text-right">{bi('Edit', 'កែប្រែ', lang)}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#edf0f5] dark:divide-[#262B36]">
              {buyers.map((b) => (
                <tr key={b.id} className="hover:bg-[#f4f6f9] dark:hover:bg-[#1E232D]/70 transition-colors">
                  <td className="py-2.5 pr-3">
                    <div className="font-semibold text-[#111827] dark:text-[#F3F4F6]">{b.name}</div>
                    {b.phone && (
                      <div className="tabular-nums text-[11px] text-[#505056] dark:text-[#9CA3AF]">{b.phone}</div>
                    )}
                  </td>
                  <td className="py-2.5 pr-3 whitespace-nowrap">
                    <span
                      className={`km-label inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                        b.role === 'AGENT'
                          ? 'bg-violet-50 text-violet-700 dark:bg-violet-950/50 dark:text-violet-300'
                          : b.role === 'VIP'
                            ? 'bg-blue-50 text-[#2563EB] dark:bg-blue-950/50 dark:text-blue-300'
                            : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                      }`}
                    >
                      {b.role === 'AGENT'
                        ? bi('Partner', 'ភ្នាក់ងារ', lang)
                        : b.role === 'VIP'
                          ? 'VIP'
                          : bi('Walk-in', 'ទូទៅ', lang)}
                    </span>
                  </td>
                  <td className="py-2.5 pr-3 text-right tabular-nums text-sm font-bold whitespace-nowrap">
                    {b.discountPercent}%
                  </td>
                  <td className="py-2.5 pr-3 text-right tabular-nums text-sm font-semibold whitespace-nowrap">
                    {b.rateFactorT2}x / {b.rateFactorT3}x
                  </td>
                  <td className="py-2.5 pr-3 text-right tabular-nums text-sm whitespace-nowrap">
                    {b.sessionBudgetLimitKHR ? formatKHR(b.sessionBudgetLimitKHR) : bi('Unlimited', 'គ្មានកំណត់', lang)}
                  </td>
                  <td className="py-2.5 pr-3 whitespace-nowrap">
                    <span
                      className={`km-label inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                        b.defaultPaymentMode === 'CASH'
                          ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                          : 'bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300'
                      }`}
                    >
                      {b.defaultPaymentMode === 'CASH' ? bi('Cash', 'លុយសុទ្ធ', lang) : bi('Credit', 'ជំពាក់', lang)}
                    </span>
                  </td>
                  <td className="py-2.5 text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => openEditBuyer(b)}
                      className="apple-btn-press km-label h-8 rounded-lg border border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] px-3 text-xs font-semibold text-[#2563EB] dark:text-[#C9A86A] hover:border-[#2563EB] dark:hover:border-[#C9A86A]"
                    >
                      {bi('Edit', 'កែប្រែ', lang)}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      )}

      {/* Telegram Auto-Post Bot (@vnresult168) */}
      {settingsCategory === 'data' && <TelegramBotSettingsCard lang={lang} />}

      {/* Supabase-Ready Schema & Demo Data Reset */}
      {settingsCategory === 'data' && (
      <section className="ledger-card motion-view-enter rounded-2xl border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Database className="h-4 w-4 text-[#0066cc] dark:text-[#C9A86A]" />
            <div>
              <h3 className="apple-display km-label text-sm font-semibold text-[#111827] dark:text-[#F3F4F6]">
                {bi('Data Architecture & 30-Day Demo Reset', 'រចនាសម្ព័ន្ធទិន្នន័យ និងបម្រុងទុក', lang)}
              </h3>
              <p className="km-label text-xs text-[#505056] dark:text-[#9CA3AF]">
                {bi(
                  'Local browser storage with versioned JSON backup export. Estimated usage:',
                  'រក្សាទុកក្នុងកម្មវិធីអ៊ីនធឺណិតផ្ទាល់ខ្លួនជាមួយឯកសារបម្រុង JSON។ ទំហំប្រើប្រាស់ប៉ាន់ស្មាន៖',
                  lang
                )}{' '}
                <span className="font-mono-digits font-semibold text-[#111827] dark:text-[#F3F4F6]">
                  {(() => {
                    try {
                      let bytes = 0;
                      for (let i = 0; i < window.localStorage.length; i++) {
                        const k = window.localStorage.key(i);
                        if (k) bytes += (k.length + (window.localStorage.getItem(k)?.length ?? 0)) * 2;
                      }
                      return `${Math.max(1, Math.round(bytes / 1024)).toLocaleString()} KB / ~5,000 KB`;
                    } catch {
                      return bi('local browser storage', 'ឧបករណ៍ផ្ទុកក្នុងកម្មវិធី', lang);
                    }
                  })()}
                </span>
              </p>
            </div>
          </div>

          <div className="mb-3 max-w-md">
            <label
              htmlFor="backup-passphrase-input"
              className="km-label mb-1 block text-xs font-semibold text-[#374151] dark:text-[#D1D5DB]"
            >
              {bi(
                'Optional Encryption Passphrase (AES-256-GCM)',
                'ពាក្យសម្ងាត់អ៊ិនគ្រីបបម្រុងទុក (ស្រេចចិត្ត · AES-256-GCM)',
                lang
              )}
            </label>
            <input
              id="backup-passphrase-input"
              type="password"
              autoComplete="new-password"
              value={backupPassphrase}
              onChange={(e) => setBackupPassphrase(e.target.value)}
              placeholder={bi(
                'Leave blank for SHA-256 JSON, or enter ≥6 chars to encrypt',
                'ទុកទទេសម្រាប់ JSON (SHA-256) ឬបញ្ចូល ≥៦ តួអក្សរដើម្បីអ៊ិនគ្រីប',
                lang
              )}
              className="h-9 w-full rounded-[6px] border border-[var(--border-strong)] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] px-3 text-xs text-[#111827] dark:text-[#F3F4F6] focus:border-[#0071e3] dark:focus:border-[#C9A86A] focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap gap-2">
            <label
              htmlFor="backup-restore-file"
              className={`apple-btn-secondary-pill km-label h-9 inline-flex cursor-pointer items-center gap-1.5 px-3.5 text-xs font-semibold ${restoreBusy ? 'pointer-events-none opacity-50' : ''}`}
            >
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{restoreBusy ? bi('Restoring…', 'កំពុងស្ដារឡើងវិញ…', lang) : bi('Restore Backup', 'ស្ដារទិន្នន័យបម្រុង', lang)}</span>
            </label>
            <input
              id="backup-restore-file"
              type="file"
              accept=".json,application/json"
              disabled={restoreBusy}
              className="sr-only"
              onChange={async (event) => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = '';
                if (!file) return;
                setRestoreMessage(null);
                if (file.size > 25 * 1024 * 1024) {
                  setRestoreMessage(
                    bi(
                      'Backup file is larger than the 25 MB safety limit.',
                      'ឯកសារបម្រុងទុកធំជាងកម្រិតសុវត្ថិភាព 25 MB ។',
                      lang
                    )
                  );
                  return;
                }
                if (
                  !window.confirm(
                    bi(
                      'Restore this backup? This replaces the current customers, orders, payments, settings, and reference data. Export your current data first if you may need it.',
                      'ស្ដារទិន្នន័យបម្រុងនេះមែនទេ? វានឹងជំនួសអតិថិជន សំបុត្រ ការទូទាត់ ការកំណត់ និងលទ្ធផលបច្ចុប្បន្នទាំងអស់។',
                      lang
                    )
                  )
                ) {
                  return;
                }
                setRestoreBusy(true);
                try {
                  const raw = await file.text();
                  await onImportBackup(raw, backupPassphrase || undefined);
                  setRestoreMessage(
                    bi(
                      `Backup restored successfully from ${file.name}.`,
                      `បានស្ដារទិន្នន័យបម្រុងដោយជោគជ័យពី ${file.name}។`,
                      lang
                    )
                  );
                } catch (error) {
                  setRestoreMessage(
                    error instanceof Error
                      ? error.message
                      : bi(
                          'Backup could not be restored. Existing data was not intentionally replaced.',
                          'មិនអាចស្ដារទិន្នន័យបម្រុងបានទេ។ ទិន្នន័យបច្ចុប្បន្នត្រូវបានរក្សាទុកដដែល។',
                          lang
                        )
                  );
                } finally {
                  setRestoreBusy(false);
                }
              }}
            />
            <button
              type="button"
              onClick={async () => {
                setRestoreMessage(null);
                try {
                  await onExportBackup(backupPassphrase || undefined);
                  setRestoreMessage(
                    backupPassphrase.trim().length >= 6
                      ? bi(
                          'Encrypted AES-256-GCM backup exported.',
                          'បានទាញយកឯកសារបម្រុងអ៊ិនគ្រីប AES-256-GCM ដោយជោគជ័យ។',
                          lang
                        )
                      : bi(
                          'SHA-256 verified JSON backup exported.',
                          'បានទាញយកឯកសារបម្រុង JSON (SHA-256) ដោយជោគជ័យ។',
                          lang
                        )
                  );
                } catch (err) {
                  setRestoreMessage(
                    err instanceof Error
                      ? err.message
                      : bi('Export failed.', 'មិនអាចទាញយកបម្រុងទុកបានទេ។', lang)
                  );
                }
              }}
              className="apple-btn-secondary-pill km-label h-9 inline-flex items-center gap-1.5 px-3.5 text-xs font-semibold"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {backupPassphrase.trim().length > 0
                  ? bi('Export Encrypted Backup', 'ទាញយកបម្រុងទុកអ៊ិនគ្រីប', lang)
                  : bi('Export Data Backup', 'ទាញយកទិន្នន័យបម្រុង', lang)}
              </span>
            </button>
            {restoreMessage && (
              <p
                role="status"
                aria-live="polite"
                className="km-label w-full text-xs text-[#374151] dark:text-[#D1D5DB]"
              >
                {restoreMessage}
              </p>
            )}
            <button
              type="button"
              onClick={() => setShowSchema((s) => !s)}
              className="apple-btn-secondary-pill km-label h-9 px-3.5 text-xs font-semibold"
            >
              {showSchema
                ? bi('Hide Supabase SQL Schema', 'លាក់គ្រោង SQL', lang)
                : bi('View Supabase SQL Schema', 'មើលគ្រោង SQL', lang)}
            </button>

            {!confirmReset ? (
              <button
                type="button"
                onClick={() => setConfirmReset(true)}
                className="apple-btn-press km-label h-9 inline-flex items-center gap-1.5 rounded-[6px] border border-[#DC2626]/45 bg-[#fafbfc] dark:bg-[#1E232D] px-3 text-xs font-semibold text-[var(--status-danger-fg)] hover:bg-[#DC2626]/10"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{bi('Reset Demo Dataset', 'កំណត់ទិន្នន័យគំរូឡើងវិញ', lang)}</span>
              </button>
            ) : (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onResetDemoData();
                    setConfirmReset(false);
                  }}
                  className="apple-btn-press km-label h-9 rounded-[6px] bg-[#DC2626] px-3.5 text-xs font-semibold text-white"
                >
                  {bi('Confirm Reset', 'បញ្ជាក់ការកំណត់ឡើងវិញ', lang)}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmReset(false)}
                  className="apple-btn-press km-label h-9 rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] px-3 text-xs font-semibold text-[#374151] dark:text-[#D1D5DB]"
                >
                  {bi('Cancel', 'បោះបង់', lang)}
                </button>
              </div>
            )}
          </div>
        </div>

        {showSchema && (
          <pre className="mt-4 overflow-x-auto rounded-[6px] border border-[#262B36] bg-[#0F1115] p-4 font-mono text-xs leading-relaxed text-[#F3F4F6]">
            {SUPABASE_SCHEMA_SQL}
          </pre>
        )}
      </section>
      )}

      <BuyerEditorModal
        isOpen={buyerModalOpen}
        initialBuyer={editingBuyer}
        defaultRateFactorT2={settings.defaultRateFactorT2}
        defaultRateFactorT3={settings.defaultRateFactorT3}
        languageMode={lang}
        onSave={onSaveBuyer}
        onClose={() => setBuyerModalOpen(false)}
      />
    </div>
  );
};
