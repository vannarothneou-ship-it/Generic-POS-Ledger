import React, { useState } from 'react';
import { Database, Plus, RotateCcw, UserPlus } from 'lucide-react';
import {
  AppSettings,
  BuyerProfile,
  CurrencyDisplay,
  DisplayScale,
  LanguageMode,
  PaymentMode,
} from '../types/lottery';
import { SUPABASE_SCHEMA_SQL } from '../types/supabase';
import { bi, formatKHR } from '../utils/formatters';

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

  const [showBuyerForm, setShowBuyerForm] = useState(false);
  const [editingBuyerId, setEditingBuyerId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [role, setRole] = useState<'AGENT' | 'WALK_IN' | 'VIP'>('WALK_IN');
  const [discountPercent, setDiscountPercent] = useState<number>(0);
  const [multiplier2D, setMultiplier2D] = useState<number>(settings.defaultMultiplier2D);
  const [multiplier3D, setMultiplier3D] = useState<number>(settings.defaultMultiplier3D);
  const [defaultPaymentMode, setDefaultPaymentMode] = useState<PaymentMode>('CASH');
  const [allowCreditOverflow, setAllowCreditOverflow] = useState<boolean>(true);
  const [budgetLimitStr, setBudgetLimitStr] = useState<string>('');
  const [showSchema, setShowSchema] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);

  const openNewBuyer = () => {
    setEditingBuyerId(null);
    setName('');
    setPhone('');
    setRole('WALK_IN');
    setDiscountPercent(0);
    setMultiplier2D(settings.defaultMultiplier2D);
    setMultiplier3D(settings.defaultMultiplier3D);
    setDefaultPaymentMode('CASH');
    setAllowCreditOverflow(true);
    setBudgetLimitStr('');
    setShowBuyerForm(true);
  };

  const openEditBuyer = (b: BuyerProfile) => {
    setEditingBuyerId(b.id);
    setName(b.name);
    setPhone(b.phone ?? '');
    setRole(b.role);
    setDiscountPercent(b.discountPercent);
    setMultiplier2D(b.multiplier2D);
    setMultiplier3D(b.multiplier3D);
    setDefaultPaymentMode(b.defaultPaymentMode);
    setAllowCreditOverflow(b.allowCreditOverflow);
    setBudgetLimitStr(b.sessionBudgetLimitKHR ? String(b.sessionBudgetLimitKHR) : '');
    setShowBuyerForm(true);
  };

  const handleSubmitBuyer = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    const parsedLimit = Number(budgetLimitStr);
    const buyer: BuyerProfile = {
      id: editingBuyerId ?? `b_${Date.now()}`,
      name: name.trim(),
      phone: phone.trim() || undefined,
      role,
      discountPercent: Math.max(0, Math.min(50, discountPercent)),
      multiplier2D: Math.max(10, multiplier2D),
      multiplier3D: Math.max(100, multiplier3D),
      defaultPaymentMode,
      allowCreditOverflow,
      sessionBudgetLimitKHR:
        budgetLimitStr.trim() !== '' && Number.isFinite(parsedLimit) && parsedLimit > 0
          ? Math.round(parsedLimit)
          : null,
      createdAt: new Date().toISOString(),
    };
    onSaveBuyer(buyer);
    setShowBuyerForm(false);
  };

  return (
    <div className="space-y-6">
      {/* Display, Accessibility & Currency Preferences */}
      <section className="ledger-card rounded-xl border border-slate-200 bg-white p-5">
        <div className="border-b border-slate-100 pb-3.5">
          <h2 className="text-lg font-bold text-slate-900">
            {bi('Display Accessibility & Host Settings', 'ការកំណត់អេក្រង់ និងប្រព័ន្ធម្ចាស់ឆ្នោត', lang)}
          </h2>
          <p className="text-sm text-slate-600">
            Senior-readable display scaling, high-contrast ledger styling, exchange rate, and default payouts.
          </p>
        </div>

        <div className="mt-5 grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
          {/* Display Size */}
          <div>
            <span className="mb-1.5 block text-sm font-semibold text-slate-700">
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
                  className={`min-h-[44px] rounded-lg border px-3 py-2 text-xs font-bold transition-colors ${
                    settings.displayScale === opt.id
                      ? 'border-slate-900 bg-slate-900 text-white'
                      : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* High Contrast & Language */}
          <div className="space-y-3">
            <div>
              <span className="mb-1.5 block text-sm font-semibold text-slate-700">
                High-Contrast Mode
              </span>
              <button
                type="button"
                onClick={() => onUpdateSettings({ highContrast: !settings.highContrast })}
                aria-pressed={settings.highContrast}
                className={`min-h-[44px] w-full rounded-lg border px-4 py-2 text-sm font-bold ${
                  settings.highContrast
                    ? 'border-black bg-black text-white'
                    : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
                }`}
              >
                {settings.highContrast ? 'High Contrast: ON' : 'High Contrast: OFF'}
              </button>
            </div>

            <div>
              <span className="mb-1.5 block text-sm font-semibold text-slate-700">
                Labels Language
              </span>
              <div className="grid grid-cols-3 gap-1 rounded-lg border border-slate-200 bg-slate-100 p-1">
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
                    className={`min-h-[40px] rounded-md text-xs font-semibold ${
                      settings.languageMode === lOpt.id
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600'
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
                className="mb-1 block text-sm font-semibold text-slate-700"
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
                className="min-h-[44px] w-full rounded-lg border border-slate-300 px-3 py-2 font-mono-digits text-sm font-bold text-slate-900"
              />
            </div>

            <div>
              <span className="mb-1 block text-sm font-semibold text-slate-700">
                Currency Display
              </span>
              <div className="grid grid-cols-3 gap-1 rounded-lg border border-slate-200 bg-slate-100 p-1">
                {(['BOTH', 'KHR', 'USD'] as CurrencyDisplay[]).map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => onUpdateSettings({ currencyDisplay: c })}
                    className={`min-h-[40px] rounded-md text-xs font-semibold ${
                      settings.currencyDisplay === c
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600'
                    }`}
                  >
                    {c}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* Host Name, Multipliers & Reset */}
        <div className="mt-5 grid grid-cols-1 gap-4 border-t border-slate-100 pt-4 sm:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">
              Host / Receipt Header Name
            </label>
            <input
              type="text"
              value={settings.hostName}
              onChange={(e) => onUpdateSettings({ hostName: e.target.value })}
              className="min-h-[44px] w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-900"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">
              Default 2D Payout Multiplier
            </label>
            <input
              type="number"
              value={settings.defaultMultiplier2D}
              onChange={(e) =>
                onUpdateSettings({ defaultMultiplier2D: Math.max(10, Number(e.target.value) || 80) })
              }
              className="min-h-[44px] w-full rounded-lg border border-slate-300 px-3 py-2 font-mono-digits text-sm font-bold text-slate-900"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">
              Default 3D Payout Multiplier
            </label>
            <input
              type="number"
              value={settings.defaultMultiplier3D}
              onChange={(e) =>
                onUpdateSettings({ defaultMultiplier3D: Math.max(100, Number(e.target.value) || 700) })
              }
              className="min-h-[44px] w-full rounded-lg border border-slate-300 px-3 py-2 font-mono-digits text-sm font-bold text-slate-900"
            />
          </div>
        </div>
      </section>

      {/* Buyers & Agent Profiles */}
      <section className="ledger-card rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
          <div>
            <h3 className="text-lg font-bold text-slate-900">
              {bi('Buyer & Agent Profiles', 'បញ្ជីអតិថិជន និងភ្នាក់ងារ', lang)} ({buyers.length})
            </h3>
            <p className="text-xs text-slate-500">
              Configure custom discount % (កាត់ទឹក), 2D/3D multipliers, payment mode, and session budget caps.
            </p>
          </div>
          <button
            type="button"
            onClick={openNewBuyer}
            className="min-h-[44px] inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800"
          >
            <UserPlus className="h-4 w-4" />
            <span>Add Buyer / Agent</span>
          </button>
        </div>

        {showBuyerForm && (
          <form
            onSubmit={handleSubmitBuyer}
            className="mt-4 rounded-xl border border-slate-300 bg-slate-50 p-4 space-y-4"
          >
            <div className="text-sm font-bold text-slate-900">
              {editingBuyerId ? 'Edit Buyer Profile' : 'New Buyer Profile'}
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">Name</label>
                <input
                  required
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Sokha · សុខា (Agent 20%)"
                  className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">Phone</label>
                <input
                  type="text"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="012 345 678"
                  className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">Role</label>
                <select
                  value={role}
                  onChange={(e) => setRole(e.target.value as 'AGENT' | 'WALK_IN' | 'VIP')}
                  className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  <option value="AGENT">Agent</option>
                  <option value="WALK_IN">Walk-in</option>
                  <option value="VIP">VIP</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Discount % (កាត់ទឹក)
                </label>
                <input
                  type="number"
                  min={0}
                  max={50}
                  value={discountPercent}
                  onChange={(e) => setDiscountPercent(Number(e.target.value) || 0)}
                  className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono-digits text-sm"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  2D / 3D Multipliers
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="number"
                    value={multiplier2D}
                    onChange={(e) => setMultiplier2D(Number(e.target.value) || 80)}
                    className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 font-mono-digits text-sm"
                  />
                  <input
                    type="number"
                    value={multiplier3D}
                    onChange={(e) => setMultiplier3D(Number(e.target.value) || 700)}
                    className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 font-mono-digits text-sm"
                  />
                </div>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Session Budget Cap (KHR, blank = unlimited)
                </label>
                <input
                  type="number"
                  step={5000}
                  value={budgetLimitStr}
                  onChange={(e) => setBudgetLimitStr(e.target.value)}
                  placeholder="Unlimited"
                  className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono-digits text-sm"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-4 text-xs font-semibold text-slate-700">
                <label className="inline-flex items-center gap-2">
                  <span>Default Payment:</span>
                  <select
                    value={defaultPaymentMode}
                    onChange={(e) => setDefaultPaymentMode(e.target.value as PaymentMode)}
                    className="rounded border border-slate-300 bg-white px-2 py-1"
                  >
                    <option value="CASH">Cash Paid</option>
                    <option value="CREDIT">Credit (ជំពាក់)</option>
                  </select>
                </label>
                <label className="inline-flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={allowCreditOverflow}
                    onChange={(e) => setAllowCreditOverflow(e.target.checked)}
                  />
                  <span>Allow Credit Overflow</span>
                </label>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setShowBuyerForm(false)}
                  className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="min-h-[44px] inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-sm font-bold text-white"
                >
                  <Plus className="h-4 w-4" />
                  <span>Save Buyer</span>
                </button>
              </div>
            </div>
          </form>
        )}

        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[700px] text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs font-semibold text-slate-600">
                <th className="py-3 pr-3">Name</th>
                <th className="py-3 pr-3">Role</th>
                <th className="py-3 pr-3 text-right">Discount</th>
                <th className="py-3 pr-3 text-right">2D / 3D</th>
                <th className="py-3 pr-3 text-right">Budget Cap</th>
                <th className="py-3 pr-3">Default Pay</th>
                <th className="py-3 text-right">Edit</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {buyers.map((b) => (
                <tr key={b.id} className="hover:bg-slate-50">
                  <td className="py-3 pr-3">
                    <div className="font-semibold text-slate-900">{b.name}</div>
                    {b.phone && <div className="text-xs text-slate-500">{b.phone}</div>}
                  </td>
                  <td className="py-3 pr-3 text-xs font-semibold text-slate-700">{b.role}</td>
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
                      className="min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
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
      <section className="ledger-card rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Database className="h-5 w-5 text-slate-700" />
            <div>
              <h3 className="text-base font-bold text-slate-900">
                Data Architecture & Demo Reset
              </h3>
              <p className="text-xs text-slate-500">
                Repository persisted in localStorage with drop-in Supabase Postgres schema readiness.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setShowSchema((s) => !s)}
              className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50"
            >
              {showSchema ? 'Hide Supabase SQL Schema' : 'View Supabase SQL Schema'}
            </button>

            {!confirmReset ? (
              <button
                type="button"
                onClick={() => setConfirmReset(true)}
                className="min-h-[44px] inline-flex items-center gap-1.5 rounded-lg border border-red-300 bg-white px-3.5 py-2 text-xs font-semibold text-red-700 hover:bg-red-50"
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
                  className="min-h-[44px] rounded-lg bg-red-700 px-3.5 py-2 text-xs font-bold text-white"
                >
                  Confirm Reset
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmReset(false)}
                  className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700"
                >
                  Cancel
                </button>
              </div>
            )}
          </div>
        </div>

        {showSchema && (
          <pre className="mt-4 overflow-x-auto rounded-lg border border-slate-200 bg-slate-900 p-4 font-mono text-xs leading-relaxed text-slate-100">
            {SUPABASE_SCHEMA_SQL}
          </pre>
        )}
      </section>
    </div>
  );
};
