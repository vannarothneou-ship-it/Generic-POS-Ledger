import React, { useState } from 'react';
import { Check, Copy, Printer, X } from 'lucide-react';
import { CurrencyDisplay, SESSION_CONFIGS, Ticket } from '../types/lottery';
import {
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
        const posts = l.posts.map((p) => (p === 'HO' ? 'HO' : p)).join('');
        return `${l.normalizedCode.padEnd(8)} x${l.expandedNumbers.length} [${posts}] @ ${l.unitBetKHR.toLocaleString()} = ${l.lineGrossKHR.toLocaleString()} KHR`;
      })
      .join('\n');

    return [
      `================================`,
      `${hostName}`,
      `INVOICE #${ticket.id} (v${ticket.version})${ticket.status === 'VOIDED' ? ' [VOIDED]' : ''}`,
      `Date: ${ticket.date} | ${sessionCfg.drawTimeLabel} (${sessionCfg.kmName})`,
      `Buyer: ${ticket.buyerName}`,
      `Multipliers: 2D ${ticket.multiplier2D}x | 3D ${ticket.multiplier3D}x`,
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
      // Fallback copy via temporary textarea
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
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 overflow-y-auto"
    >
      <div className="w-full max-w-lg rounded-xl border border-slate-300 bg-white shadow-xl">
        {/* Modal Top Controls */}
        <div className="no-print flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
          <h2 id="invoice-modal-title" className="text-base font-bold text-slate-900">
            Invoice / Thermal Receipt · វិក្កយបត្រ
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close invoice modal"
            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 hover:text-slate-900"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Printable Thermal Receipt Body */}
        <div id="printable-invoice" className="p-6 text-slate-900">
          <div className="border-b-2 border-dashed border-slate-300 pb-4 text-center">
            <div className="text-lg font-bold tracking-tight">{hostName}</div>
            <div className="mt-1 text-xs font-medium text-slate-600">
              {sessionCfg.enName} · {sessionCfg.kmName}
            </div>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-y-1.5 text-sm">
            <div className="text-slate-600">Invoice #</div>
            <div className="text-right font-mono font-bold tabular-nums">
              #{ticket.id} · v{ticket.version}
              {ticket.status === 'VOIDED' ? ' (VOIDED)' : ''}
            </div>

            <div className="text-slate-600">Date / Time</div>
            <div className="text-right font-mono tabular-nums">
              {formatDateFriendly(ticket.date)} · {formatTimeShort(ticket.createdAt)}
            </div>

            <div className="text-slate-600">Buyer / អតិថិជន</div>
            <div className="text-right font-semibold">{ticket.buyerName}</div>

            <div className="text-slate-600">Rates (2D / 3D)</div>
            <div className="text-right font-mono tabular-nums">
              {ticket.multiplier2D}x / {ticket.multiplier3D}x
            </div>
          </div>

          {ticket.rolloverFromTicketId && (
            <div className="mt-2 rounded-md border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700">
              Rollover from Afternoon Ticket #{ticket.rolloverFromTicketId}
            </div>
          )}

          {/* Itemized Lines */}
          <div className="mt-4 border-y-2 border-dashed border-slate-300 py-3">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-left text-xs font-semibold text-slate-600">
                  <th className="pb-2">Number</th>
                  <th className="pb-2">Posts</th>
                  <th className="pb-2 text-right">Bet</th>
                  <th className="pb-2 text-right">Subtotal</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {ticket.lines.map((line) => (
                  <tr key={line.id}>
                    <td className="py-2 pr-2 align-top">
                      <div className="font-mono font-bold text-slate-900 tabular-nums">
                        {line.normalizedCode}
                      </div>
                      <div className="text-xs text-slate-500 tabular-nums">
                        {line.betType} · {line.expandedNumbers.length} combo
                        {line.expandedNumbers.length > 1 ? 's' : ''}
                      </div>
                    </td>
                    <td className="py-2 pr-2 align-top font-semibold text-slate-700">
                      {line.posts.map(formatPostBadge).join(', ')}
                    </td>
                    <td className="py-2 text-right align-top font-mono tabular-nums">
                      {formatKHR(line.unitBetKHR)}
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
            <div className="flex justify-between text-slate-600">
              <span>Total Entries · ចំនួនលេខសរុប</span>
              <span className="font-mono font-semibold tabular-nums">
                {ticket.totalExpandedEntries}
              </span>
            </div>
            <div className="flex justify-between text-slate-600">
              <span>Gross Total · សរុបដើម</span>
              <span className="font-mono font-semibold tabular-nums">
                {formatKHR(ticket.grossTotalKHR)}
              </span>
            </div>
            {ticket.discountPercent > 0 && (
              <div className="flex justify-between text-slate-600">
                <span>Discount · កាត់ទឹក ({ticket.discountPercent}%)</span>
                <span className="font-mono font-semibold tabular-nums">
                  -{formatKHR(ticket.discountAmountKHR)}
                </span>
              </div>
            )}
            <div className="flex items-baseline justify-between border-t border-slate-200 pt-2.5 text-base font-bold text-slate-900">
              <span>Net Payable · សរុបត្រូវបង់</span>
              <span className="font-mono text-lg tabular-nums">
                {formatMoney(ticket.netTotalKHR, exchangeRate, currencyDisplay)}
              </span>
            </div>
            {currencyDisplay !== 'BOTH' && (
              <div className="text-right font-mono text-xs text-slate-500 tabular-nums">
                ≈ {formatUSD(ticket.netTotalKHR, exchangeRate)} · {formatKHR(ticket.netTotalKHR)}
              </div>
            )}
          </div>

          <div className="mt-4 flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm font-bold">
            <span>Payment Status</span>
            <span
              className={
                ticket.status === 'VOIDED'
                  ? 'text-red-700'
                  : ticket.paymentMode === 'CASH'
                  ? 'text-emerald-700'
                  : 'text-amber-700'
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
        <div className="no-print flex flex-wrap items-center justify-end gap-3 border-t border-slate-200 bg-slate-50 px-5 py-3.5 rounded-b-xl">
          <button
            type="button"
            onClick={handleCopyText}
            className="min-h-[44px] inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-100"
          >
            {copied ? (
              <>
                <Check className="h-4 w-4 text-emerald-600" />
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
            className="min-h-[44px] inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800"
          >
            <Printer className="h-4 w-4" />
            <span>Print Invoice</span>
          </button>
        </div>
      </div>
    </div>
  );
};
