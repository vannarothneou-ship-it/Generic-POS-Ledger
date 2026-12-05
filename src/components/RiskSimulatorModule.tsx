import React, { useMemo, useState } from 'react';
import { Minus, Play, Plus, ShieldCheck, Sliders, TrendingUp } from 'lucide-react';
import { AppSettings, Ticket } from '../types/lottery';
import {
  bi,
  formatBetTypeLabel,
  formatKHR,
  formatMoney,
  formatPostBadge,
  formatUSD,
} from '../utils/formatters';
import {
  computeAutoHedgeRecommendations,
  computeSessionExposure,
  computeWhatIfStressTest,
  runMonteCarloSimulation,
} from '../utils/riskEngine';

interface RiskSimulatorModuleProps {
  sessionTickets: Ticket[];
  settings: AppSettings;
  onUpdateMaxLoss: (maxLossKHR: number) => void;
}

export const RiskSimulatorModule: React.FC<RiskSimulatorModuleProps> = ({
  sessionTickets,
  settings,
  onUpdateMaxLoss,
}) => {
  const lang = settings.languageMode;
  const rate = settings.exchangeRateKHRPerUSD;

  const [simSeed, setSimSeed] = useState<number>(1);
  const [hits2D, setHits2D] = useState<number>(1);
  const [hits3D, setHits3D] = useState<number>(0);
  const [stressMode, setStressMode] = useState<'AVERAGE' | 'WORST_CASE'>('WORST_CASE');
  const [protectionHits, setProtectionHits] = useState<number>(2);

  const exposures = useMemo(
    () => computeSessionExposure(sessionTickets, settings.riskAlertThresholdKHR),
    [sessionTickets, settings.riskAlertThresholdKHR]
  );

  const monteCarlo = useMemo(() => {
    void simSeed;
    return runMonteCarloSimulation(sessionTickets, 10000);
  }, [sessionTickets, simSeed]);

  const stressOutput = useMemo(
    () => computeWhatIfStressTest(sessionTickets, exposures, hits2D, hits3D, stressMode),
    [sessionTickets, exposures, hits2D, hits3D, stressMode]
  );

  const hedgeRecs = useMemo(
    () =>
      computeAutoHedgeRecommendations(
        exposures,
        monteCarlo.totalNetCollectedKHR,
        settings.maxAcceptableSessionLossKHR,
        protectionHits
      ),
    [exposures, monteCarlo.totalNetCollectedKHR, settings.maxAcceptableSessionLossKHR, protectionHits]
  );

  const maxBucketPct = Math.max(1, ...monteCarlo.buckets.map((b) => b.percentage));

  return (
    <div className="space-y-6">
      {/* 1. Monte Carlo 10,000-Run Profit Simulator */}
      <section className="ledger-card rounded-[18px] border border-[#dce1e8] dark:border-[#2A303C] bg-white dark:bg-[#181e29] p-5">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#edf0f5] dark:border-[#2A303C] pb-4">
          <div>
            <h2 className="apple-display km-label text-lg font-semibold text-[#111827] dark:text-white">
              {bi('Monte Carlo Risk Simulator (10,000 Runs)', 'ការវិភាគប្រាក់ចំណេញ & ហានិភ័យ (១០,០០០ ដង)', lang)}
            </h2>
            <p className="text-sm text-[#6b7280] dark:text-[#94a3b8]">
              Simulates 10,000 random iterations across Channels ហូ, A, B, C, D, F &amp; Lo against active session orders ({monteCarlo.executedMs}ms).
            </p>
          </div>
          <button
            type="button"
            onClick={() => setSimSeed((s) => s + 1)}
            className="apple-btn-primary min-h-[44px] inline-flex items-center gap-2 px-5 py-2 text-sm font-semibold whitespace-nowrap"
          >
            <Play className="h-4 w-4" />
            <span>Re-Run 10,000 Runs</span>
          </button>
        </div>

        {/* 4 Key Monte Carlo Outcome Metrics */}
        <div className="mt-5 grid grid-cols-2 gap-4 md:grid-cols-4">
          <div className="rounded-[14px] border border-[#dce1e8] dark:border-[#374151] bg-[#f4f6f9] dark:bg-[#1f2634] p-4 sm:p-5">
            <div className="text-xs font-semibold text-[#6b7280] dark:text-[#94a3b8]">
              Probability of Profit
            </div>
            <div
              className={`mt-2 font-mono-digits text-[1.75rem] sm:text-[2.125rem] leading-tight font-bold ${
                monteCarlo.probabilityOfProfitPct >= 60
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : monteCarlo.probabilityOfProfitPct >= 45
                  ? 'text-amber-700 dark:text-amber-400'
                  : 'text-red-700 dark:text-red-400'
              }`}
            >
              {monteCarlo.probabilityOfProfitPct.toFixed(1)}%
            </div>
            <div className="mt-1.5 text-sm text-[#6b7280] dark:text-[#94a3b8] tabular-nums">
              Net Collected: {formatKHR(monteCarlo.totalNetCollectedKHR)}
            </div>
          </div>

          <div className="rounded-[14px] border border-[#dce1e8] dark:border-[#374151] bg-[#f4f6f9] dark:bg-[#1f2634] p-4 sm:p-5">
            <div className="text-xs font-semibold text-[#6b7280] dark:text-[#94a3b8]">
              Expected Median Profit (P50)
            </div>
            <div
              className={`mt-2 font-mono-digits text-[1.75rem] sm:text-[2.125rem] leading-tight font-bold ${
                monteCarlo.p50ProfitKHR >= 0
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : 'text-red-700 dark:text-red-400'
              }`}
            >
              {formatKHR(monteCarlo.p50ProfitKHR)}
            </div>
            <div className="mt-1.5 font-mono-digits text-sm text-[#6b7280] dark:text-[#94a3b8]">
              {formatUSD(monteCarlo.p50ProfitKHR, rate)}
            </div>
          </div>

          <div className="rounded-[14px] border border-[#dce1e8] dark:border-[#374151] bg-[#f4f6f9] dark:bg-[#1f2634] p-4 sm:p-5">
            <div className="text-xs font-semibold text-[#6b7280] dark:text-[#94a3b8]">
              P10 Downside (10% Tail)
            </div>
            <div
              className={`mt-2 font-mono-digits text-[1.75rem] sm:text-[2.125rem] leading-tight font-bold ${
                monteCarlo.p10ProfitKHR >= 0
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : 'text-red-700 dark:text-red-400'
              }`}
            >
              {formatKHR(monteCarlo.p10ProfitKHR)}
            </div>
            <div className="mt-1.5 font-mono-digits text-sm text-[#6b7280] dark:text-[#94a3b8]">
              {formatUSD(monteCarlo.p10ProfitKHR, rate)}
            </div>
          </div>

          <div className="rounded-[14px] border border-[#dce1e8] dark:border-[#374151] bg-[#f4f6f9] dark:bg-[#1f2634] p-4 sm:p-5">
            <div className="text-xs font-semibold text-[#6b7280] dark:text-[#94a3b8]">
              P90 Upside (90th Percentile)
            </div>
            <div className="mt-2 font-mono-digits text-[1.75rem] sm:text-[2.125rem] leading-tight font-bold text-emerald-700 dark:text-emerald-400">
              {formatKHR(monteCarlo.p90ProfitKHR)}
            </div>
            <div className="mt-1.5 font-mono-digits text-sm text-[#6b7280] dark:text-[#94a3b8]">
              {formatUSD(monteCarlo.p90ProfitKHR, rate)}
            </div>
          </div>
        </div>

        {/* Profit / Loss Distribution Chart */}
        <div className="mt-6 rounded-[14px] border border-[#dce1e8] dark:border-[#374151] bg-[#fafbfc] dark:bg-[#1f2634] p-4">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-[#111827] dark:text-white">
              <TrendingUp className="h-4 w-4 text-[#0066cc] dark:text-[#2997ff]" />
              <span>Profit / Loss Outcome Distribution (10,000 Iterations)</span>
            </div>
            <div className="flex items-center gap-4 text-xs font-semibold">
              <span className="text-red-700 dark:text-red-400">Red: Operator Loss (&lt; 0)</span>
              <span className="text-emerald-700 dark:text-emerald-400">Green: Operator Profit (&ge; 0)</span>
            </div>
          </div>

          <div className="space-y-2.5">
            {monteCarlo.buckets.map((bucket, idx) => {
              const barWidth = Math.max(2, (bucket.percentage / maxBucketPct) * 100);
              return (
                <div key={idx} className="grid grid-cols-12 items-center gap-3 text-xs sm:text-sm">
                  <div className="col-span-4 sm:col-span-3 font-mono-digits font-semibold text-[#374151] dark:text-[#e2e8f0] truncate">
                    {bucket.label} KHR
                  </div>
                  <div className="col-span-5 sm:col-span-7">
                    <div className="h-6 w-full rounded-full bg-[#e2e8f0] dark:bg-[#111620] overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all ${
                          bucket.isProfitZone ? 'bg-emerald-600' : 'bg-red-600'
                        }`}
                        style={{ width: `${barWidth}%` }}
                      />
                    </div>
                  </div>
                  <div className="col-span-3 sm:col-span-2 text-right font-mono-digits font-semibold text-[#111827] dark:text-white">
                    {bucket.percentage.toFixed(1)}%
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* 2. Interactive What-If Hit Stress Tester & Auto-Hedge */}
      <div className="grid grid-cols-1 gap-5 md:grid-cols-12">
        {/* What-If Stress Tester */}
        <section className="md:col-span-6 ledger-card rounded-[18px] border border-[#dce1e8] dark:border-[#2A303C] bg-white dark:bg-[#181e29] p-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#edf0f5] dark:border-[#2A303C] pb-3.5">
            <div className="flex items-center gap-2">
              <Sliders className="h-5 w-5 text-[#0066cc] dark:text-[#2997ff]" />
              <h3 className="apple-display km-label text-lg font-semibold text-[#111827] dark:text-white">
                {bi('What-If Hit Stress Tester', 'តេស្តសាកល្បងលទ្ធផលឈ្នះ', lang)}
              </h3>
            </div>
            <div className="flex items-center gap-1 rounded-full border border-[#dce1e8] dark:border-[#374151] bg-[#f4f6f9] dark:bg-[#1f2634] p-1">
              <button
                type="button"
                onClick={() => setStressMode('WORST_CASE')}
                className={`apple-btn-press min-h-[40px] rounded-full px-3 py-1 text-xs font-semibold ${
                  stressMode === 'WORST_CASE'
                    ? 'bg-[#0066cc] text-white'
                    : 'text-[#374151] dark:text-[#e2e8f0]'
                }`}
              >
                Top-Exposed (Worst-Case)
              </button>
              <button
                type="button"
                onClick={() => setStressMode('AVERAGE')}
                className={`apple-btn-press min-h-[40px] rounded-full px-3 py-1 text-xs font-semibold ${
                  stressMode === 'AVERAGE'
                    ? 'bg-[#0066cc] text-white'
                    : 'text-[#374151] dark:text-[#e2e8f0]'
                }`}
              >
                Average Stake Mode
              </button>
            </div>
          </div>

          <div className="mt-4 space-y-4">
            {/* 2 លេខ Hit Stepper */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-[12px] border border-[#dce1e8] dark:border-[#374151] bg-[#f4f6f9] dark:bg-[#1f2634] p-3.5">
              <div>
                <div className="km-label text-sm font-semibold text-[#111827] dark:text-white">
                  If customers match <span className="font-mono-digits">{hits2D}</span> 2 លេខ codes
                </div>
                <div className="km-label text-xs text-[#6b7280] dark:text-[#94a3b8]">
                  Test 0 to 5 winning 2 លេខ channel matches
                </div>
              </div>
              <div className="inline-flex items-center rounded-[10px] border border-[#dce1e8] dark:border-[#374151] bg-white dark:bg-[#111620]">
                <button
                  type="button"
                  onClick={() => setHits2D((v) => Math.max(0, v - 1))}
                  aria-label="Decrease 2 លេខ winning count"
                  className="apple-btn-press min-h-[44px] min-w-[44px] inline-flex items-center justify-center text-[#111827] dark:text-white hover:bg-[#f4f6f9] dark:hover:bg-[#1f2634] rounded-l-[10px]"
                >
                  <Minus className="h-4 w-4" />
                </button>
                <span className="font-mono-digits min-w-[44px] text-center text-lg font-bold text-[#111827] dark:text-white">
                  {hits2D}
                </span>
                <button
                  type="button"
                  onClick={() => setHits2D((v) => Math.min(5, v + 1))}
                  aria-label="Increase 2 លេខ winning count"
                  className="apple-btn-press min-h-[44px] min-w-[44px] inline-flex items-center justify-center text-[#111827] dark:text-white hover:bg-[#f4f6f9] dark:hover:bg-[#1f2634] rounded-r-[10px]"
                >
                  <Plus className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* 3 លេខ Hit Stepper */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-[12px] border border-[#dce1e8] dark:border-[#374151] bg-[#f4f6f9] dark:bg-[#1f2634] p-3.5">
              <div>
                <div className="km-label text-sm font-semibold text-[#111827] dark:text-white">
                  If customers match <span className="font-mono-digits">{hits3D}</span> 3 លេខ codes
                </div>
                <div className="km-label text-xs text-[#6b7280] dark:text-[#94a3b8]">
                  Test 0 to 5 winning 3 លេខ channel matches
                </div>
              </div>
              <div className="inline-flex items-center rounded-[10px] border border-[#dce1e8] dark:border-[#374151] bg-white dark:bg-[#111620]">
                <button
                  type="button"
                  onClick={() => setHits3D((v) => Math.max(0, v - 1))}
                  aria-label="Decrease 3 លេខ winning count"
                  className="apple-btn-press min-h-[44px] min-w-[44px] inline-flex items-center justify-center text-[#111827] dark:text-white hover:bg-[#f4f6f9] dark:hover:bg-[#1f2634] rounded-l-[10px]"
                >
                  <Minus className="h-4 w-4" />
                </button>
                <span className="font-mono-digits min-w-[44px] text-center text-lg font-bold text-[#111827] dark:text-white">
                  {hits3D}
                </span>
                <button
                  type="button"
                  onClick={() => setHits3D((v) => Math.min(5, v + 1))}
                  aria-label="Increase 3 លេខ winning count"
                  className="apple-btn-press min-h-[44px] min-w-[44px] inline-flex items-center justify-center text-[#111827] dark:text-white hover:bg-[#f4f6f9] dark:hover:bg-[#1f2634] rounded-r-[10px]"
                >
                  <Plus className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Projected Result Box */}
            <div
              className={`rounded-[14px] border p-4 ${
                stressOutput.netProfitKHR >= 0
                  ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/50'
                  : 'border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/50'
              }`}
            >
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <div className="text-xs font-semibold text-[#374151] dark:text-[#e2e8f0]">
                    Projected Payback
                  </div>
                  <div className="mt-1 font-mono-digits text-xl font-bold text-[#111827] dark:text-white">
                    {formatKHR(stressOutput.projectedPaybackKHR)}
                  </div>
                  <div className="text-xs text-[#6b7280] dark:text-[#94a3b8] font-mono-digits">
                    {formatUSD(stressOutput.projectedPaybackKHR, rate)}
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-xs font-semibold text-[#374151] dark:text-[#e2e8f0]">
                    Net Operator {stressOutput.netProfitKHR >= 0 ? 'PROFIT' : 'LOSS'}
                  </div>
                  <div
                    className={`mt-1 font-mono-digits text-xl font-bold ${
                      stressOutput.netProfitKHR >= 0
                        ? 'text-emerald-800 dark:text-emerald-300'
                        : 'text-red-800 dark:text-red-300'
                    }`}
                  >
                    {formatMoney(stressOutput.netProfitKHR, rate, settings.currencyDisplay)}
                  </div>
                </div>
              </div>

              {stressMode === 'WORST_CASE' &&
                (stressOutput.top2DMatched.length > 0 || stressOutput.top3DMatched.length > 0) && (
                  <div className="mt-3 border-t border-[#dce1e8] dark:border-[#374151] pt-2.5 text-xs text-[#374151] dark:text-[#e2e8f0]">
                    <span className="font-semibold">Top-exposed codes hit: </span>
                    <span className="font-code-condensed text-base font-bold">
                      {[...stressOutput.top2DMatched, ...stressOutput.top3DMatched]
                        .map(
                          (e) =>
                            `${formatPostBadge(e.post)}:${e.number} (${formatKHR(e.potentialPayoutKHR)})`
                        )
                        .join(' · ')}
                    </span>
                  </div>
                )}

              {stressMode === 'AVERAGE' && (
                <div className="km-label mt-3 border-t border-[#dce1e8] dark:border-[#374151] pt-2.5 text-xs text-[#374151] dark:text-[#e2e8f0] font-mono-digits">
                  Avg active 2 លេខ payout: {formatKHR(stressOutput.avg2DPayoutKHR)} · Avg active 3 លេខ payout:{' '}
                  {formatKHR(stressOutput.avg3DPayoutKHR)}
                </div>
              )}
            </div>
          </div>
        </section>

        {/* Auto-Hedge Recommendation */}
        <section className="md:col-span-6 ledger-card rounded-[18px] border border-[#dce1e8] dark:border-[#2A303C] bg-white dark:bg-[#181e29] p-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#edf0f5] dark:border-[#2A303C] pb-3.5">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-[#0066cc] dark:text-[#2997ff]" />
              <h3 className="apple-display km-label text-lg font-semibold text-[#111827] dark:text-white">
                {bi('Auto-Hedge Advisor', 'ណែនាំកាត់លេខ (បញ្ជូនបន្ត)', lang)}
              </h3>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor="max-loss-input"
                className="mb-1 block text-xs font-semibold text-[#374151] dark:text-[#e2e8f0]"
              >
                Max Acceptable Session Loss (KHR)
              </label>
              <input
                id="max-loss-input"
                type="number"
                step={50000}
                min={0}
                value={settings.maxAcceptableSessionLossKHR}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (Number.isFinite(v) && v >= 0) onUpdateMaxLoss(v);
                }}
                className="min-h-[44px] w-full rounded-[11px] border border-[#dce1e8] dark:border-[#374151] bg-[#fafbfc] dark:bg-[#1f2634] px-3 py-2 font-mono-digits text-base font-semibold text-[#111827] dark:text-white focus:border-[#0071e3] focus:outline-none"
              />
            </div>

            <div>
              <span className="mb-1 block text-xs font-semibold text-[#374151] dark:text-[#e2e8f0]">
                Worst-Case Hit Buffer
              </span>
              <div className="grid grid-cols-3 gap-1 rounded-full border border-[#dce1e8] dark:border-[#374151] bg-[#f4f6f9] dark:bg-[#1f2634] p-1">
                {[1, 2, 3].map((cnt) => (
                  <button
                    key={cnt}
                    type="button"
                    onClick={() => setProtectionHits(cnt)}
                    className={`apple-btn-press min-h-[40px] rounded-full text-xs font-semibold tabular-nums ${
                      protectionHits === cnt
                        ? 'bg-[#0066cc] text-white'
                        : 'text-[#374151] dark:text-[#e2e8f0] hover:bg-white dark:hover:bg-[#181e29]'
                    }`}
                  >
                    {cnt}-Hit Safe
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="mt-3 text-xs text-[#6b7280] dark:text-[#94a3b8] tabular-nums">
            Total Payout Budget: {formatKHR(monteCarlo.totalNetCollectedKHR + settings.maxAcceptableSessionLossKHR)} · Safe per-code cap:{' '}
            <span className="font-mono-digits font-semibold text-[#111827] dark:text-white">
              {formatKHR(
                Math.floor(
                  (monteCarlo.totalNetCollectedKHR + settings.maxAcceptableSessionLossKHR) /
                    protectionHits
                )
              )}
            </span>
          </div>

          <div className="mt-4 overflow-x-auto">
            {hedgeRecs.length === 0 ? (
              <div className="rounded-[12px] border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/50 p-6 text-center text-sm font-semibold text-emerald-900 dark:text-emerald-200">
                All active codes are within your Max Acceptable Loss limit ({protectionHits}-hit buffer). No forwarding required.
              </div>
            ) : (
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-[#dce1e8] dark:border-[#374151] text-xs font-semibold text-[#6b7280] dark:text-[#94a3b8]">
                    <th className="py-2.5 pr-2">Code</th>
                    <th className="py-2.5 pr-2">Channel</th>
                    <th className="py-2.5 pr-2 text-right">Current Payout</th>
                    <th className="py-2.5 text-right">Forward / Hedge</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#edf0f5] dark:divide-[#2A303C]">
                  {hedgeRecs.slice(0, 12).map((rec) => (
                    <tr key={`${rec.post}_${rec.betType}_${rec.number}`}>
                      <td className="py-3 pr-2">
                        <span className="font-code-condensed text-xl font-extrabold tracking-wider text-[#111827] dark:text-white">
                          {rec.number}
                        </span>{' '}
                        <span className="km-label text-xs font-normal text-[#6b7280] dark:text-[#94a3b8]">
                          {formatBetTypeLabel(rec.betType)}
                        </span>
                      </td>
                      <td className="py-3 pr-2 km-label font-semibold text-[#374151] dark:text-[#e2e8f0]">
                        {formatPostBadge(rec.post)}
                      </td>
                      <td className="py-3 pr-2 text-right font-mono-digits text-base text-red-700 dark:text-red-400 font-semibold">
                        {formatKHR(rec.currentPayoutKHR)}
                      </td>
                      <td className="py-3 text-right font-mono-digits text-base font-semibold text-amber-800 dark:text-amber-300">
                        {formatKHR(rec.excessStakeToForwardKHR)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
