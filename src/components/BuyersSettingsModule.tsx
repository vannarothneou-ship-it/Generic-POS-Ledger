import React, { useState } from 'react';
import { Database, Moon, RotateCcw, Sun, UserPlus } from 'lucide-react';
import {
  AppSettings,
  BuyerProfile,
  CurrencyDisplay,
  DisplayScale,
  LanguageMode,
} from '../types/lottery';
import { SUPABASE_SCHEMA_SQL } from '../types/supabase';
import { bi, formatKHR } from '../utils/formatters';
import { BuyerEditorModal } from './BuyerEditorModal';

interface BuyersSettingsModuleProps {
  buyers: BuyerProfile[];
  settings: AppSettings;
  onSaveBuyer: (buyer: BuyerProfile) => void;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onResetDemoData: () => void;
}

export const BuyersSettingsModule: React.FC<BuyersSettingsModuleProps> = ({
  buyers,
  settings,
  onSaveBuyer,
  onUpdateSettings,
  onResetDemoData,
}) => {
  const lang = settings.languageMode;

  const [buyerModalOpen, setBuyerModalOpen] = useState(false);
  const [editingBuyer, setEditingBuyer] = useState<BuyerProfile | null>(null);
  const [showSchema, setShowSchema] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);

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
    <div className="space-y-6">
      {/* Display, Accessibility & Currency Preferences */}
      <section className="ledger-card rounded-[18px] border border-[#e0e0e0] dark:border-[#3a3a3d] bg-white dark:bg-[#272729] p-6">
        <div className="border-b border-[#f0f0f0] dark:border-[#3a3a3d] pb-4">
          <h2 className="apple-display text-xl font-semibold text-[#1d1d1f] dark:text-white">
            {bi('Display Accessibility & Host Settings', 'ការកំណត់អេក្រង់ និងប្រព័ន្ធម្ចាស់ឆ្នោត', lang)}
          </h2>
          <p className="mt-1 text-sm text-[#7a7a7a] dark:text-[#cccccc]">
            Senior-readable display scaling, light/dark theme, high-contrast ledger styling, exchange rate, and default payouts.
          </p>
        </div>

        <div className="mt-5 grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
          {/* Display Size */}
          <div>
            <span className="mb-1.5 block text-sm font-semibold text-[#333333] dark:text-[#cccccc]">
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
                  className={`apple-btn-press min-h-[44px] rounded-full border px-3 py-2 text-xs font-semibold ${
                    settings.displayScale === opt.id
                      ? 'border-[#0066cc] bg-[#0066cc] text-white'
                      : 'border-[#e0e0e0] dark:border-[#3a3a3d] bg-[#fafafc] dark:bg-[#2a2a2c] text-[#333333] dark:text-[#cccccc] hover:bg-[#f5f5f7] dark:hover:bg-[#3a3a3d]'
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
                <span className="mb-1.5 block text-sm font-semibold text-[#333333] dark:text-[#cccccc]">
                  Theme
                </span>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateSettings({ themeMode: isDark ? 'light' : 'dark' })
                  }
                  className="apple-btn-press min-h-[44px] w-full inline-flex items-center justify-center gap-2 rounded-[8px] border border-[#e0e0e0] dark:border-[#3a3a3d] bg-[#fafafc] dark:bg-[#2a2a2c] px-3 py-2 text-sm font-semibold text-[#1d1d1f] dark:text-white hover:bg-[#f5f5f7] dark:hover:bg-[#3a3a3d]"
                >
                  {isDark ? (
                    <>
                      <Sun className="h-4 w-4 text-[#2997ff]" />
                      <span>Dark</span>
                    </>
                  ) : (
                    <>
                      <Moon className="h-4 w-4 text-[#0066cc]" />
                      <span>Light</span>
                    </>
                  )}
                </button>
              </div>
              <div>
                <span className="mb-1.5 block text-sm font-semibold text-[#333333] dark:text-[#cccccc]">
                  Contrast
                </span>
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ highContrast: !settings.highContrast })}
                  aria-pressed={settings.highContrast}
                  className={`apple-btn-press min-h-[44px] w-full rounded-[8px] border px-3 py-2 text-sm font-semibold ${
                    settings.highContrast
                      ? 'border-[#1d1d1f] dark:border-white bg-[#1d1d1f] dark:bg-white text-white dark:text-[#1d1d1f]'
                      : 'border-[#e0e0e0] dark:border-[#3a3a3d] bg-[#fafafc] dark:bg-[#2a2a2c] text-[#1d1d1f] dark:text-white hover:bg-[#f5f5f7] dark:hover:bg-[#3a3a3d]'
                  }`}
                >
                  {settings.highContrast ? 'High: ON' : 'Standard'}
                </button>
              </div>
            </div>

            <div>
              <span className="mb-1.5 block text-sm font-semibold text-[#333333] dark:text-[#cccccc]">
                Labels Language
              </span>
              <div className="grid grid-cols-3 gap-1 rounded-full border border-[#e0e0e0] dark:border-[#3a3a3d] bg-[#f5f5f7] dark:bg-[#2a2a2c] p-1">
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
                    className={`apple-btn-press min-h-[38px] rounded-full text-xs font-semibold ${
                      settings.languageMode === lOpt.id
                        ? 'bg-[#0066cc] text-white'
                        : 'text-[#333333] dark:text-[#cccccc]'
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
                className="mb-1 block text-sm font-semibold text-[#333333] dark:text-[#cccccc]"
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
                className="min-h-[44px] w-full rounded-[11px] border border-[#e0e0e0] dark:border-[#3a3a3d] bg-[#fafafc] dark:bg-[#2a2a2c] px-3 py-2 font-mono-digits text-sm font-semibold text-[#1d1d1f] dark:text-white focus:border-[#0071e3] focus:outline-none"
              />
            </div>

            <div>
              <span className="mb-1 block text-sm font-semibold text-[#333333] dark:text-[#cccccc]">
                Currency Display
              </span>
              <div className="grid grid-cols-3 gap-1 rounded-full border border-[#e0e0e0] dark:border-[#3a3a3d] bg-[#f5f5f7] dark:bg-[#2a2a2c] p-1">
                {(['BOTH', 'KHR', 'USD'] as CurrencyDisplay[]).map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => onUpdateSettings({ currencyDisplay: c })}
                    className={`apple-btn-press min-h-[38px] rounded-full text-xs font-semibold ${
                      settings.currencyDisplay === c
                        ? 'bg-[#0066cc] text-white'
                        : 'text-[#333333] dark:text-[#cccccc]'
                    }`}
                  >
                    {c}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* Host Name & Multipliers */}
        <div className="mt-5 grid grid-cols-1 gap-4 border-t border-[#f0f0f0] dark:border-[#3a3a3d] pt-4 sm:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-semibold text-[#333333] dark:text-[#cccccc]">
              Host / Receipt Header Name
            </label>
            <input
              type="text"
              value={settings.hostName}
              onChange={(e) => onUpdateSettings({ hostName: e.target.value })}
              className="min-h-[44px] w-full rounded-[11px] border border-[#e0e0e0] dark:border-[#3a3a3d] bg-[#fafafc] dark:bg-[#2a2a2c] px-3 py-2 text-sm font-semibold text-[#1d1d1f] dark:text-white focus:border-[#0071e3] focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-[#333333] dark:text-[#cccccc]">
              Default 2 លេខ Payout Multiplier
            </label>
            <input
              type="number"
              value={settings.defaultMultiplier2D}
              onChange={(e) =>
                onUpdateSettings({ defaultMultiplier2D: Math.max(10, Number(e.target.value) || 80) })
              }
              className="min-h-[44px] w-full rounded-[11px] border border-[#e0e0e0] dark:border-[#3a3a3d] bg-[#fafafc] dark:bg-[#2a2a2c] px-3 py-2 font-mono-digits text-sm font-semibold text-[#1d1d1f] dark:text-white focus:border-[#0071e3] focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-[#333333] dark:text-[#cccccc]">
              Default 3 លេខ Payout Multiplier
            </label>
            <input
              type="number"
              value={settings.defaultMultiplier3D}
              onChange={(e) =>
                onUpdateSettings({ defaultMultiplier3D: Math.max(100, Number(e.target.value) || 700) })
              }
              className="min-h-[44px] w-full rounded-[11px] border border-[#e0e0e0] dark:border-[#3a3a3d] bg-[#fafafc] dark:bg-[#2a2a2c] px-3 py-2 font-mono-digits text-sm font-semibold text-[#1d1d1f] dark:text-white focus:border-[#0071e3] focus:outline-none"
            />
          </div>
        </div>
      </section>

      {/* Buyers & Agent Profiles */}
      <section className="ledger-card rounded-[18px] border border-[#e0e0e0] dark:border-[#3a3a3d] bg-white dark:bg-[#272729] p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#f0f0f0] dark:border-[#3a3a3d] pb-4">
          <div>
            <h3 className="apple-display text-xl font-semibold text-[#1d1d1f] dark:text-white">
              {bi('Buyer & Agent Profiles', 'បញ្ជីអតិថិជន និងភ្នាក់ងារ', lang)} ({buyers.length})
            </h3>
            <p className="mt-1 text-xs text-[#7a7a7a] dark:text-[#cccccc]">
              Each profile defines commission discount % (កាត់ទឹក), 2 លេខ / 3 លេខ payout rates, default Cash vs. Credit ledger, and session budget cap.
            </p>
          </div>
          <button
            type="button"
            onClick={openNewBuyer}
            className="apple-btn-primary min-h-[44px] inline-flex items-center gap-2 px-5 py-2 text-sm font-semibold"
          >
            <UserPlus className="h-4 w-4" />
            <span>Add Buyer / Agent</span>
          </button>
        </div>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[700px] text-left text-sm">
            <thead>
              <tr className="border-b border-[#e0e0e0] dark:border-[#3a3a3d] text-xs font-semibold text-[#7a7a7a] dark:text-[#cccccc]">
                <th className="py-3 pr-3">Name</th>
                <th className="py-3 pr-3">Role</th>
                <th className="py-3 pr-3 text-right">Discount</th>
                <th className="py-3 pr-3 text-right">2 លេខ / 3 លេខ</th>
                <th className="py-3 pr-3 text-right">Budget Cap</th>
                <th className="py-3 pr-3">Default Pay</th>
                <th className="py-3 text-right">Edit</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#f0f0f0] dark:divide-[#3a3a3d]">
              {buyers.map((b) => (
                <tr key={b.id} className="hover:bg-[#f5f5f7] dark:hover:bg-[#2a2a2c]">
                  <td className="py-3 pr-3">
                    <div className="font-semibold text-[#1d1d1f] dark:text-white">{b.name}</div>
                    {b.phone && (
                      <div className="text-xs text-[#7a7a7a] dark:text-[#cccccc]">{b.phone}</div>
                    )}
                  </td>
                  <td className="py-3 pr-3 text-xs font-semibold text-[#333333] dark:text-[#cccccc]">
                    {b.role}
                  </td>
                  <td className="py-3 pr-3 text-right font-mono-digits font-semibold">
                    {b.discountPercent}%
                  </td>
                  <td className="py-3 pr-3 text-right font-mono-digits">
                    {b.multiplier2D}x / {b.multiplier3D}x
                  </td>
                  <td className="py-3 pr-3 text-right font-mono-digits">
                    {b.sessionBudgetLimitKHR ? formatKHR(b.sessionBudgetLimitKHR) : 'Unlimited'}
                  </td>
                  <td className="py-3 pr-3 text-xs font-semibold">
                    {b.defaultPaymentMode === 'CASH' ? 'Cash' : 'Credit · ជំពាក់'}
                  </td>
                  <td className="py-3 text-right">
                    <button
                      type="button"
                      onClick={() => openEditBuyer(b)}
                      className="apple-btn-press min-h-[40px] rounded-[8px] border border-[#e0e0e0] dark:border-[#3a3a3d] bg-[#fafafc] dark:bg-[#2a2a2c] px-3.5 py-1.5 text-xs font-semibold text-[#0066cc] dark:text-[#2997ff] hover:bg-[#f5f5f7] dark:hover:bg-[#3a3a3d]"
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
      <section className="ledger-card rounded-[18px] border border-[#e0e0e0] dark:border-[#3a3a3d] bg-white dark:bg-[#272729] p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Database className="h-5 w-5 text-[#0066cc] dark:text-[#2997ff]" />
            <div>
              <h3 className="apple-display text-base font-semibold text-[#1d1d1f] dark:text-white">
                Data Architecture &amp; 30-Day Demo Reset
              </h3>
              <p className="text-xs text-[#7a7a7a] dark:text-[#cccccc]">
                Repository persisted in localStorage with drop-in Supabase Postgres schema readiness and 30 days of historical data.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setShowSchema((s) => !s)}
              className="apple-btn-secondary-pill min-h-[44px] px-4 py-2 text-xs font-semibold"
            >
              {showSchema ? 'Hide Supabase SQL Schema' : 'View Supabase SQL Schema'}
            </button>

            {!confirmReset ? (
              <button
                type="button"
                onClick={() => setConfirmReset(true)}
                className="apple-btn-press min-h-[44px] inline-flex items-center gap-1.5 rounded-[8px] border border-red-300 dark:border-red-800 bg-[#fafafc] dark:bg-[#2a2a2c] px-3.5 py-2 text-xs font-semibold text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/50"
              >
                <RotateCcw className="h-4 w-4" />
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
                  className="apple-btn-press min-h-[44px] rounded-full bg-red-700 px-4 py-2 text-xs font-semibold text-white"
                >
                  Confirm Reset
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmReset(false)}
                  className="apple-btn-press min-h-[44px] rounded-[8px] border border-[#e0e0e0] dark:border-[#3a3a3d] bg-[#fafafc] dark:bg-[#2a2a2c] px-3 py-2 text-xs font-semibold text-[#333333] dark:text-[#cccccc]"
                >
                  Cancel
                </button>
              </div>
            )}
          </div>
        </div>

        {showSchema && (
          <pre className="mt-4 overflow-x-auto rounded-[11px] border border-[#3a3a3d] bg-[#1d1d1f] p-4 font-mono text-xs leading-relaxed text-[#f5f5f7]">
            {SUPABASE_SCHEMA_SQL}
          </pre>
        )}
      </section>

      <BuyerEditorModal
        isOpen={buyerModalOpen}
        initialBuyer={editingBuyer}
        defaultMultiplier2D={settings.defaultMultiplier2D}
        defaultMultiplier3D={settings.defaultMultiplier3D}
        onSave={onSaveBuyer}
        onClose={() => setBuyerModalOpen(false)}
      />
    </div>
  );
};
