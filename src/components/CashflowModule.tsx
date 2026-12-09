import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  BarChart2,
  Clock,
  Plus,
  Printer,
  Table as TableIcon,
  TrendingUp,
} from 'lucide-react';
import { DailyClosingPrintModal } from './DailyClosingPrintModal';
import { CashflowCustomerLedger } from './cashflow/CashflowCustomerLedger';
import { SettlementPaymentModal } from './cashflow/SettlementPaymentModal';
import { MoneyFlowSankey } from './charts/MoneyFlowSankey';
import {
  ALL_POSTS,
  AppSettings,
  BatchOrder,
  BuyerProfile,
  EV_POSTS,
  LedgerPayment,
  POST_LABELS,
  WindowReferenceRecord,
} from '../types/pos';
import {
  bi,
  formatCompactKHR,
  formatKHR,
  formatMoney,
  formatUSD,
  offsetDateISO,
} from '../utils/formatters';
import { getCashflowBreakdown } from '../utils/cashflowSelectors';
import {
  selectCashflowSummary,
  selectCreditAllocationPreview,
  type CashflowScope,
} from '../utils/ledgerSelectors';
import {
  computeCustomerLedgerSummaries,
  computeSessionMetrics,
  getWindowKey,
} from '../utils/settlementEngine';

interface CashflowModuleProps {
  selectedDate: string;
  buyers: BuyerProfile[];
  orders: BatchOrder[];
  windowResults: Record<string, WindowReferenceRecord>;
  payments: LedgerPayment[];
  settings: AppSettings;
  onRecordPayment: (
    buyer: BuyerProfile,
    amountKHR: number,
    direction: 'COLLECT_CREDIT' | 'PAY_SETTLEMENT',
    note: string
  ) => void;
  onReversePayment: (paymentId: string, reason: string) => void;
  onNewEntry?: () => void;
}

type DateRangePreset = '7D' | '30D' | 'MTD' | 'DEC' | 'JAN' | 'YTD' | 'ALL';

function daysBetweenISO(olderISO: string, newerISO: string): number {
  const a = new Date(`${olderISO}T00:00:00Z`).getTime();
  const b = new Date(`${newerISO}T00:00:00Z`).getTime();
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.max(0, Math.floor((b - a) / 86_400_000));
}

