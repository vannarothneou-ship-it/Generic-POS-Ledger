import React, { useState } from 'react';
import { Database, Download, Moon, RotateCcw, Sun, Upload, UserPlus } from 'lucide-react';
import {
  AppSettings,
  BuyerProfile,
  CurrencyDisplay,
  DisplayScale,
  LanguageMode,
} from '../types/pos';
import { SUPABASE_SCHEMA_SQL } from '../types/supabase';
import { bi, formatKHR } from '../utils/formatters';
import { BuyerEditorModal } from './BuyerEditorModal';

interface BuyersSettingsModuleProps {
  buyers: BuyerProfile[];
  settings: AppSettings;
  onSaveBuyer: (buyer: BuyerProfile) => void;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onResetDemoData: () => void;
  onExportBackup: () => void;
  onImportBackup: (raw: string) => Promise<void>;
}

export const BuyersSettingsModule: React.FC<BuyersSettingsModuleProps> = ({
  buyers,
  settings,
  onSaveBuyer,
  onUpdateSettings,
  onResetDemoData,
  onExportBackup,
  onImportBackup,
}) => {
  const lang = settings.languageMode;

  const [buyerModalOpen, setBuyerModalOpen] = useState(false);
  const [editingBuyer, setEditingBuyer] = useState<BuyerProfile | null>(null);
  const [showSchema, setShowSchema] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [restoreBusy, setRestoreBusy] = useState(false);
  const [restoreMessage, setRestoreMessage] = useState<string | null>(null);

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
      {/* Display, Accessibility & Currency Preferences */}
      <section className="ledger-card rounded-[6px] border border-[#dce1e8] dark:border-[#222730] bg-white dark:bg-[#12151A] p-5">
        <div className="border-b border-[#edf0f5] dark:border-[#222730] pb-3.5">
          <h2 className="apple-display km-label text-base font-semibold text-[#111827] dark:text-[#F3F4F6]">
            {bi('Display Accessibility & Operator Settings', 'ការកំណត់អេក្រង់ និងប្រព័ន្ធប្រតិបត្តិករ', lang)}
          </h2>
          <p className="mt-0.5 text-xs text-[#6b7280] dark:text-[#7D8590]">
            Display scaling, light/dark theme, high-contrast ledger styling, FX rate, and default Tier-2/Tier-3 rate factors.
          </p>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-3">
          {/* Display Size */}
          <div>
            <span className="km-label mb-1.5 block text-xs font-semibold text-[#374151] dark:text-[#D1D5DB]">
              Display Size · ទំហំអក្សរ
            </span>
            <div className="grid grid-cols-2 gap-1.5">
              {(
                [
                  { id: '100', label: 'Standard 100%' },
                  { id: '125', label: 'Large 125%' },
                  { id: '150', label: 'Extra Large 150%' },
                  { id: '175', label: 'Senior 175%' },
                ] as Array<{ id: DisplayScale; label: string }>
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onUpdateSettings({ displayScale: opt.id })}
                  className={`apple-btn-press h-9 rounded-[6px] border px-2.5 text-xs font-semibold tabular-nums ${
                    settings.displayScale === opt.id
                      ? 'border-[#0066cc] bg-[#0066cc] text-white dark:border-[#C9A86A] dark:bg-[rgba(201,168,106,0.14)] dark:text-[#C9A86A]'
                      : 'border-[#dce1e8] dark:border-[#2A303C] bg-[#fafbfc] dark:bg-[#171B22] text-[#374151] dark:text-[#D1D5DB]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Theme Mode, High Contrast & Language */}
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2">
              <div>
                <span className="mb-1.5 block text-xs font-semibold text-[#374151] dark:text-[#D1D5DB]">
                  Theme
                </span>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateSettings({ themeMode: isDark ? 'light' : 'dark' })
                  }
                  className="apple-btn-press h-9 w-full inline-flex items-center justify-center gap-1.5 rounded-[6px] border border-[#dce1e8] dark:border-[#2A303C] bg-[#fafbfc] dark:bg-[#171B22] px-3 text-xs font-semibold text-[#111827] dark:text-[#F3F4F6]"
                >
                  {isDark ? (
                    <>
                      <Sun className="h-3.5 w-3.5 text-[#C9A86A]" />
                      <span>Dark</span>
                    </>
                  ) : (
                    <>
                      <Moon className="h-3.5 w-3.5 text-[#0066cc]" />
                      <span>Light</span>
                    </>
                  )}
                </button>
              </div>
              <div>
                <span className="mb-1.5 block text-xs font-semibold text-[#374151] dark:text-[#D1D5DB]">
                  Contrast
                </span>
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ highContrast: !settings.highContrast })}
                  aria-pressed={settings.highContrast}
                  className={`apple-btn-press h-9 w-full rounded-[6px] border px-3 text-xs font-semibold ${
                    settings.highContrast
                      ? 'border-[#111827] dark:border-[#F3F4F6] bg-[#111827] dark:bg-[#F3F4F6] text-white dark:text-[#0B0D10]'
                      : 'border-[#dce1e8] dark:border-[#2A303C] bg-[#fafbfc] dark:bg-[#171B22] text-[#111827] dark:text-[#F3F4F6]'
                  }`}
                >
                  {settings.highContrast ? 'High: ON' : 'Standard'}
                </button>
              </div>
            </div>

            <div>
              <span className="mb-1.5 block text-xs font-semibold text-[#374151] dark:text-[#D1D5DB]">
                Labels Language
              </span>
              <div className="grid grid-cols-3 gap-0.5 rounded-[6px] border border-[#dce1e8] dark:border-[#2A303C] bg-[#f4f6f9] dark:bg-[#171B22] p-0.5">
                {(
                  [
                    { id: 'BILINGUAL', label: 'EN + KM' },
                    { id: 'EN', label: 'English' },
                    { id: 'KM', label: 'ភាសាខ្មែរ' },
                  ] as Array<{ id: LanguageMode; label: string }>
                ).map((lOpt) => (
                  <button
                    key={lOpt.id}
                    type="button"
                    onClick={() => onUpdateSettings({ languageMode: lOpt.id })}
                    className={`apple-btn-press km-label h-8 rounded-[5px] text-xs font-semibold ${
                      settings.languageMode === lOpt.id
                        ? 'bg-[#0066cc] text-white dark:bg-[rgba(201,168,106,0.14)] dark:text-[#C9A86A]'
                        : 'text-[#374151] dark:text-[#7D8590]'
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
                className="mb-1.5 block text-xs font-semibold text-[#374151] dark:text-[#D1D5DB]"
              >
                Exchange Rate (KHR per 1 USD)
              </label>
              <input
                id="settings-exchange-rate"
                type="number"
                min={1000}
                step={50}
                value={settings.exchangeRateKHRPerUSD}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (Number.isFinite(v) && v >= 100) {
                    onUpdateSettings({ exchangeRateKHRPerUSD: v });
                  }
                }}
                className="h-9 w-full rounded-[6px] border border-[#dce1e8] dark:border-[#2A303C] bg-[#fafbfc] dark:bg-[#171B22] px-3 font-mono-digits text-sm font-semibold text-[#111827] dark:text-[#F3F4F6] focus:border-[#0071e3] dark:focus:border-[#C9A86A] focus:outline-none"
              />
            </div>

            <div>
              <span className="mb-1.5 block text-xs font-semibold text-[#374151] dark:text-[#D1D5DB]">
                Currency Display
              </span>
              <div className="grid grid-cols-3 gap-0.5 rounded-[6px] border border-[#dce1e8] dark:border-[#2A303C] bg-[#f4f6f9] dark:bg-[#171B22] p-0.5">
                {(['BOTH', 'KHR', 'USD'] as CurrencyDisplay[]).map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => onUpdateSettings({ currencyDisplay: c })}
                    className={`apple-btn-press h-8 rounded-[5px] text-xs font-semibold ${
                      settings.currencyDisplay === c
                        ? 'bg-[#0066cc] text-white dark:bg-[rgba(201,168,106,0.14)] dark:text-[#C9A86A]'
                        : 'text-[#374151] dark:text-[#7D8590]'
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
        <div className="mt-4 grid grid-cols-1 gap-3 border-t border-[#edf0f5] dark:border-[#222730] pt-4 sm:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-[#374151] dark:text-[#D1D5DB]">
              Operator / Receipt Header Name
            </label>
            <input
              type="text"
              value={settings.hostName}
              onChange={(e) => onUpdateSettings({ hostName: e.target.value })}
              className="h-9 w-full rounded-[6px] border border-[#dce1e8] dark:border-[#2A303C] bg-[#fafbfc] dark:bg-[#171B22] px-3 text-[13px] font-semibold text-[#111827] dark:text-[#F3F4F6] focus:border-[#0071e3] dark:focus:border-[#C9A86A] focus:outline-none"
            />
          </div>
          <div>
            <label className="km-label mb-1 block text-xs font-medium text-[#374151] dark:text-[#D1D5DB]">
              Default Tier-2 (2 លេខ) Rate Factor
            </label>
            <input
              type="number"
              value={settings.defaultRateFactorT2}
              onChange={(e) =>
                onUpdateSettings({ defaultRateFactorT2: Math.max(10, Number(e.target.value) || 80) })
              }
              className="h-9 w-full rounded-[6px] border border-[#dce1e8] dark:border-[#2A303C] bg-[#fafbfc] dark:bg-[#171B22] px-3 font-mono-digits text-sm font-semibold text-[#111827] dark:text-[#F3F4F6] focus:border-[#0071e3] dark:focus:border-[#C9A86A] focus:outline-none"
            />
          </div>
          <div>
            <label className="km-label mb-1 block text-xs font-medium text-[#374151] dark:text-[#D1D5DB]">
              Default Tier-3 (3 លេខ) Rate Factor
            </label>
            <input
              type="number"
              value={settings.defaultRateFactorT3}
              onChange={(e) =>
                onUpdateSettings({ defaultRateFactorT3: Math.max(100, Number(e.target.value) || 700) })
              }
              className="h-9 w-full rounded-[6px] border border-[#dce1e8] dark:border-[#2A303C] bg-[#fafbfc] dark:bg-[#171B22] px-3 font-mono-digits text-sm font-semibold text-[#111827] dark:text-[#F3F4F6] focus:border-[#0071e3] dark:focus:border-[#C9A86A] focus:outline-none"
            />
          </div>
        </div>
      </section>

      {/* Customer & Partner Profiles */}
      <section className="ledger-card rounded-[6px] border border-[#dce1e8] dark:border-[#222730] bg-white dark:bg-[#12151A] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#edf0f5] dark:border-[#222730] pb-3.5">
          <div>
            <h3 className="apple-display km-label text-base font-semibold text-[#111827] dark:text-[#F3F4F6]">
              {bi('Customer & Partner Profiles', 'បញ្ជីអតិថិជន និងដៃគូ', lang)} ({buyers.length})
            </h3>
            <p className="mt-0.5 text-xs text-[#6b7280] dark:text-[#7D8590]">
              Each profile defines commission discount % (កាត់ទឹក), Tier-2 / Tier-3 rate factors, default Cash vs. Credit ledger, and session budget cap.
            </p>
          </div>
          <button
            type="button"
            onClick={openNewBuyer}
            className="apple-btn-primary h-9 inline-flex items-center gap-1.5 px-4 text-xs font-semibold"
          >
            <UserPlus className="h-3.5 w-3.5" />
            <span>Add Customer / Partner</span>
          </button>
        </div>

        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[700px] text-left text-[13px]">
            <thead>
              <tr className="border-b border-[#dce1e8] dark:border-[#222730] text-[11px] font-semibold uppercase tracking-wider text-[#6b7280] dark:text-[#7D8590]">
                <th className="py-2 pr-3">Name</th>
                <th className="py-2 pr-3">Role</th>
                <th className="py-2 pr-3 text-right">Discount</th>
                <th className="py-2 pr-3 text-right">Tier-2 / Tier-3</th>
                <th className="py-2 pr-3 text-right">Budget Cap</th>
                <th className="py-2 pr-3">Default Pay</th>
                <th className="py-2 text-right">Edit</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#edf0f5] dark:divide-[#222730]">
              {buyers.map((b) => (
                <tr key={b.id} className="hover:bg-[#f4f6f9] dark:hover:bg-[#171B22]/70">
                  <td className="py-2.5 pr-3">
                    <div className="font-medium text-[#111827] dark:text-[#F3F4F6]">{b.name}</div>
                    {b.phone && (
                      <div className="font-mono-digits text-[11px] text-[#6b7280] dark:text-[#7D8590]">{b.phone}</div>
                    )}
                  </td>
                  <td className="py-2.5 pr-3 text-xs font-medium text-[#374151] dark:text-[#D1D5DB]">
                    {b.role}
                  </td>
                  <td className="py-2.5 pr-3 text-right font-mono-digits text-sm font-semibold">
                    {b.discountPercent}%
                  </td>
                  <td className="py-2.5 pr-3 text-right font-mono-digits text-sm">
                    {b.rateFactorT2}x / {b.rateFactorT3}x
                  </td>
                  <td className="py-2.5 pr-3 text-right font-mono-digits text-sm">
                    {b.sessionBudgetLimitKHR ? formatKHR(b.sessionBudgetLimitKHR) : 'Unlimited'}
                  </td>
                  <td className="py-2.5 pr-3 km-label text-xs font-semibold">
                    {b.defaultPaymentMode === 'CASH' ? 'Cash' : 'Credit · ជំពាក់'}
                  </td>
                  <td className="py-2.5 text-right">
                    <button
                      type="button"
                      onClick={() => openEditBuyer(b)}
                      className="apple-btn-press h-8 rounded-[5px] border border-[#dce1e8] dark:border-[#2A303C] bg-[#fafbfc] dark:bg-[#171B22] px-3 text-xs font-semibold text-[#0066cc] dark:text-[#C9A86A] hover:border-[#0066cc] dark:hover:border-[#C9A86A]"
                    >
                      Edit
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Supabase-Ready Schema & Demo Data Reset */}
      <section className="ledger-card rounded-[6px] border border-[#dce1e8] dark:border-[#222730] bg-white dark:bg-[#12151A] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Database className="h-4 w-4 text-[#0066cc] dark:text-[#C9A86A]" />
            <div>
              <h3 className="apple-display text-sm font-semibold text-[#111827] dark:text-[#F3F4F6]">
                Data Architecture &amp; 30-Day Demo Reset
              </h3>
              <p className="text-xs text-[#6b7280] dark:text-[#7D8590]">
                Local browser storage with versioned JSON backup export. Keep backup files securely; they contain customer and financial records.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <label
              htmlFor="backup-restore-file"
              className={`apple-btn-secondary-pill h-9 inline-flex cursor-pointer items-center gap-1.5 px-3.5 text-xs font-semibold ${restoreBusy ? 'pointer-events-none opacity-50' : ''}`}
            >
              <Upload className="h-3.5 w-3.5" />
              <span>{restoreBusy ? 'Restoring…' : 'Restore Backup'}</span>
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
                  setRestoreMessage('Backup file is larger than the 25 MB safety limit.');
                  return;
                }
                if (!window.confirm('Restore this backup? This replaces the current customers, orders, payments, settings, and reference data. Export your current data first if you may need it.')) {
                  return;
                }
                setRestoreBusy(true);
                try {
                  const raw = await file.text();
                  await onImportBackup(raw);
                  setRestoreMessage(`Backup restored successfully from ${file.name}.`);
                } catch (error) {
                  setRestoreMessage(
                    error instanceof Error ? error.message : 'Backup could not be restored. Existing data was not intentionally replaced.'
                  );
                } finally {
                  setRestoreBusy(false);
                }
              }}
            />
            <button
              type="button"
              onClick={onExportBackup}
              className="apple-btn-secondary-pill h-9 inline-flex items-center gap-1.5 px-3.5 text-xs font-semibold"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Export Data Backup</span>
            </button>
            {restoreMessage && (
              <p
                role="status"
                aria-live="polite"
                className="w-full text-xs text-[#374151] dark:text-[#D1D5DB]"
              >
                {restoreMessage}
              </p>
            )}
            <button
              type="button"
              onClick={() => setShowSchema((s) => !s)}
              className="apple-btn-secondary-pill h-9 px-3.5 text-xs font-semibold"
            >
              {showSchema ? 'Hide Supabase SQL Schema' : 'View Supabase SQL Schema'}
            </button>

            {!confirmReset ? (
              <button
                type="button"
                onClick={() => setConfirmReset(true)}
                className="apple-btn-press h-9 inline-flex items-center gap-1.5 rounded-[6px] border border-[#DC2626]/45 bg-[#fafbfc] dark:bg-[#171B22] px-3 text-xs font-semibold text-[#DC2626] dark:text-[#FCA5A5] hover:bg-[#DC2626]/10"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Reset Demo Dataset</span>
              </button>
            ) : (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onResetDemoData();
                    setConfirmReset(false);
                  }}
                  className="apple-btn-press h-9 rounded-[6px] bg-[#DC2626] px-3.5 text-xs font-semibold text-white"
                >
                  Confirm Reset
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmReset(false)}
                  className="apple-btn-press h-9 rounded-[6px] border border-[#dce1e8] dark:border-[#2A303C] bg-[#fafbfc] dark:bg-[#171B22] px-3 text-xs font-semibold text-[#374151] dark:text-[#D1D5DB]"
                >
                  Cancel
                </button>
              </div>
            )}
          </div>
        </div>

        {showSchema && (
          <pre className="mt-4 overflow-x-auto rounded-[6px] border border-[#2A303C] bg-[#0B0D10] p-4 font-mono text-xs leading-relaxed text-[#F3F4F6]">
            {SUPABASE_SCHEMA_SQL}
          </pre>
        )}
      </section>

      <BuyerEditorModal
        isOpen={buyerModalOpen}
        initialBuyer={editingBuyer}
        defaultRateFactorT2={settings.defaultRateFactorT2}
        defaultRateFactorT3={settings.defaultRateFactorT3}
        onSave={onSaveBuyer}
        onClose={() => setBuyerModalOpen(false)}
      />
    </div>
  );
};
