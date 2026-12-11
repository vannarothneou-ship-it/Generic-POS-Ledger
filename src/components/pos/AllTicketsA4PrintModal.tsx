import React, { useMemo, useState } from 'react';
import { CheckCircle2, Columns2, Printer, Rows3, X } from 'lucide-react';
import {
  AppSettings,
  BatchOrder,
  SESSION_CONFIGS,
  SessionId,
  WindowReferenceRecord,
} from '../../types/pos';
import { bi, formatKHR, formatTimeShort, formatUSD } from '../../utils/formatters';
import { formatReceiptUnitRate, groupOrderLinesForReceipt } from '../../utils/invoiceFormatter';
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
  const [filterMode, setFilterMode] = useState<'all' | 'winners'>('all');
  const [columnLayout, setColumnLayout] = useState<2 | 1>(2);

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

  const visibleOrders = useMemo(() => {
    if (filterMode === 'winners' && hasDrawDigits) {
      return activeOrders.filter((o) => (winMaps.byOrder.get(o.id) ?? 0) > 0);
    }
    return activeOrders;
  }, [activeOrders, filterMode, hasDrawDigits, winMaps.byOrder]);

  const grandTotals = useMemo(() => {
    let grossKHR = 0;
    let discountKHR = 0;
    let netKHR = 0;
    let cashKHR = 0;
    let creditKHR = 0;
    let totalLines = 0;
    let totalEntries = 0;

    for (const o of visibleOrders) {
      grossKHR += o.grossTotalKHR;
      discountKHR += o.discountAmountKHR;
      netKHR += o.netTotalKHR;
      if (o.paymentMode === 'CASH') cashKHR += o.netTotalKHR;
      else creditKHR += Math.max(0, o.netTotalKHR - o.paidAmountKHR);
      totalLines += o.lines.length;
      totalEntries += o.totalExpandedEntries;
    }

    const totalPayoutKHR = visibleOrders.reduce(
      (sum, o) => sum + (winMaps.byOrder.get(o.id) ?? 0),
      0
    );
    const winningTicketCount = visibleOrders.filter(
      (o) => (winMaps.byOrder.get(o.id) ?? 0) > 0
    ).length;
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
  }, [visibleOrders, winMaps.byOrder]);

  const totalWinnersCount = useMemo(
    () => activeOrders.filter((o) => (winMaps.byOrder.get(o.id) ?? 0) > 0).length,
    [activeOrders, winMaps.byOrder]
  );

  const handlePrintA4 = async () => {
    setIsPrinting(true);
    try {
      await triggerPrint('invoice', 'a4');
    } finally {
      setIsPrinting(false);
    }
  };

  const gridColsClass =
    columnLayout === 1
      ? 'grid-cols-1 print:grid-cols-1'
      : 'grid-cols-1 lg:grid-cols-2 print:grid-cols-2';

  const renderLedgerDocument = (forPrint: boolean) => (
    <div
      className={
        forPrint
          ? 'text-black bg-white p-1 space-y-4'
          : 'mx-auto max-w-[1060px] rounded-2xl border border-slate-200 bg-white text-slate-950 shadow-sm p-5 sm:p-7 space-y-5'
      }
    >
      {/* Clean A4 Ledger Masthead */}
      <div className="flex flex-wrap items-baseline justify-between gap-3 border-b-2 border-slate-900 pb-3">
        <div className="flex flex-wrap items-baseline gap-2.5">
          <h3 className="km-label text-lg font-extrabold tracking-tight text-slate-950 print:text-black">
            {bi('A4 Ticket Ledger', 'បញ្ជីសំបុត្រសរុប A4', lang)}
          </h3>
          <span className="lottery-digits text-[15px] font-bold text-slate-600 print:text-black">
            {selectedDate} · {cfg.windowTimeLabel}
          </span>
          {filterMode === 'winners' && (
            <span className="km-label text-sm font-bold text-emerald-700 print:text-black">
              · {bi('Winners Only', 'តែសំបុត្រត្រូវ', lang)}
            </span>
          )}
        </div>
        <div className="lottery-digits text-[15px] font-bold text-slate-800 print:text-black">
          {visibleOrders.length} {bi('Tickets', 'សំបុត្រ', lang)}
          {hasDrawDigits && grandTotals.winningTicketCount > 0
            ? ` · ✓ ${grandTotals.winningTicketCount} ${bi('Win', 'ត្រូវ', lang)}`
            : ''}
        </div>
      </div>

      {/* High-Readability Hard-Copy Ticket Cards (150% Uniform 21px Line & Number Scale) */}
      <div className={`grid gap-4 print:gap-3 ${gridColsClass}`}>
        {visibleOrders.map((order, idx) => {
          const orderWinKHR = winMaps.byOrder.get(order.id) ?? 0;
          const isWinner = orderWinKHR > 0;
          const customer = order.buyerName.split('·')[0]?.trim() || order.buyerName;
          return (
            <article
              key={order.id}
              style={{ breakInside: 'avoid', pageBreakInside: 'avoid' }}
              className={`overflow-hidden rounded-xl border bg-white ${
                isWinner
                  ? 'border-2 border-slate-900 print:border-2 print:border-black'
                  : 'border-slate-300 print:border-slate-500'
              }`}
            >
              {/* Crisp Ticket Header Strip */}
              <div
                className={`flex items-center justify-between gap-2 border-b px-3.5 py-2.5 ${
                  isWinner
                    ? 'border-slate-900/15 bg-slate-100/90 print:bg-slate-100 print:border-black'
                    : 'border-slate-200 bg-slate-50/80 print:bg-white print:border-slate-300'
                }`}
              >
                <div className="min-w-0 flex items-baseline gap-2 truncate">
                  <span className="lottery-digits text-[15px] font-bold text-slate-400 print:text-slate-600">
                    #{idx + 1}
                  </span>
                  <span className="lottery-digits text-[15px] font-extrabold text-slate-950 print:text-black">
                    {order.id}
                  </span>
                  <span className="km-label truncate text-[14px] font-semibold text-slate-600 print:text-black">
                    {customer}
                  </span>
                </div>
                <span className="km-label shrink-0 text-[13px] font-bold text-slate-600 print:text-black">
                  {order.paymentMode === 'CASH' ? bi('PAID', 'បង់រួច', lang) : bi('CREDIT', 'ជំពាក់', lang)}
                </span>
              </div>

              {/* Post-Grouped Lines: Uniform 21px (150%) Font & Number Size Across Post, Bet, Win, and Amount */}
              <div className="divide-y divide-slate-200 px-3.5 py-2">
                {groupOrderLinesForReceipt(order.lines).map((group) => (
                  <div key={group.key} className="py-2.5 first:pt-1 last:pb-1 space-y-1.5">
                    <div
                      style={{ fontWeight: 700 }}
                      className="lottery-digits text-[21px] leading-[1.35] tracking-wide text-slate-950 print:text-black"
                    >
                      {group.headerLabel}
                    </div>
                    <div className="space-y-1">
                      {group.lines.map((line) => {
                        const winInfo = winMaps.byLine.get(`${order.id}:${line.id}`);
                        return (
                          <div
                            key={line.id}
                            className={
                              winInfo
                                ? 'rounded-lg bg-slate-900 text-white px-2.5 py-2 my-1 print:bg-slate-100 print:text-black print:border-2 print:border-black'
                                : 'px-1 py-0.5 text-slate-950 print:text-black'
                            }
                          >
                            <div className="flex items-baseline justify-between gap-3">
                              <span
                                style={{ fontWeight: 700 }}
                                className="lottery-digits text-[21px] leading-[1.35] break-words"
                              >
                                {line.normalizedCode} - {formatReceiptUnitRate(line)}
                              </span>
                              <span
                                style={{ fontWeight: 700 }}
                                className="lottery-digits text-[21px] leading-[1.35] shrink-0 whitespace-nowrap"
                              >
                                {formatKHR(line.lineGrossKHR)}
                              </span>
                            </div>
                            {winInfo && (
                              <div
                                style={{ fontWeight: 700 }}
                                className="lottery-digits text-[21px] leading-[1.35] text-emerald-300 print:text-black mt-0.5"
                              >
                                ✓ {winInfo.matchedNums.join(', ')} (+{formatKHR(winInfo.payoutKHR)})
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>

              {/* Ticket Subtotal & Win Payout Footer */}
              <div className="flex items-baseline justify-between gap-2 border-t border-slate-200 bg-slate-50/70 px-3.5 py-2.5 print:bg-white print:border-slate-400">
                <span className="lottery-digits text-[15px] text-slate-600 print:text-black">
                  {isWinner ? (
                    <strong
                      style={{ fontWeight: 700 }}
                      className="text-emerald-700 print:text-black"
                    >
                      ✓ {bi('WIN', 'សង', lang)}: {formatKHR(orderWinKHR)}
                    </strong>
                  ) : (
                    formatTimeShort(order.createdAt, lang)
                  )}
                </span>
                <strong
                  style={{ fontWeight: 700 }}
                  className="lottery-digits text-[17px] text-slate-950 print:text-black whitespace-nowrap"
                >
                  {formatKHR(order.netTotalKHR)}
                </strong>
              </div>
            </article>
          );
        })}
      </div>

      {/* Editorial Grand Total Summary Bar */}
      <div
        style={{ breakInside: 'avoid', pageBreakInside: 'avoid' }}
        className="rounded-xl border-2 border-slate-900 bg-slate-50 px-4 py-3.5 print:bg-white print:border-black"
      >
        <div
          className={`grid gap-4 lottery-digits ${
            hasDrawDigits ? 'grid-cols-2 sm:grid-cols-5' : 'grid-cols-2 sm:grid-cols-3'
          }`}
        >
          <div>
            <span className="km-label block text-xs font-semibold text-slate-500 print:text-black">
              {bi('Gross', 'លក់ដើម', lang)}
            </span>
            <strong style={{ fontWeight: 700 }} className="text-base text-slate-950 print:text-black">
              {formatKHR(grandTotals.grossKHR)}
            </strong>
          </div>
          <div>
            <span className="km-label block text-xs font-semibold text-slate-500 print:text-black">
              {bi('Discount', 'កាត់ទឹក', lang)}
            </span>
            <strong style={{ fontWeight: 700 }} className="text-base text-slate-950 print:text-black">
              -{formatKHR(grandTotals.discountKHR)}
            </strong>
          </div>
          <div>
            <span className="km-label block text-xs font-semibold text-slate-500 print:text-black">
              {bi('Net Grand Total', 'សរុបសុទ្ធ', lang)}
            </span>
            <strong style={{ fontWeight: 700 }} className="text-base text-[#0265DC] print:text-black">
              {formatKHR(grandTotals.netKHR)}
            </strong>
            <span className="block text-xs font-semibold text-slate-500 print:text-black">
              {formatUSD(grandTotals.netKHR, rate)}
            </span>
          </div>

          {hasDrawDigits && (
            <>
              <div>
                <span className="km-label block text-xs font-semibold text-slate-500 print:text-black">
                  {bi('Total Win Payout', 'សរុបសងរង្វាន់', lang)}
                </span>
                <strong
                  style={{ fontWeight: 700 }}
                  className="text-base text-slate-950 print:text-black"
                >
                  {formatKHR(grandTotals.totalPayoutKHR)}
                </strong>
              </div>
              <div>
                <span className="km-label block text-xs font-semibold text-slate-500 print:text-black">
                  {bi('Net Profit', 'ចំណេញសុទ្ធ', lang)}
                </span>
                <strong
                  style={{ fontWeight: 700 }}
                  className={`text-base print:text-black ${
                    grandTotals.netProfitKHR >= 0 ? 'text-emerald-700' : 'text-rose-600'
                  }`}
                >
                  {grandTotals.netProfitKHR >= 0 ? '+' : ''}
                  {formatKHR(grandTotals.netProfitKHR)}
                </strong>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <AccessibleModal
      isOpen={isOpen}
      onClose={onClose}
      labelledBy="all-tickets-a4-title"
      maxWidthClass="max-w-6xl"
    >
      <div className="flex flex-col max-h-[90vh]">
        {/* Modal Header */}
        <div className="no-print flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-5 py-3.5">
          <div className="min-w-0">
            <h2
              id="all-tickets-a4-title"
              className="apple-display km-label text-base sm:text-lg font-bold text-[var(--text-primary)] flex items-center gap-2"
            >
              <Printer className="h-4 w-4 text-[#0265DC] shrink-0" aria-hidden="true" />
              <span>{bi('Print All Tickets (A4 Hard Copy)', 'ព្រីនបញ្ជីសំបុត្រសរុប A4 (Hard Copy)', lang)}</span>
            </h2>
            <p className="km-label mt-0.5 text-xs text-[var(--text-muted)] flex flex-wrap items-center gap-1.5">
              <span>
                {activeOrders.length} {bi('active tickets', 'សំបុត្រសកម្ម', lang)}
              </span>
              <span aria-hidden="true">·</span>
              <span className="lottery-digits font-semibold">{selectedDate}</span>
              <span aria-hidden="true">·</span>
              <span className="lottery-digits font-semibold">{cfg.windowTimeLabel}</span>
              {hasDrawDigits && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1 font-semibold text-emerald-700 dark:text-emerald-400">
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                    {bi('Winning numbers auto-marked', 'គូសចំណាំលេខត្រូវដោយស្វ័យប្រវត្តិ', lang)}
                  </span>
                </>
              )}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {/* Filter: All vs Winners Only */}
            {hasDrawDigits && totalWinnersCount > 0 && (
              <div
                role="group"
                aria-label={bi('Filter tickets', 'ត្រងសំបុត្រ', lang)}
                className="inline-flex items-center rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-1"
              >
                <button
                  type="button"
                  onClick={() => setFilterMode('all')}
                  aria-pressed={filterMode === 'all'}
                  className={`km-label h-8 rounded-lg px-3 text-xs font-semibold whitespace-nowrap transition-colors ${
                    filterMode === 'all'
                      ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {bi('All', 'ទាំងអស់', lang)} ({activeOrders.length})
                </button>
                <button
                  type="button"
                  onClick={() => setFilterMode('winners')}
                  aria-pressed={filterMode === 'winners'}
                  className={`km-label h-8 rounded-lg px-3 text-xs font-semibold whitespace-nowrap transition-colors ${
                    filterMode === 'winners'
                      ? 'bg-[var(--bg-surface)] text-emerald-700 dark:text-emerald-300 shadow-xs'
                      : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {bi('Winners', 'ត្រូវរង្វាន់', lang)} ({totalWinnersCount})
                </button>
              </div>
            )}

            {/* Column Layout Toggle: 2-Column A4 vs 1-Column Extra-Wide */}
            <div
              role="group"
              aria-label={bi('Print columns', 'ជួរឈរព្រីន', lang)}
              className="hidden sm:inline-flex items-center rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-1"
            >
              <button
                type="button"
                onClick={() => setColumnLayout(2)}
                aria-pressed={columnLayout === 2}
                title={bi('2-Column A4 Grid', '២ ជួរឈរ A4', lang)}
                className={`inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                  columnLayout === 2
                    ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Columns2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="km-label">{bi('2 Col', '២ ជួរ', lang)}</span>
              </button>
              <button
                type="button"
                onClick={() => setColumnLayout(1)}
                aria-pressed={columnLayout === 1}
                title={bi('1-Column Large Print', '១ ជួរឈរធំ', lang)}
                className={`inline-flex h-8 items-center gap-1 rounded-lg px-2.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                  columnLayout === 1
                    ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Rows3 className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="km-label">{bi('1 Col', '១ ជួរ', lang)}</span>
              </button>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label={bi('Close', 'បិទ', lang)}
              className="apple-btn-press inline-flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Scrollable Paper Preview Desk */}
        <div className="flex-1 overflow-y-auto bg-slate-100/80 dark:bg-slate-950/60 p-4 sm:p-6">
          {visibleOrders.length === 0 ? (
            <p className="km-label py-16 text-center text-sm text-[var(--text-muted)]">
              {filterMode === 'winners'
                ? bi('No winning tickets in this session.', 'គ្មានសំបុត្រត្រូវរង្វាន់ក្នុងវគ្គនេះទេ។', lang)
                : bi('No active tickets in this session to print.', 'គ្មានសំបុត្រសកម្មក្នុងវគ្គនេះសម្រាប់បោះពុម្ពទេ។', lang)}
            </p>
          ) : (
            renderLedgerDocument(false)
          )}
        </div>

        {/* Footer Action Bar */}
        <div className="no-print flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-hairline)] bg-[var(--bg-surface)] px-5 py-3.5">
          <div className="lottery-digits flex flex-wrap items-baseline gap-x-4 gap-y-1 text-sm font-bold text-[var(--text-primary)]">
            <span>
              <span className="km-label font-semibold text-[var(--text-muted)] mr-1">
                {bi('Grand Total', 'សរុបរួម', lang)}:
              </span>
              {formatKHR(grandTotals.netKHR)}{' '}
              <span className="text-xs font-semibold text-[var(--text-muted)]">
                ({formatUSD(grandTotals.netKHR, rate)})
              </span>
            </span>
            {hasDrawDigits && grandTotals.totalPayoutKHR > 0 && (
              <span className="text-emerald-700 dark:text-emerald-400">
                <span className="km-label font-semibold mr-1">{bi('Win', 'សង', lang)}:</span>
                {formatKHR(grandTotals.totalPayoutKHR)}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="apple-btn-secondary-pill km-label h-10 px-4 text-xs font-semibold whitespace-nowrap"
            >
              {bi('Close', 'បិទ', lang)}
            </button>
            <button
              type="button"
              disabled={isPrinting || visibleOrders.length === 0}
              onClick={() => void handlePrintA4()}
              className="apple-btn-primary km-label h-10 inline-flex items-center gap-2 px-5 text-xs font-semibold whitespace-nowrap disabled:opacity-50"
            >
              <Printer className="h-4 w-4" aria-hidden="true" />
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
      <PrintPortal active={isOpen && visibleOrders.length > 0} target="invoice" preset="a4">
        {renderLedgerDocument(true)}
      </PrintPortal>
    </AccessibleModal>
  );
};
