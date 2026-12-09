import React from 'react';
import { Banknote, CheckCircle2, RotateCcw } from 'lucide-react';
import {
  BuyerProfile,
  LanguageMode,
  LedgerPayment,
} from '../../types/pos';
import type { CustomerLedgerSummary } from '../../utils/settlementEngine';
import { bi, formatKHR } from '../../utils/formatters';

interface CashflowCustomerLedgerProps {
  lang: LanguageMode;
  buyerSummaries: CustomerLedgerSummary[];
  visibleBuyerSummaries: CustomerLedgerSummary[];
  buyerFilter: 'ALL' | 'OPEN_BALANCE';
  onChangeBuyerFilter: (filter: 'ALL' | 'OPEN_BALANCE') => void;
  onOpenSettleModal: (summary: CustomerLedgerSummary) => void;
  payments: LedgerPayment[];
  reversePromptId: string | null;
  reverseReasonInput: string;
  reverseError: string | null;
  onOpenReversePrompt: (paymentId: string) => void;
  onChangeReverseReason: (value: string) => void;
  onCancelReversePrompt: () => void;
  onConfirmReversePayment: (paymentId: string, reason: string) => void;
}

export const CashflowCustomerLedger: React.FC<CashflowCustomerLedgerProps> = ({
  lang,
  buyerSummaries,
  visibleBuyerSummaries,
  buyerFilter,
  onChangeBuyerFilter,
  onOpenSettleModal,
  payments,
  reversePromptId,
  reverseReasonInput,
  reverseError,
  onOpenReversePrompt,
  onChangeReverseReason,
  onCancelReversePrompt,
  onConfirmReversePayment,
}) => {
  const roleLabel = (role: BuyerProfile['role']): string => {
    if (role === 'AGENT') return bi('Partner', 'ភ្នាក់ងារ', lang);
    if (role === 'VIP') return 'VIP';
    return bi('Walk-in', 'ទូទៅ', lang);
  };

  return (
    <>
      {/* Customer & Partner Credit Ledger */}
      <section className="ledger-card rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#edf0f5] dark:border-[#262B36] pb-3">
          <div>
            <h3 className="apple-display km-label text-base font-semibold text-[#111827] dark:text-[#F3F4F6]">
              {bi('Customer Credit & Settlement Ledger', 'បញ្ជីជំពាក់ និងទូទាត់អតិថិជន', lang)}
            </h3>
            <p className="km-label text-xs text-[#505056] dark:text-[#7D8590]">
              {bi(
                'Running unpaid credit, unsettled rebates, and one-click payment collection.',
                'តាមដានប្រាក់ជំពាក់ ប្រាក់ត្រូវសងអតិថិជន និងការកត់ត្រាទូទាត់រហ័ស។',
                lang
              )}
            </p>
          </div>
          <div className="flex items-center gap-0.5 rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#f4f6f9] dark:bg-[#1E232D] p-0.5">
            <button
              type="button"
              onClick={() => onChangeBuyerFilter('ALL')}
              className={`apple-btn-press km-label h-8 rounded-[5px] px-3 text-xs font-semibold tabular-nums ${
                buyerFilter === 'ALL'
                  ? 'bg-[#0066cc] text-white dark:bg-[rgba(201,168,106,0.14)] dark:text-[#C9A86A]'
                  : 'text-[#374151] dark:text-[#7D8590]'
              }`}
            >
              {bi(`All Customers (${buyerSummaries.length})`, `អតិថិជនទាំងអស់ (${buyerSummaries.length})`, lang)}
            </button>
            <button
              type="button"
              onClick={() => onChangeBuyerFilter('OPEN_BALANCE')}
              className={`apple-btn-press km-label h-8 rounded-[5px] px-3 text-xs font-semibold ${
                buyerFilter === 'OPEN_BALANCE'
                  ? 'bg-[#0066cc] text-white dark:bg-[rgba(201,168,106,0.14)] dark:text-[#C9A86A]'
                  : 'text-[#374151] dark:text-[#7D8590]'
              }`}
            >
              {bi('Open Balance Only', 'មានសមតុល្យនៅសល់', lang)}
            </button>
          </div>
        </div>

        <div
          className="mt-3 overflow-x-auto overscroll-x-contain focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0066cc] dark:focus-visible:outline-[#C9A86A]"
          role="region"
          aria-label={bi('Customer and partner balances table', 'តារាងសមតុល្យអតិថិជន និងដៃគូ', lang)}
          tabIndex={0}
        >
          <table className="w-full min-w-[760px] text-left text-[13px]">
            <caption className="km-label pb-2 text-left text-[10px] font-medium normal-case tracking-normal text-[#505056] dark:text-[#7D8590] md:hidden">
              {bi('Swipe horizontally to view all columns', 'អូសទៅឆ្វេង/ស្តាំដើម្បីមើលជួរឈរទាំងអស់', lang)}
            </caption>
            <thead>
              <tr className="km-label border-b border-[#dce1e8] dark:border-[#262B36] text-[11px] font-semibold uppercase tracking-wider text-[#505056] dark:text-[#7D8590]">
                <th className="py-2 pr-3">{bi('Customer / Partner', 'អតិថិជន / ដៃគូ', lang)}</th>
                <th className="py-2 pr-3 text-right">{bi('Total Volume', 'ទំហំលក់សរុប', lang)}</th>
                <th className="py-2 pr-3 text-right">{bi('Unpaid Credit', 'ប្រាក់ជំពាក់មិនទាន់បង់', lang)}</th>
                <th className="py-2 pr-3 text-right">{bi('Unsettled Rebates', 'ប្រាក់ត្រូវសងអតិថិជន', lang)}</th>
                <th className="py-2 pr-3 text-right">{bi('Net Balance', 'សមតុល្យសុទ្ធ', lang)}</th>
                <th className="py-2 text-right">{bi('Action', 'សកម្មភាព', lang)}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#edf0f5] dark:divide-[#262B36]">
              {visibleBuyerSummaries.map((row) => {
                const owesOperator = row.netBalanceDueFromBuyerKHR > 0;
                const operatorOwes = row.netBalanceDueFromBuyerKHR < 0;
                return (
                  <tr key={row.buyer.id} className="hover:bg-[#f4f6f9] dark:hover:bg-[#1E232D]/70">
                    <td className="py-2.5 pr-3">
                      <div className="font-medium text-[#111827] dark:text-[#F3F4F6]">
                        {row.buyer.name}
                      </div>
                      <div className="km-label text-[11px] text-[#505056] dark:text-[#7D8590] tabular-nums">
                        {roleLabel(row.buyer.role)} · {row.totalOrders} {bi('orders', 'សំបុត្រ', lang)} ·{' '}
                        {bi('Disc', 'កាត់ទឹក', lang)} {row.buyer.discountPercent}%
                      </div>
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono-digits text-sm text-[#374151] dark:text-[#D1D5DB]">
                      {formatKHR(row.totalNetVolumeKHR)}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono-digits text-sm font-semibold text-[var(--status-warning-fg)]">
                      {formatKHR(row.unpaidCreditKHR)}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono-digits text-sm font-semibold text-[var(--status-success-fg)]">
                      {formatKHR(row.unsettledCreditKHR)}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono-digits text-sm font-semibold">
                      {owesOperator ? (
                        <span className="km-label text-[var(--status-warning-fg)]">
                          {bi('Customer Owes', 'អតិថិជនជំពាក់', lang)} {formatKHR(row.netBalanceDueFromBuyerKHR)}
                        </span>
                      ) : operatorOwes ? (
                        <span className="km-label text-[var(--status-success-fg)]">
                          {bi('Operator Owes', 'ត្រូវសងអតិថិជន', lang)} {formatKHR(Math.abs(row.netBalanceDueFromBuyerKHR))}
                        </span>
                      ) : (
                        <span className="km-label inline-flex items-center gap-1 text-[#505056] dark:text-[#7D8590]">
                          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                          {bi('Cleared', 'ទូទាត់រួច', lang)}
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 text-right">
                      {row.netBalanceDueFromBuyerKHR !== 0 && (
                        <button
                          type="button"
                          onClick={() => onOpenSettleModal(row)}
                          className="apple-btn-press km-label h-8 min-h-[44px] inline-flex items-center gap-1.5 rounded-[5px] border border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] px-3 text-xs font-semibold text-[#0066cc] dark:text-[#C9A86A] hover:border-[#0066cc] dark:hover:border-[#C9A86A]"
                        >
                          <Banknote className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>
                            {owesOperator
                              ? bi('Collect Credit', 'ប្រមូលប្រាក់ជំពាក់', lang)
                              : bi('Pay Balance', 'សងសមតុល្យ', lang)}
                          </span>
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Immutable payment and reversal history */}
      <section className="ledger-card rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] p-4 sm:p-5">
        <div className="border-b border-[#edf0f5] dark:border-[#262B36] pb-3">
          <h3 className="apple-display km-label text-sm font-semibold text-[#111827] dark:text-[#F3F4F6]">
            {bi('Payment History', 'ប្រវត្តិការទូទាត់', lang)}
          </h3>
          <p className="km-label mt-0.5 text-xs text-[#505056] dark:text-[#7D8590]">
            {bi(
              'Original entries remain visible. Corrections are recorded as separate reversal events.',
              'កំណត់ត្រាដើមនៅតែបង្ហាញជានិច្ច។ ការកែតម្រូវត្រូវបានកត់ត្រាជាប្រតិបត្តិការត្រឡប់ដាច់ដោយឡែក។',
              lang
            )}
          </p>
        </div>
        {payments.length === 0 ? (
          <p className="km-label py-4 text-xs text-[#505056] dark:text-[#7D8590]">
            {bi('No payments recorded yet.', 'មិនទាន់មានកំណត់ត្រាទូទាត់នៅឡើយទេ។', lang)}
          </p>
        ) : (
          <div className="mt-3 space-y-2">
            {payments.slice(0, 12).map((payment) => {
              const reversed = payment.direction === 'REVERSAL';
              const reversedBy = payments.find((entry) => entry.reversalOfPaymentId === payment.id);
              const canReverse =
                payment.direction === 'COLLECT_CREDIT' &&
                Boolean(payment.allocations?.length) &&
                !reversedBy;
              return (
                <div
                  key={payment.id}
                  className="rounded-[6px] border border-[#edf0f5] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] p-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-[#111827] dark:text-[#F3F4F6]">
                        <span>{payment.buyerName}</span>
                        <span className={`km-label status-badge ${reversed ? 'status-badge--reversal' : 'status-badge--neutral'}`}>
                          {reversed
                            ? bi('Reversal', 'ត្រឡប់វិញ', lang)
                            : payment.direction === 'COLLECT_CREDIT'
                            ? bi('Credit collection', 'ប្រមូលប្រាក់ជំពាក់', lang)
                            : payment.direction === 'PAY_SETTLEMENT'
                            ? bi('Settlement payment', 'សងប្រាក់ត្រូវ', lang)
                            : bi('Rollover', 'បង្វិលសមតុល្យ', lang)}
                        </span>
                      </div>
                      <div className="mt-0.5 font-mono-digits text-[11px] text-[#505056] dark:text-[#7D8590]">
                        {payment.id} · {payment.date} · {payment.note}
                      </div>
                      {payment.reversalReason && (
                        <div className="km-label mt-1 text-xs text-[var(--status-warning-fg)]">
                          {bi('Reason:', 'មូលហេតុ៖', lang)} {payment.reversalReason}
                        </div>
                      )}
                      {reversedBy && (
                        <div className="km-label mt-1 text-xs text-[var(--status-danger-fg)]">
                          {bi('Reversed by', 'បានត្រឡប់ដោយ', lang)} {reversedBy.id}
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-2.5">
                      <span className="font-mono-digits text-sm font-semibold text-[#111827] dark:text-[#F3F4F6]">
                        {reversed ? '—' : formatKHR(payment.amountKHR)}
                      </span>
                      {canReverse && (
                        <button
                          type="button"
                          onClick={() => onOpenReversePrompt(payment.id)}
                          className="apple-btn-press km-label inline-flex h-8 min-h-[44px] items-center gap-1 rounded-[5px] border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] px-2.5 text-xs font-semibold text-[var(--status-danger-fg)] sm:min-h-0"
                        >
                          <RotateCcw className="h-3 w-3" aria-hidden="true" />
                          <span>
                            {bi('Reverse', 'ត្រឡប់', lang)}
                            <span className="sr-only"> {payment.id}</span>
                          </span>
                        </button>
                      )}
                    </div>
                  </div>

                  {reversePromptId === payment.id && (
                    <div className="mt-2.5 rounded-[6px] border border-[#DC2626]/45 bg-[#DC2626]/10 p-2.5">
                      <div className="km-label text-xs font-semibold text-[var(--status-danger-fg)]">
                        {bi(
                          `Reason for reversing collection ${payment.id}`,
                          `មូលហេតុនៃការត្រឡប់ប្រតិបត្តិការ ${payment.id}`,
                          lang
                        )}
                      </div>
                      <div className="mt-1.5 flex flex-wrap gap-2">
                        <input
                          type="text"
                          value={reverseReasonInput}
                          onChange={(e) => onChangeReverseReason(e.target.value)}
                          required
                          maxLength={240}
                          aria-label={bi('Reason for reversing payment', 'មូលហេតុនៃការត្រឡប់ការទូទាត់', lang)}
                          placeholder={bi('Enter reversal reason...', 'បញ្ចូលមូលហេតុនៃការត្រឡប់...', lang)}
                          className="h-8 min-h-[44px] flex-1 min-w-[200px] rounded-[5px] border border-[#DC2626]/40 bg-white dark:bg-[#161920] px-2.5 text-xs text-[#111827] dark:text-[#F3F4F6] focus:outline-none sm:min-h-0"
                        />
                        <button
                          type="button"
                          onClick={onCancelReversePrompt}
                          className="km-label h-8 min-h-[44px] rounded-[5px] border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] px-3 text-xs font-semibold text-[#374151] dark:text-[#D1D5DB] sm:min-h-0"
                        >
                          {bi('Cancel', 'បោះបង់', lang)}
                        </button>
                        <button
                          type="button"
                          onClick={() => onConfirmReversePayment(payment.id, reverseReasonInput.trim())}
                          disabled={!reverseReasonInput.trim()}
                          className="km-label h-8 min-h-[44px] rounded-[5px] bg-[#DC2626] px-3 text-xs font-semibold text-white hover:bg-[#b91c1c] disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-0"
                        >
                          {bi('Confirm Reversal', 'បញ្ជាក់ការត្រឡប់', lang)}
                        </button>
                      </div>
                      {reverseError && (
                        <p role="alert" aria-live="assertive" className="km-label mt-1.5 text-xs font-medium text-[var(--status-danger-fg)]">
                          {reverseError}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </>
  );
};
