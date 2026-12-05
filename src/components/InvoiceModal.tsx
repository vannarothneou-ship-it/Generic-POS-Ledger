import React, { useMemo, useState } from 'react';
import { Check, Copy, Printer, X } from 'lucide-react';
import { BatchOrder, CurrencyDisplay, SESSION_CONFIGS } from '../types/pos';
import {
  formatDateFriendly,
  formatKHR,
  formatTimeShort,
  formatUSD,
} from '../utils/formatters';
import {
  buildGroupedPlainTextReceipt,
  formatReceiptUnitRate,
  groupOrderLinesForReceipt,
} from '../utils/invoiceFormatter';

interface InvoiceModalProps {
  order: BatchOrder | null;
  hostName: string;
  exchangeRate: number;
  currencyDisplay: CurrencyDisplay;
  onClose: () => void;
}

export const InvoiceModal: React.FC<InvoiceModalProps> = ({
  order,
  hostName,
  exchangeRate,
  currencyDisplay,
  onClose,
}) => {
  const [copied, setCopied] = useState(false);

  const sessionCfg = useMemo(
    () => (order ? SESSION_CONFIGS[order.session] : null),
    [order]
  );

  const lineGroups = useMemo(
    () => (order ? groupOrderLinesForReceipt(order.lines) : []),
    [order]
  );

  if (!order || !sessionCfg) return null;

  const handleCopyText = async () => {
    const receiptText = buildGroupedPlainTextReceipt(order, hostName, exchangeRate);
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

  const formattedCustomer = order.buyerName.split('·')[0]?.trim() || order.buyerName;

  const grandTotalText =
    currencyDisplay === 'USD'
      ? formatUSD(order.netTotalKHR, exchangeRate)
      : currencyDisplay === 'KHR'
      ? formatKHR(order.netTotalKHR)
      : `${formatKHR(order.netTotalKHR)} · ${formatUSD(order.netTotalKHR, exchangeRate)}`;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="invoice-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 overflow-y-auto"
    >
      <div className="w-full max-w-md rounded-[6px] border border-[#dce1e8] dark:border-[#222730] bg-white dark:bg-[#12151A]">
        {/* Modal Top Bar */}
        <div className="no-print flex items-center justify-between border-b border-[#edf0f5] dark:border-[#222730] px-5 py-3">
          <h2
            id="invoice-modal-title"
            className="apple-display text-sm font-semibold text-[#111827] dark:text-[#F3F4F6]"
          >
            Receipt · វិក្កយបត្រ
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close invoice modal"
            className="apple-btn-press h-8 w-8 inline-flex items-center justify-center rounded-[6px] border border-[#dce1e8] dark:border-[#2A303C] bg-[#f4f6f9] dark:bg-[#171B22] text-[#111827] dark:text-[#F3F4F6]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Minimal Thermal Receipt Body */}
        <div id="printable-invoice" className="p-5 text-[#111827] dark:text-[#F3F4F6]">
          <div className="pb-3.5 border-b border-[#dce1e8] dark:border-[#222730]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="apple-display font-mono-digits text-lg font-bold tracking-tight text-[#111827] dark:text-[#F3F4F6]">
                Invoice #{order.id} · {sessionCfg.windowTimeLabel}
              </div>
              <div className="flex items-center gap-1.5">
                {order.version > 1 && (
                  <span className="rounded-[5px] border border-[#D97706]/50 bg-[#D97706]/15 px-2 py-0.5 font-mono-digits text-xs font-bold text-[#D97706]">
                    v{order.version}
                  </span>
                )}
                {order.status === 'VOIDED' && (
                  <span className="rounded-[5px] border border-[#DC2626]/50 bg-[#DC2626]/15 px-2 py-0.5 font-mono-digits text-xs font-bold text-[#DC2626]">
                    VOIDED
                  </span>
                )}
              </div>
            </div>
            <p className="mt-1 text-xs text-[#6b7280] dark:text-[#7D8590] km-label">
              {formattedCustomer} · {formatDateFriendly(order.date)}, {formatTimeShort(order.createdAt)}
            </p>
            {order.rolloverFromOrderId && (
              <p className="mt-1 text-xs font-medium text-[#1F8F7A] dark:text-[#34D399]">
                Rollover from #{order.rolloverFromOrderId}
              </p>
            )}
          </div>

          {/* Post-Grouped Scannable Item List */}
          <div className="divide-y divide-[#edf0f5] dark:divide-[#222730] py-2">
            {lineGroups.map((group) => (
              <div key={group.key} className="py-2 first:pt-1 last:pb-1">
                <div className="mb-1 flex items-center justify-between">
                  <span className="km-label inline-flex items-center rounded-[5px] bg-[#f4f6f9] dark:bg-[#171B22] border border-[#dce1e8] dark:border-[#2A303C] px-2 py-0.5 text-[11px] font-bold tracking-wider uppercase text-[#374151] dark:text-[#D1D5DB]">
                    {group.headerLabel}
                  </span>
                </div>

                <div className="divide-y divide-[#f4f6f9] dark:divide-[#222730]">
                  {group.lines.map((line) => (
                    <div
                      key={line.id}
                      className="flex items-baseline justify-between gap-4 py-1.5"
                    >
                      <div className="flex items-baseline gap-1.5 tracking-tight">
                        <span className="font-code-condensed text-xl font-extrabold text-[#111827] dark:text-[#F3F4F6]">
                          {line.normalizedCode}
                        </span>
                        {line.expandedNumbers.length > 1 && (
                          <span className="font-code-condensed text-sm font-bold text-[#6b7280] dark:text-[#7D8590]">
                            ({line.expandedNumbers.length})
                          </span>
                        )}
                        <span className="font-mono-digits text-sm font-medium text-[#4b5563] dark:text-[#D1D5DB]">
                          × {formatReceiptUnitRate(line)}
                        </span>
                      </div>

                      <span className="text-right font-mono-digits text-base font-bold text-[#111827] dark:text-[#F3F4F6] whitespace-nowrap">
                        {formatKHR(line.lineGrossKHR)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>

          {/* Total Footer */}
          <div className="mt-2 border-t border-[#dce1e8] dark:border-[#222730] pt-3.5 space-y-2">
            {order.discountPercent > 0 && (
              <div className="space-y-1 text-xs text-[#6b7280] dark:text-[#7D8590] font-mono-digits">
                <div className="flex justify-between">
                  <span>Gross · សរុបដើម</span>
                  <span>{formatKHR(order.grossTotalKHR)}</span>
                </div>
                <div className="flex justify-between text-[#1F8F7A] dark:text-[#34D399]">
                  <span>Discount · កាត់ទឹក ({order.discountPercent}%)</span>
                  <span>-{formatKHR(order.discountAmountKHR)}</span>
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex items-center gap-2">
                <span className="text-xs font-bold uppercase tracking-wider text-[#6b7280] dark:text-[#7D8590]">
                  Total
                </span>
                <span
                  className={`rounded-[5px] border px-2 py-0.5 font-mono-digits text-[11px] font-bold tracking-wide whitespace-nowrap ${
                    order.status === 'VOIDED'
                      ? 'border-[#DC2626]/50 bg-[#DC2626]/12 text-[#DC2626]'
                      : order.paymentMode === 'CASH'
                      ? 'border-[#1F8F7A]/45 bg-[#1F8F7A]/12 text-[#1F8F7A] dark:text-[#34D399]'
                      : 'border-[#D97706]/45 bg-[#D97706]/12 text-[#D97706] dark:text-[#F59E0B]'
                  }`}
                >
                  {order.status === 'VOIDED'
                    ? 'VOIDED'
                    : order.paymentMode === 'CASH'
                    ? 'PAID · CASH'
                    : 'CREDIT · ជំពាក់'}
                </span>
              </div>

              <div className="ml-auto text-right font-mono-digits text-2xl font-bold text-[#111827] dark:text-[#F3F4F6] leading-tight whitespace-nowrap">
                {grandTotalText}
              </div>
            </div>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="no-print flex flex-wrap items-center justify-end gap-2.5 border-t border-[#edf0f5] dark:border-[#222730] bg-[#fafbfc] dark:bg-[#14181F] px-5 py-3 rounded-b-[6px]">
          <button
            type="button"
            onClick={handleCopyText}
            className="apple-btn-secondary-pill h-9 inline-flex items-center gap-1.5 px-3.5 text-xs font-semibold whitespace-nowrap"
          >
            {copied ? (
              <>
                <Check className="h-3.5 w-3.5 text-[#1F8F7A] dark:text-[#34D399]" />
                <span>Copied Receipt</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" />
                <span>Copy Text Receipt</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={handlePrint}
            className="apple-btn-primary h-9 inline-flex items-center gap-1.5 px-4 text-xs font-semibold whitespace-nowrap"
          >
            <Printer className="h-3.5 w-3.5" />
            <span>Print Invoice</span>
          </button>
        </div>
      </div>
    </div>
  );
};
