import React, { useMemo, useState } from 'react';
import { AlertTriangle, Banknote, CheckCircle2, Download, RotateCcw } from 'lucide-react';
import {
  ALL_POSTS,
  AppSettings,
  BuyerProfile,
  DrawResultRecord,
  LedgerPayment,
  POST_LABELS,
  PostId,
  Ticket,
} from '../types/lottery';
import {
  bi,
  formatCompactKHR,
  formatKHR,
  formatMoney,
  formatUSD,
  offsetDateISO,
} from '../utils/formatters';
import {
  computeBuyerLedgerSummaries,
  computeSessionMetrics,
  getDrawKey,
} from '../utils/settlementEngine';
import { reconcileLedger } from '../utils/ledgerReconciliation';
import { buildFinancialReport, financialReportToCsv } from '../utils/financialReporting';

interface CashflowModuleProps {
  selectedDate: string;
  buyers: BuyerProfile[];
  tickets: Ticket[];
  drawResults: Record<string, DrawResultRecord>;
  payments: LedgerPayment[];
  settings: AppSettings;
  onRecordPayment: (
    buyer: BuyerProfile,
    amountKHR: number,
    direction: 'COLLECT_CREDIT' | 'PAY_WINNINGS',
    note: string
  ) => void;
  onReversePayment: (paymentId: string, reason: string) => void;
}

type CashflowScope = 'PM_1630' | 'EV_1830' | 'COMBINED';

