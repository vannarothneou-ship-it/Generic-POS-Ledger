import React, { useMemo, useState } from 'react';
import { Banknote, CheckCircle2 } from 'lucide-react';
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
}) => {
  const lang = settings.languageMode;
  const rate = settings.exchangeRateKHRPerUSD;

  const [scope, setScope] = useState<CashflowScope>('COMBINED');
  const [chartWindowDays, setChartWindowDays] = useState<7 | 30>(7);
  const [buyerFilter, setBuyerFilter] = useState<'ALL' | 'OPEN_BALANCE'>('ALL');
  const [settleModalBuyerId, setSettleModalBuyerId] = useState<string | null>(null);
  const [settleAmountInput, setSettleAmountInput] = useState<string>('');
  const [settleNoteInput, setSettleNoteInput] = useState<string>('');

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

  // 7-day or 30-day chart series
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

  // Breakdown by Post (HO, A, B, C, D) and Bet Type (2D vs 3D) for active date & scope
  const breakdown = useMemo(() => {
    const scopedTickets = tickets.filter((t) => {
      if (t.status !== 'ACTIVE' || t.date !== selectedDate) return false;
      if (scope === 'PM_1630') return t.session === 'PM_1630';
      if (scope === 'EV_1830') return t.session === 'EV_1830';
      return true;
    });

    const byPost = {} as Record<PostId, number>;
    for (const p of ALL_POSTS) byPost[p] = 0;

    let gross2D = 0;
    let gross3D = 0;

    for (const t of scopedTickets) {
      for (const l of t.lines) {
        if (l.betType === '2D') gross2D += l.lineGrossKHR;
        else gross3D += l.lineGrossKHR;

        const perPostGross = l.expandedNumbers.length * l.unitBetKHR;
        for (const p of l.posts) {
          byPost[p] += perPostGross;
        }
      }
    }

    return { byPost, gross2D, gross3D, total: gross2D + gross3D };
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

  return (
    <div className="space-y-6">
      {/* Scope Switcher */}
      <section className="ledger-card rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-bold text-slate-900">
              {bi('Host Cashflow & Daily Ledger', 'របាយការណ៍ហិរញ្ញវត្ថុ និងជំពាក់', lang)}
            </h2>
            <p className="text-sm text-slate-600">
              {selectedDate} · View isolated sessions or Full Day Combined totals.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1 rounded-lg border border-slate-200 bg-slate-100 p-1">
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
                className={`min-h-[44px] rounded-md px-3.5 py-2 text-sm font-semibold transition-colors whitespace-nowrap ${
                  scope === opt.id
                    ? 'bg-slate-900 text-white shadow-sm'
                    : 'text-slate-700 hover:bg-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {/* 4 Core Financial KPIs */}
        <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
            <div className="text-xs font-semibold text-slate-600">
              Gross Ticket Sales · លក់សរុប
            </div>
            <div className="mt-1.5 font-mono-digits text-2xl font-bold text-slate-900">
              {formatKHR(activeMetrics.grossSalesKHR)}
            </div>
            <div className="mt-1 font-mono-digits text-xs text-slate-500">
              {formatUSD(activeMetrics.grossSalesKHR, rate)} · {activeMetrics.activeTicketCount}{' '}
              tickets
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
            <div className="text-xs font-semibold text-slate-600">
              Net Cash Collected · ប្រាក់សុទ្ធ
            </div>
            <div className="mt-1.5 font-mono-digits text-2xl font-bold text-slate-900">
              {formatKHR(activeMetrics.netCollectedKHR)}
            </div>
            <div className="mt-1 font-mono-digits text-xs text-slate-500">
              Cash: {formatKHR(activeMetrics.cashCollectedKHR)} · Credit:{' '}
              {formatKHR(activeMetrics.creditIssuedKHR)}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
            <div className="text-xs font-semibold text-slate-600">
              Total Payback / Winnings Owed
            </div>
            <div className="mt-1.5 font-mono-digits text-2xl font-bold text-amber-800">
              {formatKHR(activeMetrics.totalPaybackKHR)}
            </div>
            <div className="mt-1 font-mono-digits text-xs text-slate-500">
              {formatUSD(activeMetrics.totalPaybackKHR, rate)}
            </div>
          </div>

          <div
            className={`rounded-xl border p-4 ${
              activeMetrics.netProfitKHR >= 0
                ? 'border-emerald-300 bg-emerald-50'
                : 'border-red-300 bg-red-50'
            }`}
          >
            <div className="text-xs font-semibold text-slate-700">
              Host Net {activeMetrics.netProfitKHR >= 0 ? 'PROFIT' : 'LOSS'}
            </div>
            <div
              className={`mt-1.5 font-mono-digits text-2xl font-bold ${
                activeMetrics.netProfitKHR >= 0 ? 'text-emerald-800' : 'text-red-800'
              }`}
            >
              {formatMoney(activeMetrics.netProfitKHR, rate, settings.currencyDisplay)}
            </div>
            <div className="mt-1 text-xs font-semibold text-slate-600">
              {activeMetrics.netProfitKHR >= 0 ? 'PROFIT · ចំណេញ' : 'LOSS · ខាត'}
            </div>
          </div>
        </div>

        {/* Side-by-side 4:30 PM vs 6:30 PM Comparison when Combined */}
        {scope === 'COMBINED' && (
          <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-2">
            {[
              { title: '4:30 PM Afternoon (XSMN)', m: pmMetrics },
              { title: '6:30 PM Evening (XSMB)', m: evMetrics },
            ].map(({ title, m }) => (
              <div
                key={title}
                className="rounded-xl border border-slate-200 bg-white p-4"
              >
                <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                  <span className="text-sm font-bold text-slate-900">{title}</span>
                  <span className="text-xs font-semibold text-slate-600">
                    {m.isSettled ? 'Settled' : 'Pre-Draw'} · {m.activeTicketCount} tickets
                  </span>
                </div>
                <div className="mt-3 grid grid-cols-3 gap-2 text-xs">
                  <div>
                    <div className="text-slate-500">Net Sales</div>
                    <div className="font-mono-digits font-bold text-slate-900">
                      {formatKHR(m.netCollectedKHR)}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Payback</div>
                    <div className="font-mono-digits font-bold text-amber-800">
                      {formatKHR(m.totalPaybackKHR)}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-slate-500">Net P&amp;L</div>
                    <div
                      className={`font-mono-digits font-bold ${
                        m.netProfitKHR >= 0 ? 'text-emerald-700' : 'text-red-700'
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

      {/* Revenue vs Payback Chart & Post/Bet-Type Breakdown */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        {/* Daily Revenue vs Payback vs Net Profit */}
        <section className="xl:col-span-8 ledger-card rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3.5">
            <div>
              <h3 className="text-base font-bold text-slate-900">
                Daily Revenue vs. Payback vs. Net Profit (4:30 PM + 6:30 PM)
              </h3>
              <p className="text-xs text-slate-500">
                Stacked 4:30 PM &amp; 6:30 PM Net Sales compared against Draw Payback
              </p>
            </div>
            <div className="flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-100 p-1">
              {([7, 30] as const).map((days) => (
                <button
                  key={days}
                  type="button"
                  onClick={() => setChartWindowDays(days)}
                  className={`min-h-[38px] rounded-md px-3 py-1 text-xs font-semibold ${
                    chartWindowDays === days
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600'
                  }`}
                >
                  {days} Days
                </button>
              ))}
            </div>
          </div>

          <div className="mt-4 space-y-2.5 overflow-x-auto">
            <div className="flex flex-wrap gap-4 text-xs font-semibold text-slate-600">
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block h-3 w-3 rounded-sm bg-slate-900" />
                4:30 PM Net
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="inline-block h-3 w-3 rounded-sm bg-slate-500" />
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
                    className="grid grid-cols-12 items-center gap-2 text-xs"
                  >
                    <div className="col-span-2 font-mono-digits font-semibold text-slate-700">
                      {day.shortDate}
                    </div>
                    <div className="col-span-7 space-y-1">
                      <div className="flex h-3 w-full overflow-hidden rounded bg-slate-100">
                        <div
                          className="bg-slate-900"
                          style={{ width: `${pmPct}%` }}
                          title={`4:30 PM: ${formatKHR(day.pmNet)}`}
                        />
                        <div
                          className="bg-slate-500"
                          style={{ width: `${evPct}%` }}
                          title={`6:30 PM: ${formatKHR(day.evNet)}`}
                        />
                      </div>
                      <div className="flex h-2 w-full overflow-hidden rounded bg-slate-100">
                        <div
                          className="bg-amber-500"
                          style={{ width: `${payPct}%` }}
                          title={`Payback: ${formatKHR(day.totalPayback)}`}
                        />
                      </div>
                    </div>
                    <div
                      className={`col-span-3 text-right font-mono-digits font-bold ${
                        day.netProfit >= 0 ? 'text-emerald-700' : 'text-red-700'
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

        {/* Sales Breakdown by Post & 2D/3D */}
        <section className="xl:col-span-4 ledger-card rounded-xl border border-slate-200 bg-white p-5 space-y-5">
          <div>
            <h3 className="text-base font-bold text-slate-900">
              Volume by Post (ហូ, A, B, C, D)
            </h3>
            <div className="mt-3 space-y-2.5">
              {ALL_POSTS.map((p) => {
                const val = breakdown.byPost[p];
                const totalPostSum = Object.values(breakdown.byPost).reduce((a, b) => a + b, 0);
                const pct = totalPostSum > 0 ? Math.round((val / totalPostSum) * 100) : 0;
                return (
                  <div key={p}>
                    <div className="flex justify-between text-xs font-semibold text-slate-700">
                      <span>{POST_LABELS[p].en}</span>
                      <span className="font-mono-digits">
                        {formatKHR(val)} ({pct}%)
                      </span>
                    </div>
                    <div className="mt-1 h-2 w-full overflow-hidden rounded-full bg-slate-100">
                      <div className="h-full bg-slate-900" style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="border-t border-slate-100 pt-4">
            <h3 className="text-base font-bold text-slate-900">
              2-Digit vs. 3-Digit Mix
            </h3>
            <div className="mt-3 grid grid-cols-2 gap-3">
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                <div className="text-xs font-semibold text-slate-600">2D Volume</div>
                <div className="mt-1 font-mono-digits text-base font-bold text-slate-900">
                  {formatKHR(breakdown.gross2D)}
                </div>
                <div className="text-xs text-slate-500 tabular-nums">
                  {breakdown.total > 0
                    ? `${Math.round((breakdown.gross2D / breakdown.total) * 100)}%`
                    : '0%'}
                </div>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                <div className="text-xs font-semibold text-slate-600">3D Volume</div>
                <div className="mt-1 font-mono-digits text-base font-bold text-slate-900">
                  {formatKHR(breakdown.gross3D)}
                </div>
                <div className="text-xs text-slate-500 tabular-nums">
                  {breakdown.total > 0
                    ? `${Math.round((breakdown.gross3D / breakdown.total) * 100)}%`
                    : '0%'}
                </div>
              </div>
            </div>
          </div>
        </section>
      </div>

      {/* Buyer Credit & Settlement Ledger */}
      <section className="ledger-card rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
          <div>
            <h3 className="text-lg font-bold text-slate-900">
              {bi('Buyer Credit & Settlement Ledger', 'បញ្ជីជំពាក់ និងទូទាត់អតិថិជន', lang)}
            </h3>
            <p className="text-xs text-slate-500">
              Running unpaid credit (ជំពាក់), unsettled winnings, and one-click payment collection.
            </p>
          </div>
          <div className="flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => setBuyerFilter('ALL')}
              className={`min-h-[40px] rounded-md px-3 py-1.5 text-xs font-semibold ${
                buyerFilter === 'ALL' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              All Buyers ({buyerSummaries.length})
            </button>
            <button
              type="button"
              onClick={() => setBuyerFilter('OPEN_BALANCE')}
              className={`min-h-[40px] rounded-md px-3 py-1.5 text-xs font-semibold ${
                buyerFilter === 'OPEN_BALANCE'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600'
              }`}
            >
              Open Balance Only
            </button>
          </div>
        </div>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs font-semibold text-slate-600">
                <th className="py-3 pr-3">Buyer / Agent</th>
                <th className="py-3 pr-3 text-right">Total Volume</th>
                <th className="py-3 pr-3 text-right">Unpaid Credit (ជំពាក់)</th>
                <th className="py-3 pr-3 text-right">Unsettled Winnings</th>
                <th className="py-3 pr-3 text-right">Net Balance</th>
                <th className="py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {visibleBuyerSummaries.map((row) => {
                const owesHost = row.netBalanceDueFromBuyerKHR > 0;
                const hostOwes = row.netBalanceDueFromBuyerKHR < 0;
                return (
                  <tr key={row.buyer.id} className="hover:bg-slate-50">
                    <td className="py-3 pr-3">
                      <div className="font-semibold text-slate-900">{row.buyer.name}</div>
                      <div className="text-xs text-slate-500">
                        {row.buyer.role} · {row.totalTickets} tickets · Disc{' '}
                        {row.buyer.discountPercent}%
                      </div>
                    </td>
                    <td className="py-3 pr-3 text-right font-mono-digits text-slate-800">
                      {formatKHR(row.totalNetVolumeKHR)}
                    </td>
                    <td className="py-3 pr-3 text-right font-mono-digits font-semibold text-amber-800">
                      {formatKHR(row.unpaidCreditKHR)}
                    </td>
                    <td className="py-3 pr-3 text-right font-mono-digits font-semibold text-emerald-700">
                      {formatKHR(row.unsettledWinningsKHR)}
                    </td>
                    <td className="py-3 pr-3 text-right font-mono-digits font-bold">
                      {owesHost ? (
                        <span className="text-amber-800">
                          Buyer Owes {formatKHR(row.netBalanceDueFromBuyerKHR)}
                        </span>
                      ) : hostOwes ? (
                        <span className="text-emerald-800">
                          Host Owes {formatKHR(Math.abs(row.netBalanceDueFromBuyerKHR))}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-slate-500">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Cleared
                        </span>
                      )}
                    </td>
                    <td className="py-3 text-right">
                      {row.netBalanceDueFromBuyerKHR !== 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setSettleModalBuyerId(row.buyer.id);
                            setSettleAmountInput(
                              String(Math.abs(row.netBalanceDueFromBuyerKHR))
                            );
                            setSettleNoteInput(
                              owesHost ? 'Collected credit balance' : 'Paid out winnings'
                            );
                          }}
                          className="min-h-[40px] inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50"
                        >
                          <Banknote className="h-3.5 w-3.5" />
                          <span>{owesHost ? 'Collect Credit' : 'Pay Winnings'}</span>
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

      {/* Settlement Collection Modal */}
      {activeModalBuyerSummary && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-300 bg-white p-5 shadow-xl">
            <h3 className="text-base font-bold text-slate-900">
              Record Ledger Settlement · {activeModalBuyerSummary.buyer.name}
            </h3>
            <p className="mt-1 text-xs text-slate-600">
              {activeModalBuyerSummary.netBalanceDueFromBuyerKHR > 0
                ? `Buyer currently owes ${formatKHR(activeModalBuyerSummary.netBalanceDueFromBuyerKHR)}`
                : `Host currently owes ${formatKHR(Math.abs(activeModalBuyerSummary.netBalanceDueFromBuyerKHR))}`}
            </p>

            <div className="mt-4 space-y-3">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Amount (KHR)
                </label>
                <input
                  type="number"
                  min={100}
                  step={1000}
                  value={settleAmountInput}
                  onChange={(e) => setSettleAmountInput(e.target.value)}
                  className="min-h-[44px] w-full rounded-lg border border-slate-300 px-3 py-2 font-mono-digits text-sm font-bold text-slate-900"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Note
                </label>
                <input
                  type="text"
                  value={settleNoteInput}
                  onChange={(e) => setSettleNoteInput(e.target.value)}
                  className="min-h-[44px] w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
                />
              </div>
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setSettleModalBuyerId(null)}
                className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  const amt = Number(settleAmountInput);
                  if (Number.isFinite(amt) && amt > 0) {
                    const dir =
                      activeModalBuyerSummary.netBalanceDueFromBuyerKHR > 0
                        ? 'COLLECT_CREDIT'
                        : 'PAY_WINNINGS';
                    onRecordPayment(
                      activeModalBuyerSummary.buyer,
                      amt,
                      dir,
                      settleNoteInput || 'Cash settlement'
                    );
                    setSettleModalBuyerId(null);
                  }
                }}
                className="min-h-[44px] rounded-lg bg-slate-900 px-4 py-2 text-sm font-bold text-white hover:bg-slate-800"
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
