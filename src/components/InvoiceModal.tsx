import React, { useState } from 'react';
import { Check, Copy, Printer, X } from 'lucide-react';
import { CurrencyDisplay, SESSION_CONFIGS, Ticket } from '../types/lottery';
import {
  formatBetTypeLabel,
  formatDateFriendly,
  formatKHR,
  formatMoney,
  formatPostBadge,
  formatTimeShort,
  formatUSD,
} from '../utils/formatters';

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

  if (!ticket) return null;

  const sessionCfg = SESSION_CONFIGS[ticket.session];

  const buildPlainTextReceipt = (): string => {
    const linesText = ticket.lines
      .map((l) => {
        const posts = l.posts.map((p) => p).join('');
        const unitDisplay =
          l.currency === 'USD'
            ? `${l.originalAmount}$`
            : `${l.unitBetKHR.toLocaleString()} KHR`;
        return `${l.normalizedCode.padEnd(8)} x${l.expandedNumbers.length} [${posts}] @ ${unitDisplay} = ${l.lineGrossKHR.toLocaleString()} KHR`;
      })
      .join('\n');

    return [
      `================================`,
      `${hostName}`,
      `INVOICE #${ticket.id} (v${ticket.version})${ticket.status === 'VOIDED' ? ' [VOIDED]' : ''}`,
      `Date: ${ticket.date} | ${sessionCfg.drawTimeLabel} (${sessionCfg.kmName})`,
      `Buyer: ${ticket.buyerName}`,
      `Multipliers: 2 លេខ ${ticket.multiplier2D}x | 3 លេខ ${ticket.multiplier3D}x`,
      `--------------------------------`,
      linesText,
      `--------------------------------`,
      `Entries: ${ticket.totalExpandedEntries}`,
      `Gross:   ${ticket.grossTotalKHR.toLocaleString()} KHR`,
      ticket.discountPercent > 0
        ? `Disc (${ticket.discountPercent}%): -${ticket.discountAmountKHR.toLocaleString()} KHR`
        : null,
      `NET DUE: ${ticket.netTotalKHR.toLocaleString()} KHR (${formatUSD(ticket.netTotalKHR, exchangeRate)})`,
      `Status:  ${ticket.status === 'VOIDED' ? 'VOIDED' : ticket.paymentMode === 'CASH' ? 'PAID (CASH)' : 'CREDIT / ជំពាក់'}`,
      `================================`,
    ]
      .filter(Boolean)
      .join('\n');
  };

  const handleCopyText = async () => {
    try {
      await navigator.clipboard.writeText(buildPlainTextReceipt());
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = buildPlainTextReceipt();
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

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="invoice-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4 overflow-y-auto"
    >
      <div className="w-full max-w-lg rounded-[18px] border border-[#e0e0e0] dark:border-[#3a3a3d] bg-white dark:bg-[#272729]">
        {/* Modal Top Controls */}
        <div className="no-print flex items-center justify-between border-b border-[#f0f0f0] dark:border-[#3a3a3d] px-5 py-3.5">
          <h2 id="invoice-modal-title" className="apple-display text-base font-semibold text-[#1d1d1f] dark:text-white">
            Invoice / Thermal Receipt · វិក្កយបត្រ
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close invoice modal"
            className="apple-btn-press min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-full bg-[#f5f5f7] dark:bg-[#2a2a2c] text-[#1d1d1f] dark:text-white hover:bg-[#e8e8ed] dark:hover:bg-[#3a3a3d]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Printable Thermal Receipt Body */}
        <div id="printable-invoice" className="p-6 text-[#1d1d1f] dark:text-white">
          <div className="border-b-2 border-dashed border-[#d2d2d7] dark:border-[#3a3a3d] pb-4 text-center">
            <div className="apple-display text-lg font-semibold tracking-tight">{hostName}</div>
            <div className="mt-1 text-xs font-medium text-[#7a7a7a] dark:text-[#cccccc]">
              {sessionCfg.enName} · {sessionCfg.kmName}
            </div>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-y-1.5 text-sm">
            <div className="text-[#7a7a7a] dark:text-[#cccccc]">Invoice #</div>
            <div className="text-right font-mono font-semibold tabular-nums">
              #{ticket.id} · v{ticket.version}
              {ticket.status === 'VOIDED' ? ' (VOIDED)' : ''}
            </div>

            <div className="text-[#7a7a7a] dark:text-[#cccccc]">Date / Time</div>
            <div className="text-right font-mono tabular-nums">
              {formatDateFriendly(ticket.date)} · {formatTimeShort(ticket.createdAt)}
            </div>

            <div className="text-[#7a7a7a] dark:text-[#cccccc]">Buyer / អតិថិជន</div>
            <div className="text-right font-semibold">{ticket.buyerName}</div>

            <div className="text-[#7a7a7a] dark:text-[#cccccc]">Rates (2 លេខ / 3 លេខ)</div>
            <div className="text-right font-mono tabular-nums">
              {ticket.multiplier2D}x / {ticket.multiplier3D}x
            </div>
          </div>

          {ticket.rolloverFromTicketId && (
            <div className="mt-2 rounded-[8px] border border-[#e0e0e0] dark:border-[#3a3a3d] bg-[#f5f5f7] dark:bg-[#2a2a2c] px-3 py-1.5 text-xs font-medium text-[#333333] dark:text-[#cccccc]">
              Rollover from Afternoon Ticket #{ticket.rolloverFromTicketId}
            </div>
          )}

          {/* Itemized Lines */}
          <div className="mt-4 border-y-2 border-dashed border-[#d2d2d7] dark:border-[#3a3a3d] py-3">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-[#e0e0e0] dark:border-[#3a3a3d] text-left text-xs font-semibold text-[#7a7a7a] dark:text-[#cccccc]">
                  <th className="pb-2">Number</th>
                  <th className="pb-2">Posts</th>
                  <th className="pb-2 text-right">Bet</th>
                  <th className="pb-2 text-right">Subtotal</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#f0f0f0] dark:divide-[#3a3a3d]">
                {ticket.lines.map((line) => (
                  <tr key={line.id}>
                    <td className="py-2 pr-2 align-top">
                      <div className="font-mono font-semibold text-[#1d1d1f] dark:text-white tabular-nums">
                        {line.normalizedCode}
                      </div>
                      <div className="text-xs text-[#7a7a7a] dark:text-[#cccccc] tabular-nums">
                        {formatBetTypeLabel(line.betType)} · {line.expandedNumbers.length} combo
                        {line.expandedNumbers.length > 1 ? 's' : ''}
                      </div>
                    </td>
                    <td className="py-2 pr-2 align-top font-semibold text-[#333333] dark:text-[#cccccc]">
                      {line.posts.map(formatPostBadge).join(', ')}
                    </td>
                    <td className="py-2 text-right align-top font-mono tabular-nums">
                      {line.currency === 'USD'
                        ? `${line.originalAmount}$`
                        : formatKHR(line.unitBetKHR)}
                    </td>
                    <td className="py-2 text-right align-top font-mono font-semibold tabular-nums">
                      {formatKHR(line.lineGrossKHR)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Totals */}
          <div className="mt-4 space-y-1.5 text-sm">
            <div className="flex justify-between text-[#7a7a7a] dark:text-[#cccccc]">
              <span>Total Entries · ចំនួនលេខសរុប</span>
              <span className="font-mono font-semibold tabular-nums">
                {ticket.totalExpandedEntries}
              </span>
            </div>
            <div className="flex justify-between text-[#7a7a7a] dark:text-[#cccccc]">
              <span>Gross Total · សរុបដើម</span>
              <span className="font-mono font-semibold tabular-nums">
                {formatKHR(ticket.grossTotalKHR)}
              </span>
            </div>
            {ticket.discountPercent > 0 && (
              <div className="flex justify-between text-[#7a7a7a] dark:text-[#cccccc]">
                <span>Discount · កាត់ទឹក ({ticket.discountPercent}%)</span>
                <span className="font-mono font-semibold tabular-nums">
                  -{formatKHR(ticket.discountAmountKHR)}
                </span>
              </div>
            )}
            <div className="flex items-baseline justify-between border-t border-[#e0e0e0] dark:border-[#3a3a3d] pt-2.5 text-base font-semibold text-[#1d1d1f] dark:text-white">
              <span>Net Payable · សរុបត្រូវបង់</span>
              <span className="font-mono text-lg tabular-nums">
                {formatMoney(ticket.netTotalKHR, exchangeRate, currencyDisplay)}
              </span>
            </div>
            {currencyDisplay !== 'BOTH' && (
              <div className="text-right font-mono text-xs text-[#7a7a7a] dark:text-[#cccccc] tabular-nums">
                ≈ {formatUSD(ticket.netTotalKHR, exchangeRate)} · {formatKHR(ticket.netTotalKHR)}
              </div>
            )}
          </div>

          <div className="mt-4 flex items-center justify-between rounded-[11px] border border-[#e0e0e0] dark:border-[#3a3a3d] bg-[#f5f5f7] dark:bg-[#2a2a2c] px-3.5 py-2.5 text-sm font-semibold">
            <span>Payment Status</span>
            <span
              className={
                ticket.status === 'VOIDED'
                  ? 'text-red-700 dark:text-red-400'
                  : ticket.paymentMode === 'CASH'
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : 'text-amber-700 dark:text-amber-400'
              }
            >
              {ticket.status === 'VOIDED'
                ? 'VOIDED · មោឃៈ'
                : ticket.paymentMode === 'CASH'
                ? 'PAID (CASH) · បានបង់ប្រាក់'
                : 'CREDIT · ជំពាក់'}
            </span>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="no-print flex flex-wrap items-center justify-end gap-3 border-t border-[#f0f0f0] dark:border-[#3a3a3d] bg-[#f5f5f7] dark:bg-[#2a2a2c] px-5 py-3.5 rounded-b-[18px]">
          <button
            type="button"
            onClick={handleCopyText}
            className="apple-btn-secondary-pill min-h-[44px] inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold"
          >
            {copied ? (
              <>
                <Check className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                <span>Copied for Telegram/Messenger</span>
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
            className="apple-btn-primary min-h-[44px] inline-flex items-center gap-2 px-5 py-2 text-sm font-semibold"
          >
            <Printer className="h-4 w-4" />
            <span>Print Invoice</span>
          </button>
        </div>
      </div>
    </div>
  );
};
