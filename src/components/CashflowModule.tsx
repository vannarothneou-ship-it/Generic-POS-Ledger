import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  BarChart2,
  Check,
  Clock,
  Copy,
  Table as TableIcon,
  TrendingUp,
} from 'lucide-react';
import { DailyClosingPrintModal } from './DailyClosingPrintModal';
import { CashflowCustomerLedger } from './cashflow/CashflowCustomerLedger';
import { SettlementPaymentModal } from './cashflow/SettlementPaymentModal';
import { MoneyFlowSankey } from './charts/MoneyFlowSankey';
import { WeeklyRhythmChart } from './charts/WeeklyRhythmChart';
import {
  ALL_POSTS,
  AppSettings,
  BatchOrder,
  BuyerProfile,
  EV_POSTS,
  LedgerPayment,
  POST_LABELS,
  SESSION_CONFIGS,
  SessionId,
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
  selectedSession?: SessionId;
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
  selectedSession = 'PM_1630',
  buyers,
  orders,
  windowResults,
  payments,
  settings,
  onRecordPayment,
  onReversePayment,
}) => {
  const lang = settings.languageMode;
  const rate = settings.exchangeRateKHRPerUSD;
  const sessionCfg = SESSION_CONFIGS[selectedSession] ?? SESSION_CONFIGS.PM_1630;

  const [viewMode, setViewMode] = useState<'SESSION' | 'DAILY'>('SESSION');
  const scope: CashflowScope =
    viewMode === 'DAILY'
      ? 'COMBINED'
      : selectedSession === 'EV_1830'
        ? 'EV_1830'
        : 'PM_1630';
  const [dateRange, setDateRange] = useState<DateRangePreset>('30D');
  const [chartViewMode, setChartViewMode] = useState<'CHART' | 'TABLE'>('CHART');
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const [buyerFilter, setBuyerFilter] = useState<'ALL' | 'OPEN_BALANCE'>('ALL');
  const [agingBucketFilter, setAgingBucketFilter] = useState<'ALL' | '0_7' | '8_30' | '30_PLUS'>('ALL');
  const [settleModalBuyerId, setSettleModalBuyerId] = useState<string | null>(null);
  const [settleAmountInput, setSettleAmountInput] = useState<string>('');
  const [settleNoteInput, setSettleNoteInput] = useState<string>('');
  const [settleError, setSettleError] = useState<string | null>(null);

  const [reversePromptId, setReversePromptId] = useState<string | null>(null);
  const [reverseReasonInput, setReverseReasonInput] = useState<string>('');
  const [reverseError, setReverseError] = useState<string | null>(null);
  const [showClosingModal, setShowClosingModal] = useState<boolean>(false);
  const [copiedDebtorId, setCopiedDebtorId] = useState<string | null>(null);

  const loRuleInput = settings.loRuleBySession ?? settings.loRuleConfig;

  const safeOrders = useMemo(() => {
    return orders
      .filter((o) => o && typeof o.id === 'string' && Array.isArray(o.lines))
      .map((o) => {
        const gross = Math.max(0, Math.round(Number(o.grossTotalKHR) || 0));
        const disc = Math.min(gross, Math.max(0, Math.round(Number(o.discountAmountKHR) || 0)));
        const net = Math.max(0, gross - disc);
        const paid =
          o.paymentMode === 'CASH'
            ? net
            : Math.min(net, Math.max(0, Math.round(Number(o.paidAmountKHR) || 0)));
        if (
          gross === o.grossTotalKHR &&
          disc === o.discountAmountKHR &&
          net === o.netTotalKHR &&
          paid === o.paidAmountKHR
        ) {
          return o;
        }
        return {
          ...o,
          grossTotalKHR: gross,
          discountAmountKHR: disc,
          netTotalKHR: net,
          paidAmountKHR: paid,
        };
      });
  }, [orders]);

  const { pmMetrics, evMetrics, activeMetrics: baseActiveMetrics } = useMemo(
    () =>
      selectCashflowSummary(
        safeOrders,
        windowResults,
        selectedDate,
        scope,
        loRuleInput
      ),
    [safeOrders, windowResults, selectedDate, scope, loRuleInput]
  );

  // Support ALL VN & KH sessions selected in the top navigation bar (not just 4:30 / 6:30)
  const activeMetrics = useMemo(() => {
    if (viewMode === 'SESSION') {
      try {
        return computeSessionMetrics(
          selectedDate,
          selectedSession,
          safeOrders,
          windowResults[getWindowKey(selectedDate, selectedSession)],
          loRuleInput
        );
      } catch {
        return baseActiveMetrics;
      }
    }
    // Daily Combined across ALL sessions active on selectedDate
    const daySessions = Array.from(
      new Set(safeOrders.filter((o) => o.date === selectedDate).map((o) => o.session))
    );
    if (daySessions.length === 0) return baseActiveMetrics;
    let grossSalesKHR = 0;
    let discountTotalKHR = 0;
    let netCollectedKHR = 0;
    let cashCollectedKHR = 0;
    let creditIssuedKHR = 0;
    let totalSettlementKHR = 0;
    let activeOrderCount = 0;
    let isSettled = false;
    for (const sId of daySessions) {
      if (!(sId in SESSION_CONFIGS)) continue;
      try {
        const m = computeSessionMetrics(
          selectedDate,
          sId,
          safeOrders,
          windowResults[getWindowKey(selectedDate, sId)],
          loRuleInput
        );
        grossSalesKHR += m.grossSalesKHR;
        discountTotalKHR += m.discountTotalKHR;
        netCollectedKHR += m.netCollectedKHR;
        cashCollectedKHR += m.cashCollectedKHR;
        creditIssuedKHR += m.creditIssuedKHR;
        totalSettlementKHR += m.totalSettlementKHR;
        activeOrderCount += m.activeOrderCount;
        if (m.isSettled) isSettled = true;
      } catch {
        // skip malformed session
      }
    }
    return {
      ...baseActiveMetrics,
      grossSalesKHR,
      discountTotalKHR,
      netCollectedKHR,
      cashCollectedKHR,
      creditIssuedKHR,
      totalSettlementKHR,
      netProfitKHR: netCollectedKHR - totalSettlementKHR,
      activeOrderCount,
      isSettled,
    };
  }, [viewMode, selectedDate, selectedSession, safeOrders, windowResults, loRuleInput, baseActiveMetrics]);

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

    const ordersByDateSession = new Map<string, Map<SessionId, BatchOrder[]>>();
    for (const order of safeOrders) {
      if (!(order.session in SESSION_CONFIGS)) continue;
      let bySess = ordersByDateSession.get(order.date);
      if (!bySess) {
        bySess = new Map();
        ordersByDateSession.set(order.date, bySess);
      }
      const bucket = bySess.get(order.session);
      if (bucket) bucket.push(order);
      else bySess.set(order.session, [order]);
    }

    return dateList.map((dISO) => {
      const bySess = ordersByDateSession.get(dISO);
      let pmNet = 0;
      let evAndOtherNet = 0;
      let totalSettlement = 0;
      if (bySess) {
        for (const [sId, sessOrders] of bySess.entries()) {
          try {
            const m = computeSessionMetrics(
              dISO,
              sId,
              sessOrders,
              windowResults[getWindowKey(dISO, sId)],
              loRuleInput
            );
            if (sId === 'PM_1630') pmNet += m.netCollectedKHR;
            else evAndOtherNet += m.netCollectedKHR;
            totalSettlement += m.totalSettlementKHR;
          } catch {
            // isolate any malformed window
          }
        }
      }
      const totalNet = pmNet + evAndOtherNet;
      return {
        date: dISO,
        shortDate: dISO.slice(5),
        pmNet,
        evNet: evAndOtherNet,
        totalNet,
        totalSettlement,
        netProfit: totalNet - totalSettlement,
      };
    });
  }, [dateRange, selectedDate, orders, windowResults, loRuleInput]);

  const sparklineSalesPoints = useMemo(() => {
    const slice = historySeries.slice(-7).map((d) => d.totalNet);
    if (slice.length < 2) return '';
    const max = Math.max(1, ...slice);
    const min = Math.min(0, ...slice);
    const span = Math.max(1, max - min);
    return slice
      .map((v, i) => {
        const x = (i / (slice.length - 1)) * 68;
        const y = 20 - ((v - min) / span) * 18;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
  }, [historySeries]);

  const sparklinePayoutPoints = useMemo(() => {
    const slice = historySeries.slice(-7).map((d) => d.totalSettlement);
    if (slice.length < 2) return '';
    const max = Math.max(1, ...slice);
    return slice
      .map((v, i) => {
        const x = (i / (slice.length - 1)) * 68;
        const y = 20 - (v / max) * 18;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
  }, [historySeries]);

  const periodRollup = useMemo(() => {
    const totalSales = historySeries.reduce((s, d) => s + d.totalNet, 0);
    const totalPayout = historySeries.reduce((s, d) => s + d.totalSettlement, 0);
    const totalProfit = historySeries.reduce((s, d) => s + d.netProfit, 0);
    const activeList = historySeries.filter((d) => d.totalNet > 0);
    const activeDays = Math.max(1, activeList.length);
    const winDays = activeList.filter((d) => d.netProfit >= 0).length;
    const bestDay = activeList.reduce<(typeof historySeries)[number] | null>(
      (best, d) => (!best || d.netProfit > best.netProfit ? d : best),
      null
    );
    const worstDay = activeList.reduce<(typeof historySeries)[number] | null>(
      (worst, d) => (!worst || d.netProfit < worst.netProfit ? d : worst),
      null
    );
    return {
      totalSales,
      totalPayout,
      totalProfit,
      avgDailySales: Math.round(totalSales / activeDays),
      daysCount: historySeries.length,
      activeDayCount: activeList.length,
      winDays,
      winRatePct: activeList.length > 0 ? Math.round((winDays / activeList.length) * 100) : 0,
      bestDay,
      worstDay,
    };
  }, [historySeries]);

  const handleExportPeriodCsv = () => {
    const headers = ['Date', 'Session_430_Net_KHR', 'Session_630_Net_KHR', 'Total_Net_KHR', 'Total_Payout_KHR', 'Net_Profit_KHR'];
    const rows = historySeries.map((d) => [
      d.date,
      d.pmNet,
      d.evNet,
      d.totalNet,
      d.totalSettlement,
      d.netProfit,
    ]);
    const csv = [headers, ...rows].map((r) => r.join(',')).join('\n');
    const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `cashflow-${dateRange.toLowerCase()}-${selectedDate}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleCopyDebtReminder = async (
    buyerId: string,
    name: string,
    amountKHR: number,
    maxAgeDays: number
  ) => {
    const cleanName = name.replace(/\s*\(\d+%\)\s*$/g, '');
    const msg =
      lang === 'EN'
        ? `Balance Reminder — ${cleanName}: Open balance ${formatKHR(amountKHR)} (${formatUSD(amountKHR, rate)}), oldest invoice ${maxAgeDays}d ago. Thank you!`
        : `ជម្រាបសួរ ${cleanName} — សូមជូនដំណឹងសមតុល្យជំពាក់សរុប ${formatKHR(amountKHR)} (${formatUSD(amountKHR, rate)}) · វិក្កយបត្រចាស់បំផុត ${maxAgeDays} ថ្ងៃ។ សូមអរគុណ!`;
    try {
      await navigator.clipboard.writeText(msg);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = msg;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    setCopiedDebtorId(buyerId);
    window.setTimeout(() => setCopiedDebtorId((cur) => (cur === buyerId ? null : cur)), 1600);
  };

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

  const buyerSummaries = useMemo(() => {
    try {
      return computeCustomerLedgerSummaries(
        buyers,
        safeOrders,
        windowResults,
        payments,
        loRuleInput
      );
    } catch {
      return [];
    }
  }, [buyers, safeOrders, windowResults, payments, loRuleInput]);

  const visibleBuyerSummaries = useMemo(() => {
    if (buyerFilter === 'OPEN_BALANCE') {
      return buyerSummaries.filter((b) => Math.abs(b.netBalanceDueFromBuyerKHR) > 0);
    }
    return buyerSummaries;
  }, [buyerSummaries, buyerFilter]);

  // Aging Receivables (0-7d, 8-30d, 30d+) & Needs Attention Queue (unified data source)
  const agingAnalysis = useMemo(() => {
    let bucket0to7 = 0;
    let bucket8to30 = 0;
    let bucket30Plus = 0;

    const summaryByBuyerId = new Map(buyerSummaries.map((row) => [row.buyer.id, row]));
    const buyerById = new Map(buyers.map((b) => [b.id, b]));
    const perBuyer = new Map<
      string,
      {
        buyerId: string;
        name: string;
        totalUnpaid: number;
        bucket0to7: number;
        bucket8to30: number;
        bucket30Plus: number;
        maxAgeDays: number;
        summary?: (typeof buyerSummaries)[number];
      }
    >();

    for (const o of orders) {
      if (o.status !== 'ACTIVE' || o.paymentMode !== 'CREDIT') continue;
      const unpaid = Math.max(0, o.netTotalKHR - o.paidAmountKHR);
      if (unpaid <= 0) continue;
      const ageDays = Math.max(0, daysBetweenISO(o.date, selectedDate));
      const existing = perBuyer.get(o.buyerId) ?? {
        buyerId: o.buyerId,
        name: buyerById.get(o.buyerId)?.name ?? o.buyerName,
        totalUnpaid: 0,
        bucket0to7: 0,
        bucket8to30: 0,
        bucket30Plus: 0,
        maxAgeDays: 0,
        summary: summaryByBuyerId.get(o.buyerId),
      };
      existing.totalUnpaid += unpaid;
      existing.maxAgeDays = Math.max(existing.maxAgeDays, ageDays);

      if (ageDays <= 7) {
        bucket0to7 += unpaid;
        existing.bucket0to7 += unpaid;
      } else if (ageDays <= 30) {
        bucket8to30 += unpaid;
        existing.bucket8to30 += unpaid;
      } else {
        bucket30Plus += unpaid;
        existing.bucket30Plus += unpaid;
      }
      perBuyer.set(o.buyerId, existing);
    }

    const totalReceivable = Math.max(0, bucket0to7 + bucket8to30 + bucket30Plus);
    const allDebtors = Array.from(perBuyer.values()).sort(
      (a, b) => b.totalUnpaid - a.totalUnpaid
    );

    const filteredDebtors = allDebtors
      .filter((d) => {
        if (agingBucketFilter === '0_7') return d.bucket0to7 > 0;
        if (agingBucketFilter === '8_30') return d.bucket8to30 > 0;
        if (agingBucketFilter === '30_PLUS') return d.bucket30Plus > 0;
        return d.totalUnpaid > 0;
      })
      .map((d) => ({
        ...d,
        displayAmount:
          agingBucketFilter === '0_7'
            ? d.bucket0to7
            : agingBucketFilter === '8_30'
              ? d.bucket8to30
              : agingBucketFilter === '30_PLUS'
                ? d.bucket30Plus
                : d.totalUnpaid,
      }))
      .sort((a, b) => b.displayAmount - a.displayAmount)
      .slice(0, 5);

    return {
      bucket0to7,
      bucket8to30,
      bucket30Plus,
      totalReceivable,
      debtors: filteredDebtors,
    };
  }, [orders, selectedDate, buyerSummaries, buyers, agingBucketFilter]);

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
      {/* Clean Header (Synced to Top Navigation Session; no duplicate 4:30/6:30 or unused buttons) */}
      <section className="ledger-card rounded-2xl border border-slate-200 dark:border-[var(--border-hairline)] bg-white dark:bg-[var(--bg-surface)] p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="apple-display km-label text-base font-bold text-slate-900 dark:text-[var(--text-primary)]">
              {bi('Cashflow & Daily Ledger', 'របាយការណ៍ហិរញ្ញវត្ថុ និងជំពាក់', lang)}
            </h2>
            <p className="km-label text-xs text-slate-500 dark:text-[var(--text-muted)]">
              {selectedDate} ·{' '}
              {viewMode === 'SESSION'
                ? sessionCfg.sourceName
                : bi('All sessions combined today', 'សរុបគ្រប់ម៉ោងទាំងអស់ប្រចាំថ្ងៃ', lang)}
            </p>
          </div>

          <div className="inline-flex items-center gap-0.5 rounded-xl border border-slate-200 dark:border-[var(--border-hairline)] bg-slate-100 dark:bg-[var(--bg-subtle)] p-1">
            <button
              type="button"
              aria-pressed={viewMode === 'SESSION'}
              onClick={() => setViewMode('SESSION')}
              className={`apple-btn-press km-label min-h-[32px] rounded-lg px-3 text-xs font-semibold tabular-nums whitespace-nowrap transition-colors ${
                viewMode === 'SESSION'
                  ? 'bg-[#0265DC] text-white shadow-xs dark:bg-[#d4b170] dark:text-[#0b0e14]'
                  : 'text-slate-700 dark:text-[var(--text-secondary)]'
              }`}
            >
              {bi(`Session (${sessionCfg.windowTimeLabel})`, `វគ្គនេះ (${sessionCfg.windowTimeLabel})`, lang)}
            </button>
            <button
              type="button"
              aria-pressed={viewMode === 'DAILY'}
              onClick={() => setViewMode('DAILY')}
              className={`apple-btn-press km-label min-h-[32px] rounded-lg px-3 text-xs font-semibold tabular-nums whitespace-nowrap transition-colors ${
                viewMode === 'DAILY'
                  ? 'bg-[#0265DC] text-white shadow-xs dark:bg-[#d4b170] dark:text-[#0b0e14]'
                  : 'text-slate-700 dark:text-[var(--text-secondary)]'
              }`}
            >
              {bi('Full Day (All)', 'សរុបប្រចាំថ្ងៃ (ទាំងអស់)', lang)}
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
            <div className="flex items-center justify-between gap-2">
              <div className="km-label text-[11px] font-semibold uppercase tracking-wider text-slate-600 dark:text-[var(--text-muted)]">
                {bi('Net Collected', 'ប្រាក់សុទ្ធ', lang)}
              </div>
              {sparklineSalesPoints && (
                <svg width="70" height="22" viewBox="0 0 70 22" aria-hidden="true" className="shrink-0">
                  <polyline
                    fill="none"
                    stroke="#2563EB"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    points={sparklineSalesPoints}
                  />
                </svg>
              )}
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
            <div className="flex items-center justify-between gap-2">
              <div className="km-label text-[11px] font-semibold uppercase tracking-wider text-slate-600 dark:text-[var(--text-muted)]">
                {bi('Total Settlement Rebates', 'ប្រាក់ត្រូវសងសរុប', lang)}
              </div>
              {sparklinePayoutPoints && (
                <svg width="70" height="22" viewBox="0 0 70 22" aria-hidden="true" className="shrink-0">
                  <polyline
                    fill="none"
                    stroke="#F59E0B"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    points={sparklinePayoutPoints}
                  />
                </svg>
              )}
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

      {/* Balanced 3-Stage Cash Flow & Net Profit Sankey */}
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
        scopeLabel={selectedDate}
      />

      {/* Primary Financial Trend Chart (7D/30D/MTD/YTD/ALL + Chart|Table Toggle) & Aging Receivables */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <section className="lg:col-span-8 ledger-card rounded-2xl border border-slate-200 dark:border-[var(--border-hairline)] bg-white dark:bg-[var(--bg-surface)] p-4 sm:p-5">
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 dark:border-[var(--border-hairline)] pb-3.5">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <TrendingUp className="h-4 w-4 text-[#2563EB] dark:text-[#d4b170]" aria-hidden="true" />
                <h3 className="apple-display km-label text-sm font-bold text-slate-900 dark:text-[var(--text-primary)]">
                  {bi(
                    'Financial Trend · Sales vs. Payouts & Net Margin',
                    'និន្នាការហិរញ្ញវត្ថុ · ចំណូលធៀបនឹងប្រាក់សង និងចំណេញសុទ្ធ',
                    lang
                  )}
                </h3>
                <span className="font-mono-digits rounded-full border border-slate-200 dark:border-[var(--border-hairline)] bg-slate-100 dark:bg-[var(--bg-subtle)] px-2 py-0.5 text-[10.5px] font-semibold text-slate-600 dark:text-[var(--text-secondary)]">
                  {dateRange}
                </span>
              </div>
              <p className="km-label mt-0.5 text-xs text-slate-500 dark:text-[var(--text-muted)]">
                {bi(
                  `${periodRollup.daysCount} days · Avg ${formatKHR(periodRollup.avgDailySales)}/day`,
                  `${periodRollup.daysCount} ថ្ងៃ · មធ្យម ${formatKHR(periodRollup.avgDailySales)}/ថ្ងៃ`,
                  lang
                )}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 max-w-full">
              {/* Date Range Selector: Horizontally Scrollable on Mobile, 40px+ Touch Targets */}
              <div
                role="group"
                aria-label={bi('Analytics date range', 'ជ្រើសរើសរយៈពេលវិភាគ', lang)}
                className="no-scrollbar inline-flex max-w-full overflow-x-auto items-center gap-0.5 rounded-xl border border-slate-200 dark:border-[var(--border-hairline)] bg-slate-100 dark:bg-[var(--bg-subtle)] p-1"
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
                    className={`apple-btn-press numeric-arial-500 min-h-[36px] sm:min-h-[30px] rounded-lg px-2.5 text-[11.5px] transition-colors whitespace-nowrap ${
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

          {/* Period Summary Strip with USD Sub-Values & Payout Ratio Badge */}
          {(() => {
            const periodPayoutRatio =
              periodRollup.totalSales > 0
                ? Math.round((periodRollup.totalPayout / periodRollup.totalSales) * 1000) / 10
                : 0;
            const highPayout = periodPayoutRatio >= 100;
            return (
              <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-3 rounded-xl border border-slate-200 dark:border-[var(--border-hairline)] bg-slate-50/70 dark:bg-[var(--bg-subtle)] p-3 text-xs">
                <div>
                  <div className="km-label text-[11px] font-semibold text-slate-500 dark:text-[var(--text-muted)]">
                    {bi(`Net Sales (${dateRange})`, `លក់សុទ្ធ (${dateRange})`, lang)}
                  </div>
                  <div className="mt-0.5 font-mono-digits text-sm font-bold text-[#2563EB] dark:text-[#60A5FA] tabular-nums">
                    {formatKHR(periodRollup.totalSales)}
                  </div>
                  <div className="font-mono-digits text-[11px] text-slate-500 tabular-nums">
                    {formatUSD(periodRollup.totalSales, rate)}
                  </div>
                </div>
                <div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="km-label text-[11px] font-semibold text-slate-500 dark:text-[var(--text-muted)]">
                      {bi(`Payouts (${dateRange})`, `ប្រាក់សង (${dateRange})`, lang)}
                    </span>
                    <span
                      className={`font-mono-digits rounded-full px-1.5 py-0.5 text-[10px] font-bold tabular-nums ${
                        highPayout
                          ? 'bg-rose-100 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300'
                          : 'bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300'
                      }`}
                    >
                      {bi('Ratio', 'អត្រាសង', lang)} {periodPayoutRatio}%
                    </span>
                  </div>
                  <div className="mt-0.5 font-mono-digits text-sm font-bold text-[#D97706] dark:text-amber-300 tabular-nums">
                    {formatKHR(periodRollup.totalPayout)}
                  </div>
                  <div className="font-mono-digits text-[11px] text-slate-500 tabular-nums">
                    {formatUSD(periodRollup.totalPayout, rate)}
                  </div>
                </div>
                <div className="sm:text-right">
                  <div className="km-label text-[11px] font-semibold text-slate-500 dark:text-[var(--text-muted)]">
                    {periodRollup.totalProfit >= 0
                      ? bi(`Net Profit (${dateRange})`, `ចំណេញសុទ្ធ (${dateRange})`, lang)
                      : bi(`Net Loss (${dateRange})`, `ខាតសុទ្ធ (${dateRange})`, lang)}
                  </div>
                  <div
                    className={`mt-0.5 font-mono-digits text-sm font-bold tabular-nums ${
                      periodRollup.totalProfit >= 0
                        ? 'text-[#10B981] dark:text-emerald-300'
                        : 'text-[#EF4444] dark:text-rose-300'
                    }`}
                  >
                    {periodRollup.totalProfit >= 0 ? '+' : ''}
                    {formatKHR(periodRollup.totalProfit)}
                  </div>
                  <div className="font-mono-digits text-[11px] text-slate-500 tabular-nums">
                    {formatUSD(periodRollup.totalProfit, rate)}
                  </div>
                </div>
                {periodRollup.activeDayCount > 0 && (
                  <div className="sm:col-span-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/80 dark:border-[var(--border-hairline)] pt-2 text-[11px]">
                    <span className="km-label font-mono-digits font-semibold text-slate-600 dark:text-[var(--text-secondary)]">
                      {bi('Profitable Days', 'ថ្ងៃចំណេញ', lang)}:{' '}
                      <strong className="text-emerald-600 dark:text-emerald-400">
                        {periodRollup.winDays}/{periodRollup.activeDayCount} ({periodRollup.winRatePct}%)
                      </strong>
                    </span>
                    <div className="flex flex-wrap items-center gap-3 font-mono-digits tabular-nums">
                      {periodRollup.bestDay && (
                        <span className="km-label text-emerald-600 dark:text-emerald-400 font-semibold">
                          {bi('Best', 'ល្អបំផុត', lang)}: {periodRollup.bestDay.shortDate} (
                          {periodRollup.bestDay.netProfit >= 0 ? '+' : ''}
                          {formatCompactKHR(periodRollup.bestDay.netProfit)})
                        </span>
                      )}
                      {periodRollup.worstDay && periodRollup.worstDay.date !== periodRollup.bestDay?.date && (
                        <span className="km-label text-rose-600 dark:text-rose-400 font-semibold">
                          {bi('Worst', 'ធ្ងន់បំផុត', lang)}: {periodRollup.worstDay.shortDate} (
                          {periodRollup.worstDay.netProfit >= 0 ? '+' : ''}
                          {formatCompactKHR(periodRollup.worstDay.netProfit)})
                        </span>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })()}

          <div className="min-h-[372px]">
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

              {/* Synchronized 2-Pane SVG Chart: Top (Stacked 4:30+6:30 Sales vs. Payouts) + Bottom (Diverging Net Profit/Loss) */}
              {(() => {
                const dualChartH = 296;
                const topPadT = 14;
                const topPlotH = 148;
                const paneGap = 24;
                const botTop = topPadT + topPlotH + paneGap;
                const botPlotH = 82;
                const botZeroY = botTop + botPlotH / 2;
                const rawMaxAbsProfit = Math.max(
                  10_000,
                  ...historySeries.map((d) => Math.abs(d.netProfit))
                );
                const niceMaxProfit = (() => {
                  const rough = rawMaxAbsProfit;
                  const mag = Math.pow(10, Math.floor(Math.log10(rough)));
                  const res = rough / mag;
                  const nice = res <= 1 ? 1 : res <= 2 ? 2 : res <= 5 ? 5 : 10;
                  return nice * mag;
                })();
                const avgY =
                  periodRollup.avgDailySales > 0
                    ? topPadT + topPlotH - Math.min(1, periodRollup.avgDailySales / maxChartVal) * topPlotH
                    : null;
                const step = plotW / Math.max(1, historySeries.length);
                const labelStep = Math.max(1, Math.ceil(historySeries.length / 7));

                return (
                  <div
                    role="region"
                    aria-label={bi(
                      'Synchronized daily revenue vs settlement and diverging profit/loss chart',
                      'ក្រាហ្វប្រាក់ចំណូល ប្រាក់សង និងចំណេញ/ខាតប្រចាំថ្ងៃ',
                      lang
                    )}
                    tabIndex={0}
                    className="overflow-x-auto"
                  >
                    <svg
                      viewBox={`0 0 ${chartW} ${dualChartH}`}
                      className="h-[296px] w-full min-w-[540px] touch-pan-y"
                      onMouseLeave={() => setHoveredIdx(null)}
                      onPointerMove={(e) => {
                        const rect = e.currentTarget.getBoundingClientRect();
                        if (rect.width <= 0 || historySeries.length === 0) return;
                        const relX = ((e.clientX - rect.left) / rect.width) * chartW;
                        const idx = Math.floor((relX - padL) / step);
                        if (idx >= 0 && idx < historySeries.length) {
                          setHoveredIdx(idx);
                        }
                      }}
                    >
                      {/* TOP PANE: Horizontal Gridlines */}
                      {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
                        const y = topPadT + topPlotH * (1 - frac);
                        return (
                          <g key={`top-${frac}`}>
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

                      {/* Daily Average Reference Line */}
                      {avgY !== null && (
                        <g pointerEvents="none">
                          <line
                            x1={padL}
                            y1={avgY}
                            x2={chartW - padR}
                            y2={avgY}
                            stroke="#2563EB"
                            strokeWidth="1"
                            strokeDasharray="4 3"
                            opacity="0.55"
                          />
                          <text
                            x={chartW - padR}
                            y={avgY - 3}
                            textAnchor="end"
                            className="fill-[#2563EB] dark:fill-[#60A5FA] font-mono text-[8.5px] font-semibold"
                          >
                            {bi('Avg', 'មធ្យម', lang)} {formatCompactKHR(periodRollup.avgDailySales)}
                          </text>
                        </g>
                      )}

                      {/* BOTTOM PANE: Diverging Profit/Loss Header & Zero Baseline */}
                      <text
                        x={padL}
                        y={botTop - 7}
                        className="fill-slate-500 dark:fill-slate-400 text-[9.5px] font-semibold"
                      >
                        {bi('Net Profit / Loss (0 ៛ Baseline)', 'ចំណេញ/ខាតសុទ្ធ (បន្ទាត់គោល 0 ៛)', lang)}
                      </text>
                      {[
                        { label: `+${formatCompactKHR(niceMaxProfit)}`, y: botTop },
                        { label: '0 ៛', y: botZeroY },
                        { label: `-${formatCompactKHR(niceMaxProfit)}`, y: botTop + botPlotH },
                      ].map((tick) => (
                        <g key={tick.label}>
                          <line
                            x1={padL}
                            y1={tick.y}
                            x2={chartW - padR}
                            y2={tick.y}
                            stroke="currentColor"
                            className={
                              tick.label === '0 ៛'
                                ? 'text-slate-400 dark:text-slate-600'
                                : 'text-slate-200 dark:text-slate-800'
                            }
                            strokeWidth={tick.label === '0 ៛' ? 1.25 : 1}
                            strokeDasharray={tick.label === '0 ៛' ? undefined : '3 3'}
                          />
                          <text
                            x={padL - 6}
                            y={tick.y + 3}
                            textAnchor="end"
                            className="fill-slate-500 dark:fill-slate-400 font-mono text-[9px]"
                          >
                            {tick.label}
                          </text>
                        </g>
                      ))}

                      {/* Synchronized Daily Columns across BOTH Panes */}
                      {historySeries.map((day, idx) => {
                        const barGroupW = Math.max(5, Math.min(20, step * 0.72));
                        const cx = padL + step * idx + step / 2;
                        const pmH = (day.pmNet / maxChartVal) * topPlotH;
                        const evH = (day.evNet / maxChartVal) * topPlotH;
                        const payoutH = (day.totalSettlement / maxChartVal) * topPlotH;
                        const salesW = barGroupW * 0.54;
                        const payoutW = barGroupW * 0.4;
                        const salesX = cx - barGroupW / 2;
                        const payoutX = salesX + salesW + barGroupW * 0.06;

                        const profitFrac = Math.min(1, Math.abs(day.netProfit) / niceMaxProfit);
                        const profitBarH = Math.max(day.netProfit === 0 ? 0 : 2, profitFrac * (botPlotH / 2 - 2));
                        const profitBarY = day.netProfit >= 0 ? botZeroY - profitBarH : botZeroY;
                        const profitBarW = Math.max(4, Math.min(14, step * 0.56));

                        const isActive = hoveredIdx === idx;
                        const isDimmed = hoveredIdx !== null && !isActive;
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
                            {/* Unified Hover Column & Crosshair spanning both panes */}
                            <rect
                              x={cx - step / 2}
                              y={topPadT}
                              width={step}
                              height={botTop + botPlotH - topPadT}
                              fill="transparent"
                            />
                            {isActive && (
                              <>
                                <rect
                                  x={cx - step / 2}
                                  y={topPadT}
                                  width={step}
                                  height={topPlotH}
                                  rx={3}
                                  className="fill-blue-500/8 dark:fill-blue-400/12"
                                />
                                <rect
                                  x={cx - step / 2}
                                  y={botTop}
                                  width={step}
                                  height={botPlotH}
                                  rx={3}
                                  className="fill-blue-500/8 dark:fill-blue-400/12"
                                />
                                <line
                                  x1={cx}
                                  y1={topPadT}
                                  x2={cx}
                                  y2={botTop + botPlotH}
                                  stroke="#2563EB"
                                  strokeDasharray="2 2"
                                  opacity="0.45"
                                />
                              </>
                            )}

                            {/* TOP PANE: Stacked Sales Bar (4:30 Blue 600 bottom + 6:30 Blue 400 top) */}
                            {day.pmNet > 0 && (
                              <rect
                                x={salesX}
                                y={topPadT + topPlotH - pmH}
                                width={salesW}
                                height={Math.max(1, pmH)}
                                rx={1.5}
                                fill="#2563EB"
                                opacity={isDimmed ? 0.45 : 1}
                              />
                            )}
                            {day.evNet > 0 && (
                              <rect
                                x={salesX}
                                y={topPadT + topPlotH - pmH - evH}
                                width={salesW}
                                height={Math.max(1, evH)}
                                rx={1.5}
                                fill="#60A5FA"
                                opacity={isDimmed ? 0.45 : 1}
                              />
                            )}

                            {/* TOP PANE: Amber Payout Comparison Bar */}
                            {day.totalSettlement > 0 && (
                              <rect
                                x={payoutX}
                                y={topPadT + topPlotH - payoutH}
                                width={payoutW}
                                height={Math.max(1, payoutH)}
                                rx={1.5}
                                fill="#F59E0B"
                                opacity={isDimmed ? 0.45 : 1}
                              />
                            )}

                            {/* BOTTOM PANE: Diverging Profit (+) / Loss (-) Bar */}
                            {profitBarH > 0 && (
                              <rect
                                x={cx - profitBarW / 2}
                                y={profitBarY}
                                width={profitBarW}
                                height={profitBarH}
                                rx={2}
                                fill={day.netProfit >= 0 ? '#10B981' : '#EF4444'}
                                opacity={isDimmed ? 0.45 : 1}
                              />
                            )}

                            {/* Shared X-Axis Date Labels */}
                            {showLabel && (
                              <text
                                x={cx}
                                y={dualChartH - 6}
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
                    </svg>

                    {/* Decoupled Legend */}
                    <div className="km-label mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-semibold text-slate-600 dark:text-[var(--text-muted)]">
                      <span className="inline-flex items-center gap-1.5">
                        <span className="inline-block h-2.5 w-2.5 rounded-xs bg-[#2563EB]" />
                        {bi('4:30 Sales', 'លក់ 4:30', lang)}
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="inline-block h-2.5 w-2.5 rounded-xs bg-[#60A5FA]" />
                        {bi('6:30 & Other', 'លក់ 6:30 & ផ្សេងៗ', lang)}
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="inline-block h-2.5 w-2.5 rounded-xs bg-[#F59E0B]" />
                        {bi('Payouts', 'ប្រាក់សង', lang)}
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="inline-block h-2.5 w-2.5 rounded-xs bg-[#10B981]" />
                        {bi('Profit (+)', 'ចំណេញ (+)', lang)}
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="inline-block h-2.5 w-2.5 rounded-xs bg-[#EF4444]" />
                        {bi('Loss (-)', 'ខាត (-)', lang)}
                      </span>
                    </div>
                  </div>
                );
              })()}
              <WeeklyRhythmChart series={historySeries} languageMode={lang} />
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
          </div>
        </section>

        {/* Right Col (4 Cols): Aging Receivables + Needs Attention + Channel Breakdown */}
        <div className="lg:col-span-4 space-y-4">
          {/* Aging Receivables (0-7d, 8-30d, 30d+) & Needs Attention Queue */}
          <section className="ledger-card rounded-2xl border border-slate-200 dark:border-[var(--border-hairline)] bg-white dark:bg-[var(--bg-surface)] p-4 sm:p-5 space-y-3.5">
            <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-200 dark:border-[var(--border-hairline)] pb-2.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <Clock className="h-4 w-4 text-[#D97706] dark:text-amber-300" aria-hidden="true" />
                <h3 className="apple-display km-label text-sm font-bold text-slate-900 dark:text-[var(--text-primary)]">
                  {bi('Aging Receivables', 'អាយុកាលបំណុលជំពាក់', lang)}
                </h3>
                <span className="km-label rounded-full border border-slate-200 dark:border-[var(--border-hairline)] bg-slate-100 dark:bg-[var(--bg-subtle)] px-2 py-0.5 text-[10px] font-semibold text-slate-600 dark:text-[var(--text-secondary)]">
                  {bi('All-Time Open', 'សរុបបច្ចុប្បន្ន', lang)}
                </span>
              </div>
              <div className="text-right">
                <div className="font-mono-digits text-xs font-bold text-[#D97706] dark:text-amber-300 tabular-nums">
                  {formatKHR(agingAnalysis.totalReceivable)}
                </div>
                <div className="font-mono-digits text-[10.5px] text-slate-500 tabular-nums">
                  {formatUSD(agingAnalysis.totalReceivable, rate)}
                </div>
              </div>
            </div>

            {/* 100% Stacked Distribution Bar */}
            {(() => {
              const tot = Math.max(1, agingAnalysis.totalReceivable);
              const p0 = agingAnalysis.totalReceivable > 0 ? Math.round((agingAnalysis.bucket0to7 / tot) * 1000) / 10 : 0;
              const p8 = agingAnalysis.totalReceivable > 0 ? Math.round((agingAnalysis.bucket8to30 / tot) * 1000) / 10 : 0;
              const p30 = agingAnalysis.totalReceivable > 0 ? Math.max(0, Math.round((100 - p0 - p8) * 10) / 10) : 0;
              return (
                <div className="space-y-2.5">
                  <div
                    role="img"
                    aria-label={bi(
                      `Debt distribution: ${p0}% 0-7d, ${p8}% 8-30d, ${p30}% 30+d`,
                      `ការបែងចែកបំណុល៖ ០-៧ថ្ងៃ ${p0}%, ៨-៣០ថ្ងៃ ${p8}%, លើស៣០ថ្ងៃ ${p30}%`,
                      lang
                    )}
                    className="flex h-2 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800"
                  >
                    {p0 > 0 && <div className="h-full bg-[#10B981] transition-all" style={{ width: `${p0}%` }} />}
                    {p8 > 0 && <div className="h-full bg-[#F59E0B] transition-all" style={{ width: `${p8}%` }} />}
                    {p30 > 0 && <div className="h-full bg-[#EF4444] transition-all" style={{ width: `${p30}%` }} />}
                  </div>

                  {/* Interactive Filterable Bucket Cards */}
                  <div className="grid grid-cols-3 gap-2">
                    {(
                      [
                        {
                          id: '0_7',
                          label: bi('0–7 Days', '០–៧ ថ្ងៃ', lang),
                          val: agingAnalysis.bucket0to7,
                          pct: p0,
                          tone: 'border-emerald-200 bg-emerald-50/60 text-emerald-800 dark:border-emerald-800/60 dark:bg-emerald-950/25 dark:text-emerald-300',
                          ring: 'ring-2 ring-[#10B981]',
                        },
                        {
                          id: '8_30',
                          label: bi('8–30 Days', '៨–៣០ ថ្ងៃ', lang),
                          val: agingAnalysis.bucket8to30,
                          pct: p8,
                          tone: 'border-amber-200 bg-amber-50/60 text-amber-800 dark:border-amber-800/60 dark:bg-amber-950/25 dark:text-amber-300',
                          ring: 'ring-2 ring-[#F59E0B]',
                        },
                        {
                          id: '30_PLUS',
                          label: bi('30+ Days', 'លើស ៣០ ថ្ងៃ', lang),
                          val: agingAnalysis.bucket30Plus,
                          pct: p30,
                          tone: 'border-rose-200 bg-rose-50/60 text-rose-800 dark:border-rose-800/60 dark:bg-rose-950/25 dark:text-rose-300',
                          ring: 'ring-2 ring-[#EF4444]',
                        },
                      ] as const
                    ).map((b) => {
                      const active = agingBucketFilter === b.id;
                      return (
                        <button
                          key={b.id}
                          type="button"
                          aria-pressed={active}
                          onClick={() =>
                            setAgingBucketFilter((prev) => (prev === b.id ? 'ALL' : b.id))
                          }
                          className={`apple-btn-press rounded-xl border p-2 text-left transition-all ${b.tone} ${
                            active ? b.ring : 'hover:opacity-90'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1">
                            <span className="km-label text-[10px] font-semibold">{b.label}</span>
                            <span className="font-mono-digits text-[9.5px] font-bold opacity-80">
                              {b.pct}%
                            </span>
                          </div>
                          <div className="mt-1 font-mono-digits text-xs font-bold tabular-nums">
                            {formatCompactKHR(b.val)}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })()}

            {/* Needs Attention Queue (Synced with Aging Buckets) */}
            <div className="space-y-1.5 pt-1">
              <div className="flex items-center justify-between gap-2">
                <div className="km-label flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-[var(--text-muted)]">
                  <AlertCircle className="h-3.5 w-3.5 text-[#D97706]" aria-hidden="true" />
                  {bi('Needs Attention · Top Open Balances', 'ត្រូវតាមដាន · ជំពាក់ច្រើនជាងគេ', lang)}
                </div>
                {agingBucketFilter !== 'ALL' && (
                  <button
                    type="button"
                    onClick={() => setAgingBucketFilter('ALL')}
                    className="km-label text-[10.5px] font-semibold text-[#2563EB] hover:underline"
                  >
                    {bi('Show all', 'បង្ហាញទាំងអស់', lang)}
                  </button>
                )}
              </div>

              {agingAnalysis.totalReceivable === 0 ? (
                <div className="km-label rounded-xl bg-slate-50 dark:bg-[var(--bg-subtle)] p-3 text-center text-xs text-slate-500">
                  {bi('All credit accounts settled.', 'គណនីជំពាក់ទាំងអស់បានទូទាត់រួច។', lang)}
                </div>
              ) : agingAnalysis.debtors.length === 0 ? (
                <div className="km-label rounded-xl bg-slate-50 dark:bg-[var(--bg-subtle)] p-3 text-center text-xs text-slate-500">
                  {bi('No open credit in this aging bucket.', 'គ្មានបំណុលក្នុងចន្លោះថ្ងៃនេះទេ។', lang)}
                </div>
              ) : (
                agingAnalysis.debtors.map((row) => {
                  const ageTone =
                    row.maxAgeDays > 30
                      ? 'bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300'
                      : row.maxAgeDays > 7
                        ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                        : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300';
                  return (
                    <div
                      key={row.buyerId}
                      className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 dark:border-[var(--border-hairline)] bg-slate-50/70 dark:bg-[var(--bg-subtle)] px-3 py-2"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="km-label truncate text-xs font-bold text-slate-900 dark:text-[var(--text-primary)]">
                            {row.name.replace(/\s*\(\d+%\)\s*$/g, '')}
                          </span>
                          <span
                            className={`font-mono-digits shrink-0 rounded-full px-1.5 py-0.5 text-[9.5px] font-bold ${ageTone}`}
                          >
                            {row.maxAgeDays}d
                          </span>
                        </div>
                        <div className="mt-0.5 flex items-center gap-2 font-mono-digits tabular-nums">
                          <span className="text-[11.5px] font-bold text-[#D97706] dark:text-amber-300">
                            {formatKHR(row.displayAmount)}
                          </span>
                          <span className="text-[10px] text-slate-500">
                            {formatUSD(row.displayAmount, rate)}
                          </span>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() =>
                            void handleCopyDebtReminder(
                              row.buyerId,
                              row.name,
                              row.displayAmount,
                              row.maxAgeDays
                            )
                          }
                          title={bi('Copy balance reminder for Telegram', 'ចម្លងសារទារបំណុលសម្រាប់ Telegram', lang)}
                          aria-label={bi('Copy balance reminder', 'ចម្លងសារទារបំណុល', lang)}
                          className="apple-btn-press inline-flex h-[30px] w-[30px] items-center justify-center rounded-lg border border-slate-200 dark:border-[var(--border-hairline)] bg-white dark:bg-[var(--bg-surface)] text-slate-600 dark:text-[var(--text-secondary)] hover:border-[#2563EB] hover:text-[#2563EB]"
                        >
                          {copiedDebtorId === row.buyerId ? (
                            <Check className="h-3.5 w-3.5 text-emerald-600" />
                          ) : (
                            <Copy className="h-3.5 w-3.5" />
                          )}
                        </button>
                        {row.summary && (
                          <button
                            type="button"
                            onClick={() => openSettleForBuyer(row.summary!)}
                            className="apple-btn-press km-label min-h-[30px] rounded-lg bg-[#0D9488] px-2.5 text-[11px] font-semibold text-white hover:bg-[#0F766E]"
                          >
                            {bi('Collect', 'ទូទាត់', lang)}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </section>

          {/* Sales Breakdown by Post & 2D / 3D Mix */}
          <section className="ledger-card rounded-2xl border border-slate-200 dark:border-[var(--border-hairline)] bg-white dark:bg-[var(--bg-surface)] p-4 sm:p-5 space-y-4">
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="apple-display km-label text-sm font-bold text-slate-900 dark:text-[var(--text-primary)]">
                  {scope === 'EV_1830'
                    ? bi('Sales by Channel (A–D, Lo)', 'ទំហំលក់តាមប៉ុស្តិ៍ (A–D, ឡូ)', lang)
                    : bi('Sales by Channel (A–D, F, I, N, Lo)', 'ទំហំលក់តាមប៉ុស្តិ៍ (A–D, F, I, N, ឡូ)', lang)}
                </h3>
                <span className="font-mono-digits rounded-full border border-slate-200 dark:border-[var(--border-hairline)] bg-slate-100 dark:bg-[var(--bg-subtle)] px-2 py-0.5 text-[10px] font-semibold text-slate-600 dark:text-[var(--text-secondary)]">
                  {selectedDate}
                </span>
              </div>

              {/* Unified Channel Category Legend */}
              <div className="km-label mt-2 flex flex-wrap items-center gap-3 text-[10.5px] font-semibold text-slate-500 dark:text-[var(--text-muted)]">
                <span className="inline-flex items-center gap-1">
                  <span className="h-2 w-2 rounded-full bg-[#2563EB]" />
                  {bi('Main (A–D)', 'ប៉ុស្តិ៍មេ (A–D)', lang)}
                </span>
                {scope !== 'EV_1830' && (
                  <span className="inline-flex items-center gap-1">
                    <span className="h-2 w-2 rounded-full bg-[#7C3AED]" />
                    {bi('Side (F, I, N)', 'ប៉ុស្តិ៍រង (F, I, N)', lang)}
                  </span>
                )}
                <span className="inline-flex items-center gap-1">
                  <span className="h-2 w-2 rounded-full bg-[#0D9488]" />
                  {bi('Lo', 'ឡូ', lang)}
                </span>
              </div>

              <div className="mt-3 space-y-2.5">
                {(() => {
                  const visiblePosts = scope === 'EV_1830' ? EV_POSTS : ALL_POSTS;
                  const totalChannelSum =
                    Object.values(breakdown.byPost).reduce((a, b) => a + b, 0) +
                    breakdown.loVolumeKHR;
                  const loPct =
                    totalChannelSum > 0
                      ? Math.round((breakdown.loVolumeKHR / totalChannelSum) * 100)
                      : 0;
                  return (
                    <>
                      {visiblePosts.map((p) => {
                        const val = breakdown.byPost[p];
                        const pct =
                          totalChannelSum > 0 ? Math.round((val / totalChannelSum) * 100) : 0;
                        const isSidePost = p === 'F' || p === 'I' || p === 'N';
                        const barColor = isSidePost ? 'bg-[#7C3AED]' : 'bg-[#2563EB]';
                        return (
                          <div
                            key={p}
                            className="rounded-lg px-1.5 py-0.5 transition-colors hover:bg-slate-50 dark:hover:bg-[var(--bg-subtle)]"
                          >
                            <div className="flex justify-between text-xs font-medium text-slate-700 dark:text-slate-300">
                              <span className="km-label font-semibold">
                                {lang === 'KM' ? POST_LABELS[p].km : POST_LABELS[p].en}
                              </span>
                              <span className="font-mono-digits tabular-nums">
                                <span className="font-bold text-slate-900 dark:text-[var(--text-primary)]">
                                  {formatCompactKHR(val)}
                                </span>{' '}
                                <span className="text-slate-500">({pct}%)</span>
                              </span>
                            </div>
                            <div className="mt-1 h-2 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                              <div
                                className={`progress-spring h-full rounded-full ${barColor}`}
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                          </div>
                        );
                      })}
                      <div className="rounded-lg px-1.5 py-0.5 transition-colors hover:bg-slate-50 dark:hover:bg-[var(--bg-subtle)]">
                        <div className="flex justify-between text-xs font-medium text-slate-700 dark:text-slate-300">
                          <span className="km-label font-semibold">{bi('Lo', 'ឡូ', lang)}</span>
                          <span className="font-mono-digits tabular-nums">
                            <span className="font-bold text-slate-900 dark:text-[var(--text-primary)]">
                              {formatCompactKHR(breakdown.loVolumeKHR)}
                            </span>{' '}
                            <span className="text-slate-500">({loPct}%)</span>
                          </span>
                        </div>
                        <div className="mt-1 h-2 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                          <div
                            className="progress-spring h-full rounded-full bg-[#0D9488]"
                            style={{ width: `${loPct}%` }}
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
