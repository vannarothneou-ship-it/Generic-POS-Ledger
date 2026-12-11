import React, { useMemo, useState } from 'react';
import { CheckCircle2, Printer, Trophy, X } from 'lucide-react';
import {
  AppSettings,
  BatchOrder,
  SESSION_CONFIGS,
  SessionId,
  WindowReferenceRecord,
} from '../../types/pos';
import { bi, formatKHR, formatTimeShort, formatUSD } from '../../utils/formatters';
import { formatReceiptUnitRate } from '../../utils/invoiceFormatter';
import { triggerPrint } from '../../utils/printEngine';
import { settleSession } from '../../utils/settlementEngine';
import { AccessibleModal } from '../AccessibleModal';
import { PrintPortal } from '../PrintPortal';

interface AllTicketsA4PrintModalProps {
  isOpen: boolean;
  onClose: () => void;
  selectedDate: string;
  selectedSession: SessionId;
  orders: BatchOrder[];
  windowResult?: WindowReferenceRecord;
  settings: AppSettings;
}

export const AllTicketsA4PrintModal: React.FC<AllTicketsA4PrintModalProps> = ({
  isOpen,
  onClose,
  selectedDate,
  selectedSession,
  orders,
  windowResult,
  settings,
}) => {
  const lang = settings.languageMode;
  const rate = settings.exchangeRateKHRPerUSD;
  const cfg = SESSION_CONFIGS[selectedSession];
  const [isPrinting, setIsPrinting] = useState(false);

  const activeOrders = useMemo(
    () => orders.filter((o) => o.status === 'ACTIVE'),
    [orders]
  );

  const hasDrawDigits = useMemo(() => {
    if (!windowResult) return false;
    const hasPosts = Object.values(windowResult.posts ?? {}).some(
      (p) => Boolean(p?.twoDigit?.trim()) || Boolean(p?.threeDigit?.trim())
    );
    if (hasPosts) return true;
    return Object.values(windowResult.regions ?? {}).some((col) =>
      Object.values(col?.tiers ?? {}).some((arr) =>
        (arr ?? []).some((v) => v && v.replace(/\D/g, '').length > 0)
      )
    );
  }, [windowResult]);

  const settlementSummary = useMemo(() => {
    if (!windowResult || !hasDrawDigits) return null;
    try {
      return settleSession(
        activeOrders,
        windowResult,
        settings.loRuleBySession ?? settings.loRuleConfig
      );
    } catch {
      return null;
    }
  }, [activeOrders, windowResult, hasDrawDigits, settings.loRuleBySession, settings.loRuleConfig]);

  // Index winning matches by orderId and by orderId:lineId for crisp per-line marking
  const winMaps = useMemo(() => {
    const byOrder = new Map<string, number>();
    const byLine = new Map<string, { payoutKHR: number; matchedNums: string[] }>();
    if (!settlementSummary) return { byOrder, byLine };
    for (const os of settlementSummary.settlements) {
      if (os.totalRebateKHR > 0) {
        byOrder.set(os.order.id, os.totalRebateKHR);
      }
      for (const m of os.matches) {
        const key = `${os.order.id}:${m.lineId}`;
        const prev = byLine.get(key) ?? { payoutKHR: 0, matchedNums: [] };
        prev.payoutKHR += m.settlementKHR;
        const label = m.allocationMode === 'LO' ? `${m.matchedNumber}(Lo)` : `${m.matchedNumber}@${m.post}`;
        if (!prev.matchedNums.includes(label)) prev.matchedNums.push(label);
        byLine.set(key, prev);
      }
    }
    return { byOrder, byLine };
  }, [settlementSummary]);

  const grandTotals = useMemo(() => {
    let grossKHR = 0;
    let discountKHR = 0;
    let netKHR = 0;
    let cashKHR = 0;
    let creditKHR = 0;
    let totalLines = 0;
    let totalEntries = 0;

    for (const o of activeOrders) {
      grossKHR += o.grossTotalKHR;
      discountKHR += o.discountAmountKHR;
      netKHR += o.netTotalKHR;
      if (o.paymentMode === 'CASH') cashKHR += o.netTotalKHR;
      else creditKHR += Math.max(0, o.netTotalKHR - o.paidAmountKHR);
      totalLines += o.lines.length;
      totalEntries += o.totalExpandedEntries;
    }

    const totalPayoutKHR = settlementSummary?.totalSettlementKHR ?? 0;
    const winningTicketCount = settlementSummary?.matchedOrders.length ?? 0;
    const netProfitKHR = netKHR - totalPayoutKHR;

    return {
      grossKHR,
      discountKHR,
      netKHR,
      cashKHR,
      creditKHR,
      totalLines,
      totalEntries,
      totalPayoutKHR,
      winningTicketCount,
      netProfitKHR,
    };
  }, [activeOrders, settlementSummary]);

  const handlePrintA4 = async () => {
    setIsPrinting(true);
    try {
      await triggerPrint('invoice', 'a4');
    } finally {
      setIsPrinting(false);
    }
  };

  const renderLedgerDocument = (forPrint: boolean) => (
    <div className={forPrint ? 'text-black bg-white p-1' : 'space-y-3'}>
      {/* Master Sheet Header */}
      <div className="border-b-2 border-slate-900 pb-2.5 mb-3 flex flex-wrap items-end justify-between gap-2">
        <div>
          <h3 className="km-label text-base font-extrabold text-slate-900 dark:text-white print:text-black">
            {bi('Master Ticket Ledger (A4 Hard Copy)', 'បញ្ជីសំបុត្រសរុបប្រចាំវគ្គ (A4 Hard Copy)', lang)}
          </h3>
          <div className="lottery-digits text-xs font-semibold text-slate-600 dark:text-slate-300 print:text-black">
            {settings.hostName} · {selectedDate} · {cfg.windowTimeLabel} ({cfg.sourceName})
          </div>
        </div>
        <div className="text-right lottery-digits text-xs text-slate-600 dark:text-slate-300 print:text-black">
          <div className="font-bold">
            {activeOrders.length} {bi('Tickets', 'សំបុត្រ', lang)} · {grandTotals.totalLines}{' '}
            {bi('Lines', 'ជួរ', lang)}
          </div>
          {hasDrawDigits && (
            <div className="km-label text-[11px] font-bold text-emerald-700 print:text-black">
              ✓ {bi('Winning numbers marked', 'បានគូសចំណាំលេខត្រូវរួច', lang)} ({grandTotals.winningTicketCount})
            </div>
          )}
        </div>
      </div>

      {/* Merged 2-Column Ticket Cards (break-inside: avoid so no ticket splits across pages) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 print:grid-cols-2 print:gap-2">
        {activeOrders.map((order, idx) => {
          const orderWinKHR = winMaps.byOrder.get(order.id) ?? 0;
          const isWinner = orderWinKHR > 0;
          const customer = order.buyerName.split('·')[0]?.trim() || order.buyerName;
          return (
            <article
              key={order.id}
              style={{ breakInside: 'avoid', pageBreakInside: 'avoid' }}
              className={`rounded-xl border p-2.5 text-xs ${
                isWinner
                  ? 'border-emerald-500 bg-emerald-50/40 dark:bg-emerald-950/20 print:border-black print:border-2 print:bg-white'
                  : 'border-slate-300 bg-white dark:border-slate-700 dark:bg-[var(--bg-surface)] print:border-slate-400'
              }`}
            >
              {/* Ticket Header */}
              <div className="flex items-center justify-between gap-1 border-b border-slate-200 dark:border-slate-700 pb-1.5 mb-1.5">
                <div className="min-w-0 flex items-center gap-1.5">
                  <span className="lottery-digits font-bold text-slate-500">#{idx + 1}</span>
                  <span className="lottery-digits font-extrabold text-slate-900 dark:text-white print:text-black truncate">
                    {order.id}
                  </span>
                  <span className="km-label font-semibold text-slate-700 dark:text-slate-200 print:text-black truncate">
                    · {customer}
                  </span>
                </div>
                <span className="lottery-digits shrink-0 text-[10px] font-bold text-slate-500 print:text-black">
                  {order.paymentMode === 'CASH'
                    ? bi('CASH', 'បង់រួច', lang)
                    : bi('CREDIT', 'ជំពាក់', lang)}{' '}
                  · {formatTimeShort(order.createdAt, lang)}
                </span>
              </div>

              {/* Ticket Lines */}
              <div className="space-y-1">
                {order.lines.map((line) => {
                  const winInfo = winMaps.byLine.get(`${order.id}:${line.id}`);
                  const postsTag =
                    line.allocationMode === 'LO'
                      ? `Lo(${line.skuTier === 'TIER_3' ? '3D' : '2D'})`
                      : line.posts.join(' ');
                  return (
                    <div
                      key={line.id}
                      className={`flex items-baseline justify-between gap-1.5 rounded px-1 py-0.5 ${
                        winInfo
                          ? 'bg-emerald-100/90 dark:bg-emerald-900/40 font-bold print:bg-slate-100 print:border print:border-black'
                          : ''
                      }`}
                    >
                      <div className="min-w-0 flex items-baseline gap-1.5 flex-wrap">
                        <span className="lottery-digits text-[10.5px] font-bold text-slate-500 print:text-black">
                          ({postsTag})
                        </span>
                        <span className="lottery-digits text-[13px] font-bold text-slate-900 dark:text-white print:text-black">
                          {line.normalizedCode} - {formatReceiptUnitRate(line)}
                        </span>
                        {winInfo && (
                          <span className="lottery-digits km-label inline-flex items-center gap-0.5 rounded bg-emerald-700 px-1.5 py-0.2 text-[10px] font-extrabold text-white print:bg-black print:text-white">
                            ✓ ត្រូវ {winInfo.matchedNums.join(', ')} (+{formatKHR(winInfo.payoutKHR)})
                          </span>
                        )}
                      </div>
                      <span className="lottery-digits shrink-0 font-bold text-slate-800 dark:text-slate-100 print:text-black">
                        {formatKHR(line.lineGrossKHR)}
                      </span>
                    </div>
                  );
                })}
              </div>

              {/* Ticket Footer */}
              <div className="mt-1.5 pt-1.5 border-t border-dashed border-slate-300 dark:border-slate-700 flex items-center justify-between gap-2">
                <div className="km-label text-[10.5px] text-slate-500 print:text-black">
                  {order.discountPercent > 0 && (
                    <span>
                      {bi('Disc', 'កាត់ទឹក', lang)} {order.discountPercent}%
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2 lottery-digits">
                  {isWinner && (
                    <span className="inline-flex items-center gap-0.5 font-extrabold text-emerald-700 print:text-black">
                      <Trophy className="h-3 w-3" aria-hidden="true" />
                      {bi('WIN', 'សង', lang)}: {formatKHR(orderWinKHR)}
                    </span>
                  )}
                  <span className="font-extrabold text-slate-900 dark:text-white print:text-black">
                    {bi('Net', 'សរុប', lang)}: {formatKHR(order.netTotalKHR)}
                  </span>
                </div>
              </div>
            </article>
          );
        })}
      </div>

      {/* Grand Total Hard-Copy Summary Box */}
      <div
        style={{ breakInside: 'avoid', pageBreakInside: 'avoid' }}
        className="mt-4 rounded-xl border-2 border-slate-900 bg-slate-50 dark:bg-[var(--bg-subtle)] p-3.5 print:bg-white"
      >
        <div className="flex items-center justify-between border-b border-slate-300 pb-2 mb-2">
          <span className="km-label text-sm font-extrabold text-slate-900 dark:text-white print:text-black">
            {bi('GRAND TOTAL SUMMARY', 'សរុបរួមប្រចាំវគ្គ (GRAND TOTAL)', lang)}
          </span>
          <span className="lottery-digits text-xs font-bold text-slate-600 print:text-black">
            {selectedDate} · {cfg.windowTimeLabel}
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
          <div>
            <div className="km-label text-[11px] text-slate-500 print:text-black">
              {bi('Gross Sales', 'លក់ដើមសរុប', lang)}
            </div>
            <div className="lottery-digits text-sm font-bold text-slate-900 dark:text-white print:text-black">
              {formatKHR(grandTotals.grossKHR)}
            </div>
          </div>
          <div>
            <div className="km-label text-[11px] text-slate-500 print:text-black">
              {bi('Commission', 'កាត់ទឹកសរុប', lang)}
            </div>
            <div className="lottery-digits text-sm font-bold text-slate-900 dark:text-white print:text-black">
              -{formatKHR(grandTotals.discountKHR)}
            </div>
          </div>
          <div>
            <div className="km-label text-[11px] text-slate-500 print:text-black">
              {bi('Net Grand Total', 'សរុបសុទ្ធត្រូវទទួល', lang)}
            </div>
            <div className="lottery-digits text-base font-extrabold text-[#0265DC] print:text-black">
              {formatKHR(grandTotals.netKHR)}
            </div>
            <div className="lottery-digits text-[11px] text-slate-500 print:text-black">
              {formatUSD(grandTotals.netKHR, rate)}
            </div>
          </div>
          <div>
            <div className="km-label text-[11px] text-slate-500 print:text-black">
              {hasDrawDigits
                ? bi('Total Win Payout / Profit', 'សរុបសងរង្វាន់ / ចំណេញ', lang)
                : bi('Cash / Credit Split', 'សាច់ប្រាក់ / ជំពាក់', lang)}
            </div>
            {hasDrawDigits ? (
              <>
                <div className="lottery-digits text-sm font-extrabold text-emerald-700 print:text-black">
                  {bi('Win', 'សង', lang)}: {formatKHR(grandTotals.totalPayoutKHR)}
                </div>
                <div className="lottery-digits text-[11px] font-bold text-slate-700 print:text-black">
                  {bi('Net', 'ចំណេញ', lang)}: {formatKHR(grandTotals.netProfitKHR)}
                </div>
              </>
            ) : (
              <>
                <div className="lottery-digits text-xs font-bold text-slate-800 print:text-black">
                  {bi('Cash', 'លុយសុទ្ធ', lang)}: {formatKHR(grandTotals.cashKHR)}
                </div>
                <div className="lottery-digits text-xs font-bold text-slate-600 print:text-black">
                  {bi('Credit', 'ជំពាក់', lang)}: {formatKHR(grandTotals.creditKHR)}
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <AccessibleModal
      isOpen={isOpen}
      onClose={onClose}
      labelledBy="all-tickets-a4-title"
      maxWidthClass="max-w-4xl"
    >
      <div className="flex flex-col max-h-[88vh]">
        {/* Modal Header */}
        <div className="no-print flex items-center justify-between gap-2 border-b border-[var(--border-hairline)] px-4 py-3 sm:px-5">
          <div className="min-w-0">
            <h2
              id="all-tickets-a4-title"
              className="apple-display km-label text-base font-bold text-[var(--text-primary)] flex items-center gap-2"
            >
              <Printer className="h-4 w-4 text-[#0265DC]" aria-hidden="true" />
              <span>{bi('Print All Tickets (A4 Hard Copy)', 'ព្រីនបញ្ជីសំបុត្រសរុប A4 (Hard Copy)', lang)}</span>
            </h2>
            <p className="km-label text-xs text-[var(--text-muted)]">
              {activeOrders.length} {bi('active tickets', 'សំបុត្រសកម្ម', lang)} · {selectedDate} ·{' '}
              {cfg.windowTimeLabel}
              {hasDrawDigits && (
                <span className="ml-1.5 inline-flex items-center gap-0.5 font-semibold text-emerald-700">
                  <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                  {bi('Winning numbers auto-marked', 'គូសចំណាំលេខត្រូវដោយស្វ័យប្រវត្តិ', lang)}
                </span>
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={bi('Close', 'បិទ', lang)}
            className="apple-btn-press inline-flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Scrollable Preview Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5">
          {activeOrders.length === 0 ? (
            <p className="km-label py-12 text-center text-sm text-[var(--text-muted)]">
              {bi('No active tickets in this session to print.', 'គ្មានសំបុត្រសកម្មក្នុងវគ្គនេះសម្រាប់បោះពុម្ពទេ។', lang)}
            </p>
          ) : (
            renderLedgerDocument(false)
          )}
        </div>

        {/* Footer Action */}
        <div className="no-print flex items-center justify-between gap-2 border-t border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-4 py-3 sm:px-5">
          <div className="lottery-digits text-xs font-bold text-[var(--text-primary)]">
            {bi('Grand Total', 'សរុបរួម', lang)}: {formatKHR(grandTotals.netKHR)} ({formatUSD(grandTotals.netKHR, rate)})
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="apple-btn-secondary-pill km-label h-10 px-4 text-xs font-semibold"
            >
              {bi('Close', 'បិទ', lang)}
            </button>
            <button
              type="button"
              disabled={isPrinting || activeOrders.length === 0}
              onClick={() => void handlePrintA4()}
              className="apple-btn-primary km-label h-10 inline-flex items-center gap-1.5 px-4 text-xs font-semibold disabled:opacity-50"
            >
              <Printer className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {isPrinting
                  ? bi('Preparing A4…', 'កំពុងរៀបចំ A4…', lang)
                  : bi('Print A4 Ledger', 'បោះពុម្ព A4 ទាំងអស់', lang)}
              </span>
            </button>
          </div>
        </div>
      </div>

      {/* Dedicated Top-Level A4 Print Portal */}
      <PrintPortal active={isOpen && activeOrders.length > 0} target="invoice" preset="a4">
        {renderLedgerDocument(true)}
      </PrintPortal>
    </AccessibleModal>
  );
};
