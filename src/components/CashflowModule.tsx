import React, { useMemo, useState } from 'react';
import { Banknote, CheckCircle2, Printer, RotateCcw } from 'lucide-react';
import { DailyClosingPrintModal } from './DailyClosingPrintModal';
import { MoneyFlowSankey } from './charts/MoneyFlowSankey';
import {
  ALL_POSTS,
  AppSettings,
  BatchOrder,
  BuyerProfile,
  EV_POSTS,
  LedgerPayment,
  POST_LABELS,
  PostId,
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
}

type CashflowScope = 'PM_1630' | 'EV_1830' | 'COMBINED';

export const CashflowModule: React.FC<CashflowModuleProps> = ({
  selectedDate,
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

  const [scope, setScope] = useState<CashflowScope>('COMBINED');
  const [chartWindowDays, setChartWindowDays] = useState<7 | 30>(7);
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

  const pmMetrics = useMemo(
    () =>
      computeSessionMetrics(
        selectedDate,
        'PM_1630',
        orders,
        windowResults[getWindowKey(selectedDate, 'PM_1630')],
        loRuleInput
      ),
    [selectedDate, orders, windowResults, loRuleInput]
  );

  const evMetrics = useMemo(
    () =>
      computeSessionMetrics(
        selectedDate,
        'EV_1830',
        orders,
        windowResults[getWindowKey(selectedDate, 'EV_1830')],
        loRuleInput
      ),
    [selectedDate, orders, windowResults, loRuleInput]
  );

  const activeMetrics = useMemo(() => {
    if (scope === 'PM_1630') return pmMetrics;
    if (scope === 'EV_1830') return evMetrics;
    return {
      date: selectedDate,
      session: 'PM_1630' as const,
      activeOrderCount: pmMetrics.activeOrderCount + evMetrics.activeOrderCount,
      voidedOrderCount: pmMetrics.voidedOrderCount + evMetrics.voidedOrderCount,
      grossSalesKHR: pmMetrics.grossSalesKHR + evMetrics.grossSalesKHR,
      discountTotalKHR: pmMetrics.discountTotalKHR + evMetrics.discountTotalKHR,
      netCollectedKHR: pmMetrics.netCollectedKHR + evMetrics.netCollectedKHR,
      cashCollectedKHR: pmMetrics.cashCollectedKHR + evMetrics.cashCollectedKHR,
      creditIssuedKHR: pmMetrics.creditIssuedKHR + evMetrics.creditIssuedKHR,
      totalSettlementKHR: pmMetrics.totalSettlementKHR + evMetrics.totalSettlementKHR,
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
      totalSettlement: number;
      netProfit: number;
    }> = [];

    for (let i = chartWindowDays - 1; i >= 0; i--) {
      const dISO = offsetDateISO(selectedDate, -i);
      const pm = computeSessionMetrics(
        dISO,
        'PM_1630',
        orders,
        windowResults[getWindowKey(dISO, 'PM_1630')],
        loRuleInput
      );
      const ev = computeSessionMetrics(
        dISO,
        'EV_1830',
        orders,
        windowResults[getWindowKey(dISO, 'EV_1830')],
        loRuleInput
      );
      days.push({
        date: dISO,
        shortDate: dISO.slice(5),
        pmNet: pm.netCollectedKHR,
        evNet: ev.netCollectedKHR,
        totalNet: pm.netCollectedKHR + ev.netCollectedKHR,
        totalSettlement: pm.totalSettlementKHR + ev.totalSettlementKHR,
        netProfit: pm.netProfitKHR + ev.netProfitKHR,
      });
    }
    return days;
  }, [chartWindowDays, selectedDate, orders, windowResults, loRuleInput]);

  const maxChartVal = Math.max(
    10_000,
    ...historySeries.map((d) => Math.max(d.totalNet, d.totalSettlement))
  );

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

  const activeModalBuyerSummary = buyerSummaries.find(
    (b) => b.buyer.id === settleModalBuyerId
  );

  // Read-only preview mirrors FIFO and legacy unallocated offsets.
  // allocateCreditPayment remains authoritative when the operator submits.
  const activeModalAllocationPreview = useMemo(() => {
    if (!activeModalBuyerSummary) return [];
    const buyerId = activeModalBuyerSummary.buyer.id;
    const eligible = orders
      .filter(
        (order) =>
          order.status === 'ACTIVE' &&
          order.buyerId === buyerId &&
          order.paymentMode === 'CREDIT'
      )
      .map((order) => ({
        order,
        outstanding: Math.max(0, order.netTotalKHR - order.paidAmountKHR),
      }))
      .filter((entry) => entry.outstanding > 0)
      .sort((a, b) => {
        const dateOrder = a.order.date.localeCompare(b.order.date);
        if (dateOrder !== 0) return dateOrder;
        const createdOrder = a.order.createdAt.localeCompare(b.order.createdAt);
        return createdOrder !== 0 ? createdOrder : a.order.id.localeCompare(b.order.id);
      });

    let legacyRemaining = payments
      .filter(
        (payment) =>
          payment.buyerId === buyerId &&
          payment.direction === 'COLLECT_CREDIT' &&
          (!payment.allocations || payment.allocations.length === 0)
      )
      .reduce((sum, payment) => sum + payment.amountKHR, 0);

    for (const entry of eligible) {
      if (legacyRemaining <= 0) break;
      const offset = Math.min(legacyRemaining, entry.outstanding);
      entry.outstanding -= offset;
      legacyRemaining -= offset;
    }

    let paymentRemaining = Number(settleAmountInput);
    if (!Number.isSafeInteger(paymentRemaining) || paymentRemaining <= 0) {
      paymentRemaining = 0;
    }
    return eligible
      .map(({ order, outstanding }) => {
        const allocated = Math.min(paymentRemaining, outstanding);
        paymentRemaining -= allocated;
        return { order, outstanding, allocated };
      })
      .filter((entry) => entry.allocated > 0 || entry.outstanding > 0);
  }, [activeModalBuyerSummary, orders, payments, settleAmountInput]);

  const activeModalAmount = Number(settleAmountInput);
  const activeModalBalance = activeModalBuyerSummary
    ? Math.abs(activeModalBuyerSummary.netBalanceDueFromBuyerKHR)
    : 0;
  const activeModalAmountValid =
    Number.isSafeInteger(activeModalAmount) &&
    activeModalAmount > 0 &&
    activeModalAmount <= activeModalBalance;

  return (
    <div className="space-y-4">
      {/* Scope Switcher */}
      <section className="ledger-card rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="apple-display km-label text-base font-semibold text-[#111827] dark:text-[#F3F4F6]">
              {bi('Cashflow & Daily Ledger', 'របាយការណ៍ហិរញ្ញវត្ថុ និងជំពាក់', lang)}
            </h2>
            <p className="text-xs text-[#6b7280] dark:text-[#7D8590]">
              {selectedDate} · View isolated sessions or Full Day Combined totals.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex flex-wrap items-center gap-0.5 rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#f4f6f9] dark:bg-[#1E232D] p-0.5">
              {(
                [
                  { id: 'PM_1630', label: bi('4:30 PM Afternoon', 'ម៉ោង 4:30 រសៀល', lang) },
                  { id: 'EV_1830', label: bi('6:30 PM Evening', 'ម៉ោង 6:30 ល្ងាច', lang) },
                  { id: 'COMBINED', label: bi('Daily Combined (4:30 + 6:30)', 'សរុបប្រចាំថ្ងៃ (4:30 + 6:30)', lang) },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setScope(opt.id)}
                  className={`apple-btn-press km-label h-8 rounded-[5px] px-3 text-xs font-semibold tabular-nums whitespace-nowrap ${
                    scope === opt.id
                      ? 'bg-[#0066cc] text-white dark:bg-[rgba(201,168,106,0.14)] dark:text-[#C9A86A]'
                      : 'text-[#374151] dark:text-[#7D8590]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setShowClosingModal(true)}
              className="apple-btn-press km-label h-9 inline-flex items-center gap-1.5 rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] px-3 text-xs font-semibold text-[#111827] dark:text-[#F3F4F6] hover:border-[#0066cc]"
            >
              <Printer className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{bi('Daily Closing / Print PDF', 'បិទបញ្ជីប្រចាំថ្ងៃ / Print PDF', lang)}</span>
            </button>
          </div>
        </div>

        {/* 4 Core Financial KPIs */}
        <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-4">
          <div className="rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#f4f6f9] dark:bg-[#1E232D] p-3.5">
            <div className="km-label text-[11px] font-semibold uppercase tracking-wider text-[#6b7280] dark:text-[#7D8590]">
              Gross Sales · លក់សរុប
            </div>
            <div className="mt-1.5 font-mono-digits text-2xl font-semibold text-[#111827] dark:text-[#F3F4F6]">
              {formatKHR(activeMetrics.grossSalesKHR)}
            </div>
            <div className="mt-0.5 font-mono-digits text-xs text-[#6b7280] dark:text-[#7D8590]">
              {formatUSD(activeMetrics.grossSalesKHR, rate)} · {activeMetrics.activeOrderCount} orders
            </div>
          </div>

          <div className="rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#f4f6f9] dark:bg-[#1E232D] p-3.5">
            <div className="km-label text-[11px] font-semibold uppercase tracking-wider text-[#6b7280] dark:text-[#7D8590]">
              Net Collected · ប្រាក់សុទ្ធ
            </div>
            <div className="mt-1.5 font-mono-digits text-2xl font-semibold text-[#111827] dark:text-[#F3F4F6]">
              {formatKHR(activeMetrics.netCollectedKHR)}
            </div>
            <div className="mt-0.5 font-mono-digits text-xs text-[#6b7280] dark:text-[#7D8590]">
              Cash: {formatKHR(activeMetrics.cashCollectedKHR)} · Credit:{' '}
              {formatKHR(activeMetrics.creditIssuedKHR)}
            </div>
          </div>

          <div className="rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#f4f6f9] dark:bg-[#1E232D] p-3.5">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-[#6b7280] dark:text-[#7D8590]">
              Total Settlement Rebates
            </div>
            <div className="mt-1.5 font-mono-digits text-2xl font-semibold text-[#D97706] dark:text-[#F59E0B]">
              {formatKHR(activeMetrics.totalSettlementKHR)}
            </div>
            <div className="mt-0.5 font-mono-digits text-xs text-[#6b7280] dark:text-[#7D8590]">
              {formatUSD(activeMetrics.totalSettlementKHR, rate)}
            </div>
          </div>

          <div
            className={`rounded-[6px] border p-3.5 ${
              activeMetrics.netProfitKHR >= 0
                ? 'border-[#1F8F7A]/45 bg-[#1F8F7A]/10'
                : 'border-[#DC2626]/45 bg-[#DC2626]/10'
            }`}
          >
            <div className="text-[11px] font-semibold uppercase tracking-wider text-[#374151] dark:text-[#D1D5DB]">
              Operator Net {activeMetrics.netProfitKHR >= 0 ? 'MARGIN' : 'DEFICIT'}
            </div>
            <div
              className={`mt-1.5 font-mono-digits text-2xl font-semibold ${
                activeMetrics.netProfitKHR >= 0
                  ? 'text-[#1F8F7A] dark:text-[#34D399]'
                  : 'text-[#DC2626] dark:text-[#FCA5A5]'
              }`}
            >
              {formatMoney(activeMetrics.netProfitKHR, rate, settings.currencyDisplay)}
            </div>
            <div className="km-label mt-0.5 text-xs font-medium text-[#6b7280] dark:text-[#7D8590]">
              {activeMetrics.netProfitKHR >= 0 ? 'SURPLUS · ចំណេញ' : 'DEFICIT · ខាត'}
            </div>
          </div>
        </div>

        {/* Side-by-side 4:30 PM vs 6:30 PM Comparison when Combined */}
        {scope === 'COMBINED' && (
          <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
            {[
              { title: '4:30 PM Afternoon (Session 1)', m: pmMetrics },
              { title: '6:30 PM Evening (Session 2)', m: evMetrics },
            ].map(({ title, m }) => (
              <div
                key={title}
                className="rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] p-3.5"
              >
                <div className="flex items-center justify-between border-b border-[#dce1e8] dark:border-[#262B36] pb-2">
                  <span className="text-xs font-semibold text-[#111827] dark:text-[#F3F4F6]">{title}</span>
                  <span className="text-[11px] font-semibold text-[#6b7280] dark:text-[#7D8590] tabular-nums">
                    {m.isSettled ? 'Settled' : 'Pre-Settle'} · {m.activeOrderCount} orders
                  </span>
                </div>
                <div className="mt-2.5 grid grid-cols-3 gap-2 text-xs">
                  <div>
                    <div className="text-[11px] text-[#6b7280] dark:text-[#7D8590]">Net Sales</div>
                    <div className="font-mono-digits text-sm font-semibold text-[#111827] dark:text-[#F3F4F6]">
                      {formatKHR(m.netCollectedKHR)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-[#6b7280] dark:text-[#7D8590]">Settlement</div>
                    <div className="font-mono-digits text-sm font-semibold text-[#D97706] dark:text-[#F59E0B]">
                      {formatKHR(m.totalSettlementKHR)}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-[11px] text-[#6b7280] dark:text-[#7D8590]">Net P&amp;L</div>
                    <div
                      className={`font-mono-digits text-sm font-semibold ${
                        m.netProfitKHR >= 0
                          ? 'text-[#1F8F7A] dark:text-[#34D399]'
                          : 'text-[#DC2626] dark:text-[#FCA5A5]'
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

      {/* Revenue vs Settlement Chart & Channel/Tier Breakdown */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-12">
        <section className="md:col-span-8 ledger-card rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#edf0f5] dark:border-[#262B36] pb-3">
            <div>
              <h3 className="apple-display text-sm font-semibold text-[#111827] dark:text-[#F3F4F6]">
                Daily Revenue vs. Settlement vs. Net Margin (4:30 PM + 6:30 PM)
              </h3>
              <p className="text-[11px] text-[#6b7280] dark:text-[#7D8590]">
                Stacked 4:30 PM &amp; 6:30 PM Net Sales compared against Settlement Rebates ({chartWindowDays}-day history)
              </p>
            </div>
            <div className="flex items-center gap-0.5 rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#f4f6f9] dark:bg-[#1E232D] p-0.5">
              {([7, 30] as const).map((days) => (
                <button
                  key={days}
                  type="button"
                  onClick={() => setChartWindowDays(days)}
                  className={`apple-btn-press h-7 rounded-[5px] px-2.5 text-xs font-semibold tabular-nums ${
                    chartWindowDays === days
                      ? 'bg-[#0066cc] text-white dark:bg-[rgba(201,168,106,0.14)] dark:text-[#C9A86A]'
                      : 'text-[#374151] dark:text-[#7D8590]'
                  }`}
                >
                  {days} Days
                </button>
              ))}
            </div>
          </div>

          <div className="mt-3.5 space-y-2 overflow-x-auto">
            <div className="flex flex-wrap gap-4 text-[11px] font-semibold text-[#6b7280] dark:text-[#7D8590]">
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block h-2.5 w-2.5 rounded-xs bg-[#0066cc] dark:bg-[#C9A86A]" />
                4:30 PM Net
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block h-2.5 w-2.5 rounded-xs bg-[#6b7280] dark:bg-[#7D8590]" />
                6:30 PM Net
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block h-2.5 w-2.5 rounded-xs bg-[#D97706]" />
                Total Settlement
              </span>
            </div>

            <div className="mt-2 space-y-1.5">
              {historySeries.map((day) => {
                const pmPct = (day.pmNet / maxChartVal) * 100;
                const evPct = (day.evNet / maxChartVal) * 100;
                const settlePct = (day.totalSettlement / maxChartVal) * 100;
                return (
                  <div
                    key={day.date}
                    className="grid grid-cols-12 items-center gap-2 text-xs"
                  >
                    <div className="col-span-2 font-mono-digits font-semibold text-[#374151] dark:text-[#D1D5DB]">
                      {day.shortDate}
                    </div>
                    <div className="col-span-7 space-y-1">
                      <div className="flex h-2.5 w-full overflow-hidden rounded-[2px] bg-[#f4f6f9] dark:bg-[#1E232D]">
                        <div
                          className="bg-[#0066cc] dark:bg-[#C9A86A]"
                          style={{ width: `${pmPct}%` }}
                          title={`4:30 PM: ${formatKHR(day.pmNet)}`}
                        />
                        <div
                          className="bg-[#6b7280] dark:bg-[#7D8590]"
                          style={{ width: `${evPct}%` }}
                          title={`6:30 PM: ${formatKHR(day.evNet)}`}
                        />
                      </div>
                      <div className="flex h-1.5 w-full overflow-hidden rounded-[2px] bg-[#f4f6f9] dark:bg-[#1E232D]">
                        <div
                          className="bg-[#D97706]"
                          style={{ width: `${settlePct}%` }}
                          title={`Settlement: ${formatKHR(day.totalSettlement)}`}
                        />
                      </div>
                    </div>
                    <div
                      className={`col-span-3 text-right font-mono-digits font-semibold ${
                        day.netProfit >= 0
                          ? 'text-[#1F8F7A] dark:text-[#34D399]'
                          : 'text-[#DC2626] dark:text-[#FCA5A5]'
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

        {/* Sales Breakdown by Post & 2D / 3D Mix */}
        <section className="md:col-span-4 ledger-card rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] p-4 sm:p-5 space-y-4">
          <div>
            <h3 className="apple-display km-label text-sm font-semibold text-[#111827] dark:text-[#F3F4F6]">
              {scope === 'EV_1830'
                ? 'Volume by Post (A, B, C, D, Lo)'
                : 'Volume by Post (A–D, F, I, N, Lo)'}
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
                          <div className="flex justify-between text-xs font-medium text-[#374151] dark:text-[#D1D5DB]">
                            <span className="km-label">{POST_LABELS[p].en}</span>
                            <span className="font-mono-digits">
                              {formatKHR(val)} ({pct}%)
                            </span>
                          </div>
                          <div className="mt-1 h-1.5 w-full overflow-hidden rounded-[2px] bg-[#f4f6f9] dark:bg-[#1E232D]">
                            <div
                              className="h-full bg-[#0066cc] dark:bg-[#C9A86A]"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                    <div>
                      <div className="flex justify-between text-xs font-medium text-[#374151] dark:text-[#D1D5DB]">
                        <span className="km-label">Lo (ឡូ)</span>
                        <span className="font-mono-digits">
                          {formatKHR(breakdown.loVolumeKHR)} (
                          {totalChannelSum > 0
                            ? Math.round((breakdown.loVolumeKHR / totalChannelSum) * 100)
                            : 0}
                          %)
                        </span>
                      </div>
                      <div className="mt-1 h-1.5 w-full overflow-hidden rounded-[2px] bg-[#f4f6f9] dark:bg-[#1E232D]">
                        <div
                          className="h-full bg-[#1F8F7A]"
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

          <div className="border-t border-[#edf0f5] dark:border-[#262B36] pt-3.5">
            <h3 className="apple-display km-label text-sm font-semibold text-[#111827] dark:text-[#F3F4F6]">
              2D vs. 3D Mix
            </h3>
            <div className="mt-2.5 grid grid-cols-2 gap-2.5">
              <div className="rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#f4f6f9] dark:bg-[#1E232D] p-2.5">
                <div className="km-label text-[11px] font-semibold text-[#6b7280] dark:text-[#8B93A1]">
                  2D (២ លេខ)
                </div>
                <div className="mt-1 font-mono-digits text-sm font-semibold text-[#111827] dark:text-[#F3F4F6]">
                  {formatKHR(breakdown.grossT2)}
                </div>
                <div className="text-[11px] text-[#6b7280] dark:text-[#8B93A1] tabular-nums">
                  {breakdown.total > 0
                    ? `${Math.round((breakdown.grossT2 / breakdown.total) * 100)}%`
                    : '0%'}
                </div>
              </div>
              <div className="rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#f4f6f9] dark:bg-[#1E232D] p-2.5">
                <div className="km-label text-[11px] font-semibold text-[#6b7280] dark:text-[#8B93A1]">
                  3D (៣ លេខ)
                </div>
                <div className="mt-1 font-mono-digits text-sm font-semibold text-[#111827] dark:text-[#F3F4F6]">
                  {formatKHR(breakdown.grossT3)}
                </div>
                <div className="text-[11px] text-[#6b7280] dark:text-[#8B93A1] tabular-nums">
                  {breakdown.total > 0
                    ? `${Math.round((breakdown.grossT3 / breakdown.total) * 100)}%`
                    : '0%'}
                </div>
              </div>
            </div>
          </div>
        </section>
      </div>

      {/* Customer & Partner Credit Ledger */}
      <section className="ledger-card rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#edf0f5] dark:border-[#262B36] pb-3">
          <div>
            <h3 className="apple-display km-label text-base font-semibold text-[#111827] dark:text-[#F3F4F6]">
              {bi('Customer Credit & Settlement Ledger', 'បញ្ជីជំពាក់ និងទូទាត់អតិថិជន', lang)}
            </h3>
            <p className="km-label text-xs text-[#6b7280] dark:text-[#7D8590]">
              Running unpaid credit (ជំពាក់), unsettled rebates, and one-click payment collection.
            </p>
          </div>
          <div className="flex items-center gap-0.5 rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#f4f6f9] dark:bg-[#1E232D] p-0.5">
            <button
              type="button"
              onClick={() => setBuyerFilter('ALL')}
              className={`apple-btn-press h-8 rounded-[5px] px-3 text-xs font-semibold tabular-nums ${
                buyerFilter === 'ALL'
                  ? 'bg-[#0066cc] text-white dark:bg-[rgba(201,168,106,0.14)] dark:text-[#C9A86A]'
                  : 'text-[#374151] dark:text-[#7D8590]'
              }`}
            >
              All Customers ({buyerSummaries.length})
            </button>
            <button
              type="button"
              onClick={() => setBuyerFilter('OPEN_BALANCE')}
              className={`apple-btn-press h-8 rounded-[5px] px-3 text-xs font-semibold ${
                buyerFilter === 'OPEN_BALANCE'
                  ? 'bg-[#0066cc] text-white dark:bg-[rgba(201,168,106,0.14)] dark:text-[#C9A86A]'
                  : 'text-[#374151] dark:text-[#7D8590]'
              }`}
            >
              Open Balance Only
            </button>
          </div>
        </div>

        <div className="mt-3 overflow-x-auto overscroll-x-contain focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0066cc] dark:focus-visible:outline-[#C9A86A]" role="region" aria-label="Customer and partner balances table" tabIndex={0}>
          <table className="w-full min-w-[760px] text-left text-[13px]">
            <caption className="pb-2 text-left text-[10px] font-medium normal-case tracking-normal text-[#6b7280] dark:text-[#7D8590] md:hidden">Swipe horizontally to view all columns</caption>
            <thead>
              <tr className="km-label border-b border-[#dce1e8] dark:border-[#262B36] text-[11px] font-semibold uppercase tracking-wider text-[#6b7280] dark:text-[#7D8590]">
                <th className="py-2 pr-3">{bi('Customer / Partner', 'អតិថិជន / ដៃគូ', lang)}</th>
                <th className="py-2 pr-3 text-right">{bi('Total Volume', 'ទំហំលក់សរុប', lang)}</th>
                <th className="km-label py-2 pr-3 text-right">{bi('Unpaid Credit', 'ប្រាក់ជំពាក់មិនទាន់បង់', lang)}</th>
                <th className="py-2 pr-3 text-right">{bi('Unsettled Rebates', 'ប្រាក់ត្រូវសងអតិថិជន', lang)}</th>
                <th className="py-2 pr-3 text-right">{bi('Net Balance', 'សមតុល្យសុទ្ធ', lang)}</th>
                <th className="py-2 text-right">{bi('Action', 'សកម្មភាព', lang)}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#edf0f5] dark:divide-[#262B36]">
              {visibleBuyerSummaries.map((row) => {
                const owesOperator = row.netBalanceDueFromBuyerKHR > 0;
                const operatorOwes = row.netBalanceDueFromBuyerKHR < 0;
                return (
                  <tr key={row.buyer.id} className="hover:bg-[#f4f6f9] dark:hover:bg-[#1E232D]/70">
                    <td className="py-2.5 pr-3">
                      <div className="font-medium text-[#111827] dark:text-[#F3F4F6]">
                        {row.buyer.name}
                      </div>
                      <div className="text-[11px] text-[#6b7280] dark:text-[#7D8590] tabular-nums">
                        {row.buyer.role} · {row.totalOrders} orders · Disc {row.buyer.discountPercent}%
                      </div>
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono-digits text-sm text-[#374151] dark:text-[#D1D5DB]">
                      {formatKHR(row.totalNetVolumeKHR)}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono-digits text-sm font-semibold text-[#D97706] dark:text-[#F59E0B]">
                      {formatKHR(row.unpaidCreditKHR)}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono-digits text-sm font-semibold text-[#1F8F7A] dark:text-[#34D399]">
                      {formatKHR(row.unsettledCreditKHR)}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono-digits text-sm font-semibold">
                      {owesOperator ? (
                        <span className="text-[#D97706] dark:text-[#F59E0B]">
                          Customer Owes {formatKHR(row.netBalanceDueFromBuyerKHR)}
                        </span>
                      ) : operatorOwes ? (
                        <span className="text-[#1F8F7A] dark:text-[#34D399]">
                          Operator Owes {formatKHR(Math.abs(row.netBalanceDueFromBuyerKHR))}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[#6b7280] dark:text-[#7D8590]">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Cleared
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 text-right">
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
                          className="apple-btn-press h-8 min-h-[44px] inline-flex items-center gap-1.5 rounded-[5px] border border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] px-3 text-xs font-semibold text-[#0066cc] dark:text-[#C9A86A] hover:border-[#0066cc] dark:hover:border-[#C9A86A]"
                        >
                          <Banknote className="h-3.5 w-3.5" />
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
      <section className="ledger-card rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] p-4 sm:p-5">
        <div className="border-b border-[#edf0f5] dark:border-[#262B36] pb-3">
          <h3 className="apple-display text-sm font-semibold text-[#111827] dark:text-[#F3F4F6]">
            Payment History
          </h3>
          <p className="mt-0.5 text-xs text-[#6b7280] dark:text-[#7D8590]">
            Original entries remain visible. Corrections are recorded as separate reversal events.
          </p>
        </div>
        {payments.length === 0 ? (
          <p className="py-4 text-xs text-[#6b7280] dark:text-[#7D8590]">No payments recorded yet.</p>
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
                <div
                  key={payment.id}
                  className="rounded-[6px] border border-[#edf0f5] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] p-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-[#111827] dark:text-[#F3F4F6]">
                        <span>{payment.buyerName}</span>
                        <span className={`status-badge ${reversed ? 'status-badge--reversal' : 'status-badge--neutral'}`}>
                          {reversed
                            ? 'Reversal'
                            : payment.direction === 'COLLECT_CREDIT'
                            ? 'Credit collection'
                            : payment.direction === 'PAY_SETTLEMENT'
                            ? 'Settlement payment'
                            : 'Rollover'}
                        </span>
                      </div>
                      <div className="mt-0.5 font-mono-digits text-[11px] text-[#6b7280] dark:text-[#7D8590]">
                        {payment.id} · {payment.date} · {payment.note}
                      </div>
                      {payment.reversalReason && (
                        <div className="mt-1 text-xs text-[#D97706] dark:text-[#F59E0B]">
                          Reason: {payment.reversalReason}
                        </div>
                      )}
                      {reversedBy && (
                        <div className="mt-1 text-xs text-[#DC2626] dark:text-[#FCA5A5]">
                          Reversed by {reversedBy.id}
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-2.5">
                      <span className="font-mono-digits text-sm font-semibold text-[#111827] dark:text-[#F3F4F6]">
                        {reversed ? '—' : formatKHR(payment.amountKHR)}
                      </span>
                      {canReverse && (
                        <button
                          type="button"
                          onClick={() => {
                            setReversePromptId(payment.id);
                            setReverseReasonInput('');
                            setReverseError(null);
                          }}
                          className="apple-btn-press inline-flex h-8 min-h-[44px] items-center gap-1 rounded-[5px] border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] px-2.5 text-xs font-semibold text-[#DC2626] dark:text-[#FCA5A5] sm:min-h-0"
                          aria-label={`Reverse payment ${payment.id}`}
                        >
                          <RotateCcw className="h-3 w-3" />
                          Reverse
                        </button>
                      )}
                    </div>
                  </div>

                  {reversePromptId === payment.id && (
                    <div className="mt-2.5 rounded-[6px] border border-[#DC2626]/45 bg-[#DC2626]/10 p-2.5">
                      <div className="text-xs font-semibold text-[#DC2626] dark:text-[#FCA5A5]">
                        Reason for reversing collection {payment.id}
                      </div>
                      <div className="mt-1.5 flex flex-wrap gap-2">
                        <input
                          type="text"
                          value={reverseReasonInput}
                          onChange={(e) => {
                            setReverseReasonInput(e.target.value);
                            setReverseError(null);
                          }}
                          required
                          maxLength={240}
                          aria-label="Reason for reversing payment"
                          placeholder="Enter reversal reason..."
                          className="h-8 min-h-[44px] flex-1 min-w-[200px] rounded-[5px] border border-[#DC2626]/40 bg-white dark:bg-[#161920] px-2.5 text-xs text-[#111827] dark:text-[#F3F4F6] focus:outline-none sm:min-h-0"
                        />
                        <button
                          type="button"
                          onClick={() => setReversePromptId(null)}
                          className="h-8 min-h-[44px] rounded-[5px] border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] px-3 text-xs font-semibold text-[#374151] dark:text-[#D1D5DB] sm:min-h-0"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            try {
                              onReversePayment(
                                payment.id,
                                reverseReasonInput.trim()
                              );
                              setReversePromptId(null);
                              setReverseError(null);
                            } catch (error) {
                              setReverseError(
                                error instanceof Error
                                  ? error.message
                                  : 'Unable to reverse this payment.'
                              );
                            }
                          }}
                          disabled={!reverseReasonInput.trim()}
                          className="h-8 min-h-[44px] rounded-[5px] bg-[#DC2626] px-3 text-xs font-semibold text-white hover:bg-[#b91c1c] disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-0"
                        >
                          Confirm Reversal
                        </button>
                      </div>
                      {reverseError && (
                        <p role="alert" aria-live="assertive" className="mt-1.5 text-xs font-medium text-[#DC2626] dark:text-[#FCA5A5]">
                          {reverseError}
                        </p>
                      )}
                    </div>
                  )}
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
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4"
        >
          <div className="w-full max-w-md rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] p-5">
            <h3 className="apple-display text-base font-semibold text-[#111827] dark:text-[#F3F4F6]">
              {activeModalBuyerSummary.netBalanceDueFromBuyerKHR > 0
                ? 'Collect Customer Credit'
                : 'Pay Customer Settlement'} · {activeModalBuyerSummary.buyer.name}
            </h3>
            <p className="mt-1 text-xs text-[#6b7280] dark:text-[#7D8590] tabular-nums">
              {activeModalBuyerSummary.netBalanceDueFromBuyerKHR > 0
                ? `Customer currently owes ${formatKHR(activeModalBuyerSummary.netBalanceDueFromBuyerKHR)}`
                : `Operator currently owes ${formatKHR(Math.abs(activeModalBuyerSummary.netBalanceDueFromBuyerKHR))}`}
            </p>

            <div className="mt-4 space-y-3">
              <div>
                <div className="mb-1 flex items-center justify-between gap-2">
                  <label htmlFor="ledger-settlement-amount" className="text-xs font-medium text-[#374151] dark:text-[#D1D5DB]">
                    Amount (KHR)
                  </label>
                  <span className="font-mono-digits text-[11px] text-[#6b7280] dark:text-[#7D8590]">
                    Available: {formatKHR(activeModalBalance)}
                  </span>
                </div>
                <input
                  id="ledger-settlement-amount"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={activeModalBalance}
                  step={1}
                  autoFocus
                  value={settleAmountInput}
                  onChange={(e) => {
                    setSettleAmountInput(e.target.value);
                    setSettleError(null);
                  }}
                  aria-invalid={settleAmountInput !== '' && !activeModalAmountValid}
                  aria-describedby="ledger-settlement-amount-help"
                  className="h-10 w-full rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] px-3 font-mono-digits text-base font-semibold text-[#111827] dark:text-[#F3F4F6] focus:border-[#0071e3] dark:focus:border-[#C9A86A] focus:outline-none"
                />
                <p id="ledger-settlement-amount-help" className="mt-1 text-[11px] text-[#6b7280] dark:text-[#7D8590]">
                  Enter a whole-riel amount. Partial payments are allowed.
                </p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {[0.25, 0.5, 1].map((fraction) => (
                    <button
                      key={fraction}
                      type="button"
                      onClick={() => {
                        const amount = Math.floor(activeModalBalance * fraction);
                        setSettleAmountInput(String(amount));
                        setSettleError(null);
                      }}
                      className="apple-btn-press h-7 min-h-[44px] rounded-[5px] border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] px-2.5 text-[11px] font-semibold text-[#374151] dark:text-[#D1D5DB]"
                    >
                      {fraction === 1 ? 'Full balance' : String(fraction * 100) + '%'}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <label htmlFor="ledger-settlement-note" className="mb-1 block text-xs font-medium text-[#374151] dark:text-[#D1D5DB]">
                  Note
                </label>
                <input
                  id="ledger-settlement-note"
                  type="text"
                  maxLength={160}
                  value={settleNoteInput}
                  onChange={(e) => setSettleNoteInput(e.target.value)}
                  className="h-9 w-full rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] px-3 text-sm text-[#111827] dark:text-[#F3F4F6] focus:border-[#0071e3] dark:focus:border-[#C9A86A] focus:outline-none"
                />
              </div>
              {activeModalBuyerSummary.netBalanceDueFromBuyerKHR > 0 && (
                <div className="rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#f4f6f9] dark:bg-[#1E232D] p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#374151] dark:text-[#D1D5DB]">
                      FIFO allocation preview
                    </span>
                    <span className="text-[11px] font-mono-digits text-[#6b7280] dark:text-[#7D8590]">
                      {activeModalAllocationPreview.filter((entry) => entry.allocated > 0).length} orders
                    </span>
                  </div>
                  <div className="mt-2 max-h-36 space-y-1.5 overflow-y-auto">
                    {activeModalAllocationPreview.filter((entry) => entry.allocated > 0).map((entry) => (
                      <div key={entry.order.id} className="flex items-center justify-between gap-3 text-xs">
                        <span className="font-mono-digits text-[#374151] dark:text-[#D1D5DB]">{entry.order.id}</span>
                        <span className="font-mono-digits font-semibold text-[#111827] dark:text-[#F3F4F6]">
                          {formatKHR(entry.allocated)}
                        </span>
                      </div>
                    ))}
                    {activeModalAllocationPreview.every((entry) => entry.allocated === 0) && (
                      <p className="text-xs text-[#6b7280] dark:text-[#7D8590]">
                        Enter an amount to preview which outstanding orders will receive it.
                      </p>
                    )}
                  </div>
                </div>
              )}
            </div>

            {settleError && (
              <p role="alert" className="mt-3 text-xs font-medium text-[#DC2626] dark:text-[#FCA5A5]">
                {settleError}
              </p>
            )}

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setSettleModalBuyerId(null)}
                className="apple-btn-press h-9 min-h-[44px] rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] px-4 text-xs font-semibold text-[#374151] dark:text-[#D1D5DB]"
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
                    setSettleError(
                      `Amount cannot exceed the current balance of ${formatKHR(Math.abs(balance))}.`
                    );
                    return;
                  }
                  const dir = balance > 0 ? 'COLLECT_CREDIT' : 'PAY_SETTLEMENT';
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
                    setSettleError(
                      error instanceof Error ? error.message : 'Unable to record this payment.'
                    );
                  }
                }}
                disabled={!activeModalAmountValid}
                className="apple-btn-primary h-9 min-h-[44px] px-4 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-50"
              >
                {activeModalBuyerSummary.netBalanceDueFromBuyerKHR > 0
                  ? 'Record Collection'
                  : 'Record Settlement Payment'}
              </button>
            </div>
          </div>
        </div>
      )}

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
