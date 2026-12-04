import React, { useEffect, useState } from 'react';
import { Check, X } from 'lucide-react';
import { BuyerProfile, PaymentMode } from '../types/lottery';

interface BuyerEditorModalProps {
  isOpen: boolean;
  initialBuyer: BuyerProfile | null;
  defaultMultiplier2D: number;
  defaultMultiplier3D: number;
  onSave: (buyer: BuyerProfile) => void;
  onClose: () => void;
}

export const BuyerEditorModal: React.FC<BuyerEditorModalProps> = ({
  isOpen,
  initialBuyer,
  defaultMultiplier2D,
  defaultMultiplier3D,
  onSave,
  onClose,
}) => {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [role, setRole] = useState<'AGENT' | 'WALK_IN' | 'VIP'>('WALK_IN');
  const [discountPercent, setDiscountPercent] = useState<number>(0);
  const [multiplier2D, setMultiplier2D] = useState<number>(defaultMultiplier2D);
  const [multiplier3D, setMultiplier3D] = useState<number>(defaultMultiplier3D);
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
      setMultiplier2D(initialBuyer.multiplier2D);
      setMultiplier3D(initialBuyer.multiplier3D);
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
      setMultiplier2D(defaultMultiplier2D);
      setMultiplier3D(defaultMultiplier3D);
      setDefaultPaymentMode('CASH');
      setAllowCreditOverflow(true);
      setBudgetLimitStr('');
      setNotes('');
    }
  }, [isOpen, initialBuyer, defaultMultiplier2D, defaultMultiplier3D]);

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
      multiplier2D: Math.max(10, multiplier2D),
      multiplier3D: Math.max(100, multiplier3D),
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

  const applyPreset = (preset: 'WALKIN' | 'AGENT20' | 'VIP10') => {
    if (preset === 'WALKIN') {
      setRole('WALK_IN');
      setDiscountPercent(0);
      setMultiplier2D(defaultMultiplier2D);
      setMultiplier3D(defaultMultiplier3D);
      setDefaultPaymentMode('CASH');
      setAllowCreditOverflow(false);
    } else if (preset === 'AGENT20') {
      setRole('AGENT');
      setDiscountPercent(20);
      setMultiplier2D(defaultMultiplier2D);
      setMultiplier3D(defaultMultiplier3D);
      setDefaultPaymentMode('CREDIT');
      setAllowCreditOverflow(true);
    } else {
      setRole('VIP');
      setDiscountPercent(10);
      setMultiplier2D(defaultMultiplier2D);
      setMultiplier3D(720);
      setDefaultPaymentMode('CREDIT');
      setAllowCreditOverflow(true);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="buyer-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4 overflow-y-auto"
    >
      <div className="w-full max-w-xl rounded-[18px] border border-[#e0e0e0] dark:border-[#3a3a3d] bg-white dark:bg-[#272729] p-6">
        <div className="flex items-start justify-between gap-3 border-b border-[#f0f0f0] dark:border-[#3a3a3d] pb-4">
          <div>
            <h3
              id="buyer-modal-title"
              className="apple-display text-xl font-semibold text-[#1d1d1f] dark:text-white"
            >
              {initialBuyer
                ? 'Edit Buyer / Agent · កែប្រែអតិថិជន'
                : 'New Buyer / Agent · បន្ថែមអតិថិជនថ្មី'}
            </h3>
            <p className="mt-1 text-xs text-[#7a7a7a] dark:text-[#cccccc]">
              Controls ticket discount % (កាត់ទឹក), 2 លេខ / 3 លេខ winning rates, credit ledger, and spending limits.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close buyer modal"
            className="apple-btn-press min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-full bg-[#f5f5f7] dark:bg-[#2a2a2c] text-[#1d1d1f] dark:text-white hover:bg-[#e8e8ed] dark:hover:bg-[#3a3a3d]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Quick Preset Chips */}
        {!initialBuyer && (
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold text-[#7a7a7a] dark:text-[#cccccc]">
              Quick Presets:
            </span>
            <button
              type="button"
              onClick={() => applyPreset('WALKIN')}
              className="apple-btn-press min-h-[36px] rounded-full border border-[#e0e0e0] dark:border-[#3a3a3d] bg-[#fafafc] dark:bg-[#2a2a2c] px-3 py-1 text-xs font-semibold text-[#1d1d1f] dark:text-white hover:border-[#0066cc] dark:hover:border-[#2997ff]"
            >
              Walk-in Cash (0%)
            </button>
            <button
              type="button"
              onClick={() => applyPreset('AGENT20')}
              className="apple-btn-press min-h-[36px] rounded-full border border-[#e0e0e0] dark:border-[#3a3a3d] bg-[#fafafc] dark:bg-[#2a2a2c] px-3 py-1 text-xs font-semibold text-[#1d1d1f] dark:text-white hover:border-[#0066cc] dark:hover:border-[#2997ff]"
            >
              Sub-Agent (20% · Credit)
            </button>
            <button
              type="button"
              onClick={() => applyPreset('VIP10')}
              className="apple-btn-press min-h-[36px] rounded-full border border-[#e0e0e0] dark:border-[#3a3a3d] bg-[#fafafc] dark:bg-[#2a2a2c] px-3 py-1 text-xs font-semibold text-[#1d1d1f] dark:text-white hover:border-[#0066cc] dark:hover:border-[#2997ff]"
            >
              VIP (10% · 720x 3 លេខ)
            </button>
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-semibold text-[#333333] dark:text-[#cccccc]">
                Buyer / Agent Name · ឈ្មោះ *
              </label>
              <input
                required
                autoFocus
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Sreymom · ស្រីមុំ (Agent 20%)"
                className="min-h-[44px] w-full rounded-[11px] border border-[#e0e0e0] dark:border-[#3a3a3d] bg-[#fafafc] dark:bg-[#2a2a2c] px-3.5 py-2 text-sm font-semibold text-[#1d1d1f] dark:text-white focus:border-[#0071e3] focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-[#333333] dark:text-[#cccccc]">
                Phone · លេខទូរស័ព្ទ
              </label>
              <input
                type="text"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="012 345 678"
                className="min-h-[44px] w-full rounded-[11px] border border-[#e0e0e0] dark:border-[#3a3a3d] bg-[#fafafc] dark:bg-[#2a2a2c] px-3.5 py-2 font-mono-digits text-sm text-[#1d1d1f] dark:text-white focus:border-[#0071e3] focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-[#333333] dark:text-[#cccccc]">
                Account Type · ប្រភេទ
              </label>
              <select
                value={role}
                onChange={(e) => setRole(e.target.value as 'AGENT' | 'WALK_IN' | 'VIP')}
                className="min-h-[44px] w-full rounded-[11px] border border-[#e0e0e0] dark:border-[#3a3a3d] bg-[#fafafc] dark:bg-[#2a2a2c] px-3.5 py-2 text-sm font-semibold text-[#1d1d1f] dark:text-white focus:border-[#0071e3] focus:outline-none"
              >
                <option value="WALK_IN">Walk-in Buyer</option>
                <option value="AGENT">Sub-Agent (ភ្នាក់ងារ)</option>
                <option value="VIP">VIP Buyer</option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-[#333333] dark:text-[#cccccc]">
                Commission / Discount % (កាត់ទឹក)
              </label>
              <input
                type="number"
                min={0}
                max={50}
                value={discountPercent}
                onChange={(e) => setDiscountPercent(Number(e.target.value) || 0)}
                className="min-h-[44px] w-full rounded-[11px] border border-[#e0e0e0] dark:border-[#3a3a3d] bg-[#fafafc] dark:bg-[#2a2a2c] px-3.5 py-2 font-mono-digits text-sm font-semibold text-[#1d1d1f] dark:text-white focus:border-[#0071e3] focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-[#333333] dark:text-[#cccccc]">
                Session Budget Cap (KHR, blank = unlimited)
              </label>
              <input
                type="number"
                step={5000}
                value={budgetLimitStr}
                onChange={(e) => setBudgetLimitStr(e.target.value)}
                placeholder="Unlimited"
                className="min-h-[44px] w-full rounded-[11px] border border-[#e0e0e0] dark:border-[#3a3a3d] bg-[#fafafc] dark:bg-[#2a2a2c] px-3.5 py-2 font-mono-digits text-sm text-[#1d1d1f] dark:text-white focus:border-[#0071e3] focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-[#333333] dark:text-[#cccccc]">
                2 លេខ Payout Multiplier
              </label>
              <input
                type="number"
                min={10}
                value={multiplier2D}
                onChange={(e) => setMultiplier2D(Number(e.target.value) || 80)}
                className="min-h-[44px] w-full rounded-[11px] border border-[#e0e0e0] dark:border-[#3a3a3d] bg-[#fafafc] dark:bg-[#2a2a2c] px-3.5 py-2 font-mono-digits text-sm font-semibold text-[#1d1d1f] dark:text-white focus:border-[#0071e3] focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-[#333333] dark:text-[#cccccc]">
                3 លេខ Payout Multiplier
              </label>
              <input
                type="number"
                min={100}
                value={multiplier3D}
                onChange={(e) => setMultiplier3D(Number(e.target.value) || 700)}
                className="min-h-[44px] w-full rounded-[11px] border border-[#e0e0e0] dark:border-[#3a3a3d] bg-[#fafafc] dark:bg-[#2a2a2c] px-3.5 py-2 font-mono-digits text-sm font-semibold text-[#1d1d1f] dark:text-white focus:border-[#0071e3] focus:outline-none"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-[#333333] dark:text-[#cccccc]">
                Default Payment Mode
              </label>
              <select
                value={defaultPaymentMode}
                onChange={(e) => setDefaultPaymentMode(e.target.value as PaymentMode)}
                className="min-h-[44px] w-full rounded-[11px] border border-[#e0e0e0] dark:border-[#3a3a3d] bg-[#fafafc] dark:bg-[#2a2a2c] px-3.5 py-2 text-sm font-semibold text-[#1d1d1f] dark:text-white focus:border-[#0071e3] focus:outline-none"
              >
                <option value="CASH">Cash Paid (បង់លុយភ្លាម)</option>
                <option value="CREDIT">Credit Ledger (ជំពាក់)</option>
              </select>
            </div>

            <div className="flex items-end pb-2">
              <label className="inline-flex min-h-[44px] items-center gap-2.5 text-sm font-semibold text-[#1d1d1f] dark:text-white cursor-pointer">
                <input
                  type="checkbox"
                  checked={allowCreditOverflow}
                  onChange={(e) => setAllowCreditOverflow(e.target.checked)}
                  className="h-4 w-4 accent-[#0066cc]"
                />
                <span>Allow Credit Overflow</span>
              </label>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-[#f0f0f0] dark:border-[#3a3a3d] pt-4">
            <button
              type="button"
              onClick={onClose}
              className="apple-btn-press min-h-[44px] rounded-[8px] border border-[#e0e0e0] dark:border-[#3a3a3d] bg-[#fafafc] dark:bg-[#2a2a2c] px-4 py-2 text-sm font-semibold text-[#333333] dark:text-[#cccccc]"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="apple-btn-primary min-h-[44px] inline-flex items-center gap-2 px-5 py-2 text-sm font-semibold"
            >
              <Check className="h-4 w-4" />
              <span>{initialBuyer ? 'Update Buyer' : 'Create & Select Buyer'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
