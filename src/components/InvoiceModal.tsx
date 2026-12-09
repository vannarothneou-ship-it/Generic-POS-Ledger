import React, { useMemo, useState } from 'react';
import { Check, Copy, Printer, Share2, X } from 'lucide-react';
import { BatchOrder, CurrencyDisplay, LanguageMode, SESSION_CONFIGS } from '../types/pos';
import {
  bi,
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
import { AccessibleModal } from './AccessibleModal';

interface InvoiceModalProps {
  order: BatchOrder | null;
  hostName: string;
  exchangeRate: number;
  currencyDisplay: CurrencyDisplay;
  languageMode?: LanguageMode;
  restoreFocusSelector?: string;
  onClose: () => void;
}

export const InvoiceModal: React.FC<InvoiceModalProps> = ({
  order,
  hostName,
  exchangeRate,
  currencyDisplay,
  languageMode = 'BILINGUAL',
  restoreFocusSelector,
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

  const canWebShare =
    typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  const handleShareReceipt = async () => {
    const receiptText = buildGroupedPlainTextReceipt(order, hostName, exchangeRate);
    if (canWebShare) {
      try {
        await navigator.share({
          title: `Invoice #${order.id}`,
          text: receiptText,
        });
        return;
      } catch {
        // User cancelled or share unavailable; fall back to clipboard copy
      }
    }
    await handleCopyText();
  };

  const handlePrint = () => {
    window.print();
  };

  const formattedCustomer = order.buyerName.split('·')[0]?.trim() || order.buyerName;

  return (
    <AccessibleModal
      isOpen={Boolean(order)}
      onClose={onClose}
      labelledBy="invoice-modal-title"
      maxWidthClass="max-w-md"
      restoreFocusSelector={restoreFocusSelector}
    >
      {/* Clean Thermal Receipt Body */}
      <div id="printable-invoice" className="p-5 text-[var(--text-primary)]">
        <div className="pb-3.5 border-b border-[var(--border-hairline)]">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2
                  id="invoice-modal-title"
                  className="apple-display font-mono-digits text-base font-semibold tracking-tight text-[var(--text-primary)]"
                >
                  {bi('Invoice', 'វិក្កយបត្រ', languageMode)} #{order.id} · {sessionCfg.windowTimeLabel}
                </h2>
                {order.version > 1 && (
                  <span className="status-badge status-badge--warning font-mono-digits">
                    v{order.version}
                  </span>
                )}
                {order.status === 'VOIDED' && (
                  <span className="status-badge status-badge--danger font-mono-digits">
                    {bi('VOIDED', 'បានលុប', languageMode)}
                  </span>
                )}
              </div>
              <p className="mt-1 text-xs text-[var(--text-muted)] km-label">
                {formattedCustomer} · {formatDateFriendly(order.date, languageMode)},{' '}
                {formatTimeShort(order.createdAt, languageMode)}
              </p>
              {order.rolloverFromOrderId && (
                <p className="mt-1 km-label text-xs font-medium text-[var(--status-success-fg)]">
                  {bi('Rollover from', 'បង្វិលពីវិក្កយបត្រ', languageMode)} #{order.rolloverFromOrderId}
                </p>
              )}
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label={bi('Close invoice modal', 'បិទវិក្កយបត្រ', languageMode)}
              className="no-print apple-btn-press min-h-[44px] min-w-[44px] shrink-0 inline-flex items-center justify-center rounded-md border border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-primary)]"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Post & Lo Grouped Scannable Line List (1 divider per group) */}
        <div className="divide-y divide-[var(--border-hairline)] py-2">
          {lineGroups.map((group) => (
            <div key={group.key} className="py-2.5 first:pt-1 last:pb-1">
              <div className="mb-1.5 flex items-center justify-between">
                <span className="km-label font-mono-digits text-sm sm:text-[15px] font-bold tracking-wide text-[var(--text-secondary)] dark:text-[#C9A86A]">
                  {group.headerLabel}
                </span>
              </div>

              <div className="space-y-0.5">
                {group.lines.map((line) => (
                  <div
                    key={line.id}
                    className="flex items-baseline justify-between gap-4 py-1"
                  >
                    <div className="font-mono-digits text-[16px] leading-snug font-medium text-[var(--text-primary)]">
                      <span>{line.normalizedCode}</span>
                      {line.expandedNumbers.length > 1 && (
                        <span className="text-[var(--text-muted)]">
                          ({line.expandedNumbers.length})
                        </span>
                      )}
                      <span className="mx-1.5 text-[var(--text-muted)]">-</span>
                      <span className="font-normal text-[var(--text-secondary)]">
                        {formatReceiptUnitRate(line)}
                      </span>
                    </div>

                    <span className="text-right font-mono-digits text-[16px] font-medium text-[var(--text-primary)] whitespace-nowrap">
                      {formatKHR(line.lineGrossKHR)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>

        {/* Total Footer */}
        <div className="mt-2 border-t border-[var(--border-hairline)] pt-3.5 space-y-2">
          {order.discountPercent > 0 && (
            <div className="space-y-1 text-xs text-[var(--text-muted)] font-mono-digits">
              <div className="flex justify-between">
                <span className="km-label">{bi('Gross', 'សរុបដើម', languageMode)}</span>
                <span className="font-medium text-[var(--text-primary)]">
                  {formatKHR(order.grossTotalKHR)}
                </span>
              </div>
              <div className="flex justify-between text-[var(--status-success-fg)]">
                <span className="km-label">
                  {bi('Discount', 'កាត់ទឹក', languageMode)} ({order.discountPercent}%)
                </span>
                <span className="font-medium">-{formatKHR(order.discountAmountKHR)}</span>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex items-center gap-2">
              <span className="km-label text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                {bi('Total', 'សរុប', languageMode)}
              </span>
              <span
                className={`status-badge font-mono-digits ${
                  order.status === 'VOIDED'
                    ? 'status-badge--danger'
                    : order.paymentMode === 'CASH'
                    ? 'status-badge--success'
                    : 'status-badge--warning'
                }`}
              >
                {order.status === 'VOIDED'
                  ? bi('VOIDED', 'បានលុប', languageMode)
                  : order.paymentMode === 'CASH'
                  ? bi('PAID · CASH', 'បង់រួច · សាច់ប្រាក់', languageMode)
                  : bi('CREDIT', 'ជំពាក់', languageMode)}
              </span>
            </div>

            <div className="ml-auto text-right font-mono-digits whitespace-nowrap">
              <div className="text-2xl font-semibold text-[var(--text-primary)] leading-tight">
                {currencyDisplay === 'USD'
                  ? formatUSD(order.netTotalKHR, exchangeRate)
                  : formatKHR(order.netTotalKHR)}
              </div>
              {currencyDisplay !== 'KHR' && (
                <div className="mt-0.5 text-xs sm:text-sm font-medium text-[var(--text-muted)]">
                  (
                  {currencyDisplay === 'USD'
                    ? formatKHR(order.netTotalKHR)
                    : formatUSD(order.netTotalKHR, exchangeRate)}
                  )
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Action Buttons */}
      <div className="no-print flex flex-wrap items-center justify-end gap-2.5 border-t border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-5 py-3 rounded-b-[6px]">
        {canWebShare && (
          <button
            type="button"
            onClick={handleShareReceipt}
            className="apple-btn-secondary-pill km-label min-h-[44px] inline-flex items-center gap-1.5 px-3.5 text-xs font-medium whitespace-nowrap"
          >
            <Share2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{bi('Share', 'ចែករំលែក', languageMode)}</span>
          </button>
        )}

        <button
          type="button"
          onClick={handleCopyText}
          className="apple-btn-secondary-pill km-label min-h-[44px] inline-flex items-center gap-1.5 px-3.5 text-xs font-medium whitespace-nowrap"
        >
          {copied ? (
            <>
              <Check className="h-3.5 w-3.5 text-[var(--status-success-fg)]" aria-hidden="true" />
              <span>{bi('Copied Receipt', 'បានចម្លងវិក្កយបត្រ', languageMode)}</span>
            </>
          ) : (
            <>
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{bi('Copy Text Receipt', 'ចម្លងអត្ថបទវិក្កយបត្រ', languageMode)}</span>
            </>
          )}
        </button>

        <button
          type="button"
          data-autofocus="true"
          onClick={handlePrint}
          className="apple-btn-primary km-label min-h-[44px] inline-flex items-center gap-1.5 px-4 text-xs font-semibold whitespace-nowrap"
        >
          <Printer className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{bi('Print Invoice', 'បោះពុម្ពវិក្កយបត្រ', languageMode)}</span>
        </button>
      </div>
    </AccessibleModal>
  );
};