export const CashflowModule: React.FC<CashflowModuleProps> = ({
  selectedDate,
  buyers,
  tickets,
  drawResults,
  payments,
  settings,
  onRecordPayment,
  onReversePayment,
}) => {
  const lang = settings.languageMode;
  const rate = settings.exchangeRateKHRPerUSD;

  const [scope, setScope] = useState<CashflowScope>('COMBINED');
  const [chartWindowDays, setChartWindowDays] = useState<7 | 30>(7);
  const [buyerFilter, setBuyerFilter] = useState<'ALL' | 'OPEN_BALANCE'>('ALL');
  const [settleModalBuyerId, setSettleModalBuyerId] = useState<string | null>(null);
  const [settleAmountInput, setSettleAmountInput] = useState<string>('');
  const [settleNoteInput, setSettleNoteInput] = useState<string>('');
  const [settleError, setSettleError] = useState<string | null>(null);
  const [reportFromDate, setReportFromDate] = useState(() => offsetDateISO(selectedDate, -6));
  const [reportToDate, setReportToDate] = useState(selectedDate);
  const [openingCashInput, setOpeningCashInput] = useState('');

  const pmMetrics = useMemo(
    () =>
      computeSessionMetrics(
        selectedDate,
        'PM_1630',
        tickets,
        drawResults[getDrawKey(selectedDate, 'PM_1630')]
      ),
    [selectedDate, tickets, drawResults]
  );

  const evMetrics = useMemo(
    () =>
      computeSessionMetrics(
        selectedDate,
        'EV_1830',
        tickets,
        drawResults[getDrawKey(selectedDate, 'EV_1830')]
      ),
    [selectedDate, tickets, drawResults]
  );

  const activeMetrics = useMemo(() => {
    if (scope === 'PM_1630') return pmMetrics;
    if (scope === 'EV_1830') return evMetrics;
    return {
      date: selectedDate,
      session: 'PM_1630' as const,
      activeTicketCount: pmMetrics.activeTicketCount + evMetrics.activeTicketCount,
      voidedTicketCount: pmMetrics.voidedTicketCount + evMetrics.voidedTicketCount,
      grossSalesKHR: pmMetrics.grossSalesKHR + evMetrics.grossSalesKHR,
      discountTotalKHR: pmMetrics.discountTotalKHR + evMetrics.discountTotalKHR,
      netCollectedKHR: pmMetrics.netCollectedKHR + evMetrics.netCollectedKHR,
      cashCollectedKHR: pmMetrics.cashCollectedKHR + evMetrics.cashCollectedKHR,
      creditIssuedKHR: pmMetrics.creditIssuedKHR + evMetrics.creditIssuedKHR,
      totalPaybackKHR: pmMetrics.totalPaybackKHR + evMetrics.totalPaybackKHR,
      netProfitKHR: pmMetrics.netProfitKHR + evMetrics.netProfitKHR,
      isSettled: pmMetrics.isSettled && evMetrics.isSettled,
    };
  }, [scope, pmMetrics, evMetrics, selectedDate]);

  const historySeries = useMemo(() => {
    const days: Array<{
      date: string;
      shortDate: string;
      pmNet: number;
      evNet: number;
      totalNet: number;
      totalPayback: number;
      netProfit: number;
    }> = [];

    for (let i = chartWindowDays - 1; i >= 0; i--) {
      const dISO = offsetDateISO(selectedDate, -i);
      const pm = computeSessionMetrics(
        dISO,
        'PM_1630',
        tickets,
        drawResults[getDrawKey(dISO, 'PM_1630')]
      );
      const ev = computeSessionMetrics(
        dISO,
        'EV_1830',
        tickets,
        drawResults[getDrawKey(dISO, 'EV_1830')]
      );
      days.push({
        date: dISO,
        shortDate: dISO.slice(5),
        pmNet: pm.netCollectedKHR,
        evNet: ev.netCollectedKHR,
        totalNet: pm.netCollectedKHR + ev.netCollectedKHR,
        totalPayback: pm.totalPaybackKHR + ev.totalPaybackKHR,
        netProfit: pm.netProfitKHR + ev.netProfitKHR,
      });
    }
    return days;
  }, [chartWindowDays, selectedDate, tickets, drawResults]);

  const maxChartVal = Math.max(
    10_000,
    ...historySeries.map((d) => Math.max(d.totalNet, d.totalPayback))
  );

  // Breakdown by Channel (ហូ, A, B, C, D, F, Lo) and Bet Type (2 លេខ vs 3 លេខ)
  const breakdown = useMemo(() => {
    const scopedTickets = tickets.filter((t) => {
      if (t.status !== 'ACTIVE' || t.date !== selectedDate) return false;
      if (scope === 'PM_1630') return t.session === 'PM_1630';
      if (scope === 'EV_1830') return t.session === 'EV_1830';
      return true;
    });

    const byPost = {} as Record<PostId, number>;
    for (const p of ALL_POSTS) byPost[p] = 0;

    let loVolumeKHR = 0;
    let gross2D = 0;
    let gross3D = 0;

    for (const t of scopedTickets) {
      for (const l of t.lines) {
        if (l.betType === '2D') gross2D += l.lineGrossKHR;
        else gross3D += l.lineGrossKHR;

        if (l.betMode === 'LO') {
          loVolumeKHR += l.lineGrossKHR;
          continue;
        }

        const perPostGross = l.expandedNumbers.length * l.unitBetKHR;
        for (const p of l.posts) {
          byPost[p] += perPostGross;
        }
      }
    }

    return { byPost, loVolumeKHR, gross2D, gross3D, total: gross2D + gross3D };
  }, [tickets, selectedDate, scope]);

  const buyerSummaries = useMemo(
    () => computeBuyerLedgerSummaries(buyers, tickets, drawResults, payments),
    [buyers, tickets, drawResults, payments]
  );

  const visibleBuyerSummaries = useMemo(() => {
    if (buyerFilter === 'OPEN_BALANCE') {
      return buyerSummaries.filter((b) => Math.abs(b.netBalanceDueFromBuyerKHR) > 0);
    }
    return buyerSummaries;
  }, [buyerSummaries, buyerFilter]);

  const activeModalBuyerSummary = buyerSummaries.find(
    (b) => b.buyer.id === settleModalBuyerId
  );
  const reconciliation = useMemo(
    () => reconcileLedger(buyers, tickets, payments),
    [buyers, tickets, payments]
  );
  const openingCashValue = openingCashInput.trim() === '' ? undefined : Number(openingCashInput);
  const openingCashValid = openingCashValue === undefined ||
    (Number.isSafeInteger(openingCashValue) && openingCashValue >= 0);
  const financialReportResult = useMemo(() => {
    if (reportFromDate > reportToDate || !openingCashValid) return { report: null, error: null };
    try {
      return {
        report: buildFinancialReport(tickets, payments, reportFromDate, reportToDate, openingCashValue),
        error: null,
      };
    } catch (error) {
      return {
        report: null,
        error: error instanceof Error ? error.message : 'Unable to calculate this financial report.',
      };
    }
  }, [tickets, payments, reportFromDate, reportToDate, openingCashValue, openingCashValid]);
  const financialReport = financialReportResult.report;
  const handleExportFinancialReport = () => {
    if (!financialReport) return;
    const blob = new Blob([financialReportToCsv(financialReport)], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `financial-report-${reportFromDate}-to-${reportToDate}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      {/* Read-only Ledger Reconciliation */}
      <section className="ledger-card rounded-[18px] border border-[#dce1e8] dark:border-[#2A303C] bg-white dark:bg-[#181e29] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="apple-display text-base font-semibold text-[#111827] dark:text-white">
              Ledger Reconciliation
            </h3>
            <p className="mt-1 text-xs text-[#6b7280] dark:text-[#94a3b8]">
              Read-only integrity scan · Last calculated {new Date(reconciliation.checkedAt).toLocaleTimeString()}
            </p>
          </div>
          <div className={`inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-xs font-semibold ${reconciliation.healthy ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300' : 'bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300'}`}>
            {reconciliation.healthy ? <CheckCircle2 className="h-4 w-4" /> : <AlertTriangle className="h-4 w-4" />}
            {reconciliation.healthy ? 'No discrepancies found' : `${reconciliation.errorCount} errors · ${reconciliation.warningCount} warnings`}
          </div>
        </div>
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="rounded-xl border border-[#edf0f5] dark:border-[#2A303C] p-3">
            <div className="text-xs text-[#6b7280] dark:text-[#94a3b8]">Active credit outstanding</div>
            <div className="mt-1 font-mono-digits text-base font-semibold text-[#111827] dark:text-white">{formatKHR(reconciliation.totals.activeCreditOutstandingKHR)}</div>
          </div>
          <div className="rounded-xl border border-[#edf0f5] dark:border-[#2A303C] p-3">
            <div className="text-xs text-[#6b7280] dark:text-[#94a3b8]">Allocated collections</div>
            <div className="mt-1 font-mono-digits text-base font-semibold text-[#111827] dark:text-white">{formatKHR(reconciliation.totals.allocatedCollectionsKHR)}</div>
          </div>
          <div className="rounded-xl border border-[#edf0f5] dark:border-[#2A303C] p-3">
            <div className="text-xs text-[#6b7280] dark:text-[#94a3b8]">Legacy unallocated collections</div>
            <div className="mt-1 font-mono-digits text-base font-semibold text-[#111827] dark:text-white">{formatKHR(reconciliation.totals.legacyUnallocatedCollectionsKHR)}</div>
          </div>
        </div>
        {reconciliation.findings.length > 0 && (
          <div className="mt-4 space-y-2">
            <div className="text-xs font-semibold uppercase tracking-wide text-[#6b7280] dark:text-[#94a3b8]">
              Findings ({reconciliation.findings.length})
            </div>
            {reconciliation.findings.slice(0, 8).map((finding) => (
              <div key={finding.id} className="flex items-start justify-between gap-3 rounded-lg border border-[#edf0f5] dark:border-[#2A303C] p-3">
                <div className="min-w-0">
                  <div className={`text-sm font-semibold ${finding.severity === 'ERROR' ? 'text-red-700 dark:text-red-300' : 'text-amber-800 dark:text-amber-300'}`}>
                    {finding.title}
                  </div>
                  <p className="mt-0.5 text-xs text-[#6b7280] dark:text-[#94a3b8]">{finding.detail}</p>
                </div>
                <span className="shrink-0 text-[10px] font-semibold tracking-wide text-[#6b7280] dark:text-[#94a3b8]">{finding.severity}</span>
              </div>
            ))}
            {reconciliation.findings.length > 8 && (
              <p className="text-xs text-[#6b7280] dark:text-[#94a3b8]">
                Showing 8 of {reconciliation.findings.length} findings. Review the full report before making corrections.
              </p>
            )}
          </div>
        )}
        <p className="mt-4 text-xs text-[#6b7280] dark:text-[#94a3b8]">
          This scan never edits tickets, payments, or customer balances. Legacy unallocated entries require manual review.
        </p>
      </section>

      {/* Date-range financial and cash movement report */}
      <section className="ledger-card rounded-[18px] border border-[#dce1e8] dark:border-[#2A303C] bg-white dark:bg-[#181e29] p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="apple-display text-base font-semibold text-[#111827] dark:text-white">
              Financial & Cash Movement Report
            </h3>
            <p className="mt-1 text-xs text-[#6b7280] dark:text-[#94a3b8]">
              Sales are separated from actual recorded cash receipts and payouts
            </p>
          </div>
          <button type="button" onClick={handleExportFinancialReport} disabled={!financialReport}
            className="apple-btn-press inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-[#dce1e8] dark:border-[#374151] px-3 text-xs font-semibold text-[#374151] dark:text-[#e2e8f0] disabled:opacity-40">
            <Download className="h-4 w-4" /> Export CSV
          </button>
        </div>
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <label className="text-xs font-medium text-[#6b7280] dark:text-[#94a3b8]">From date
            <input type="date" value={reportFromDate} max={reportToDate} onChange={(event) => setReportFromDate(event.target.value)} className="mt-1 block min-h-[42px] w-full rounded-lg border border-[#dce1e8] dark:border-[#374151] bg-transparent px-3 text-sm text-[#111827] dark:text-white" />
          </label>
          <label className="text-xs font-medium text-[#6b7280] dark:text-[#94a3b8]">To date
            <input type="date" value={reportToDate} min={reportFromDate} onChange={(event) => setReportToDate(event.target.value)} className="mt-1 block min-h-[42px] w-full rounded-lg border border-[#dce1e8] dark:border-[#374151] bg-transparent px-3 text-sm text-[#111827] dark:text-white" />
          </label>
          <label className="text-xs font-medium text-[#6b7280] dark:text-[#94a3b8]">Opening cash (optional · KHR)
            <input type="number" min="0" step="1" value={openingCashInput} onChange={(event) => setOpeningCashInput(event.target.value)} placeholder="Enter counted opening cash" className="mt-1 block min-h-[42px] w-full rounded-lg border border-[#dce1e8] dark:border-[#374151] bg-transparent px-3 text-sm text-[#111827] dark:text-white" />
          </label>
        </div>
        {!openingCashValid && <p className="mt-2 text-xs text-red-600 dark:text-red-300">Opening cash must be a non-negative whole-riel amount.</p>}
        {reportFromDate > reportToDate && <p className="mt-2 text-xs text-red-600 dark:text-red-300">The start date must be on or before the end date.</p>}
        {financialReportResult.error && <p className="mt-2 text-xs text-red-600 dark:text-red-300">{financialReportResult.error}</p>}
        {financialReport && <>
          <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-4">
            {[
              ['Net sales', financialReport.totals.netSalesKHR],
              ['Cash sales', financialReport.totals.cashSalesKHR],
              ['Credit sales', financialReport.totals.creditSalesKHR],
              ['Customer collections', financialReport.totals.customerCollectionsKHR],
              ['Payouts paid', financialReport.totals.payoutsPaidKHR],
              ['Cash inflows', financialReport.totals.cashInflowsKHR],
              ['Cash outflows', financialReport.totals.cashOutflowsKHR],
              ['Net cash movement', financialReport.totals.netCashMovementKHR],
            ].map(([label, value]) => <div key={label} className="rounded-xl border border-[#edf0f5] dark:border-[#2A303C] p-3">
              <div className="text-xs text-[#6b7280] dark:text-[#94a3b8]">{label}</div>
              <div className="mt-1 font-mono-digits text-sm font-semibold text-[#111827] dark:text-white">{formatKHR(Number(value))}</div>
            </div>)}
          </div>
          {financialReport.closingCashEstimateKHR !== null && <div className="mt-3 rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50/60 dark:bg-emerald-950/20 p-3">
            <div className="text-xs text-emerald-800 dark:text-emerald-300">Estimated closing cash · Opening cash + net cash movement</div>
            <div className="mt-1 font-mono-digits text-lg font-semibold text-emerald-900 dark:text-emerald-200">{formatKHR(financialReport.closingCashEstimateKHR)}</div>
          </div>}
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-xs">
              <thead><tr className="border-b border-[#edf0f5] dark:border-[#2A303C] text-[#6b7280] dark:text-[#94a3b8]">
                <th className="py-2 pr-3">Date</th><th className="py-2 pr-3 text-right">Net sales</th><th className="py-2 pr-3 text-right">Collections</th><th className="py-2 pr-3 text-right">Payouts</th><th className="py-2 text-right">Net cash movement</th>
              </tr></thead>
              <tbody>{financialReport.days.map((day) => <tr key={day.date} className="border-b border-[#edf0f5] dark:border-[#2A303C]">
                <td className="py-2 pr-3 font-medium text-[#111827] dark:text-white">{day.date}</td>
                <td className="py-2 pr-3 text-right font-mono-digits">{formatKHR(day.netSalesKHR)}</td>
                <td className="py-2 pr-3 text-right font-mono-digits">{formatKHR(day.customerCollectionsKHR)}</td>
                <td className="py-2 pr-3 text-right font-mono-digits">{formatKHR(day.payoutsPaidKHR)}</td>
                <td className="py-2 text-right font-mono-digits font-semibold">{formatKHR(day.netCashMovementKHR)}</td>
              </tr>)}</tbody>
            </table>
          </div>
          <p className="mt-3 text-xs text-[#6b7280] dark:text-[#94a3b8]">
            Cash inflows = cash-mode ticket sales + recorded customer collections. Credit sales are receivables, not cash. Payouts reduce cash; rollover entries are non-cash. Closing cash is an estimate based on the opening balance entered here, not a bank or drawer reconciliation.
          </p>
        </>}
      </section>

      {/* Scope Switcher */}
      <section className="ledger-card rounded-[18px] border border-[#dce1e8] dark:border-[#2A303C] bg-white dark:bg-[#181e29] p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="apple-display km-label text-lg font-semibold text-[#111827] dark:text-white">
              {bi('Cashflow & Daily Ledger', 'របាយការណ៍ហិរញ្ញវត្ថុ និងជំពាក់', lang)}
            </h2>
            <p className="text-sm text-[#6b7280] dark:text-[#94a3b8]">
              {selectedDate} · View isolated sessions or Full Day Combined totals.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1 rounded-full border border-[#dce1e8] dark:border-[#374151] bg-[#f4f6f9] dark:bg-[#1f2634] p-1">
            {(
              [
                { id: 'PM_1630', label: '4:30 PM Afternoon' },
                { id: 'EV_1830', label: '6:30 PM Evening' },
                { id: 'COMBINED', label: 'Daily Combined (4:30 + 6:30)' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setScope(opt.id)}
                className={`apple-btn-press min-h-[44px] rounded-full px-4 py-2 text-sm font-semibold tabular-nums whitespace-nowrap ${
                  scope === opt.id
                    ? 'bg-[#0066cc] text-white'
                    : 'text-[#374151] dark:text-[#e2e8f0] hover:bg-white dark:hover:bg-[#181e29]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {/* 4 Core Financial KPIs */}
        <div className="mt-5 grid grid-cols-2 gap-4 md:grid-cols-4">
          <div className="rounded-[14px] border border-[#dce1e8] dark:border-[#374151] bg-[#f4f6f9] dark:bg-[#1f2634] p-4 sm:p-5">
            <div className="km-label text-xs font-semibold text-[#6b7280] dark:text-[#94a3b8]">
              Gross Sales · លក់សរុប
            </div>
            <div className="mt-2 font-mono-digits text-[1.75rem] sm:text-[2.125rem] leading-tight font-bold text-[#111827] dark:text-white">
              {formatKHR(activeMetrics.grossSalesKHR)}
            </div>
            <div className="mt-1.5 font-mono-digits text-sm text-[#6b7280] dark:text-[#94a3b8]">
              {formatUSD(activeMetrics.grossSalesKHR, rate)} · {activeMetrics.activeTicketCount}{' '}
              orders
            </div>
          </div>

          <div className="rounded-[14px] border border-[#dce1e8] dark:border-[#374151] bg-[#f4f6f9] dark:bg-[#1f2634] p-4 sm:p-5">
            <div className="km-label text-xs font-semibold text-[#6b7280] dark:text-[#94a3b8]">
              Net Cash Collected · ប្រាក់សុទ្ធ
            </div>
            <div className="mt-2 font-mono-digits text-[1.75rem] sm:text-[2.125rem] leading-tight font-bold text-[#111827] dark:text-white">
              {formatKHR(activeMetrics.netCollectedKHR)}
            </div>
            <div className="mt-1.5 font-mono-digits text-sm text-[#6b7280] dark:text-[#94a3b8]">
              Cash: {formatKHR(activeMetrics.cashCollectedKHR)} · Credit:{' '}
              {formatKHR(activeMetrics.creditIssuedKHR)}
            </div>
          </div>

          <div className="rounded-[14px] border border-[#dce1e8] dark:border-[#374151] bg-[#f4f6f9] dark:bg-[#1f2634] p-4 sm:p-5">
            <div className="text-xs font-semibold text-[#6b7280] dark:text-[#94a3b8]">
              Total Payback / Payouts Owed
            </div>
            <div className="mt-2 font-mono-digits text-[1.75rem] sm:text-[2.125rem] leading-tight font-bold text-amber-800 dark:text-amber-300">
              {formatKHR(activeMetrics.totalPaybackKHR)}
            </div>
            <div className="mt-1.5 font-mono-digits text-sm text-[#6b7280] dark:text-[#94a3b8]">
              {formatUSD(activeMetrics.totalPaybackKHR, rate)}
            </div>
          </div>

          <div
            className={`rounded-[14px] border p-4 sm:p-5 ${
              activeMetrics.netProfitKHR >= 0
                ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/50'
                : 'border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/50'
            }`}
          >
            <div className="text-xs font-semibold text-[#374151] dark:text-[#e2e8f0]">
              Operator Net {activeMetrics.netProfitKHR >= 0 ? 'PROFIT' : 'LOSS'}
            </div>
            <div
              className={`mt-2 font-mono-digits text-[1.75rem] sm:text-[2.125rem] leading-tight font-bold ${
                activeMetrics.netProfitKHR >= 0
                  ? 'text-emerald-800 dark:text-emerald-300'
                  : 'text-red-800 dark:text-red-300'
              }`}
            >
              {formatMoney(activeMetrics.netProfitKHR, rate, settings.currencyDisplay)}
            </div>
            <div className="km-label mt-1.5 text-sm font-semibold text-[#6b7280] dark:text-[#94a3b8]">
              {activeMetrics.netProfitKHR >= 0 ? 'PROFIT · ចំណេញ' : 'LOSS · ខាត'}
            </div>
          </div>
        </div>

        {/* Side-by-side 4:30 PM vs 6:30 PM Comparison when Combined */}
        {scope === 'COMBINED' && (
          <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-2">
            {[
              { title: '4:30 PM Afternoon (Session 1)', m: pmMetrics },
              { title: '6:30 PM Evening (Session 2)', m: evMetrics },
            ].map(({ title, m }) => (
              <div
                key={title}
                className="rounded-[14px] border border-[#dce1e8] dark:border-[#374151] bg-[#fafbfc] dark:bg-[#1f2634] p-4"
              >
                <div className="flex items-center justify-between border-b border-[#dce1e8] dark:border-[#374151] pb-2">
                  <span className="text-sm font-semibold text-[#111827] dark:text-white">{title}</span>
                  <span className="text-xs font-semibold text-[#6b7280] dark:text-[#94a3b8] tabular-nums">
                    {m.isSettled ? 'Settled' : 'Pre-Settle'} · {m.activeTicketCount} orders
                  </span>
                </div>
                <div className="mt-3 grid grid-cols-3 gap-2 text-sm">
                  <div>
                    <div className="text-xs text-[#6b7280] dark:text-[#94a3b8]">Net Sales</div>
                    <div className="font-mono-digits text-base font-semibold text-[#111827] dark:text-white">
                      {formatKHR(m.netCollectedKHR)}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-[#6b7280] dark:text-[#94a3b8]">Payback</div>
                    <div className="font-mono-digits text-base font-semibold text-amber-800 dark:text-amber-300">
                      {formatKHR(m.totalPaybackKHR)}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-xs text-[#6b7280] dark:text-[#94a3b8]">Net P&amp;L</div>
                    <div
                      className={`font-mono-digits text-base font-semibold ${
                        m.netProfitKHR >= 0
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-red-700 dark:text-red-400'
                      }`}
                    >
                      {formatKHR(m.netProfitKHR)}
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Revenue vs Payback Chart & Channel/Bet-Type Breakdown */}
      <div className="grid grid-cols-1 gap-5 md:grid-cols-12">
        <section className="md:col-span-8 ledger-card rounded-[18px] border border-[#dce1e8] dark:border-[#2A303C] bg-white dark:bg-[#181e29] p-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#edf0f5] dark:border-[#2A303C] pb-3.5">
            <div>
              <h3 className="apple-display text-base font-semibold text-[#111827] dark:text-white">
                Daily Revenue vs. Payback vs. Net Profit (4:30 PM + 6:30 PM)
              </h3>
              <p className="text-xs text-[#6b7280] dark:text-[#94a3b8]">
                Stacked 4:30 PM &amp; 6:30 PM Net Sales compared against Settlement Payback ({chartWindowDays}-day history)
              </p>
            </div>
            <div className="flex items-center gap-1 rounded-full border border-[#dce1e8] dark:border-[#374151] bg-[#f4f6f9] dark:bg-[#1f2634] p-1">
              {([7, 30] as const).map((days) => (
                <button
                  key={days}
                  type="button"
                  onClick={() => setChartWindowDays(days)}
                  className={`apple-btn-press min-h-[40px] rounded-full px-3.5 py-1 text-xs font-semibold tabular-nums ${
                    chartWindowDays === days
                      ? 'bg-[#0066cc] text-white'
                      : 'text-[#374151] dark:text-[#e2e8f0]'
                  }`}
                >
                  {days} Days
                </button>
              ))}
            </div>
          </div>

          <div className="mt-4 space-y-2.5 overflow-x-auto">
            <div className="flex flex-wrap gap-4 text-xs font-semibold text-[#6b7280] dark:text-[#94a3b8]">
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block h-3 w-3 rounded-sm bg-[#0066cc] dark:bg-[#2997ff]" />
                4:30 PM Net
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block h-3 w-3 rounded-sm bg-[#6b7280] dark:bg-[#94a3b8]" />
                6:30 PM Net
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block h-3 w-3 rounded-sm bg-amber-500" />
                Total Payback
              </span>
            </div>

            <div className="mt-3 space-y-2">
              {historySeries.map((day) => {
                const pmPct = (day.pmNet / maxChartVal) * 100;
                const evPct = (day.evNet / maxChartVal) * 100;
                const payPct = (day.totalPayback / maxChartVal) * 100;
                return (
                  <div
                    key={day.date}
                    className="grid grid-cols-12 items-center gap-2 text-xs sm:text-sm"
                  >
                    <div className="col-span-2 font-mono-digits font-semibold text-[#374151] dark:text-[#e2e8f0]">
                      {day.shortDate}
                    </div>
                    <div className="col-span-7 space-y-1">
                      <div className="flex h-3 w-full overflow-hidden rounded-full bg-[#f4f6f9] dark:bg-[#1f2634]">
                        <div
                          className="bg-[#0066cc] dark:bg-[#2997ff]"
                          style={{ width: `${pmPct}%` }}
                          title={`4:30 PM: ${formatKHR(day.pmNet)}`}
                        />
                        <div
                          className="bg-[#6b7280] dark:bg-[#94a3b8]"
                          style={{ width: `${evPct}%` }}
                          title={`6:30 PM: ${formatKHR(day.evNet)}`}
                        />
                      </div>
                      <div className="flex h-2 w-full overflow-hidden rounded-full bg-[#f4f6f9] dark:bg-[#1f2634]">
                        <div
                          className="bg-amber-500"
                          style={{ width: `${payPct}%` }}
                          title={`Payback: ${formatKHR(day.totalPayback)}`}
                        />
                      </div>
                    </div>
                    <div
                      className={`col-span-3 text-right font-mono-digits font-semibold ${
                        day.netProfit >= 0
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-red-700 dark:text-red-400'
                      }`}
                    >
                      {day.netProfit >= 0 ? '+' : ''}
                      {formatCompactKHR(day.netProfit)}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* Sales Breakdown by Channel (ហូ, A, B, C, D, F, Lo) & 2 លេខ / 3 លេខ */}
        <section className="md:col-span-4 ledger-card rounded-[18px] border border-[#dce1e8] dark:border-[#2A303C] bg-white dark:bg-[#181e29] p-5 space-y-5">
          <div>
            <h3 className="apple-display km-label text-base font-semibold text-[#111827] dark:text-white">
              Volume by Channel (ហូ, A, B, C, D, F, Lo)
            </h3>
            <div className="mt-3 space-y-2.5">
              {(() => {
                const totalChannelSum =
                  Object.values(breakdown.byPost).reduce((a, b) => a + b, 0) +
                  breakdown.loVolumeKHR;
                return (
                  <>
                    {ALL_POSTS.map((p) => {
                      const val = breakdown.byPost[p];
                      const pct =
                        totalChannelSum > 0 ? Math.round((val / totalChannelSum) * 100) : 0;
                      return (
                        <div key={p}>
                          <div className="flex justify-between text-xs font-semibold text-[#374151] dark:text-[#e2e8f0]">
                            <span className="km-label">{POST_LABELS[p].en}</span>
                            <span className="font-mono-digits">
                              {formatKHR(val)} ({pct}%)
                            </span>
                          </div>
                          <div className="mt-1 h-2 w-full overflow-hidden rounded-full bg-[#f4f6f9] dark:bg-[#1f2634]">
                            <div
                              className="h-full bg-[#0066cc] dark:bg-[#2997ff]"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                    <div>
                      <div className="flex justify-between text-xs font-semibold text-[#374151] dark:text-[#e2e8f0]">
                        <span className="km-label">ឡូ (Lo)</span>
                        <span className="font-mono-digits">
                          {formatKHR(breakdown.loVolumeKHR)} (
                          {totalChannelSum > 0
                            ? Math.round((breakdown.loVolumeKHR / totalChannelSum) * 100)
                            : 0}
                          %)
                        </span>
                      </div>
                      <div className="mt-1 h-2 w-full overflow-hidden rounded-full bg-[#f4f6f9] dark:bg-[#1f2634]">
                        <div
                          className="h-full bg-emerald-500"
                          style={{
                            width: `${
                              totalChannelSum > 0
                                ? Math.round((breakdown.loVolumeKHR / totalChannelSum) * 100)
                                : 0
                            }%`,
                          }}
                        />
                      </div>
                    </div>
                  </>
                );
              })()}
            </div>
          </div>

          <div className="border-t border-[#edf0f5] dark:border-[#2A303C] pt-4">
            <h3 className="apple-display km-label text-base font-semibold text-[#111827] dark:text-white">
              2 លេខ vs. 3 លេខ Mix
            </h3>
            <div className="mt-3 grid grid-cols-2 gap-3">
              <div className="rounded-[12px] border border-[#dce1e8] dark:border-[#374151] bg-[#f4f6f9] dark:bg-[#1f2634] p-3">
                <div className="km-label text-xs font-semibold text-[#6b7280] dark:text-[#94a3b8]">
                  2 លេខ Volume
                </div>
                <div className="mt-1 font-mono-digits text-base font-bold text-[#111827] dark:text-white">
                  {formatKHR(breakdown.gross2D)}
                </div>
                <div className="text-xs text-[#6b7280] dark:text-[#94a3b8] tabular-nums">
                  {breakdown.total > 0
                    ? `${Math.round((breakdown.gross2D / breakdown.total) * 100)}%`
                    : '0%'}
                </div>
              </div>
              <div className="rounded-[12px] border border-[#dce1e8] dark:border-[#374151] bg-[#f4f6f9] dark:bg-[#1f2634] p-3">
                <div className="km-label text-xs font-semibold text-[#6b7280] dark:text-[#94a3b8]">
                  3 លេខ Volume
                </div>
                <div className="mt-1 font-mono-digits text-base font-bold text-[#111827] dark:text-white">
                  {formatKHR(breakdown.gross3D)}
                </div>
                <div className="text-xs text-[#6b7280] dark:text-[#94a3b8] tabular-nums">
                  {breakdown.total > 0
                    ? `${Math.round((breakdown.gross3D / breakdown.total) * 100)}%`
                    : '0%'}
                </div>
              </div>
            </div>
          </div>
        </section>
      </div>

      {/* Customer & Partner Credit Ledger */}
      <section className="ledger-card rounded-[18px] border border-[#dce1e8] dark:border-[#2A303C] bg-white dark:bg-[#181e29] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#edf0f5] dark:border-[#2A303C] pb-4">
          <div>
            <h3 className="apple-display km-label text-lg font-semibold text-[#111827] dark:text-white">
              {bi('Customer Credit & Settlement Ledger', 'បញ្ជីជំពាក់ និងទូទាត់អតិថិជន', lang)}
            </h3>
            <p className="km-label text-xs text-[#6b7280] dark:text-[#94a3b8]">
              Running unpaid credit (ជំពាក់), unsettled payouts, and one-click payment collection.
            </p>
          </div>
          <div className="flex items-center gap-1 rounded-full border border-[#dce1e8] dark:border-[#374151] bg-[#f4f6f9] dark:bg-[#1f2634] p-1">
            <button
              type="button"
              onClick={() => setBuyerFilter('ALL')}
              className={`apple-btn-press min-h-[40px] rounded-full px-3.5 py-1.5 text-xs font-semibold tabular-nums ${
                buyerFilter === 'ALL'
                  ? 'bg-[#0066cc] text-white'
                  : 'text-[#374151] dark:text-[#e2e8f0]'
              }`}
            >
              All Customers ({buyerSummaries.length})
            </button>
            <button
              type="button"
              onClick={() => setBuyerFilter('OPEN_BALANCE')}
              className={`apple-btn-press min-h-[40px] rounded-full px-3.5 py-1.5 text-xs font-semibold ${
                buyerFilter === 'OPEN_BALANCE'
                  ? 'bg-[#0066cc] text-white'
                  : 'text-[#374151] dark:text-[#e2e8f0]'
              }`}
            >
              Open Balance Only
            </button>
          </div>
        </div>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead>
              <tr className="border-b border-[#dce1e8] dark:border-[#374151] text-xs font-semibold text-[#6b7280] dark:text-[#94a3b8]">
                <th className="py-3 pr-3">Customer / Partner</th>
                <th className="py-3 pr-3 text-right">Total Volume</th>
                <th className="km-label py-3 pr-3 text-right">Unpaid Credit (ជំពាក់)</th>
                <th className="py-3 pr-3 text-right">Unsettled Payouts</th>
                <th className="py-3 pr-3 text-right">Net Balance</th>
                <th className="py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#edf0f5] dark:divide-[#2A303C]">
              {visibleBuyerSummaries.map((row) => {
                const owesOperator = row.netBalanceDueFromBuyerKHR > 0;
                const operatorOwes = row.netBalanceDueFromBuyerKHR < 0;
                return (
                  <tr key={row.buyer.id} className="hover:bg-[#f4f6f9] dark:hover:bg-[#1f2634]">
                    <td className="py-3.5 pr-3">
                      <div className="font-semibold text-[#111827] dark:text-white">
                        {row.buyer.name}
                      </div>
                      <div className="text-xs text-[#6b7280] dark:text-[#94a3b8] tabular-nums">
                        {row.buyer.role} · {row.totalTickets} orders · Disc{' '}
                        {row.buyer.discountPercent}%
                      </div>
                    </td>
                    <td className="py-3.5 pr-3 text-right font-mono-digits text-base text-[#374151] dark:text-[#e2e8f0]">
                      {formatKHR(row.totalNetVolumeKHR)}
                    </td>
                    <td className="py-3.5 pr-3 text-right font-mono-digits text-base font-semibold text-amber-800 dark:text-amber-300">
                      {formatKHR(row.unpaidCreditKHR)}
                    </td>
                    <td className="py-3.5 pr-3 text-right font-mono-digits text-base font-semibold text-emerald-700 dark:text-emerald-400">
                      {formatKHR(row.unsettledWinningsKHR)}
                    </td>
                    <td className="py-3.5 pr-3 text-right font-mono-digits text-base font-semibold">
                      {owesOperator ? (
                        <span className="text-amber-800 dark:text-amber-300">
                          Customer Owes {formatKHR(row.netBalanceDueFromBuyerKHR)}
                        </span>
                      ) : operatorOwes ? (
                        <span className="text-emerald-800 dark:text-emerald-300">
                          Operator Owes {formatKHR(Math.abs(row.netBalanceDueFromBuyerKHR))}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[#6b7280] dark:text-[#94a3b8]">
                          <CheckCircle2 className="h-4 w-4" />
                          Cleared
                        </span>
                      )}
                    </td>
                    <td className="py-3.5 text-right">
                      {row.netBalanceDueFromBuyerKHR !== 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setSettleModalBuyerId(row.buyer.id);
                            setSettleError(null);
                            setSettleAmountInput(
                              String(Math.abs(row.netBalanceDueFromBuyerKHR))
                            );
                            setSettleNoteInput(
                              owesOperator ? 'Collected credit balance' : 'Paid out settlement'
                            );
                          }}
                          className="apple-btn-press min-h-[44px] inline-flex items-center gap-1.5 rounded-[8px] border border-[#dce1e8] dark:border-[#374151] bg-[#fafbfc] dark:bg-[#1f2634] px-3.5 py-1.5 text-xs font-semibold text-[#0066cc] dark:text-[#2997ff] hover:bg-[#f4f6f9] dark:hover:bg-[#262f40]"
                        >
                          <Banknote className="h-4 w-4" />
                          <span>{owesOperator ? 'Collect Credit' : 'Pay Balance'}</span>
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
      <section className="ledger-card rounded-[18px] border border-[#dce1e8] dark:border-[#2A303C] bg-white dark:bg-[#181e29] p-5">
        <div className="border-b border-[#edf0f5] dark:border-[#2A303C] pb-3">
          <h3 className="apple-display text-base font-semibold text-[#111827] dark:text-white">
            Payment History
          </h3>
          <p className="mt-1 text-xs text-[#6b7280] dark:text-[#94a3b8]">
            Original entries remain visible. Corrections are recorded as separate reversal events.
          </p>
        </div>
        {payments.length === 0 ? (
          <p className="py-5 text-sm text-[#6b7280] dark:text-[#94a3b8]">No payments recorded yet.</p>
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
                <div key={payment.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#edf0f5] dark:border-[#2A303C] p-3">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-[#111827] dark:text-white">
                      {payment.buyerName} · {reversed ? 'Reversal' : payment.direction === 'COLLECT_CREDIT' ? 'Credit collection' : payment.direction === 'PAY_WINNINGS' ? 'Payout' : 'Rollover'}
                    </div>
                    <div className="mt-0.5 text-xs text-[#6b7280] dark:text-[#94a3b8]">
                      {payment.id} · {payment.date} · {payment.note}
                    </div>
                    {payment.reversalReason && (
                      <div className="mt-1 text-xs text-amber-700 dark:text-amber-300">
                        Reason: {payment.reversalReason}
                      </div>
                    )}
                    {reversedBy && (
                      <div className="mt-1 text-xs text-red-700 dark:text-red-300">
                        Reversed by {reversedBy.id}
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="font-mono-digits text-sm font-semibold text-[#111827] dark:text-white">
                      {reversed ? '—' : formatKHR(payment.amountKHR)}
                    </span>
                    {canReverse && (
                      <button
                        type="button"
                        onClick={() => {
                          const reason = window.prompt('Reason for reversing this collection:');
                          if (reason === null) return;
                          try {
                            onReversePayment(payment.id, reason);
                          } catch (error) {
                            window.alert(error instanceof Error ? error.message : 'Unable to reverse this payment.');
                          }
                        }}
                        className="apple-btn-press inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-[#dce1e8] dark:border-[#374151] px-3 text-xs font-semibold text-red-700 dark:text-red-300"
                        aria-label={`Reverse payment ${payment.id}`}
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        Reverse
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Settlement Collection Modal */}
      {activeModalBuyerSummary && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-xs p-4"
        >
          <div className="w-full max-w-md rounded-[18px] border border-[#dce1e8] dark:border-[#374151] bg-white dark:bg-[#181e29] p-5">
            <h3 className="apple-display text-base font-semibold text-[#111827] dark:text-white">
              Record Ledger Settlement · {activeModalBuyerSummary.buyer.name}
            </h3>
            <p className="mt-1 text-xs text-[#6b7280] dark:text-[#94a3b8] tabular-nums">
              {activeModalBuyerSummary.netBalanceDueFromBuyerKHR > 0
                ? `Customer currently owes ${formatKHR(activeModalBuyerSummary.netBalanceDueFromBuyerKHR)}`
                : `Operator currently owes ${formatKHR(Math.abs(activeModalBuyerSummary.netBalanceDueFromBuyerKHR))}`}
            </p>

            <div className="mt-4 space-y-3">
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#374151] dark:text-[#e2e8f0]">
                  Amount (KHR)
                </label>
                <input
                  type="number"
                  min={1}
                  step={1}
                  value={settleAmountInput}
                  onChange={(e) => setSettleAmountInput(e.target.value)}
                  className="min-h-[44px] w-full rounded-[11px] border border-[#dce1e8] dark:border-[#374151] bg-[#fafbfc] dark:bg-[#1f2634] px-3 py-2 font-mono-digits text-base font-semibold text-[#111827] dark:text-white focus:border-[#0071e3] focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#374151] dark:text-[#e2e8f0]">
                  Note
                </label>
                <input
                  type="text"
                  value={settleNoteInput}
                  onChange={(e) => setSettleNoteInput(e.target.value)}
                  className="min-h-[44px] w-full rounded-[11px] border border-[#dce1e8] dark:border-[#374151] bg-[#fafbfc] dark:bg-[#1f2634] px-3 py-2 text-sm text-[#111827] dark:text-white focus:border-[#0071e3] focus:outline-none"
                />
              </div>
            </div>

            {settleError && (
              <p role="alert" className="mt-3 text-sm font-medium text-red-700 dark:text-red-300">
                {settleError}
              </p>
            )}

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setSettleModalBuyerId(null)}
                className="apple-btn-press min-h-[44px] rounded-[8px] border border-[#dce1e8] dark:border-[#374151] bg-[#fafbfc] dark:bg-[#1f2634] px-4 py-2 text-sm font-semibold text-[#374151] dark:text-[#e2e8f0]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  const amt = Number(settleAmountInput);
                  const balance = activeModalBuyerSummary.netBalanceDueFromBuyerKHR;
                  if (!Number.isSafeInteger(amt) || amt <= 0) {
                    setSettleError('Enter a positive whole-riel amount.');
                    return;
                  }
                  if (amt > Math.abs(balance)) {
                    setSettleError(`Amount cannot exceed the current balance of ${formatKHR(Math.abs(balance))}.`);
                    return;
                  }
                  const dir = balance > 0 ? 'COLLECT_CREDIT' : 'PAY_WINNINGS';
                  try {
                    onRecordPayment(
                      activeModalBuyerSummary.buyer,
                      amt,
                      dir,
                      settleNoteInput || 'Cash settlement'
                    );
                    setSettleError(null);
                    setSettleModalBuyerId(null);
                  } catch (error) {
                    setSettleError(error instanceof Error ? error.message : 'Unable to record this payment.');
                  }
                }}
                className="apple-btn-primary min-h-[44px] px-5 py-2 text-sm font-semibold"
              >
                Record Settlement
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
