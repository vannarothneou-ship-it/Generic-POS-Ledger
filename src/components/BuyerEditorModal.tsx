import React, { useEffect, useState } from 'react';
import { Check, X } from 'lucide-react';
import { BuyerProfile, LanguageMode, PaymentMode } from '../types/pos';
import { bi } from '../utils/formatters';

interface BuyerEditorModalProps {
  isOpen: boolean;
  initialBuyer: BuyerProfile | null;
  defaultRateFactorT2: number;
  defaultRateFactorT3: number;
  languageMode?: LanguageMode;
  onSave: (buyer: BuyerProfile) => void;
  onClose: () => void;
}

export const BuyerEditorModal: React.FC<BuyerEditorModalProps> = ({
  isOpen,
  initialBuyer,
  defaultRateFactorT2,
  defaultRateFactorT3,
  languageMode = 'KM',
  onSave,
  onClose,
}) => {
  const lang = languageMode;
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [role, setRole] = useState<'AGENT' | 'WALK_IN' | 'VIP'>('WALK_IN');
  const [discountPercent, setDiscountPercent] = useState<number>(0);
  const [rateFactorT2, setRateFactorT2] = useState<number>(defaultRateFactorT2);
  const [rateFactorT3, setRateFactorT3] = useState<number>(defaultRateFactorT3);
  const [defaultPaymentMode, setDefaultPaymentMode] = useState<PaymentMode>('CASH');
  const [allowCreditOverflow, setAllowCreditOverflow] = useState<boolean>(true);
  const [budgetLimitStr, setBudgetLimitStr] = useState<string>('');
  const [notes, setNotes] = useState<string>('');

  useEffect(() => {
    if (!isOpen) return;
    if (initialBuyer) {
      setName(initialBuyer.name);
      setPhone(initialBuyer.phone ?? '');
      setRole(initialBuyer.role);
      setDiscountPercent(initialBuyer.discountPercent);
      setRateFactorT2(initialBuyer.rateFactorT2);
      setRateFactorT3(initialBuyer.rateFactorT3);
      setDefaultPaymentMode(initialBuyer.defaultPaymentMode);
      setAllowCreditOverflow(initialBuyer.allowCreditOverflow);
      setBudgetLimitStr(
        initialBuyer.sessionBudgetLimitKHR ? String(initialBuyer.sessionBudgetLimitKHR) : ''
      );
      setNotes(initialBuyer.notes ?? '');
    } else {
      setName('');
      setPhone('');
      setRole('WALK_IN');
      setDiscountPercent(0);
      setRateFactorT2(defaultRateFactorT2);
      setRateFactorT3(defaultRateFactorT3);
      setDefaultPaymentMode('CASH');
      setAllowCreditOverflow(true);
      setBudgetLimitStr('');
      setNotes('');
    }
  }, [isOpen, initialBuyer, defaultRateFactorT2, defaultRateFactorT3]);

  if (!isOpen) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    const parsedLimit = Number(budgetLimitStr);
    const saved: BuyerProfile = {
      id: initialBuyer?.id ?? `b_${Date.now()}`,
      name: name.trim(),
      phone: phone.trim() || undefined,
      role,
      discountPercent: Math.max(0, Math.min(50, discountPercent)),
      rateFactorT2: Math.max(10, rateFactorT2),
      rateFactorT3: Math.max(100, rateFactorT3),
      defaultPaymentMode,
      allowCreditOverflow,
      sessionBudgetLimitKHR:
        budgetLimitStr.trim() !== '' && Number.isFinite(parsedLimit) && parsedLimit > 0
          ? Math.round(parsedLimit)
          : null,
      notes: notes.trim() || undefined,
      createdAt: initialBuyer?.createdAt ?? new Date().toISOString(),
    };
    onSave(saved);
    onClose();
  };

  const applyPreset = (preset: 'WALKIN' | 'PARTNER20' | 'VIP10') => {
    if (preset === 'WALKIN') {
      setRole('WALK_IN');
      setDiscountPercent(0);
      setRateFactorT2(defaultRateFactorT2);
      setRateFactorT3(defaultRateFactorT3);
      setDefaultPaymentMode('CASH');
      setAllowCreditOverflow(false);
    } else if (preset === 'PARTNER20') {
      setRole('AGENT');
      setDiscountPercent(20);
      setRateFactorT2(defaultRateFactorT2);
      setRateFactorT3(defaultRateFactorT3);
      setDefaultPaymentMode('CREDIT');
      setAllowCreditOverflow(true);
    } else {
      setRole('VIP');
      setDiscountPercent(10);
      setRateFactorT2(defaultRateFactorT2);
      setRateFactorT3(720);
      setDefaultPaymentMode('CREDIT');
      setAllowCreditOverflow(true);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="buyer-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 overflow-y-auto"
    >
      <div className="w-full max-w-xl rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] p-5">
        <div className="flex items-start justify-between gap-3 border-b border-[#edf0f5] dark:border-[#262B36] pb-3.5">
          <div>
            <h3
              id="buyer-modal-title"
              className="apple-display text-base font-semibold text-[#111827] dark:text-[#F3F4F6]"
            >
              {initialBuyer
                ? 'Edit Customer / Partner'
                : 'New Customer / Partner'}
            </h3>
            <p className="mt-0.5 km-label text-[11px] text-[#6b7280] dark:text-[#8B93A1]">
              Controls ticket discount % (កាត់ទឹក), 2D / 3D payout multipliers, credit ledger, and session caps.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close customer modal"
            className="apple-btn-press h-8 w-8 inline-flex items-center justify-center rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#f4f6f9] dark:bg-[#1E232D] text-[#111827] dark:text-[#F3F4F6]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Quick Preset Chips */}
        {!initialBuyer && (
          <div className="mt-3.5 flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-semibold text-[#6b7280] dark:text-[#8B93A1]">
              Presets:
            </span>
            <button
              type="button"
              onClick={() => applyPreset('WALKIN')}
              className="apple-btn-press h-7 rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] px-2.5 text-xs font-medium text-[#111827] dark:text-[#D1D5DB] hover:border-[#0066cc] dark:hover:border-[#C9A86A]"
            >
              Walk-in Cash (0%)
            </button>
            <button
              type="button"
              onClick={() => applyPreset('PARTNER20')}
              className="apple-btn-press h-7 rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] px-2.5 text-xs font-medium text-[#111827] dark:text-[#D1D5DB] hover:border-[#0066cc] dark:hover:border-[#C9A86A]"
            >
              Partner (20% · Credit)
            </button>
            <button
              type="button"
              onClick={() => applyPreset('VIP10')}
              className="apple-btn-press h-7 rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] px-2.5 text-xs font-medium text-[#111827] dark:text-[#D1D5DB] hover:border-[#0066cc] dark:hover:border-[#C9A86A]"
            >
              VIP (10% · 720x 3D)
            </button>
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-4 space-y-3.5">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-medium text-[#374151] dark:text-[#D1D5DB]">
                Customer / Partner Name *
              </label>
              <input
                required
                autoFocus
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Sreymom · ស្រីមុំ (Partner 20%)"
                className="h-9 w-full rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] px-3 text-[13px] font-medium text-[#111827] dark:text-[#F3F4F6] focus:border-[#0071e3] dark:focus:border-[#C9A86A] focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-[#374151] dark:text-[#D1D5DB]">
                Phone · លេខទូរស័ព្ទ
              </label>
              <input
                type="text"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="012 345 678"
                className="h-9 w-full rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] px-3 font-mono-digits text-[13px] text-[#111827] dark:text-[#F3F4F6] focus:border-[#0071e3] dark:focus:border-[#C9A86A] focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-[#374151] dark:text-[#D1D5DB]">
                Account Type · ប្រភេទ
              </label>
              <select
                value={role}
                onChange={(e) => setRole(e.target.value as 'AGENT' | 'WALK_IN' | 'VIP')}
                className="h-9 w-full rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] px-3 text-[13px] font-medium text-[#111827] dark:text-[#F3F4F6] focus:border-[#0071e3] dark:focus:border-[#C9A86A] focus:outline-none"
              >
                <option value="WALK_IN">Walk-in Customer</option>
                <option value="AGENT">Wholesale Partner (ភ្នាក់ងារ)</option>
                <option value="VIP">VIP Account</option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-[#374151] dark:text-[#D1D5DB]">
                Commission / Discount % (កាត់ទឹក)
              </label>
              <input
                type="number"
                min={0}
                max={50}
                value={discountPercent}
                onChange={(e) => setDiscountPercent(Number(e.target.value) || 0)}
                className="h-9 w-full rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] px-3 font-mono-digits text-[13px] font-semibold text-[#111827] dark:text-[#F3F4F6] focus:border-[#0071e3] dark:focus:border-[#C9A86A] focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-[#374151] dark:text-[#D1D5DB]">
                Session Budget Cap (KHR, blank = unlimited)
              </label>
              <input
                type="number"
                step={5000}
                value={budgetLimitStr}
                onChange={(e) => setBudgetLimitStr(e.target.value)}
                placeholder="Unlimited"
                className="h-9 w-full rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] px-3 font-mono-digits text-[13px] text-[#111827] dark:text-[#F3F4F6] focus:border-[#0071e3] dark:focus:border-[#C9A86A] focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-[#374151] dark:text-[#D1D5DB]">
                2D Payout Rate (x)
              </label>
              <input
                type="number"
                min={10}
                value={rateFactorT2}
                onChange={(e) => setRateFactorT2(Number(e.target.value) || 80)}
                className="h-9 w-full rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] px-3 font-mono-digits text-[13px] font-medium text-[#111827] dark:text-[#F3F4F6] focus:border-[#0071e3] dark:focus:border-[#C9A86A] focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-[#374151] dark:text-[#D1D5DB]">
                3D Payout Rate (x)
              </label>
              <input
                type="number"
                min={100}
                value={rateFactorT3}
                onChange={(e) => setRateFactorT3(Number(e.target.value) || 700)}
                className="h-9 w-full rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] px-3 font-mono-digits text-[13px] font-semibold text-[#111827] dark:text-[#F3F4F6] focus:border-[#0071e3] dark:focus:border-[#C9A86A] focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-[#374151] dark:text-[#D1D5DB]">
                Default Payment Mode
              </label>
              <select
                value={defaultPaymentMode}
                onChange={(e) => setDefaultPaymentMode(e.target.value as PaymentMode)}
                className="h-9 w-full rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] px-3 text-[13px] font-medium text-[#111827] dark:text-[#F3F4F6] focus:border-[#0071e3] dark:focus:border-[#C9A86A] focus:outline-none"
              >
                <option value="CASH">Cash Paid (បង់លុយភ្លាម)</option>
                <option value="CREDIT">Credit Ledger (ជំពាក់)</option>
              </select>
            </div>

            <div className="flex items-end pb-1">
              <label className="inline-flex h-9 items-center gap-2 text-xs font-medium text-[#111827] dark:text-[#F3F4F6] cursor-pointer">
                <input
                  type="checkbox"
                  checked={allowCreditOverflow}
                  onChange={(e) => setAllowCreditOverflow(e.target.checked)}
                  className="h-4 w-4 accent-[#0066cc] dark:accent-[#C9A86A]"
                />
                <span>Allow Credit Overflow</span>
              </label>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[#edf0f5] dark:border-[#262B36] pt-3.5">
            <button
              type="button"
              onClick={onClose}
              className="apple-btn-press h-9 rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] px-4 text-xs font-semibold text-[#374151] dark:text-[#D1D5DB]"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="apple-btn-primary h-9 inline-flex items-center gap-1.5 px-4 text-xs font-semibold"
            >
              <Check className="h-3.5 w-3.5" />
              <span>{initialBuyer ? 'Update Profile' : 'Confirm & Save'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
