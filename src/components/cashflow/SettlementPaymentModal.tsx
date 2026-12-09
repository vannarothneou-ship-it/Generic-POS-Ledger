import React from 'react';
import { BatchOrder, LanguageMode } from '../../types/pos';
import type { CustomerLedgerSummary } from '../../utils/settlementEngine';
import { bi, formatKHR } from '../../utils/formatters';
import { AccessibleModal } from '../AccessibleModal';

interface AllocationPreviewEntry {
  order: BatchOrder;
  outstanding: number;
  allocated: number;
}

interface SettlementPaymentModalProps {
  lang: LanguageMode;
  summary: CustomerLedgerSummary | undefined;
  amountInput: string;
  noteInput: string;
  errorMessage: string | null;
  amountValid: boolean;
  availableBalanceKHR: number;
  allocationPreview: AllocationPreviewEntry[];
  onChangeAmount: (value: string) => void;
  onChangeNote: (value: string) => void;
  onClose: () => void;
  onSubmit: () => void;
}

export const SettlementPaymentModal: React.FC<SettlementPaymentModalProps> = ({
  lang,
  summary,
  amountInput,
  noteInput,
  errorMessage,
  amountValid,
  availableBalanceKHR,
  allocationPreview,
  onChangeAmount,
  onChangeNote,
  onClose,
  onSubmit,
}) => {
  if (!summary) return null;

  const isCollection = summary.netBalanceDueFromBuyerKHR > 0;

  return (
    <AccessibleModal
      isOpen={Boolean(summary)}
      onClose={onClose}
      labelledBy="settlement-payment-modal-title"
      maxWidthClass="max-w-md rounded-[6px] p-5"
    >
      <h3
        id="settlement-payment-modal-title"
        className="apple-display km-label text-base font-semibold text-[#111827] dark:text-[#F3F4F6]"
      >
        {isCollection
          ? bi('Collect Customer Credit', 'ប្រមូលប្រាក់ជំពាក់ពីអតិថិជន', lang)
          : bi('Pay Customer Settlement', 'សងប្រាក់ត្រូវជូនអតិថិជន', lang)}{' '}
        · {summary.buyer.name}
      </h3>
      <p className="km-label mt-1 text-xs text-[#505056] dark:text-[#7D8590] tabular-nums">
        {isCollection
          ? bi(
              `Customer currently owes ${formatKHR(summary.netBalanceDueFromBuyerKHR)}`,
              `អតិថិជនជំពាក់បច្ចុប្បន្ន ${formatKHR(summary.netBalanceDueFromBuyerKHR)}`,
              lang
            )
          : bi(
              `Operator currently owes ${formatKHR(Math.abs(summary.netBalanceDueFromBuyerKHR))}`,
              `ហាងត្រូវសងអតិថិជនបច្ចុប្បន្ន ${formatKHR(Math.abs(summary.netBalanceDueFromBuyerKHR))}`,
              lang
            )}
      </p>

      <div className="mt-4 space-y-3">
        <div>
          <div className="mb-1 flex items-center justify-between gap-2">
            <label
              htmlFor="ledger-settlement-amount"
              className="km-label text-xs font-medium text-[#374151] dark:text-[#D1D5DB]"
            >
              {bi('Amount (KHR)', 'ចំនួនទឹកប្រាក់ (រៀល)', lang)}
            </label>
            <span className="km-label font-mono-digits text-[11px] text-[#505056] dark:text-[#7D8590]">
              {bi('Available:', 'សមតុល្យសរុប៖', lang)} {formatKHR(availableBalanceKHR)}
            </span>
          </div>
          <input
            id="ledger-settlement-amount"
            data-autofocus="true"
            type="number"
            inputMode="numeric"
            min={1}
            max={availableBalanceKHR}
            step={1}
            value={amountInput}
            onChange={(e) => onChangeAmount(e.target.value)}
            aria-invalid={amountInput !== '' && !amountValid}
            aria-describedby="ledger-settlement-amount-help"
            className="h-10 w-full rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] px-3 font-mono-digits text-base font-semibold text-[#111827] dark:text-[#F3F4F6] focus:border-[#0071e3] dark:focus:border-[#C9A86A] focus:outline-none"
          />
          <p id="ledger-settlement-amount-help" className="km-label mt-1 text-[11px] text-[#505056] dark:text-[#7D8590]">
            {bi(
              'Enter a whole-riel amount. Partial payments are allowed.',
              'សូមបញ្ចូលទឹកប្រាក់ជាចំនួនគត់ (រៀល)។ អាចបង់មួយផ្នែកបាន។',
              lang
            )}
          </p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {[0.25, 0.5, 1].map((fraction) => (
              <button
                key={fraction}
                type="button"
                onClick={() =>
                  onChangeAmount(String(Math.max(1, Math.floor(availableBalanceKHR * fraction))))
                }
                className="apple-btn-press km-label min-h-[44px] rounded-[5px] border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] px-2.5 text-[11px] font-semibold text-[#374151] dark:text-[#D1D5DB]"
              >
                {fraction === 1
                  ? bi('Full balance', 'សរុបទាំងអស់', lang)
                  : `${fraction * 100}%`}
              </button>
            ))}
          </div>
        </div>
        <div>
          <label
            htmlFor="ledger-settlement-note"
            className="km-label mb-1 block text-xs font-medium text-[#374151] dark:text-[#D1D5DB]"
          >
            {bi('Note', 'កំណត់សម្គាល់', lang)}
          </label>
          <input
            id="ledger-settlement-note"
            type="text"
            maxLength={160}
            value={noteInput}
            onChange={(e) => onChangeNote(e.target.value)}
            className="h-9 w-full rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] px-3 text-sm text-[#111827] dark:text-[#F3F4F6] focus:border-[#0071e3] dark:focus:border-[#C9A86A] focus:outline-none"
          />
        </div>
        {isCollection && (
          <div className="rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#f4f6f9] dark:bg-[#1E232D] p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="km-label text-xs font-semibold text-[#374151] dark:text-[#D1D5DB]">
                {bi('FIFO allocation preview', 'ការបែងចែកតាមលំដាប់មុន-ក្រោយ (FIFO)', lang)}
              </span>
              <span className="km-label text-[11px] font-mono-digits text-[#505056] dark:text-[#7D8590]">
                {allocationPreview.filter((entry) => entry.allocated > 0).length}{' '}
                {bi('orders', 'សំបុត្រ', lang)}
              </span>
            </div>
            <div className="mt-2 max-h-36 space-y-1.5 overflow-y-auto">
              {allocationPreview
                .filter((entry) => entry.allocated > 0)
                .map((entry) => (
                  <div key={entry.order.id} className="flex items-center justify-between gap-3 text-xs">
                    <span className="font-mono-digits text-[#374151] dark:text-[#D1D5DB]">{entry.order.id}</span>
                    <span className="font-mono-digits font-semibold text-[#111827] dark:text-[#F3F4F6]">
                      {formatKHR(entry.allocated)}
                    </span>
                  </div>
                ))}
              {allocationPreview.every((entry) => entry.allocated === 0) && (
                <p className="km-label text-xs text-[#505056] dark:text-[#7D8590]">
                  {bi(
                    'Enter an amount to preview which outstanding orders will receive it.',
                    'បញ្ចូលទឹកប្រាក់ដើម្បីមើលថាសំបុត្រជំពាក់ណាខ្លះនឹងត្រូវទូទាត់។',
                    lang
                  )}
                </p>
              )}
            </div>
          </div>
        )}
      </div>

      {errorMessage && (
        <p role="alert" className="km-label mt-3 text-xs font-medium text-[var(--status-danger-fg)]">
          {errorMessage}
        </p>
      )}

      <div className="mt-5 flex justify-end gap-2">
        <button
          type="button"
          onClick={onClose}
          className="apple-btn-press km-label h-9 min-h-[44px] rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] px-4 text-xs font-semibold text-[#374151] dark:text-[#D1D5DB]"
        >
          {bi('Cancel', 'បោះបង់', lang)}
        </button>
        <button
          type="button"
          onClick={onSubmit}
          disabled={!amountValid}
          className="apple-btn-primary km-label h-9 min-h-[44px] px-4 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-50"
        >
          {isCollection
            ? bi('Record Collection', 'កត់ត្រាការប្រមូលប្រាក់', lang)
            : bi('Record Settlement Payment', 'កត់ត្រាការសងប្រាក់', lang)}
        </button>
      </div>
    </AccessibleModal>
  );
};
