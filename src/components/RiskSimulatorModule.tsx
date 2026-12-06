import React, { useMemo, useState } from 'react';
import { Minus, Play, Plus, ShieldCheck, Sliders, TrendingUp } from 'lucide-react';
import { AppSettings, BatchOrder, getSessionPosts, SessionId } from '../types/pos';
import {
  bi,
  formatKHR,
  formatMoney,
  formatPostBadge,
  formatSkuTierLabel,
  formatUSD,
} from '../utils/formatters';
import {
  computeAutoRebalanceRecommendations,
  computeSessionExposure,
  computeWhatIfStressTest,
  runMonteCarloSimulation,
} from '../utils/riskEngine';

interface RiskSimulatorModuleProps {
  selectedSession?: SessionId;
  sessionOrders: BatchOrder[];
  settings: AppSettings;
  onUpdateMaxLoss: (maxLossKHR: number) => void;
}

export const RiskSimulatorModule: React.FC<RiskSimulatorModuleProps> = ({
  selectedSession = 'PM_1630',
  sessionOrders,
  settings,
  onUpdateMaxLoss,
}) => {
  const lang = settings.languageMode;
  const rate = settings.exchangeRateKHRPerUSD;
  const sessionPosts = useMemo(() => getSessionPosts(selectedSession), [selectedSession]);

  const [simSeed, setSimSeed] = useState<number>(1);
  const [matchesT2, setMatchesT2] = useState<number>(1);
  const [matchesT3, setMatchesT3] = useState<number>(0);
  const [stressMode, setStressMode] = useState<'AVERAGE' | 'WORST_CASE'>('WORST_CASE');
  const [protectionMatches, setProtectionMatches] = useState<number>(2);

  const exposures = useMemo(
    () =>
      computeSessionExposure(
        sessionOrders,
        settings.riskAlertThresholdKHR,
        selectedSession
      ),
    [sessionOrders, settings.riskAlertThresholdKHR, selectedSession]
  );

  const monteCarlo = useMemo(() => {
    return runMonteCarloSimulation(sessionOrders, 10000, simSeed, selectedSession);
  }, [sessionOrders, simSeed, selectedSession]);

  const stressOutput = useMemo(
    () => computeWhatIfStressTest(sessionOrders, exposures, matchesT2, matchesT3, stressMode),
    [sessionOrders, exposures, matchesT2, matchesT3, stressMode]
  );

  const rebalanceRecs = useMemo(
    () =>
      computeAutoRebalanceRecommendations(
        exposures,
        monteCarlo.totalNetCollectedKHR,
        settings.maxAcceptableSessionLossKHR,
        protectionMatches
      ),
    [
      exposures,
      monteCarlo.totalNetCollectedKHR,
      settings.maxAcceptableSessionLossKHR,
      protectionMatches,
    ]
  );

  const maxBucketPct = Math.max(1, ...monteCarlo.buckets.map((b) => b.percentage));

  return (
    <div className="space-y-4">
      {/* 1. Monte Carlo 10,000-Run Margin Simulator */}
      <section className="ledger-card rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#edf0f5] dark:border-[#262B36] pb-3.5">
          <div>
            <h2 className="apple-display km-label text-base font-semibold text-[#111827] dark:text-[#F3F4F6]">
              {bi('Monte Carlo Margin & Scenario Simulator (10,000 Runs)', 'ការវិភាគប្រាក់ចំណេញ និងសេណារីយ៉ូ (១០,០០០ ដង)', lang)}
            </h2>
            <p className="km-label text-xs text-[#6b7280] dark:text-[#8B93A1]">
              {bi(
                `Simulates 10,000 random draws across Posts ${sessionPosts.join(', ')} & Lo (S1) against active session tickets (${monteCarlo.executedMs}ms).`,
                `សាកល្បងលទ្ធផលចៃដន្យ ១០,០០០ ដងសម្រាប់ប៉ុស្តិ៍ ${sessionPosts.join(', ')} និង Lo (S1) (${monteCarlo.executedMs}ms)។`,
                lang
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setSimSeed((s) => s + 1)}
            className="apple-btn-primary km-label h-9 inline-flex items-center gap-1.5 px-4 text-xs font-semibold whitespace-nowrap"
          >
            <Play className="h-3.5 w-3.5" />
            <span>{bi('Re-Run 10,000 Runs', 'វិភាគឡើងវិញ ១០,០០០ ដង', lang)}</span>
          </button>
        </div>

        {/* 4 Key Monte Carlo Outcome Metrics */}
        <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-4">
          <div className="rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#f4f6f9] dark:bg-[#1E232D] p-3.5">
            <div className="km-label text-[11px] font-semibold uppercase tracking-wider text-[#6b7280] dark:text-[#7D8590]">
              {bi('Probability of Positive Margin', 'ឱកាសទទួលបានប្រាក់ចំណេញ', lang)}
            </div>
            <div
              className={`mt-1.5 font-mono-digits text-2xl sm:text-[1.75rem] leading-tight font-semibold ${
                monteCarlo.probabilityOfProfitPct >= 60
                  ? 'text-[#1F8F7A] dark:text-[#34D399]'
                  : monteCarlo.probabilityOfProfitPct >= 45
                  ? 'text-[#D97706] dark:text-[#F59E0B]'
                  : 'text-[#DC2626] dark:text-[#FCA5A5]'
              }`}
            >
              {monteCarlo.probabilityOfProfitPct.toFixed(1)}%
            </div>
            <div className="mt-1 text-xs text-[#6b7280] dark:text-[#7D8590] tabular-nums">
              Net Collected: {formatKHR(monteCarlo.totalNetCollectedKHR)}
            </div>
          </div>

          <div className="rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#f4f6f9] dark:bg-[#1E232D] p-3.5">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-[#6b7280] dark:text-[#7D8590]">
              Expected Median Margin (P50)
            </div>
            <div
              className={`mt-1.5 font-mono-digits text-2xl sm:text-[1.75rem] leading-tight font-semibold ${
                monteCarlo.p50ProfitKHR >= 0
                  ? 'text-[#1F8F7A] dark:text-[#34D399]'
                  : 'text-[#DC2626] dark:text-[#FCA5A5]'
              }`}
            >
              {formatKHR(monteCarlo.p50ProfitKHR)}
            </div>
            <div className="mt-1 font-mono-digits text-xs text-[#6b7280] dark:text-[#7D8590]">
              {formatUSD(monteCarlo.p50ProfitKHR, rate)}
            </div>
          </div>

          <div className="rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#f4f6f9] dark:bg-[#1E232D] p-3.5">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-[#6b7280] dark:text-[#7D8590]">
              P10 Downside (10% Tail)
            </div>
            <div
              className={`mt-1.5 font-mono-digits text-2xl sm:text-[1.75rem] leading-tight font-semibold ${
                monteCarlo.p10ProfitKHR >= 0
                  ? 'text-[#1F8F7A] dark:text-[#34D399]'
                  : 'text-[#DC2626] dark:text-[#FCA5A5]'
              }`}
            >
              {formatKHR(monteCarlo.p10ProfitKHR)}
            </div>
            <div className="mt-1 font-mono-digits text-xs text-[#6b7280] dark:text-[#7D8590]">
              {formatUSD(monteCarlo.p10ProfitKHR, rate)}
            </div>
          </div>

          <div className="rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#f4f6f9] dark:bg-[#1E232D] p-3.5">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-[#6b7280] dark:text-[#7D8590]">
              P90 Upside (90th Percentile)
            </div>
            <div className="mt-1.5 font-mono-digits text-2xl sm:text-[1.75rem] leading-tight font-semibold text-[#1F8F7A] dark:text-[#34D399]">
              {formatKHR(monteCarlo.p90ProfitKHR)}
            </div>
            <div className="mt-1 font-mono-digits text-xs text-[#6b7280] dark:text-[#7D8590]">
              {formatUSD(monteCarlo.p90ProfitKHR, rate)}
            </div>
          </div>
        </div>

        {/* Margin Distribution Chart */}
        <div className="mt-4 rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#111827] dark:text-[#F3F4F6]">
              <TrendingUp className="h-4 w-4 text-[#0066cc] dark:text-[#C9A86A]" />
              <span>Margin / Variance Outcome Distribution (10,000 Iterations)</span>
            </div>
            <div className="flex items-center gap-4 text-[11px] font-semibold">
              <span className="text-[#DC2626] dark:text-[#FCA5A5]">Red: Negative (&lt; 0)</span>
              <span className="text-[#1F8F7A] dark:text-[#34D399]">Teal: Positive (&ge; 0)</span>
            </div>
          </div>

          <div className="space-y-2">
            {monteCarlo.buckets.map((bucket, idx) => {
              const barWidth = Math.max(2, (bucket.percentage / maxBucketPct) * 100);
              return (
                <div key={idx} className="grid grid-cols-12 items-center gap-3 text-xs">
                  <div className="col-span-4 sm:col-span-3 font-mono-digits font-semibold text-[#374151] dark:text-[#D1D5DB] truncate">
                    {bucket.label} KHR
                  </div>
                  <div className="col-span-5 sm:col-span-7">
                    <div className="h-4 w-full rounded-[3px] bg-[#e2e8f0] dark:bg-[#0F1115] overflow-hidden">
                      <div
                        className={`h-full transition-all ${
                          bucket.isProfitZone ? 'bg-[#1F8F7A]' : 'bg-[#DC2626]'
                        }`}
                        style={{ width: `${barWidth}%` }}
                      />
                    </div>
                  </div>
                  <div className="col-span-3 sm:col-span-2 text-right font-mono-digits font-semibold text-[#111827] dark:text-[#F3F4F6]">
                    {bucket.percentage.toFixed(1)}%
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* 2. Interactive What-If Scenario Stress Tester & Auto-Rebalance Advisor */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-12">
        {/* What-If Stress Tester */}
        <section className="md:col-span-6 ledger-card rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[#edf0f5] dark:border-[#262B36] pb-3">
            <div className="flex items-center gap-2">
              <Sliders className="h-4 w-4 text-[#0066cc] dark:text-[#C9A86A]" />
              <h3 className="apple-display km-label text-sm font-semibold text-[#111827] dark:text-[#F3F4F6]">
                {bi('What-If Scenario Stress Tester', 'តេស្តសាកល្បងសេណារីយ៉ូផ្គូផ្គង', lang)}
              </h3>
            </div>
            <div className="flex items-center gap-0.5 rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#f4f6f9] dark:bg-[#1E232D] p-0.5">
              <button
                type="button"
                onClick={() => setStressMode('WORST_CASE')}
                className={`apple-btn-press h-7 rounded-[5px] px-2.5 text-[11px] font-semibold ${
                  stressMode === 'WORST_CASE'
                    ? 'bg-[#0066cc] text-white dark:bg-[rgba(201,168,106,0.14)] dark:text-[#C9A86A]'
                    : 'text-[#374151] dark:text-[#7D8590]'
                }`}
              >
                Peak Liability
              </button>
              <button
                type="button"
                onClick={() => setStressMode('AVERAGE')}
                className={`apple-btn-press h-7 rounded-[5px] px-2.5 text-[11px] font-semibold ${
                  stressMode === 'AVERAGE'
                    ? 'bg-[#0066cc] text-white dark:bg-[rgba(201,168,106,0.14)] dark:text-[#C9A86A]'
                    : 'text-[#374151] dark:text-[#7D8590]'
                }`}
              >
                Average Rate
              </button>
            </div>
          </div>

          <div className="mt-3.5 space-y-3">
            {/* 2D Match Stepper */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#f4f6f9] dark:bg-[#1E232D] p-3">
              <div>
                <div className="km-label text-xs font-semibold text-[#111827] dark:text-[#F3F4F6]">
                  If draw matches <span className="font-mono-digits">{matchesT2}</span> 2D numbers
                </div>
                <div className="km-label text-[11px] text-[#6b7280] dark:text-[#8B93A1]">
                  Test 0 to 5 matched 2D post numbers
                </div>
              </div>
              <div className="inline-flex items-center rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920]">
                <button
                  type="button"
                  onClick={() => setMatchesT2((v) => Math.max(0, v - 1))}
                  aria-label="Decrease 2D match count"
                  className="apple-btn-press h-9 w-9 inline-flex items-center justify-center text-[#111827] dark:text-[#F3F4F6] hover:bg-[#f4f6f9] dark:hover:bg-[#1E232D]"
                >
                  <Minus className="h-3.5 w-3.5" />
                </button>
                <span className="font-mono-digits min-w-[36px] text-center text-sm font-semibold text-[#111827] dark:text-[#F3F4F6]">
                  {matchesT2}
                </span>
                <button
                  type="button"
                  onClick={() => setMatchesT2((v) => Math.min(5, v + 1))}
                  aria-label="Increase 2D match count"
                  className="apple-btn-press h-9 w-9 inline-flex items-center justify-center text-[#111827] dark:text-[#F3F4F6] hover:bg-[#f4f6f9] dark:hover:bg-[#1E232D]"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {/* 3D Match Stepper */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#f4f6f9] dark:bg-[#1E232D] p-3">
              <div>
                <div className="km-label text-xs font-semibold text-[#111827] dark:text-[#F3F4F6]">
                  If draw matches <span className="font-mono-digits">{matchesT3}</span> 3D numbers
                </div>
                <div className="km-label text-[11px] text-[#6b7280] dark:text-[#8B93A1]">
                  Test 0 to 5 matched 3D post numbers
                </div>
              </div>
              <div className="inline-flex items-center rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920]">
                <button
                  type="button"
                  onClick={() => setMatchesT3((v) => Math.max(0, v - 1))}
                  aria-label="Decrease 3D match count"
                  className="apple-btn-press h-9 w-9 inline-flex items-center justify-center text-[#111827] dark:text-[#F3F4F6] hover:bg-[#f4f6f9] dark:hover:bg-[#1E232D]"
                >
                  <Minus className="h-3.5 w-3.5" />
                </button>
                <span className="font-mono-digits min-w-[36px] text-center text-sm font-semibold text-[#111827] dark:text-[#F3F4F6]">
                  {matchesT3}
                </span>
                <button
                  type="button"
                  onClick={() => setMatchesT3((v) => Math.min(5, v + 1))}
                  aria-label="Increase 3D match count"
                  className="apple-btn-press h-9 w-9 inline-flex items-center justify-center text-[#111827] dark:text-[#F3F4F6] hover:bg-[#f4f6f9] dark:hover:bg-[#1E232D]"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {/* Projected Outcome Box */}
            <div
              className={`rounded-[6px] border p-3.5 ${
                stressOutput.netProfitKHR >= 0
                  ? 'border-[#1F8F7A]/45 bg-[#1F8F7A]/10'
                  : 'border-[#DC2626]/45 bg-[#DC2626]/10'
              }`}
            >
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-[#374151] dark:text-[#D1D5DB]">
                    Projected Payout
                  </div>
                  <div className="mt-1 font-mono-digits text-lg font-semibold text-[#111827] dark:text-[#F3F4F6]">
                    {formatKHR(stressOutput.projectedLiabilityKHR)}
                  </div>
                  <div className="text-[11px] text-[#6b7280] dark:text-[#8B93A1] font-mono-digits">
                    {formatUSD(stressOutput.projectedLiabilityKHR, rate)}
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-[#374151] dark:text-[#D1D5DB]">
                    Net Margin {stressOutput.netProfitKHR >= 0 ? 'SURPLUS' : 'DEFICIT'}
                  </div>
                  <div
                    className={`mt-1 font-mono-digits text-lg font-semibold ${
                      stressOutput.netProfitKHR >= 0
                        ? 'text-[#1F8F7A] dark:text-[#34D399]'
                        : 'text-[#DC2626] dark:text-[#FCA5A5]'
                    }`}
                  >
                    {formatMoney(stressOutput.netProfitKHR, rate, settings.currencyDisplay)}
                  </div>
                </div>
              </div>

              {stressMode === 'WORST_CASE' &&
                (stressOutput.topT2Matched.length > 0 || stressOutput.topT3Matched.length > 0) && (
                  <div className="mt-2.5 border-t border-[#dce1e8] dark:border-[#262B36] pt-2 text-xs text-[#374151] dark:text-[#D1D5DB]">
                    <span className="font-semibold">Top-exposed numbers matched: </span>
                    <span className="font-mono-digits text-sm font-semibold">
                      {[...stressOutput.topT2Matched, ...stressOutput.topT3Matched]
                        .map(
                          (e) =>
                            `${formatPostBadge(e.post)}:${e.number} (${formatKHR(e.projectedSettlementKHR)})`
                        )
                        .join(' · ')}
                    </span>
                  </div>
                )}

              {stressMode === 'AVERAGE' && (
                <div className="km-label mt-2.5 border-t border-[#dce1e8] dark:border-[#262B36] pt-2 text-xs text-[#374151] dark:text-[#D1D5DB] font-mono-digits">
                  Avg 2D payout: {formatKHR(stressOutput.avgT2LiabilityKHR)} · Avg 3D payout:{' '}
                  {formatKHR(stressOutput.avgT3LiabilityKHR)}
                </div>
              )}
            </div>
          </div>
        </section>

        {/* Auto-Rebalance Advisor */}
        <section className="md:col-span-6 ledger-card rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[#edf0f5] dark:border-[#262B36] pb-3">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-[#0066cc] dark:text-[#C9A86A]" />
              <h3 className="apple-display km-label text-sm font-semibold text-[#111827] dark:text-[#F3F4F6]">
                {bi('Auto-Rebalance Advisor', 'ណែនាំបែងចែកកូដ (បញ្ជូនបន្ត)', lang)}
              </h3>
            </div>
          </div>

          <div className="mt-3.5 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor="max-loss-input"
                className="mb-1 block text-xs font-medium text-[#374151] dark:text-[#D1D5DB]"
              >
                Max Variance Reserve (KHR)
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
                className="h-9 w-full rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] px-3 font-mono-digits text-sm font-semibold text-[#111827] dark:text-[#F3F4F6] focus:border-[#0071e3] dark:focus:border-[#C9A86A] focus:outline-none"
              />
            </div>

            <div>
              <span className="mb-1 block text-xs font-medium text-[#374151] dark:text-[#D1D5DB]">
                Simultaneous Match Buffer
              </span>
              <div className="grid grid-cols-3 gap-0.5 rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#f4f6f9] dark:bg-[#1E232D] p-0.5">
                {[1, 2, 3].map((cnt) => (
                  <button
                    key={cnt}
                    type="button"
                    onClick={() => setProtectionMatches(cnt)}
                    className={`apple-btn-press h-8 rounded-[5px] text-xs font-semibold tabular-nums ${
                      protectionMatches === cnt
                        ? 'bg-[#0066cc] text-white dark:bg-[rgba(201,168,106,0.14)] dark:text-[#C9A86A]'
                        : 'text-[#374151] dark:text-[#7D8590]'
                    }`}
                  >
                    {cnt}-Match
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="mt-2.5 text-xs text-[#6b7280] dark:text-[#7D8590] tabular-nums">
            Settlement Budget: {formatKHR(monteCarlo.totalNetCollectedKHR + settings.maxAcceptableSessionLossKHR)} · Safe per-code cap:{' '}
            <span className="font-mono-digits font-semibold text-[#111827] dark:text-[#F3F4F6]">
              {formatKHR(
                Math.floor(
                  (monteCarlo.totalNetCollectedKHR + settings.maxAcceptableSessionLossKHR) /
                    protectionMatches
                )
              )}
            </span>
          </div>

          <div className="mt-3.5 overflow-x-auto">
            {rebalanceRecs.length === 0 ? (
              <div className="rounded-[6px] border border-[#1F8F7A]/40 bg-[#1F8F7A]/10 p-5 text-center text-xs font-semibold text-[#1F8F7A] dark:text-[#34D399]">
                All active codes are within your variance reserve ({protectionMatches}-match buffer). No transfer required.
              </div>
            ) : (
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[#dce1e8] dark:border-[#262B36] text-[11px] font-semibold uppercase tracking-wider text-[#6b7280] dark:text-[#7D8590]">
                    <th className="py-2 pr-2">Code</th>
                    <th className="py-2 pr-2">Channel</th>
                    <th className="py-2 pr-2 text-right">Current Liability</th>
                    <th className="py-2 text-right">Transfer / Rebalance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#edf0f5] dark:divide-[#262B36]">
                  {rebalanceRecs.slice(0, 12).map((rec) => (
                    <tr key={`${rec.post}_${rec.skuTier}_${rec.number}`}>
                      <td className="py-2 pr-2">
                        <span className="font-mono-digits text-lg font-medium tracking-wider text-[#111827] dark:text-[#F3F4F6]">
                          {rec.number}
                        </span>{' '}
                        <span className="km-label text-[11px] font-normal text-[#6b7280] dark:text-[#7D8590]">
                          {formatSkuTierLabel(rec.skuTier)}
                        </span>
                      </td>
                      <td className="py-2 pr-2 km-label font-semibold text-[#374151] dark:text-[#D1D5DB]">
                        {formatPostBadge(rec.post)}
                      </td>
                      <td className="py-2 pr-2 text-right font-mono-digits text-sm text-[#DC2626] dark:text-[#FCA5A5] font-semibold">
                        {formatKHR(rec.currentLiabilityKHR)}
                      </td>
                      <td className="py-2 text-right font-mono-digits text-sm font-semibold text-[#D97706] dark:text-[#F59E0B]">
                        {formatKHR(rec.excessVolumeToTransferKHR)}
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