export const CashflowModule: React.FC<CashflowModuleProps> = ({
  selectedDate,
  buyers,
  orders,
  windowResults,
  payments,
  settings,
  onRecordPayment,
  onReversePayment,
  onNewEntry,
}) => {
  const lang = settings.languageMode;
  const rate = settings.exchangeRateKHRPerUSD;

  const [scope, setScope] = useState<CashflowScope>('COMBINED');
  const [dateRange, setDateRange] = useState<DateRangePreset>('30D');
  const [chartViewMode, setChartViewMode] = useState<'CHART' | 'TABLE'>('CHART');
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const [buyerFilter, setBuyerFilter] = useState<'ALL' | 'OPEN_BALANCE'>('ALL');
  const [settleModalBuyerId, setSettleModalBuyerId] = useState<string | null>(null);
  const [settleAmountInput, setSettleAmountInput] = useState<string>('');
  const [settleNoteInput, setSettleNoteInput] = useState<string>('');
  const [settleError, setSettleError] = useState<string | null>(null);

  const [reversePromptId, setReversePromptId] = useState<string | null>(null);
  const [reverseReasonInput, setReverseReasonInput] = useState<string>('');
  const [reverseError, setReverseError] = useState<string | null>(null);
  const [showClosingModal, setShowClosingModal] = useState<boolean>(false);

  const loRuleInput = settings.loRuleBySession ?? settings.loRuleConfig;

  const { pmMetrics, evMetrics, activeMetrics } = useMemo(
    () =>
      selectCashflowSummary(
        orders,
        windowResults,
        selectedDate,
        scope,
        loRuleInput
      ),
    [orders, windowResults, selectedDate, scope, loRuleInput]
  );

  // Build period dates dynamically for 7D | 30D | MTD | YTD | ALL
  const historySeries = useMemo(() => {
    let dateList: string[] = [];

    if (dateRange === '7D' || dateRange === '30D') {
      const count = dateRange === '7D' ? 7 : 30;
      for (let i = count - 1; i >= 0; i--) {
        dateList.push(offsetDateISO(selectedDate, -i));
      }
    } else if (dateRange === 'MTD') {
      const monthPrefix = selectedDate.slice(0, 8); // YYYY-MM-
      const dayNum = Math.max(1, Number(selectedDate.slice(8, 10)) || 1);
      for (let d = 1; d <= dayNum; d++) {
        dateList.push(`${monthPrefix}${String(d).padStart(2, '0')}`);
      }
    } else if (dateRange === 'DEC') {
      for (let d = 1; d <= 31; d++) {
        dateList.push(`2026-12-${String(d).padStart(2, '0')}`);
      }
    } else if (dateRange === 'JAN') {
      for (let d = 1; d <= 31; d++) {
        dateList.push(`2027-01-${String(d).padStart(2, '0')}`);
      }
    } else if (dateRange === 'YTD') {
      const yearPrefix = selectedDate.slice(0, 4);
      const uniqueDates = Array.from(
        new Set(
          orders
            .filter((o) => o.date.startsWith(yearPrefix))
            .map((o) => o.date)
        )
      ).sort();
      if (!uniqueDates.includes(selectedDate)) uniqueDates.push(selectedDate);
      dateList = uniqueDates;
    } else {
      // ALL: all unique dates present in orders (includes trailing Nov + full Dec 2026 + full Jan 2027)
      const uniqueDates = Array.from(new Set(orders.map((o) => o.date))).sort();
      if (!uniqueDates.includes(selectedDate)) uniqueDates.push(selectedDate);
      dateList = uniqueDates;
    }

    const ordersByWindow = new Map<string, BatchOrder[]>();
    for (const order of orders) {
      const key = getWindowKey(order.date, order.session);
      const bucket = ordersByWindow.get(key);
      if (bucket) bucket.push(order);
      else ordersByWindow.set(key, [order]);
    }

    return dateList.map((dISO) => {
      const pmKey = getWindowKey(dISO, 'PM_1630');
      const evKey = getWindowKey(dISO, 'EV_1830');
      const pm = computeSessionMetrics(
        dISO,
        'PM_1630',
        ordersByWindow.get(pmKey) ?? [],
        windowResults[pmKey],
        loRuleInput
      );
      const ev = computeSessionMetrics(
        dISO,
        'EV_1830',
        ordersByWindow.get(evKey) ?? [],
        windowResults[evKey],
        loRuleInput
      );
      return {
        date: dISO,
        shortDate: dISO.slice(5),
        pmNet: pm.netCollectedKHR,
        evNet: ev.netCollectedKHR,
        totalNet: pm.netCollectedKHR + ev.netCollectedKHR,
        totalSettlement: pm.totalSettlementKHR + ev.totalSettlementKHR,
        netProfit: pm.netProfitKHR + ev.netProfitKHR,
      };
    });
  }, [dateRange, selectedDate, orders, windowResults, loRuleInput]);

  const periodRollup = useMemo(() => {
    const totalSales = historySeries.reduce((s, d) => s + d.totalNet, 0);
    const totalPayout = historySeries.reduce((s, d) => s + d.totalSettlement, 0);
    const totalProfit = historySeries.reduce((s, d) => s + d.netProfit, 0);
    const activeDays = Math.max(1, historySeries.filter((d) => d.totalNet > 0).length);
    return {
      totalSales,
      totalPayout,
      totalProfit,
      avgDailySales: Math.round(totalSales / activeDays),
      daysCount: historySeries.length,
    };
  }, [historySeries]);

  const rawMaxChartVal = Math.max(
    10_000,
    ...historySeries.map((d) => Math.max(d.totalNet, d.totalSettlement))
  );
  // Compute a clean rounded Y-axis ceiling (multiple of 4 nice steps, e.g. 2M/4M/6M/8M)
  const maxChartVal = (() => {
    const roughStep = rawMaxChartVal / 4;
    const magnitude = Math.pow(10, Math.floor(Math.log10(roughStep)));
    const residual = roughStep / magnitude;
    const niceUnit =
      residual <= 1 ? 1 : residual <= 2 ? 2 : residual <= 2.5 ? 2.5 : residual <= 5 ? 5 : 10;
    return niceUnit * magnitude * 4;
  })();

  const breakdown = useMemo(
    () => getCashflowBreakdown(orders, selectedDate, scope),
    [orders, selectedDate, scope]
  );

  const buyerSummaries = useMemo(
    () =>
      computeCustomerLedgerSummaries(
        buyers,
        orders,
        windowResults,
        payments,
        loRuleInput
      ),
    [buyers, orders, windowResults, payments, loRuleInput]
  );

  const visibleBuyerSummaries = useMemo(() => {
    if (buyerFilter === 'OPEN_BALANCE') {
      return buyerSummaries.filter((b) => Math.abs(b.netBalanceDueFromBuyerKHR) > 0);
    }
    return buyerSummaries;
  }, [buyerSummaries, buyerFilter]);

  // Aging Receivables (0-7d, 8-30d, 30d+) & Needs Attention Queue
  const agingAnalysis = useMemo(() => {
    let bucket0to7 = 0;
    let bucket8to30 = 0;
    let bucket30Plus = 0;

    for (const o of orders) {
      if (o.status !== 'ACTIVE' || o.paymentMode !== 'CREDIT') continue;
      const unpaid = Math.max(0, o.netTotalKHR - o.paidAmountKHR);
      if (unpaid <= 0) continue;
      const ageDays = daysBetweenISO(o.date, selectedDate);
      if (ageDays <= 7) bucket0to7 += unpaid;
      else if (ageDays <= 30) bucket8to30 += unpaid;
      else bucket30Plus += unpaid;
    }

    const totalReceivable = Math.max(0, bucket0to7 + bucket8to30 + bucket30Plus);
    const needsAttention = buyerSummaries
      .filter((row) => row.netBalanceDueFromBuyerKHR > 0)
      .sort((a, b) => b.netBalanceDueFromBuyerKHR - a.netBalanceDueFromBuyerKHR)
      .slice(0, 4);

    return {
      bucket0to7,
      bucket8to30,
      bucket30Plus,
      totalReceivable,
      needsAttention,
    };
  }, [orders, selectedDate, buyerSummaries]);

  const activeModalBuyerSummary = buyerSummaries.find(
    (b) => b.buyer.id === settleModalBuyerId
  );

  const activeModalAllocationPreview = useMemo(() => {
    if (!activeModalBuyerSummary || activeModalBuyerSummary.netBalanceDueFromBuyerKHR <= 0) {
      return [];
    }
    const paymentAmount = Number(settleAmountInput);
    if (!Number.isSafeInteger(paymentAmount) || paymentAmount <= 0) {
      return [];
    }
    const orderById = new Map(orders.map((order) => [order.id, order]));
    try {
      return selectCreditAllocationPreview(
        orders,
        payments,
        activeModalBuyerSummary.buyer.id,
        paymentAmount
      )
        .map((row) => {
          const order = orderById.get(row.orderId);
          return order
            ? { order, outstanding: row.outstanding, allocated: row.allocated }
            : null;
        })
        .filter(
          (entry): entry is { order: BatchOrder; outstanding: number; allocated: number } =>
            entry !== null
        );
    } catch {
      return [];
    }
  }, [activeModalBuyerSummary, orders, payments, settleAmountInput]);

  const activeModalAmount = Number(settleAmountInput);
  const activeModalBalance = activeModalBuyerSummary
    ? Math.abs(activeModalBuyerSummary.netBalanceDueFromBuyerKHR)
    : 0;
  const activeModalAmountValid =
    Number.isSafeInteger(activeModalAmount) &&
    activeModalAmount > 0 &&
    activeModalAmount <= activeModalBalance;

  const openSettleForBuyer = (row: (typeof buyerSummaries)[number]) => {
    const owesOperator = row.netBalanceDueFromBuyerKHR > 0;
    setSettleModalBuyerId(row.buyer.id);
    setSettleError(null);
    setSettleAmountInput(String(Math.abs(row.netBalanceDueFromBuyerKHR)));
    setSettleNoteInput(
      owesOperator
        ? bi('Collected credit balance', 'បានប្រមូលប្រាក់ជំពាក់', lang)
        : bi('Paid out settlement', 'បានសងប្រាក់ត្រូវ', lang)
    );
  };

  // Interactive SVG Chart Coordinates
  const chartW = 720;
  const chartH = 220;
  const padL = 48;
  const padR = 16;
  const padT = 18;
  const padB = 28;
  const plotW = chartW - padL - padR;
  const plotH = chartH - padT - padB;

  const activeHoverDay =
    hoveredIdx !== null && historySeries[hoveredIdx]
      ? historySeries[hoveredIdx]
      : historySeries[historySeries.length - 1] ?? null;

  return (
    <div className="space-y-4">
      {/* Scope Switcher + Core Daily KPIs (Exact E2E Reconciliation Preserved) */}
      <section className="ledger-card rounded-2xl border border-slate-200 dark:border-[var(--border-hairline)] bg-white dark:bg-[var(--bg-surface)] p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="apple-display km-label text-base font-bold text-slate-900 dark:text-[var(--text-primary)]">
              {bi('Cashflow & Daily Ledger', 'របាយការណ៍ហិរញ្ញវត្ថុ និងជំពាក់', lang)}
            </h2>
            <p className="km-label text-xs text-slate-500 dark:text-[var(--text-muted)]">
              {selectedDate} ·{' '}
              {bi(
                'View isolated sessions or Full Day Combined totals.',
                'មើលវគ្គនីមួយៗដាច់ដោយឡែក ឬសរុបប្រចាំថ្ងៃទាំងមូល។',
                lang
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex flex-wrap items-center gap-0.5 rounded-xl border border-slate-200 dark:border-[var(--border-hairline)] bg-slate-100 dark:bg-[var(--bg-subtle)] p-1">
              {(
                [
                  { id: 'PM_1630', label: bi('4:30 PM Afternoon', 'ម៉ោង 4:30 រសៀល', lang) },
                  { id: 'EV_1830', label: bi('6:30 PM Evening', 'ម៉ោង 6:30 ល្ងាច', lang) },
                  {
                    id: 'COMBINED',
                    label: bi('Daily Combined (4:30 + 6:30)', 'សរុបប្រចាំថ្ងៃ (4:30 + 6:30)', lang),
                  },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setScope(opt.id)}
                  className={`apple-btn-press km-label min-h-[32px] rounded-lg px-3 text-xs font-semibold tabular-nums whitespace-nowrap ${
                    scope === opt.id
                      ? 'bg-[#0265DC] text-white shadow-xs dark:bg-[#d4b170] dark:text-[#0b0e14]'
                      : 'text-slate-700 dark:text-[var(--text-secondary)]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {onNewEntry && (
              <button
                type="button"
                onClick={onNewEntry}
                className="apple-btn-press km-label min-h-[38px] inline-flex items-center gap-1.5 rounded-xl bg-[#0265DC] px-3.5 text-xs font-semibold text-white hover:bg-[#0052B4] dark:bg-[#d4b170] dark:text-[#0b0e14]"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{bi('+ New Entry', '+ បញ្ចូលថ្មី', lang)}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setShowClosingModal(true)}
              className="apple-btn-press km-label min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-[var(--border-hairline)] bg-slate-50 dark:bg-[var(--bg-subtle)] px-3 text-xs font-semibold text-slate-900 dark:text-[var(--text-primary)] hover:border-[#0265DC]"
            >
              <Printer className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{bi('Daily Closing / Print PDF', 'បិទបញ្ជីប្រចាំថ្ងៃ / Print PDF', lang)}</span>
            </button>
          </div>
        </div>

        {/* 4 Core Financial KPIs */}
        <div className="bento-stagger mt-4 grid grid-cols-2 gap-3 md:grid-cols-4">
          <div className="rounded-xl border border-slate-200 dark:border-[var(--border-hairline)] bg-slate-50/80 dark:bg-[var(--bg-subtle)] p-3.5">
            <div className="km-label text-[11px] font-semibold uppercase tracking-wider text-slate-600 dark:text-[var(--text-muted)]">
              {bi('Gross Sales', 'លក់សរុប', lang)}
            </div>
            <div className="mt-1.5 font-mono-digits text-2xl font-bold text-slate-900 dark:text-[var(--text-primary)]">
              {formatKHR(activeMetrics.grossSalesKHR)}
            </div>
            <div className="km-label mt-0.5 font-mono-digits text-xs text-slate-600 dark:text-[var(--text-muted)]">
              {formatUSD(activeMetrics.grossSalesKHR, rate)} · {activeMetrics.activeOrderCount}{' '}
              {bi('orders', 'សំបុត្រ', lang)}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-[var(--border-hairline)] bg-slate-50/80 dark:bg-[var(--bg-subtle)] p-3.5">
            <div className="km-label text-[11px] font-semibold uppercase tracking-wider text-slate-600 dark:text-[var(--text-muted)]">
              {bi('Net Collected', 'ប្រាក់សុទ្ធ', lang)}
            </div>
            <div className="mt-1.5 font-mono-digits text-2xl font-bold text-slate-900 dark:text-[var(--text-primary)]">
              {formatKHR(activeMetrics.netCollectedKHR)}
            </div>
            <div className="km-label mt-0.5 font-mono-digits text-xs text-slate-600 dark:text-[var(--text-muted)]">
              {bi('Cash:', 'សាច់ប្រាក់៖', lang)} {formatKHR(activeMetrics.cashCollectedKHR)} ·{' '}
              {bi('Credit:', 'ជំពាក់៖', lang)} {formatKHR(activeMetrics.creditIssuedKHR)}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-[var(--border-hairline)] bg-slate-50/80 dark:bg-[var(--bg-subtle)] p-3.5">
            <div className="km-label text-[11px] font-semibold uppercase tracking-wider text-slate-600 dark:text-[var(--text-muted)]">
              {bi('Total Settlement Rebates', 'ប្រាក់ត្រូវសងសរុប', lang)}
            </div>
            <div className="mt-1.5 font-mono-digits text-2xl font-bold text-[var(--status-warning-fg)]">
              {formatKHR(activeMetrics.totalSettlementKHR)}
            </div>
            <div className="mt-0.5 font-mono-digits text-xs text-slate-600 dark:text-[var(--text-muted)]">
              {formatUSD(activeMetrics.totalSettlementKHR, rate)}
            </div>
          </div>

          <div
            className={`rounded-xl border p-3.5 ${
              activeMetrics.netProfitKHR >= 0
                ? 'border-emerald-200 bg-emerald-50/60 dark:border-emerald-800/60 dark:bg-emerald-950/25'
                : 'border-rose-200 bg-rose-50/60 dark:border-rose-800/60 dark:bg-rose-950/25'
            }`}
          >
            <div className="km-label text-[11px] font-semibold uppercase tracking-wider text-slate-700 dark:text-slate-300">
              {activeMetrics.netProfitKHR >= 0
                ? bi('Operator Net Margin', 'ចំណេញសុទ្ធហាង', lang)
                : bi('Operator Net Deficit', 'ខាតសុទ្ធហាង', lang)}
            </div>
            <div
              className={`mt-1.5 font-mono-digits text-2xl font-bold ${
                activeMetrics.netProfitKHR >= 0
                  ? 'text-[var(--status-success-fg)]'
                  : 'text-[var(--status-danger-fg)]'
              }`}
            >
              {formatMoney(activeMetrics.netProfitKHR, rate, settings.currencyDisplay)}
            </div>
            <div className="km-label mt-0.5 text-xs font-semibold text-slate-600 dark:text-[var(--text-muted)]">
              {activeMetrics.netProfitKHR >= 0
                ? bi('SURPLUS', 'ចំណេញ', lang)
                : bi('DEFICIT', 'ខាត', lang)}
            </div>
          </div>
        </div>

        {/* Side-by-side 4:30 PM vs 6:30 PM Comparison when Combined */}
        {scope === 'COMBINED' && (
          <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
            {[
              {
                title: bi('4:30 PM Afternoon (Session 1)', 'ម៉ោង 4:30 រសៀល (វគ្គ ១)', lang),
                m: pmMetrics,
              },
              {
                title: bi('6:30 PM Evening (Session 2)', 'ម៉ោង 6:30 ល្ងាច (វគ្គ ២)', lang),
                m: evMetrics,
              },
            ].map(({ title, m }) => (
              <div
                key={title}
                className="rounded-xl border border-slate-200 dark:border-[var(--border-hairline)] bg-slate-50/60 dark:bg-[var(--bg-subtle)] p-3.5"
              >
                <div className="flex items-center justify-between border-b border-slate-200 dark:border-[var(--border-hairline)] pb-2">
                  <span className="km-label text-xs font-bold text-slate-900 dark:text-[var(--text-primary)]">
                    {title}
                  </span>
                  <span className="km-label text-[11px] font-semibold text-slate-500 dark:text-[var(--text-muted)] tabular-nums">
                    {m.isSettled
                      ? bi('Settled', 'ទូទាត់រួច', lang)
                      : bi('Pre-Settle', 'មិនទាន់ទូទាត់', lang)}{' '}
                    · {m.activeOrderCount} {bi('orders', 'សំបុត្រ', lang)}
                  </span>
                </div>
                <div className="mt-2.5 grid grid-cols-3 gap-2 text-xs">
                  <div>
                    <div className="km-label text-[11px] text-slate-500 dark:text-[var(--text-muted)]">
                      {bi('Net Sales', 'លក់សុទ្ធ', lang)}
                    </div>
                    <div className="font-mono-digits text-sm font-bold text-slate-900 dark:text-[var(--text-primary)]">
                      {formatKHR(m.netCollectedKHR)}
                    </div>
                  </div>
                  <div>
                    <div className="km-label text-[11px] text-slate-500 dark:text-[var(--text-muted)]">
                      {bi('Settlement', 'សងត្រូវ', lang)}
                    </div>
                    <div className="font-mono-digits text-sm font-bold text-[var(--status-warning-fg)]">
                      {formatKHR(m.totalSettlementKHR)}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="km-label text-[11px] text-slate-500 dark:text-[var(--text-muted)]">
                      {bi('Net P&L', 'ចំណេញ/ខាត', lang)}
                    </div>
                    <div
                      className={`font-mono-digits text-sm font-bold ${
                        m.netProfitKHR >= 0
                          ? 'text-[var(--status-success-fg)]'
                          : 'text-[var(--status-danger-fg)]'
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

      {/* Money Flow Sankey Infographic */}
      <MoneyFlowSankey
        grossSalesKHR={activeMetrics.grossSalesKHR}
        discountKHR={activeMetrics.discountTotalKHR}
        netSalesKHR={activeMetrics.netCollectedKHR}
        cashCollectedKHR={activeMetrics.cashCollectedKHR}
        creditIssuedKHR={activeMetrics.creditIssuedKHR}
        settlementKHR={activeMetrics.totalSettlementKHR}
        netProfitKHR={activeMetrics.netProfitKHR}
        isSettled={activeMetrics.isSettled}
        exchangeRate={rate}
        languageMode={lang}
      />

      {/* Primary Financial Trend Chart (7D/30D/MTD/YTD/ALL + Chart|Table Toggle) & Aging Receivables */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <section className="lg:col-span-8 ledger-card rounded-2xl border border-slate-200 dark:border-[var(--border-hairline)] bg-white dark:bg-[var(--bg-surface)] p-4 sm:p-5">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 dark:border-[var(--border-hairline)] pb-3.5">
            <div>
              <div className="flex items-center gap-2">
                <TrendingUp className="h-4 w-4 text-[#0265DC] dark:text-[#d4b170]" aria-hidden="true" />
                <h3 className="apple-display km-label text-sm font-bold text-slate-900 dark:text-[var(--text-primary)]">
                  {bi(
                    'Financial Trend · Sales vs. Payouts & Net Margin',
                    'និន្នាការហិរញ្ញវត្ថុ · ចំណូលធៀបនឹងប្រាក់សង និងចំណេញសុទ្ធ',
                    lang
                  )}
                </h3>
              </div>
              <p className="km-label mt-0.5 text-xs text-slate-500 dark:text-[var(--text-muted)]">
                {bi(
                  `${periodRollup.daysCount} days · Avg ${formatKHR(periodRollup.avgDailySales)}/day`,
                  `${periodRollup.daysCount} ថ្ងៃ · មធ្យម ${formatKHR(periodRollup.avgDailySales)}/ថ្ងៃ`,
                  lang
                )}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {/* Date Range Selector: 7D | 30D | MTD | YTD | ALL */}
              <div
                role="group"
                aria-label={bi('Analytics date range', 'ជ្រើសរើសរយៈពេលវិភាគ', lang)}
                className="inline-flex items-center gap-0.5 rounded-xl border border-slate-200 dark:border-[var(--border-hairline)] bg-slate-100 dark:bg-[var(--bg-subtle)] p-1"
              >
                {(
                  [
                    { id: '7D', label: '7D' },
                    { id: '30D', label: '30D' },
                    { id: 'MTD', label: 'MTD' },
                    { id: 'DEC', label: "DEC '26" },
                    { id: 'JAN', label: "JAN '27" },
                    { id: 'YTD', label: 'YTD' },
                    { id: 'ALL', label: 'ALL' },
                  ] as const
                ).map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    aria-pressed={dateRange === preset.id}
                    onClick={() => {
                      setDateRange(preset.id);
                      setHoveredIdx(null);
                    }}
                    className={`apple-btn-press min-h-[28px] rounded-lg px-2.5 font-mono text-[11px] font-bold transition-colors whitespace-nowrap ${
                      dateRange === preset.id
                        ? 'bg-[#0265DC] text-white shadow-xs dark:bg-[#d4b170] dark:text-[#0b0e14]'
                        : 'text-slate-600 dark:text-[var(--text-secondary)] hover:text-slate-900'
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              {/* Chart | Table View Toggle */}
              <div
                role="group"
                aria-label={bi('Chart or table view', 'ប្តូរទម្រង់ក្រាហ្វ ឬតារាង', lang)}
                className="inline-flex items-center gap-0.5 rounded-xl border border-slate-200 dark:border-[var(--border-hairline)] bg-slate-100 dark:bg-[var(--bg-subtle)] p-1"
              >
                <button
                  type="button"
                  aria-pressed={chartViewMode === 'CHART'}
                  onClick={() => setChartViewMode('CHART')}
                  className={`apple-btn-press inline-flex min-h-[28px] items-center gap-1 rounded-lg px-2.5 text-[11px] font-semibold ${
                    chartViewMode === 'CHART'
                      ? 'bg-white text-[#0265DC] shadow-xs dark:bg-[var(--bg-surface)] dark:text-[#d4b170]'
                      : 'text-slate-600 dark:text-[var(--text-secondary)]'
                  }`}
                >
                  <BarChart2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span className="km-label">{bi('Chart', 'ក្រាហ្វ', lang)}</span>
                </button>
                <button
                  type="button"
                  aria-pressed={chartViewMode === 'TABLE'}
                  onClick={() => setChartViewMode('TABLE')}
                  className={`apple-btn-press inline-flex min-h-[28px] items-center gap-1 rounded-lg px-2.5 text-[11px] font-semibold ${
                    chartViewMode === 'TABLE'
                      ? 'bg-white text-[#0265DC] shadow-xs dark:bg-[var(--bg-surface)] dark:text-[#d4b170]'
                      : 'text-slate-600 dark:text-[var(--text-secondary)]'
                  }`}
                >
                  <TableIcon className="h-3.5 w-3.5" aria-hidden="true" />
                  <span className="km-label">{bi('Table', 'តារាង', lang)}</span>
                </button>
              </div>
            </div>
          </div>

          {/* Period Summary Strip */}
          <div className="mt-3 grid grid-cols-3 gap-2.5 rounded-xl border border-slate-200 dark:border-[var(--border-hairline)] bg-slate-50/70 dark:bg-[var(--bg-subtle)] p-3 text-xs">
            <div>
              <div className="km-label text-[11px] font-semibold text-slate-500 dark:text-[var(--text-muted)]">
                {bi(`${dateRange} Net Sales`, `លក់សុទ្ធ (${dateRange})`, lang)}
              </div>
              <div className="mt-0.5 font-mono text-sm font-bold text-[#0265DC] dark:text-[#d4b170] tabular-nums">
                {formatKHR(periodRollup.totalSales)}
              </div>
            </div>
            <div>
              <div className="km-label text-[11px] font-semibold text-slate-500 dark:text-[var(--text-muted)]">
                {bi(`${dateRange} Payouts`, `ប្រាក់សង (${dateRange})`, lang)}
              </div>
              <div className="mt-0.5 font-mono text-sm font-bold text-amber-700 dark:text-amber-300 tabular-nums">
                {formatKHR(periodRollup.totalPayout)}
              </div>
            </div>
            <div className="text-right">
              <div className="km-label text-[11px] font-semibold text-slate-500 dark:text-[var(--text-muted)]">
                {bi(`${dateRange} Net Surplus`, `ចំណេញសុទ្ធ (${dateRange})`, lang)}
              </div>
              <div
                className={`mt-0.5 font-mono text-sm font-bold tabular-nums ${
                  periodRollup.totalProfit >= 0
                    ? 'text-emerald-700 dark:text-emerald-300'
                    : 'text-rose-700 dark:text-rose-300'
                }`}
              >
                {periodRollup.totalProfit >= 0 ? '+' : ''}
                {formatKHR(periodRollup.totalProfit)}
              </div>
            </div>
          </div>

          {chartViewMode === 'CHART' ? (
            <div className="mt-3 space-y-2.5">
              {/* Interactive Cursor Inspection Bar */}
              {activeHoverDay && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 dark:border-[var(--border-hairline)] bg-white dark:bg-[var(--bg-subtle)] px-3 py-2 text-xs">
                  <span className="font-mono font-bold text-slate-900 dark:text-[var(--text-primary)]">
                    {activeHoverDay.date}
                  </span>
                  <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums">
                    <span className="text-[#0265DC] dark:text-blue-300 font-semibold">
                      4:30: {formatCompactKHR(activeHoverDay.pmNet)}
                    </span>
                    <span className="text-slate-600 dark:text-slate-300 font-semibold">
                      6:30: {formatCompactKHR(activeHoverDay.evNet)}
                    </span>
                    <span className="text-amber-700 dark:text-amber-300 font-semibold">
                      {bi('Pay:', 'សង៖', lang)} {formatCompactKHR(activeHoverDay.totalSettlement)}
                    </span>
                    <span
                      className={`font-bold ${
                        activeHoverDay.netProfit >= 0
                          ? 'text-emerald-700 dark:text-emerald-300'
                          : 'text-rose-700 dark:text-rose-300'
                      }`}
                    >
                      {activeHoverDay.netProfit >= 0 ? '+' : ''}
                      {formatCompactKHR(activeHoverDay.netProfit)}
                    </span>
                  </div>
                </div>
              )}

              {/* Dual-Series SVG Chart */}
              <div
                role="region"
                aria-label={bi('Daily revenue vs settlement chart', 'ក្រាហ្វប្រាក់ចំណូលប្រចាំថ្ងៃ', lang)}
                tabIndex={0}
                className="overflow-x-auto"
              >
                <svg
                  viewBox={`0 0 ${chartW} ${chartH}`}
                  className="h-56 w-full min-w-[520px]"
                  onMouseLeave={() => setHoveredIdx(null)}
                >
                  {/* Horizontal Gridlines */}
                  {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
                    const y = padT + plotH * (1 - frac);
                    return (
                      <g key={frac}>
                        <line
                          x1={padL}
                          y1={y}
                          x2={chartW - padR}
                          y2={y}
                          stroke="currentColor"
                          className="text-slate-200 dark:text-slate-800"
                          strokeDasharray={frac === 0 ? undefined : '3 3'}
                        />
                        <text
                          x={padL - 6}
                          y={y + 3}
                          textAnchor="end"
                          className="fill-slate-500 dark:fill-slate-400 font-mono text-[9.5px]"
                        >
                          {formatCompactKHR(Math.round(maxChartVal * frac))}
                        </text>
                      </g>
                    );
                  })}

                  {/* Bars for Net Sales & Payouts per day */}
                  {historySeries.map((day, idx) => {
                    const step = plotW / Math.max(1, historySeries.length);
                    const barGroupW = Math.max(5, Math.min(20, step * 0.7));
                    const cx = padL + step * idx + step / 2;
                    const salesH = (day.totalNet / maxChartVal) * plotH;
                    const payoutH = (day.totalSettlement / maxChartVal) * plotH;
                    const isActive = hoveredIdx === idx;
                    const isDimmed = hoveredIdx !== null && !isActive;
                    const labelStep = Math.max(1, Math.ceil(historySeries.length / 7));
                    const isLast = idx === historySeries.length - 1;
                    const tooCloseToLast =
                      !isLast &&
                      historySeries.length > 10 &&
                      historySeries.length - 1 - idx < Math.max(2, Math.ceil(labelStep * 0.6));
                    const showLabel =
                      historySeries.length <= 10 ||
                      idx === 0 ||
                      isLast ||
                      (!tooCloseToLast && idx % labelStep === 0);

                    return (
                      <g
                        key={day.date}
                        onMouseEnter={() => setHoveredIdx(idx)}
                        className="cursor-pointer"
                      >
                        {isActive && (
                          <>
                            <rect
                              x={cx - step / 2}
                              y={padT}
                              width={step}
                              height={plotH}
                              rx={4}
                              className="fill-blue-500/8 dark:fill-amber-400/10"
                            />
                            <line
                              x1={cx}
                              y1={padT}
                              x2={cx}
                              y2={padT + plotH}
                              stroke="currentColor"
                              strokeDasharray="2 2"
                              className="text-blue-400/60 dark:text-amber-300/50"
                            />
                          </>
                        )}
                        {/* Total Net Sales Bar */}
                        <rect
                          x={cx - barGroupW / 2}
                          y={padT + plotH - salesH}
                          width={barGroupW * 0.54}
                          height={Math.max(1, salesH)}
                          rx={2.5}
                          opacity={isDimmed ? 0.55 : 1}
                          className={
                            isActive
                              ? 'fill-[#0052B4] dark:fill-[#e2c285]'
                              : 'fill-[#0265DC] dark:fill-[#d4b170]'
                          }
                        />
                        {/* Settlement Payout Bar */}
                        <rect
                          x={cx - barGroupW / 2 + barGroupW * 0.58}
                          y={padT + plotH - payoutH}
                          width={barGroupW * 0.42}
                          height={Math.max(0, payoutH)}
                          rx={2.5}
                          opacity={isDimmed ? 0.55 : 1}
                          className={isActive ? 'fill-amber-600' : 'fill-amber-500'}
                        />
                        {showLabel && (
                          <text
                            x={cx}
                            y={chartH - 8}
                            textAnchor="middle"
                            className={`font-mono text-[9.5px] ${
                              isActive
                                ? 'fill-slate-900 dark:fill-white font-bold'
                                : 'fill-slate-500 dark:fill-slate-400'
                            }`}
                          >
                            {day.shortDate}
                          </text>
                        )}
                      </g>
                    );
                  })}

                  {/* Net Margin Line + Color-Coded Surplus/Deficit Markers */}
                  {historySeries.length > 1 && (
                    <g pointerEvents="none">
                      <polyline
                        fill="none"
                        stroke="#0F766E"
                        strokeWidth="1.75"
                        strokeLinejoin="round"
                        strokeLinecap="round"
                        opacity="0.85"
                        points={historySeries
                          .map((day, idx) => {
                            const step = plotW / Math.max(1, historySeries.length);
                            const x = padL + step * idx + step / 2;
                            const clamped = Math.max(0, day.netProfit);
                            const y = padT + plotH - (clamped / maxChartVal) * plotH;
                            return `${x},${y}`;
                          })
                          .join(' ')}
                      />
                      {historySeries.map((day, idx) => {
                        const step = plotW / Math.max(1, historySeries.length);
                        const x = padL + step * idx + step / 2;
                        const clamped = Math.max(0, day.netProfit);
                        const y = padT + plotH - (clamped / maxChartVal) * plotH;
                        const isActive = hoveredIdx === idx;
                        const isLoss = day.netProfit < 0;
                        if (!isActive && !isLoss && historySeries.length > 14) return null;
                        return (
                          <circle
                            key={`dot-${day.date}`}
                            cx={x}
                            cy={y}
                            r={isActive ? 4 : isLoss ? 2.8 : 2.5}
                            fill={isLoss ? '#DC2626' : '#0F766E'}
                            stroke="#ffffff"
                            strokeWidth="1.25"
                          />
                        );
                      })}
                    </g>
                  )}
                </svg>

                {/* Legend */}
                <div className="km-label mt-1 flex flex-wrap items-center gap-4 text-[11px] font-semibold text-slate-600 dark:text-[var(--text-muted)]">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="inline-block h-2.5 w-2.5 rounded-xs bg-[#0265DC] dark:bg-[#d4b170]" />
                    {bi('Net Sales (4:30 + 6:30)', 'លក់សុទ្ធ (4:30 + 6:30)', lang)}
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="inline-block h-2.5 w-2.5 rounded-xs bg-amber-500" />
                    {bi('Settlement Payouts', 'ប្រាក់សងសរុប', lang)}
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="inline-block h-0.5 w-4 rounded-full bg-[#0F766E]" />
                    {bi('Net Margin Line', 'ខ្សែចំណេញសុទ្ធ', lang)}
                  </span>
                </div>
              </div>
            </div>
          ) : (
            /* Raw Period Data Table View */
            <div className="mt-3 max-h-72 overflow-y-auto overflow-x-auto rounded-xl border border-slate-200 dark:border-[var(--border-hairline)]">
              <table className="w-full min-w-[520px] text-left text-xs">
                <thead className="sticky top-0 bg-slate-50 dark:bg-[var(--bg-subtle)]">
                  <tr className="km-label border-b border-slate-200 dark:border-[var(--border-hairline)] text-[11px] font-semibold text-slate-600 dark:text-[var(--text-muted)]">
                    <th className="px-3 py-2">{bi('Date', 'កាលបរិច្ឆេទ', lang)}</th>
                    <th className="px-3 py-2 text-right">{bi('4:30 PM Net', 'សុទ្ធ 4:30', lang)}</th>
                    <th className="px-3 py-2 text-right">{bi('6:30 PM Net', 'សុទ្ធ 6:30', lang)}</th>
                    <th className="px-3 py-2 text-right">{bi('Payouts', 'ប្រាក់សង', lang)}</th>
                    <th className="px-3 py-2 text-right">{bi('Net Margin', 'ចំណេញសុទ្ធ', lang)}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-[var(--border-hairline)] font-mono tabular-nums">
                  {[...historySeries].reverse().map((day) => (
                    <tr key={day.date} className="hover:bg-slate-50 dark:hover:bg-[var(--bg-subtle)]">
                      <td className="px-3 py-2 font-semibold text-slate-900 dark:text-[var(--text-primary)]">
                        {day.date}
                      </td>
                      <td className="px-3 py-2 text-right text-slate-700 dark:text-[var(--text-secondary)]">
                        {formatKHR(day.pmNet)}
                      </td>
                      <td className="px-3 py-2 text-right text-slate-700 dark:text-[var(--text-secondary)]">
                        {formatKHR(day.evNet)}
                      </td>
                      <td className="px-3 py-2 text-right text-amber-700 dark:text-amber-300">
                        {formatKHR(day.totalSettlement)}
                      </td>
                      <td
                        className={`px-3 py-2 text-right font-bold ${
                          day.netProfit >= 0
                            ? 'text-emerald-700 dark:text-emerald-300'
                            : 'text-rose-700 dark:text-rose-300'
                        }`}
                      >
                        {day.netProfit >= 0 ? '+' : ''}
                        {formatKHR(day.netProfit)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Right Col (4 Cols): Aging Receivables + Needs Attention + Channel Breakdown */}
        <div className="lg:col-span-4 space-y-4">
          {/* Aging Receivables (0-7d, 8-30d, 30d+) & Needs Attention Queue */}
          <section className="ledger-card rounded-2xl border border-slate-200 dark:border-[var(--border-hairline)] bg-white dark:bg-[var(--bg-surface)] p-4 sm:p-5 space-y-3.5">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-[var(--border-hairline)] pb-2.5">
              <div className="flex items-center gap-2">
                <Clock className="h-4 w-4 text-amber-700 dark:text-amber-300" aria-hidden="true" />
                <h3 className="apple-display km-label text-sm font-bold text-slate-900 dark:text-[var(--text-primary)]">
                  {bi('Aging Receivables', 'អាយុកាលបំណុលជំពាក់', lang)}
                </h3>
              </div>
              <span className="font-mono text-xs font-bold text-amber-800 dark:text-amber-300 tabular-nums">
                {formatKHR(agingAnalysis.totalReceivable)}
              </span>
            </div>

            <div className="grid grid-cols-3 gap-2">
              {[
                {
                  label: bi('0–7 Days', '០–៧ ថ្ងៃ', lang),
                  val: agingAnalysis.bucket0to7,
                  tone: 'border-emerald-200 bg-emerald-50/50 text-emerald-800 dark:border-emerald-800/60 dark:bg-emerald-950/25 dark:text-emerald-300',
                },
                {
                  label: bi('8–30 Days', '៨–៣០ ថ្ងៃ', lang),
                  val: agingAnalysis.bucket8to30,
                  tone: 'border-amber-200 bg-amber-50/50 text-amber-800 dark:border-amber-800/60 dark:bg-amber-950/25 dark:text-amber-300',
                },
                {
                  label: bi('30+ Days', 'លើស ៣០ ថ្ងៃ', lang),
                  val: agingAnalysis.bucket30Plus,
                  tone: 'border-rose-200 bg-rose-50/50 text-rose-800 dark:border-rose-800/60 dark:bg-rose-950/25 dark:text-rose-300',
                },
              ].map((b) => (
                <div key={b.label} className={`rounded-xl border p-2.5 ${b.tone}`}>
                  <div className="km-label text-[10.5px] font-semibold">{b.label}</div>
                  <div className="mt-1 font-mono text-xs font-bold tabular-nums">
                    {formatCompactKHR(b.val)}
                  </div>
                </div>
              ))}
            </div>

            {/* Needs Attention Queue */}
            <div className="space-y-1.5 pt-1">
              <div className="km-label flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-[var(--text-muted)]">
                <AlertCircle className="h-3.5 w-3.5 text-amber-600" aria-hidden="true" />
                {bi('Needs Attention · Top Open Balances', 'ត្រូវតាមដាន · ជំពាក់ច្រើនជាងគេ', lang)}
              </div>

              {agingAnalysis.needsAttention.length === 0 ? (
                <div className="km-label rounded-xl bg-slate-50 dark:bg-[var(--bg-subtle)] p-3 text-center text-xs text-slate-500">
                  {bi('All credit accounts settled.', 'គណនីជំពាក់ទាំងអស់បានទូទាត់រួច។', lang)}
                </div>
              ) : (
                agingAnalysis.needsAttention.map((row) => (
                  <div
                    key={row.buyer.id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 dark:border-[var(--border-hairline)] bg-slate-50/70 dark:bg-[var(--bg-subtle)] px-3 py-2"
                  >
                    <div className="min-w-0">
                      <div className="km-label truncate text-xs font-bold text-slate-900 dark:text-[var(--text-primary)]">
                        {row.buyer.name.replace(/\s*\(\d+%\)\s*$/g, '')}
                      </div>
                      <div className="font-mono text-[11px] font-semibold text-amber-800 dark:text-amber-300 tabular-nums">
                        {formatKHR(row.netBalanceDueFromBuyerKHR)}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => openSettleForBuyer(row)}
                      className="apple-btn-press km-label min-h-[30px] shrink-0 rounded-lg bg-[#0F766E] px-2.5 text-[11px] font-semibold text-white hover:bg-[#115E59]"
                    >
                      {bi('Collect', 'ប្រមូលប្រាក់', lang)}
                    </button>
                  </div>
                ))
              )}
            </div>
          </section>

          {/* Sales Breakdown by Post & 2D / 3D Mix */}
          <section className="ledger-card rounded-2xl border border-slate-200 dark:border-[var(--border-hairline)] bg-white dark:bg-[var(--bg-surface)] p-4 sm:p-5 space-y-4">
            <div>
              <h3 className="apple-display km-label text-sm font-bold text-slate-900 dark:text-[var(--text-primary)]">
                {scope === 'EV_1830'
                  ? bi('Volume by Post (A, B, C, D, Lo)', 'ទំហំលក់តាមប៉ុស្តិ៍ (A, B, C, D, ឡូ)', lang)
                  : bi('Volume by Post (A–D, F, I, N, Lo)', 'ទំហំលក់តាមប៉ុស្តិ៍ (A–D, F, I, N, ឡូ)', lang)}
              </h3>
              <div className="mt-3 space-y-2">
                {(() => {
                  const visiblePosts = scope === 'EV_1830' ? EV_POSTS : ALL_POSTS;
                  const totalChannelSum =
                    Object.values(breakdown.byPost).reduce((a, b) => a + b, 0) +
                    breakdown.loVolumeKHR;
                  return (
                    <>
                      {visiblePosts.map((p) => {
                        const val = breakdown.byPost[p];
                        const pct =
                          totalChannelSum > 0 ? Math.round((val / totalChannelSum) * 100) : 0;
                        return (
                          <div key={p}>
                            <div className="flex justify-between text-xs font-medium text-slate-700 dark:text-slate-300">
                              <span className="km-label">
                                {lang === 'KM' ? POST_LABELS[p].km : POST_LABELS[p].en}
                              </span>
                              <span className="font-mono-digits">
                                {formatCompactKHR(val)} ({pct}%)
                              </span>
                            </div>
                            <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-[var(--bg-subtle)]">
                              <div
                                className="progress-spring h-full rounded-full bg-[#0265DC] dark:bg-[#d4b170]"
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                          </div>
                        );
                      })}
                      <div>
                        <div className="flex justify-between text-xs font-medium text-slate-700 dark:text-slate-300">
                          <span className="km-label">{bi('Lo', 'ឡូ', lang)}</span>
                          <span className="font-mono-digits">
                            {formatCompactKHR(breakdown.loVolumeKHR)} (
                            {totalChannelSum > 0
                              ? Math.round((breakdown.loVolumeKHR / totalChannelSum) * 100)
                              : 0}
                            %)
                          </span>
                        </div>
                        <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-[var(--bg-subtle)]">
                          <div
                            className="progress-spring h-full rounded-full bg-[#0F766E]"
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

            <div className="border-t border-slate-200 dark:border-[var(--border-hairline)] pt-3.5">
              <h3 className="apple-display km-label text-sm font-bold text-slate-900 dark:text-[var(--text-primary)]">
                {bi('2D vs. 3D Mix', 'សមាមាត្រ ២ លេខ និង ៣ លេខ', lang)}
              </h3>
              <div className="mt-2.5 grid grid-cols-2 gap-2.5">
                <div className="rounded-xl border border-slate-200 dark:border-[var(--border-hairline)] bg-slate-50 dark:bg-[var(--bg-subtle)] p-2.5">
                  <div className="km-label text-[11px] font-semibold text-slate-500 dark:text-[var(--text-muted)]">
                    {bi('2D (2 Digits)', '២ លេខ (2D)', lang)}
                  </div>
                  <div className="mt-1 font-mono-digits text-sm font-bold text-slate-900 dark:text-[var(--text-primary)]">
                    {formatKHR(breakdown.grossT2)}
                  </div>
                  <div className="text-[11px] font-semibold text-slate-500 dark:text-[var(--text-muted)] tabular-nums">
                    {breakdown.total > 0
                      ? `${Math.round((breakdown.grossT2 / breakdown.total) * 100)}%`
                      : '0%'}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 dark:border-[var(--border-hairline)] bg-slate-50 dark:bg-[var(--bg-subtle)] p-2.5">
                  <div className="km-label text-[11px] font-semibold text-slate-500 dark:text-[var(--text-muted)]">
                    {bi('3D (3 Digits)', '៣ លេខ (3D)', lang)}
                  </div>
                  <div className="mt-1 font-mono-digits text-sm font-bold text-slate-900 dark:text-[var(--text-primary)]">
                    {formatKHR(breakdown.grossT3)}
                  </div>
                  <div className="text-[11px] font-semibold text-slate-500 dark:text-[var(--text-muted)] tabular-nums">
                    {breakdown.total > 0
                      ? `${Math.round((breakdown.grossT3 / breakdown.total) * 100)}%`
                      : '0%'}
                  </div>
                </div>
              </div>
            </div>
          </section>
        </div>
      </div>

      <CashflowCustomerLedger
        lang={lang}
        buyerSummaries={buyerSummaries}
        visibleBuyerSummaries={visibleBuyerSummaries}
        buyerFilter={buyerFilter}
        onChangeBuyerFilter={setBuyerFilter}
        onOpenSettleModal={openSettleForBuyer}
        payments={payments}
        reversePromptId={reversePromptId}
        reverseReasonInput={reverseReasonInput}
        reverseError={reverseError}
        onOpenReversePrompt={(paymentId) => {
          setReversePromptId(paymentId);
          setReverseReasonInput('');
          setReverseError(null);
        }}
        onChangeReverseReason={(value) => {
          setReverseReasonInput(value);
          setReverseError(null);
        }}
        onCancelReversePrompt={() => setReversePromptId(null)}
        onConfirmReversePayment={(paymentId, reason) => {
          try {
            onReversePayment(paymentId, reason);
            setReversePromptId(null);
            setReverseError(null);
          } catch (error) {
            setReverseError(
              error instanceof Error
                ? error.message
                : bi('Unable to reverse this payment.', 'មិនអាចត្រឡប់ការទូទាត់នេះបានទេ។', lang)
            );
          }
        }}
      />

      <SettlementPaymentModal
        lang={lang}
        summary={activeModalBuyerSummary}
        amountInput={settleAmountInput}
        noteInput={settleNoteInput}
        errorMessage={settleError}
        amountValid={activeModalAmountValid}
        availableBalanceKHR={activeModalBalance}
        allocationPreview={activeModalAllocationPreview}
        onChangeAmount={(value) => {
          setSettleAmountInput(value);
          setSettleError(null);
        }}
        onChangeNote={setSettleNoteInput}
        onClose={() => setSettleModalBuyerId(null)}
        onSubmit={() => {
          if (!activeModalBuyerSummary) return;
          const amt = Number(settleAmountInput);
          const balance = activeModalBuyerSummary.netBalanceDueFromBuyerKHR;
          if (!Number.isSafeInteger(amt) || amt <= 0) {
            setSettleError(
              bi(
                'Enter a positive whole-riel amount.',
                'សូមបញ្ចូលចំនួនទឹកប្រាក់ជាចំនួនគត់វិជ្ជមាន។',
                lang
              )
            );
            return;
          }
          if (amt > Math.abs(balance)) {
            setSettleError(
              bi(
                `Amount cannot exceed the current balance of ${formatKHR(Math.abs(balance))}.`,
                `ទឹកប្រាក់មិនអាចលើសពីសមតុល្យបច្ចុប្បន្ន ${formatKHR(Math.abs(balance))} ឡើយ។`,
                lang
              )
            );
            return;
          }
          const dir = balance > 0 ? 'COLLECT_CREDIT' : 'PAY_SETTLEMENT';
          try {
            onRecordPayment(
              activeModalBuyerSummary.buyer,
              amt,
              dir,
              settleNoteInput || bi('Cash settlement', 'ទូទាត់សាច់ប្រាក់', lang)
            );
            setSettleError(null);
            setSettleModalBuyerId(null);
          } catch (error) {
            setSettleError(
              error instanceof Error
                ? error.message
                : bi('Unable to record this payment.', 'មិនអាចកត់ត្រាការទូទាត់នេះបានទេ។', lang)
            );
          }
        }}
      />

      <DailyClosingPrintModal
        isOpen={showClosingModal}
        onClose={() => setShowClosingModal(false)}
        selectedDate={selectedDate}
        scope={scope}
        orders={orders}
        windowResults={windowResults}
        buyers={buyers}
        payments={payments}
        settings={settings}
      />
    </div>
  );
};
