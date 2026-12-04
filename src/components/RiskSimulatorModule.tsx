import React, { useMemo, useState } from 'react';
import { Minus, Play, Plus, ShieldCheck, Sliders, TrendingUp } from 'lucide-react';
import { AppSettings, Ticket } from '../types/lottery';
import { bi, formatKHR, formatMoney, formatPostBadge, formatUSD } from '../utils/formatters';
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
      <section className="ledger-card rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-4">
          <div>
            <h2 className="text-lg font-bold text-slate-900">
              {bi('Monte Carlo Draw Simulator (10,000 Runs)', 'ការវិភាគប្រាក់ចំណេញ & ហានិភ័យ (១០,០០០ ដង)', lang)}
            </h2>
            <p className="text-sm text-slate-600">
              Simulates 10,000 random draws across Posts ហូ, A, B, C, D against current active session tickets ({monteCarlo.executedMs}ms).
            </p>
          </div>
          <button
            type="button"
            onClick={() => setSimSeed((s) => s + 1)}
            className="min-h-[44px] inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 whitespace-nowrap"
          >
            <Play className="h-4 w-4" />
            <span>Re-Run 10,000 Runs</span>
          </button>
        </div>

        {/* 4 Key Monte Carlo Outcome Metrics */}
        <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
            <div className="text-xs font-semibold text-slate-600">
              Probability of Profit
            </div>
            <div
              className={`mt-1.5 font-mono-digits text-2xl font-bold ${
                monteCarlo.probabilityOfProfitPct >= 60
                  ? 'text-emerald-700'
                  : monteCarlo.probabilityOfProfitPct >= 45
                  ? 'text-amber-700'
                  : 'text-red-700'
              }`}
            >
              {monteCarlo.probabilityOfProfitPct.toFixed(1)}%
            </div>
            <div className="mt-1 text-xs text-slate-500 tabular-nums">
              Net Collected: {formatKHR(monteCarlo.totalNetCollectedKHR)}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
            <div className="text-xs font-semibold text-slate-600">
              Expected Median Profit (P50)
            </div>
            <div
              className={`mt-1.5 font-mono-digits text-2xl font-bold ${
                monteCarlo.p50ProfitKHR >= 0 ? 'text-emerald-700' : 'text-red-700'
              }`}
            >
              {formatKHR(monteCarlo.p50ProfitKHR)}
            </div>
            <div className="mt-1 font-mono-digits text-xs text-slate-500">
              {formatUSD(monteCarlo.p50ProfitKHR, rate)}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
            <div className="text-xs font-semibold text-slate-600">
              P10 Downside (10% Tail)
            </div>
            <div
              className={`mt-1.5 font-mono-digits text-2xl font-bold ${
                monteCarlo.p10ProfitKHR >= 0 ? 'text-emerald-700' : 'text-red-700'
              }`}
            >
              {formatKHR(monteCarlo.p10ProfitKHR)}
            </div>
            <div className="mt-1 font-mono-digits text-xs text-slate-500">
              {formatUSD(monteCarlo.p10ProfitKHR, rate)}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
            <div className="text-xs font-semibold text-slate-600">
              P90 Upside (90th Percentile)
            </div>
            <div className="mt-1.5 font-mono-digits text-2xl font-bold text-emerald-700">
              {formatKHR(monteCarlo.p90ProfitKHR)}
            </div>
            <div className="mt-1 font-mono-digits text-xs text-slate-500">
              {formatUSD(monteCarlo.p90ProfitKHR, rate)}
            </div>
          </div>
        </div>

        {/* Profit / Loss Distribution Chart */}
        <div className="mt-6 rounded-xl border border-slate-200 bg-white p-4">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
              <TrendingUp className="h-4 w-4 text-slate-600" />
              <span>Profit / Loss Outcome Distribution (10,000 Draws)</span>
            </div>
            <div className="flex items-center gap-4 text-xs font-semibold">
              <span className="text-red-700">Red: Host Loss (&lt; 0)</span>
              <span className="text-emerald-700">Green: Host Profit (&ge; 0)</span>
            </div>
          </div>

          <div className="space-y-2.5">
            {monteCarlo.buckets.map((bucket, idx) => {
              const barWidth = Math.max(2, (bucket.percentage / maxBucketPct) * 100);
              return (
                <div key={idx} className="grid grid-cols-12 items-center gap-3 text-xs">
                  <div className="col-span-4 sm:col-span-3 font-mono-digits font-semibold text-slate-700 truncate">
                    {bucket.label} KHR
                  </div>
                  <div className="col-span-5 sm:col-span-7">
                    <div className="h-6 w-full rounded bg-slate-100 overflow-hidden">
                      <div
                        className={`h-full rounded transition-all ${
                          bucket.isProfitZone ? 'bg-emerald-600' : 'bg-red-600'
                        }`}
                        style={{ width: `${barWidth}%` }}
                      />
                    </div>
                  </div>
                  <div className="col-span-3 sm:col-span-2 text-right font-mono-digits font-bold text-slate-900">
                    {bucket.percentage.toFixed(1)}%
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* 2. Interactive What-If Hit Stress Tester & Auto-Hedge */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        {/* What-If Stress Tester */}
        <section className="xl:col-span-6 ledger-card rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3.5">
            <div className="flex items-center gap-2">
              <Sliders className="h-5 w-5 text-slate-700" />
              <h3 className="text-lg font-bold text-slate-900">
                {bi('What-If Hit Stress Tester', 'តេស្តសាកល្បងលទ្ធផលឈ្នះ', lang)}
              </h3>
            </div>
            <div className="flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-100 p-1">
              <button
                type="button"
                onClick={() => setStressMode('WORST_CASE')}
                className={`min-h-[38px] rounded-md px-2.5 py-1 text-xs font-semibold ${
                  stressMode === 'WORST_CASE'
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-700'
                }`}
              >
                Top-Exposed (Worst-Case)
              </button>
              <button
                type="button"
                onClick={() => setStressMode('AVERAGE')}
                className={`min-h-[38px] rounded-md px-2.5 py-1 text-xs font-semibold ${
                  stressMode === 'AVERAGE'
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-700'
                }`}
              >
                Average Stake Mode
              </button>
            </div>
          </div>

          <div className="mt-4 space-y-4">
            {/* 2D Hit Stepper */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3.5">
              <div>
                <div className="text-sm font-bold text-slate-900">
                  If buyers win <span className="font-mono-digits">{hits2D}</span> 2-digit numbers
                </div>
                <div className="text-xs text-slate-500">
                  Test 0 to 5 winning 2D post matches
                </div>
              </div>
              <div className="inline-flex items-center rounded-lg border border-slate-300 bg-white">
                <button
                  type="button"
                  onClick={() => setHits2D((v) => Math.max(0, v - 1))}
                  aria-label="Decrease 2D winning count"
                  className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center text-slate-700 hover:bg-slate-100"
                >
                  <Minus className="h-4 w-4" />
                </button>
                <span className="font-mono-digits min-w-[44px] text-center text-base font-bold text-slate-900">
                  {hits2D}
                </span>
                <button
                  type="button"
                  onClick={() => setHits2D((v) => Math.min(5, v + 1))}
                  aria-label="Increase 2D winning count"
                  className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center text-slate-700 hover:bg-slate-100"
                >
                  <Plus className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* 3D Hit Stepper */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3.5">
              <div>
                <div className="text-sm font-bold text-slate-900">
                  If buyers win <span className="font-mono-digits">{hits3D}</span> 3-digit numbers
                </div>
                <div className="text-xs text-slate-500">
                  Test 0 to 5 winning 3D post matches
                </div>
              </div>
              <div className="inline-flex items-center rounded-lg border border-slate-300 bg-white">
                <button
                  type="button"
                  onClick={() => setHits3D((v) => Math.max(0, v - 1))}
                  aria-label="Decrease 3D winning count"
                  className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center text-slate-700 hover:bg-slate-100"
                >
                  <Minus className="h-4 w-4" />
                </button>
                <span className="font-mono-digits min-w-[44px] text-center text-base font-bold text-slate-900">
                  {hits3D}
                </span>
                <button
                  type="button"
                  onClick={() => setHits3D((v) => Math.min(5, v + 1))}
                  aria-label="Increase 3D winning count"
                  className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center text-slate-700 hover:bg-slate-100"
                >
                  <Plus className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Projected Result Box */}
            <div
              className={`rounded-xl border p-4 ${
                stressOutput.netProfitKHR >= 0
                  ? 'border-emerald-300 bg-emerald-50'
                  : 'border-red-300 bg-red-50'
              }`}
            >
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <div className="text-xs font-semibold text-slate-700">Projected Payback</div>
                  <div className="mt-1 font-mono-digits text-lg font-bold text-slate-900">
                    {formatKHR(stressOutput.projectedPaybackKHR)}
                  </div>
                  <div className="text-xs text-slate-600 font-mono-digits">
                    {formatUSD(stressOutput.projectedPaybackKHR, rate)}
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-xs font-semibold text-slate-700">
                    Net Host {stressOutput.netProfitKHR >= 0 ? 'PROFIT' : 'LOSS'}
                  </div>
                  <div
                    className={`mt-1 font-mono-digits text-lg font-bold ${
                      stressOutput.netProfitKHR >= 0 ? 'text-emerald-800' : 'text-red-800'
                    }`}
                  >
                    {formatMoney(stressOutput.netProfitKHR, rate, settings.currencyDisplay)}
                  </div>
                </div>
              </div>

              {stressMode === 'WORST_CASE' &&
                (stressOutput.top2DMatched.length > 0 || stressOutput.top3DMatched.length > 0) && (
                  <div className="mt-3 border-t border-slate-300/60 pt-2.5 text-xs text-slate-800">
                    <span className="font-semibold">Top-exposed numbers hit: </span>
                    <span className="font-mono-digits">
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
                <div className="mt-3 border-t border-slate-300/60 pt-2.5 text-xs text-slate-700 font-mono-digits">
                  Avg active 2D payout: {formatKHR(stressOutput.avg2DPayoutKHR)} · Avg active 3D payout:{' '}
                  {formatKHR(stressOutput.avg3DPayoutKHR)}
                </div>
              )}
            </div>
          </div>
        </section>

        {/* Auto-Hedge Recommendation */}
        <section className="xl:col-span-6 ledger-card rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3.5">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-slate-700" />
              <h3 className="text-lg font-bold text-slate-900">
                {bi('Auto-Hedge Advisor', 'ណែនាំកាត់លេខ (បញ្ជូនបន្ត)', lang)}
              </h3>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor="max-loss-input"
                className="mb-1 block text-xs font-semibold text-slate-700"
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
                className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono-digits text-sm font-bold text-slate-900"
              />
            </div>

            <div>
              <span className="mb-1 block text-xs font-semibold text-slate-700">
                Worst-Case Hit Buffer
              </span>
              <div className="grid grid-cols-3 gap-1 rounded-lg border border-slate-200 bg-slate-100 p-1">
                {[1, 2, 3].map((cnt) => (
                  <button
                    key={cnt}
                    type="button"
                    onClick={() => setProtectionHits(cnt)}
                    className={`min-h-[38px] rounded-md text-xs font-semibold ${
                      protectionHits === cnt
                        ? 'bg-slate-900 text-white'
                        : 'text-slate-700 hover:bg-white'
                    }`}
                  >
                    {cnt}-Hit Safe
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="mt-3 text-xs text-slate-600 tabular-nums">
            Total Payout Budget: {formatKHR(monteCarlo.totalNetCollectedKHR + settings.maxAcceptableSessionLossKHR)} · Safe per-number cap:{' '}
            <span className="font-mono-digits font-semibold text-slate-900">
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
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-6 text-center text-sm font-semibold text-emerald-900">
                All active numbers are within your Max Acceptable Loss limit ({protectionHits}-hit buffer). No forwarding required.
              </div>
            ) : (
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-xs font-semibold text-slate-600">
                    <th className="py-2 pr-2">Number</th>
                    <th className="py-2 pr-2">Post</th>
                    <th className="py-2 pr-2 text-right">Current Payout</th>
                    <th className="py-2 text-right">Forward / Hedge</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {hedgeRecs.slice(0, 12).map((rec) => (
                    <tr key={`${rec.post}_${rec.betType}_${rec.number}`}>
                      <td className="py-2.5 pr-2 font-mono-digits font-bold text-slate-900">
                        {rec.number}{' '}
                        <span className="text-xs font-normal text-slate-500">{rec.betType}</span>
                      </td>
                      <td className="py-2.5 pr-2 font-bold text-slate-800">
                        {formatPostBadge(rec.post)}
                      </td>
                      <td className="py-2.5 pr-2 text-right font-mono-digits text-red-700 font-semibold">
                        {formatKHR(rec.currentPayoutKHR)}
                      </td>
                      <td className="py-2.5 text-right font-mono-digits font-bold text-amber-800">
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
