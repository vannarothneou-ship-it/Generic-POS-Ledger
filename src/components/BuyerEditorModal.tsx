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
              className="apple-display km-label text-base font-semibold text-[#111827] dark:text-[#F3F4F6]"
            >
              {initialBuyer
                ? bi('Edit Customer / Partner', 'កែប្រែអតិថិជន / ដៃគូ', lang)
                : bi('New Customer / Partner', 'បង្កើតអតិថិជន / ដៃគូថ្មី', lang)}
            </h3>
            <p className="mt-0.5 km-label text-[11px] text-[#6b7280] dark:text-[#8B93A1]">
              {bi(
                'Controls ticket discount %, 2D / 3D payout multipliers, credit ledger, and session caps.',
                'គ្រប់គ្រង % កាត់ទឹក មេគុណសង ២ លេខ / ៣ លេខ បញ្ជីជំពាក់ និងកម្រិតថវិកាវគ្គ។',
                lang
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={bi('Close customer modal', 'បិទផ្ទាំងអតិថិជន', lang)}
            className="apple-btn-press h-8 w-8 inline-flex items-center justify-center rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#f4f6f9] dark:bg-[#1E232D] text-[#111827] dark:text-[#F3F4F6]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Quick Preset Chips */}
        {!initialBuyer && (
          <div className="mt-3.5 flex flex-wrap items-center gap-1.5">
            <span className="km-label text-[11px] font-semibold text-[#6b7280] dark:text-[#8B93A1]">
              {bi('Presets:', 'គំរូរហ័ស៖', lang)}
            </span>
            <button
              type="button"
              onClick={() => applyPreset('WALKIN')}
              className="apple-btn-press km-label h-7 rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] px-2.5 text-xs font-medium text-[#111827] dark:text-[#D1D5DB] hover:border-[#0066cc] dark:hover:border-[#C9A86A]"
            >
              {bi('Walk-in Cash (0%)', 'ភ្ញៀវទូទៅ (0%)', lang)}
            </button>
            <button
              type="button"
              onClick={() => applyPreset('PARTNER20')}
              className="apple-btn-press km-label h-7 rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] px-2.5 text-xs font-medium text-[#111827] dark:text-[#D1D5DB] hover:border-[#0066cc] dark:hover:border-[#C9A86A]"
            >
              {bi('Partner (20% · Credit)', 'ដៃគូ (20% · ជំពាក់)', lang)}
            </button>
            <button
              type="button"
              onClick={() => applyPreset('VIP10')}
              className="apple-btn-press km-label h-7 rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] px-2.5 text-xs font-medium text-[#111827] dark:text-[#D1D5DB] hover:border-[#0066cc] dark:hover:border-[#C9A86A]"
            >
              {bi('VIP (10% · 720x 3D)', 'VIP (10% · 720x ៣លេខ)', lang)}
            </button>
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-4 space-y-3.5">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className="km-label mb-1 block text-xs font-medium text-[#374151] dark:text-[#D1D5DB]">
                {bi('Customer / Partner Name *', 'ឈ្មោះអតិថិជន / ដៃគូ *', lang)}
              </label>
              <input
                required
                autoFocus
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={bi('e.g. Sreymom (Partner 20%)', 'ឧ. ស្រីមុំ (ដៃគូ 20%)', lang)}
                className="h-9 w-full rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] px-3 text-[13px] font-medium text-[#111827] dark:text-[#F3F4F6] focus:border-[#0071e3] dark:focus:border-[#C9A86A] focus:outline-none"
              />
            </div>

            <div>
              <label className="km-label mb-1 block text-xs font-medium text-[#374151] dark:text-[#D1D5DB]">
                {bi('Phone', 'លេខទូរស័ព្ទ', lang)}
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
              <label className="km-label mb-1 block text-xs font-medium text-[#374151] dark:text-[#D1D5DB]">
                {bi('Account Type', 'ប្រភេទគណនី', lang)}
              </label>
              <select
                value={role}
                onChange={(e) => setRole(e.target.value as 'AGENT' | 'WALK_IN' | 'VIP')}
                className="h-9 w-full rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] px-3 text-[13px] font-medium text-[#111827] dark:text-[#F3F4F6] focus:border-[#0071e3] dark:focus:border-[#C9A86A] focus:outline-none"
              >
                <option value="WALK_IN">{bi('Walk-in Customer', 'អតិថិជនទូទៅ', lang)}</option>
                <option value="AGENT">{bi('Wholesale Partner', 'ភ្នាក់ងារ / ដៃគូ', lang)}</option>
                <option value="VIP">{bi('VIP Account', 'គណនី VIP', lang)}</option>
              </select>
            </div>

            <div>
              <label className="km-label mb-1 block text-xs font-medium text-[#374151] dark:text-[#D1D5DB]">
                {bi('Commission / Discount %', 'ភាគរយកាត់ទឹក (%)', lang)}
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
              <label className="km-label mb-1 block text-xs font-medium text-[#374151] dark:text-[#D1D5DB]">
                {bi('Session Budget Cap (KHR, blank = unlimited)', 'កម្រិតថវិកាវគ្គ (រៀល, ទទេ = គ្មានកំណត់)', lang)}
              </label>
              <input
                type="number"
                step={5000}
                value={budgetLimitStr}
                onChange={(e) => setBudgetLimitStr(e.target.value)}
                placeholder={bi('Unlimited', 'គ្មានកំណត់', lang)}
                className="h-9 w-full rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] px-3 font-mono-digits text-[13px] text-[#111827] dark:text-[#F3F4F6] focus:border-[#0071e3] dark:focus:border-[#C9A86A] focus:outline-none"
              />
            </div>

            <div>
              <label className="km-label mb-1 block text-xs font-medium text-[#374151] dark:text-[#D1D5DB]">
                {bi('2D Payout Rate (x)', 'មេគុណសង ២ លេខ (x)', lang)}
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
              <label className="km-label mb-1 block text-xs font-medium text-[#374151] dark:text-[#D1D5DB]">
                {bi('3D Payout Rate (x)', 'មេគុណសង ៣ លេខ (x)', lang)}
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
              <label className="km-label mb-1 block text-xs font-medium text-[#374151] dark:text-[#D1D5DB]">
                {bi('Default Payment Mode', 'វិធីទូទាត់លំនាំដើម', lang)}
              </label>
              <select
                value={defaultPaymentMode}
                onChange={(e) => setDefaultPaymentMode(e.target.value as PaymentMode)}
                className="h-9 w-full rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] px-3 text-[13px] font-medium text-[#111827] dark:text-[#F3F4F6] focus:border-[#0071e3] dark:focus:border-[#C9A86A] focus:outline-none"
              >
                <option value="CASH">{bi('Cash Paid', 'បង់លុយភ្លាម', lang)}</option>
                <option value="CREDIT">{bi('Credit Ledger', 'បញ្ជីជំពាក់', lang)}</option>
              </select>
            </div>

            <div className="flex items-end pb-1">
              <label className="km-label inline-flex h-9 items-center gap-2 text-xs font-medium text-[#111827] dark:text-[#F3F4F6] cursor-pointer">
                <input
                  type="checkbox"
                  checked={allowCreditOverflow}
                  onChange={(e) => setAllowCreditOverflow(e.target.checked)}
                  className="h-4 w-4 accent-[#0066cc] dark:accent-[#C9A86A]"
                />
                <span>{bi('Allow Credit Overflow', 'អនុញ្ញាតឱ្យលើសកម្រិតជំពាក់', lang)}</span>
              </label>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[#edf0f5] dark:border-[#262B36] pt-3.5">
            <button
              type="button"
              onClick={onClose}
              className="apple-btn-press km-label h-9 rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] px-4 text-xs font-semibold text-[#374151] dark:text-[#D1D5DB]"
            >
              {bi('Cancel', 'បោះបង់', lang)}
            </button>
            <button
              type="submit"
              className="apple-btn-primary km-label h-9 inline-flex items-center gap-1.5 px-4 text-xs font-semibold"
            >
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {initialBuyer
                  ? bi('Update Profile', 'រក្សាទុកការកែប្រែ', lang)
                  : bi('Confirm & Save', 'បញ្ជាក់ និងរក្សាទុក', lang)}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
