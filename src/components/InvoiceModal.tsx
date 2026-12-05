import React, { useMemo, useState } from 'react';
import { Check, Copy, Printer, X } from 'lucide-react';
import { CurrencyDisplay, SESSION_CONFIGS, Ticket } from '../types/lottery';
import {
  formatDateFriendly,
  formatKHR,
  formatTimeShort,
  formatUSD,
} from '../utils/formatters';
import {
  buildGroupedPlainTextReceipt,
  formatReceiptUnitBet,
  groupTicketLinesForReceipt,
} from '../utils/invoiceFormatter';

interface InvoiceModalProps {
  ticket: Ticket | null;
  hostName: string;
  exchangeRate: number;
  currencyDisplay: CurrencyDisplay;
  onClose: () => void;
}

export const InvoiceModal: React.FC<InvoiceModalProps> = ({
  ticket,
  hostName,
  exchangeRate,
  currencyDisplay,
  onClose,
}) => {
  const [copied, setCopied] = useState(false);

  const sessionCfg = useMemo(
    () => (ticket ? SESSION_CONFIGS[ticket.session] : null),
    [ticket]
  );

  const lineGroups = useMemo(
    () => (ticket ? groupTicketLinesForReceipt(ticket.lines) : []),
    [ticket]
  );

  if (!ticket || !sessionCfg) return null;

  const handleCopyText = async () => {
    const receiptText = buildGroupedPlainTextReceipt(ticket, hostName, exchangeRate);
    try {
      await navigator.clipboard.writeText(receiptText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = receiptText;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    }
  };

  const handlePrint = () => {
    window.print();
  };

  const formattedCustomer = ticket.buyerName.split('·')[0]?.trim() || ticket.buyerName;

  const grandTotalText =
    currencyDisplay === 'USD'
      ? formatUSD(ticket.netTotalKHR, exchangeRate)
      : currencyDisplay === 'KHR'
      ? formatKHR(ticket.netTotalKHR)
      : `${formatKHR(ticket.netTotalKHR)} · ${formatUSD(ticket.netTotalKHR, exchangeRate)}`;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="invoice-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 overflow-y-auto"
    >
      <div className="w-full max-w-md rounded-[18px] border border-[#dce1e8] dark:border-[#2A303C] bg-white dark:bg-[#181e29]">
        {/* Modal Top Bar */}
        <div className="no-print flex items-center justify-between border-b border-[#edf0f5] dark:border-[#2A303C] px-5 py-3.5">
          <h2
            id="invoice-modal-title"
            className="apple-display text-base font-semibold text-[#111827] dark:text-[#f8fafc]"
          >
            Receipt · វិក្កយបត្រ
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close invoice modal"
            className="apple-btn-press min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-full bg-[#f4f6f9] dark:bg-[#1f2634] text-[#111827] dark:text-[#f8fafc] hover:bg-[#e5e7eb] dark:hover:bg-[#374151]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Minimal Thermal Receipt Body */}
        <div id="printable-invoice" className="p-6 text-[#111827] dark:text-[#f8fafc]">
          {/* Compact Header */}
          <div className="pb-4 border-b border-[#dce1e8] dark:border-[#2A303C]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="apple-display font-mono-digits text-lg sm:text-xl font-bold tracking-tight text-[#111827] dark:text-white">
                Invoice #{ticket.id} · {sessionCfg.drawTimeLabel}
              </div>
              <div className="flex items-center gap-1.5">
                {ticket.version > 1 && (
                  <span className="rounded-[6px] border border-amber-400/60 bg-amber-500/15 px-2 py-0.5 font-mono-digits text-xs font-bold text-amber-700 dark:text-amber-300">
                    v{ticket.version}
                  </span>
                )}
                {ticket.status === 'VOIDED' && (
                  <span className="rounded-[6px] border border-red-400/60 bg-red-500/15 px-2 py-0.5 font-mono-digits text-xs font-bold text-red-700 dark:text-red-300">
                    VOIDED
                  </span>
                )}
              </div>
            </div>
            <p className="mt-1 text-sm text-[#6b7280] dark:text-[#94a3b8] km-label">
              {formattedCustomer} · {formatDateFriendly(ticket.date)}, {formatTimeShort(ticket.createdAt)}
            </p>
            {ticket.rolloverFromTicketId && (
              <p className="mt-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-300">
                Rollover from #{ticket.rolloverFromTicketId}
              </p>
            )}
          </div>

          {/* Post-Grouped Scannable Item List */}
          <div className="divide-y divide-[#edf0f5] dark:divide-[#2A303C] py-2">
            {lineGroups.map((group) => (
              <div key={group.key} className="py-2.5 first:pt-1.5 last:pb-1.5">
                <div className="mb-1 flex items-center justify-between">
                  <span className="km-label inline-flex items-center rounded-[6px] bg-[#f4f6f9] dark:bg-[#1f2634] border border-[#dce1e8] dark:border-[#374151] px-2 py-0.5 text-[11px] font-bold tracking-wider uppercase text-[#374151] dark:text-[#cbd5e1]">
                    {group.headerLabel}
                  </span>
                </div>

                <div className="divide-y divide-[#f4f6f9] dark:divide-[#232936]">
                  {group.lines.map((line) => (
                    <div
                      key={line.id}
                      className="flex items-baseline justify-between gap-4 py-2"
                    >
                      <div className="flex items-baseline gap-1.5 tracking-tight">
                        <span className="font-code-condensed text-xl sm:text-[1.375rem] font-extrabold text-[#111827] dark:text-white">
                          {line.normalizedCode}
                        </span>
                        {line.expandedNumbers.length > 1 && (
                          <span className="font-code-condensed text-base font-bold text-[#6b7280] dark:text-[#94a3b8]">
                            ({line.expandedNumbers.length})
                          </span>
                        )}
                        <span className="font-mono-digits text-sm sm:text-base font-medium text-[#4b5563] dark:text-[#cbd5e1]">
                          × {formatReceiptUnitBet(line)}
                        </span>
                      </div>

                      <span className="text-right font-mono-digits text-lg sm:text-xl font-bold text-[#111827] dark:text-white whitespace-nowrap">
                        {formatKHR(line.lineGrossKHR)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>

          {/* Streamlined Total Footer (TOTAL + Status Badge Left, Grand Total Flush Right) */}
          <div className="mt-2 border-t border-[#dce1e8] dark:border-[#2A303C] pt-4 space-y-2.5">
            {ticket.discountPercent > 0 && (
              <div className="space-y-1 text-sm text-[#6b7280] dark:text-[#94a3b8] font-mono-digits">
                <div className="flex justify-between">
                  <span>Gross · សរុបដើម</span>
                  <span>{formatKHR(ticket.grossTotalKHR)}</span>
                </div>
                <div className="flex justify-between text-emerald-700 dark:text-emerald-400">
                  <span>Discount · កាត់ទឹក ({ticket.discountPercent}%)</span>
                  <span>-{formatKHR(ticket.discountAmountKHR)}</span>
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex items-center gap-2">
                <span className="text-xs font-bold uppercase tracking-wider text-[#6b7280] dark:text-[#94a3b8]">
                  Total
                </span>
                <span
                  className={`rounded-full border px-2.5 py-1 font-mono-digits text-[11px] font-bold tracking-wide whitespace-nowrap ${
                    ticket.status === 'VOIDED'
                      ? 'border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/60 text-red-700 dark:text-red-300'
                      : ticket.paymentMode === 'CASH'
                      ? 'border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300'
                      : 'border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                  }`}
                >
                  {ticket.status === 'VOIDED'
                    ? 'VOIDED'
                    : ticket.paymentMode === 'CASH'
                    ? 'PAID · CASH'
                    : 'CREDIT · ជំពាក់'}
                </span>
              </div>

              <div className="ml-auto text-right font-mono-digits text-2xl sm:text-[1.625rem] font-bold text-[#111827] dark:text-white leading-tight whitespace-nowrap">
                {grandTotalText}
              </div>
            </div>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="no-print flex flex-wrap items-center justify-end gap-3 border-t border-[#edf0f5] dark:border-[#2A303C] bg-[#f4f6f9] dark:bg-[#1f2634] px-5 py-3.5 rounded-b-[18px]">
          <button
            type="button"
            onClick={handleCopyText}
            className="apple-btn-secondary-pill min-h-[44px] inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold whitespace-nowrap"
          >
            {copied ? (
              <>
                <Check className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                <span>Copied Receipt</span>
              </>
            ) : (
              <>
                <Copy className="h-4 w-4" />
                <span>Copy Text Receipt</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={handlePrint}
            className="apple-btn-primary min-h-[44px] inline-flex items-center gap-2 px-5 py-2 text-sm font-semibold whitespace-nowrap"
          >
            <Printer className="h-4 w-4" />
            <span>Print Invoice</span>
          </button>
        </div>
      </div>
    </div>
  );
};
