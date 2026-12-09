import React, { useDeferredValue, useMemo, useState } from 'react';
import { Check, Copy, Minus, Play, Plus, ShieldCheck, Sliders, Sparkles, TrendingUp } from 'lucide-react';
import { AppSettings, BatchOrder, getSessionPosts, SessionId } from '../types/pos';
import {
  bi,
  formatCompactKHR,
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
  const [hedgePct, setHedgePct] = useState<number>(0);
  const deferredHedgePct = useDeferredValue(hedgePct);
  const [selectedHotKeys, setSelectedHotKeys] = useState<string[]>([]);
  const [copiedHedge, setCopiedHedge] = useState<boolean>(false);
  const [copiedSliderSlip, setCopiedSliderSlip] = useState<boolean>(false);

  const exposures = useMemo(
    () =>
      computeSessionExposure(
        sessionOrders,
        settings.riskAlertThresholdKHR,
        selectedSession
      ),
    [sessionOrders, settings.riskAlertThresholdKHR, selectedSession]
  );

  const buildHedgedOrders = (pct: number) => {
    if (pct <= 0) return sessionOrders;
    const overCapNumbers = new Set(
      exposures
        .filter((e) => e.exceedsThreshold)
        .map((e) => `${e.allocationMode === 'LO' ? 'LO' : e.post}_${e.skuTier}_${e.number}`)
    );
    if (overCapNumbers.size === 0) return sessionOrders;

    const retainRatio = Math.max(0, 1 - pct / 100);
    return sessionOrders.map((order) => {
      if (order.status !== 'ACTIVE') return order;
      let changed = false;
      const lines = order.lines.map((line) => {
        const hitsOverCap = line.expandedNumbers.some((num) =>
          line.allocationMode === 'LO'
            ? overCapNumbers.has(`LO_${line.skuTier}_${num}`)
            : line.posts.some((p) => overCapNumbers.has(`${p}_${line.skuTier}_${num}`))
        );
        if (!hitsOverCap) return line;
        changed = true;
        return {
          ...line,
          unitRateKHR: Math.round(line.unitRateKHR * retainRatio),
          lineGrossKHR: Math.round(line.lineGrossKHR * retainRatio),
        };
      });
      if (!changed) return order;
      const grossTotalKHR = lines.reduce((s, l) => s + l.lineGrossKHR, 0);
      const discountAmountKHR = Math.round((grossTotalKHR * order.discountPercent) / 100);
      return {
        ...order,
        lines,
        grossTotalKHR,
        discountAmountKHR,
        netTotalKHR: grossTotalKHR - discountAmountKHR,
      };
    });
  };

  // Build simulated orders when the operator moves the Lay-off Hedge Slider (0..100%)
  const simulatedOrders = useMemo(
    () => buildHedgedOrders(deferredHedgePct),
    [sessionOrders, exposures, deferredHedgePct]
  );

  const baselineMonteCarlo = useMemo(
    () => runMonteCarloSimulation(sessionOrders, 10000, simSeed, selectedSession),
    [sessionOrders, simSeed, selectedSession]
  );

  const monteCarlo = useMemo(
    () =>
      deferredHedgePct <= 0
        ? baselineMonteCarlo
        : runMonteCarloSimulation(simulatedOrders, 10000, simSeed, selectedSession),
    [deferredHedgePct, baselineMonteCarlo, simulatedOrders, simSeed, selectedSession]
  );

  const handleFindOptimalHedge = () => {
    const targetFloor = -Math.abs(settings.maxAcceptableSessionLossKHR);
    const candidates = [0, 20, 40, 60, 80, 100];
    for (const pct of candidates) {
      const sim =
        pct === 0
          ? baselineMonteCarlo
          : runMonteCarloSimulation(buildHedgedOrders(pct), 3000, simSeed, selectedSession);
      if (sim.p10ProfitKHR >= targetFloor) {
        setHedgePct(pct);
        return;
      }
    }
    setHedgePct(100);
  };

  const handleCopySliderLayoffSlip = async () => {
    if (hedgePct <= 0) return;
    const overCaps = exposures.filter((e) => e.exceedsThreshold);
    const lines = overCaps
      .map((e) => {
        const transferAmt = Math.max(100, Math.round((e.totalUnitVolumeKHR * hedgePct) / 100 / 100) * 100);
        return `${e.number}-${transferAmt}${e.allocationMode === 'LO' ? 'lo' : e.post}`;
      });
    if (lines.length === 0) return;
    const text = lines.join('\n');
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    setCopiedSliderSlip(true);
    window.setTimeout(() => setCopiedSliderSlip(false), 1800);
  };

  const stressOutput = useMemo(
    () => computeWhatIfStressTest(sessionOrders, exposures, matchesT2, matchesT3, stressMode),
    [sessionOrders, exposures, matchesT2, matchesT3, stressMode]
  );

  const hotPickedSummary = useMemo(() => {
    if (selectedHotKeys.length === 0) return null;
    const picked = exposures.filter((e) => selectedHotKeys.includes(e.key));
    const payout = picked.reduce((s, e) => s + e.projectedSettlementKHR, 0);
    return {
      picked,
      payoutKHR: payout,
      netProfitKHR: monteCarlo.totalNetCollectedKHR - payout,
    };
  }, [selectedHotKeys, exposures, monteCarlo.totalNetCollectedKHR]);

  const rebalanceRecs = useMemo(
    () =>
      computeAutoRebalanceRecommendations(
        exposures,
        sessionOrders.filter((o) => o.status === 'ACTIVE').reduce((s, o) => s + o.netTotalKHR, 0),
        settings.maxAcceptableSessionLossKHR,
        protectionMatches
      ),
    [exposures, sessionOrders, settings.maxAcceptableSessionLossKHR, protectionMatches]
  );

  const maxBucketPct = Math.max(1, ...monteCarlo.buckets.map((b) => b.percentage));

  const handleCopyLayoffPlan = async () => {
    const lines = rebalanceRecs.map((rec) => `${rec.number}-${rec.excessVolumeToTransferKHR}${rec.post}`);
    if (lines.length === 0) return;
    const text = lines.join('\n');
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    setCopiedHedge(true);
    window.setTimeout(() => setCopiedHedge(false), 1800);
  };

  return (
    <div className="space-y-4">
      {/* 1. Monte Carlo Margin & Lay-off Simulator */}
      <section className="ledger-card rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] pb-3.5">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-600 dark:bg-emerald-950/50 dark:text-emerald-300">
              <TrendingUp className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h2 className="apple-display km-label text-base sm:text-lg font-bold text-[var(--text-primary)]">
                {bi('Profit & Lay-off Simulator (10,000 Draws)', 'ការវិភាគប្រាក់ចំណេញ និងបញ្ជូនបន្ត (១០,០០០ ដង)', lang)}
              </h2>
              <p className="km-label text-xs text-[var(--text-muted)]">
                {bi(
                  `Simulates 10,000 draws across ${sessionPosts.join(', ')} & Lo (S1) (${monteCarlo.executedMs}ms).`,
                  `សាកល្បងលទ្ធផល ១០,០០០ ដងសម្រាប់ប៉ុស្តិ៍ ${sessionPosts.join(', ')} និង Lo (S1) (${monteCarlo.executedMs}ms)។`,
                  lang
                )}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-1.5">
              <label htmlFor="layoff-hedge-slider" className="km-label text-xs font-medium text-[var(--text-secondary)]">
                {bi('Lay-off Over-Cap', 'បញ្ជូនបន្តលេខលើស', lang)}:
              </label>
              <input
                id="layoff-hedge-slider"
                type="range"
                min={0}
                max={100}
                step={10}
                value={hedgePct}
                onChange={(e) => setHedgePct(Number(e.target.value))}
                className="w-24 accent-[#2563EB]"
              />
              <span className="tabular-nums w-10 text-right text-xs font-bold text-[#2563EB]">
                {hedgePct}%
              </span>
              <div className="hidden sm:inline-flex items-center gap-0.5 border-l border-[var(--border-hairline)] pl-2">
                {[0, 25, 50, 75, 100].map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setHedgePct(p)}
                    className={`tabular-nums h-6 rounded-md px-1.5 text-[10.5px] font-bold transition-colors ${
                      hedgePct === p
                        ? 'bg-[#2563EB] text-white'
                        : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {p}%
                  </button>
                ))}
              </div>
            </div>

            <button
              type="button"
              onClick={handleFindOptimalHedge}
              title={bi('Auto-find lowest lay-off % to stay within max loss limit', 'រកភាគរយផ្ទេរចេញតិចបំផុតដើម្បីរក្សាសុវត្ថិភាព', lang)}
              className="apple-btn-press km-label h-9 inline-flex items-center gap-1.5 rounded-xl border border-blue-200 dark:border-blue-800/60 bg-blue-50/70 dark:bg-blue-950/30 px-3 text-xs font-semibold text-[#2563EB] dark:text-blue-300 hover:bg-blue-100/70 whitespace-nowrap"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>{bi('Auto Optimal %', 'រក % សុវត្ថិភាព', lang)}</span>
            </button>

            <button
              type="button"
              onClick={() => setSimSeed((s) => s + 1)}
              className="apple-btn-primary km-label h-9 inline-flex items-center gap-1.5 rounded-xl px-4 text-xs font-semibold whitespace-nowrap"
            >
              <Play className="h-3.5 w-3.5" />
              <span>{bi('Re-Run 10,000 Runs', 'វិភាគឡើងវិញ', lang)}</span>
            </button>
          </div>
        </div>

        {/* Before vs. After Lay-off Impact Strip (shown when Lay-off % > 0) */}
        {deferredHedgePct > 0 && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-blue-200 dark:border-blue-800/60 bg-blue-50/60 dark:bg-blue-950/25 px-3.5 py-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 tabular-nums">
              <span className="km-label font-bold text-[#2563EB] dark:text-blue-300">
                {bi(`Lay-off ${deferredHedgePct}% Impact vs 0%:`, `ផលប៉ះពាល់បញ្ជូនបន្ត ${deferredHedgePct}% ធៀបនឹង 0%៖`, lang)}
              </span>
              <span className="km-label font-semibold text-[var(--text-primary)]">
                {bi('Profit Odds', 'ឱកាសចំណេញ', lang)}:{' '}
                <strong
                  className={
                    monteCarlo.probabilityOfProfitPct >= baselineMonteCarlo.probabilityOfProfitPct
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-rose-600 dark:text-rose-400'
                  }
                >
                  {monteCarlo.probabilityOfProfitPct >= baselineMonteCarlo.probabilityOfProfitPct ? '+' : ''}
                  {(monteCarlo.probabilityOfProfitPct - baselineMonteCarlo.probabilityOfProfitPct).toFixed(1)}%
                </strong>
              </span>
              <span className="km-label font-semibold text-[var(--text-primary)]">
                {bi('Risk Saved (P10)', 'កាត់បន្ថយហានិភ័យ (P10)', lang)}:{' '}
                <strong
                  className={
                    monteCarlo.p10ProfitKHR >= baselineMonteCarlo.p10ProfitKHR
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-rose-600 dark:text-rose-400'
                  }
                >
                  {monteCarlo.p10ProfitKHR >= baselineMonteCarlo.p10ProfitKHR ? '+' : ''}
                  {formatCompactKHR(monteCarlo.p10ProfitKHR - baselineMonteCarlo.p10ProfitKHR)}
                </strong>
              </span>
              <span className="km-label text-[var(--text-secondary)]">
                {bi('Transferred', 'ផ្ទេរចេញ', lang)}:{' '}
                {formatCompactKHR(
                  Math.max(0, baselineMonteCarlo.totalNetCollectedKHR - monteCarlo.totalNetCollectedKHR)
                )}
              </span>
            </div>
            <button
              type="button"
              onClick={() => void handleCopySliderLayoffSlip()}
              className="apple-btn-press km-label inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#2563EB] px-3 text-[11px] font-semibold text-white hover:bg-[#1D4ED8]"
            >
              {copiedSliderSlip ? (
                <>
                  <Check className="h-3.5 w-3.5" />
                  <span>{bi('Copied!', 'បានចម្លង!', lang)}</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  <span>{bi(`Copy ${deferredHedgePct}% Lay-off Slip`, `ចម្លងបញ្ជីផ្ទេរ ${deferredHedgePct}%`, lang)}</span>
                </>
              )}
            </button>
          </div>
        )}

        {/* 4 Clear Operator Outcome Metrics */}
        <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-4">
          <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3.5">
            <div className="km-label text-[11px] font-semibold text-[var(--text-muted)]">
              {bi('Win / Profit Odds', 'ឱកាសចំណេញ', lang)}
            </div>
            <div
              className={`mt-1 tabular-nums text-2xl sm:text-[1.75rem] leading-tight font-extrabold ${
                monteCarlo.probabilityOfProfitPct >= 60
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : monteCarlo.probabilityOfProfitPct >= 45
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-rose-600 dark:text-rose-400'
              }`}
            >
              {monteCarlo.probabilityOfProfitPct.toFixed(1)}%
            </div>
            <div className="km-label tabular-nums mt-1 text-[11px] text-[var(--text-muted)]">
              {bi('Retained', 'លក់កាន់ទុក', lang)}: {formatKHR(monteCarlo.totalNetCollectedKHR)}
            </div>
          </div>

          <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3.5">
            <div className="km-label text-[11px] font-semibold text-[var(--text-muted)]">
              {bi('Normal Day (Median)', 'លទ្ធផលមធ្យម', lang)}
            </div>
            <div
              className={`mt-1 tabular-nums text-2xl sm:text-[1.75rem] leading-tight font-extrabold ${
                monteCarlo.p50ProfitKHR >= 0
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-rose-600 dark:text-rose-400'
              }`}
            >
              {formatKHR(monteCarlo.p50ProfitKHR)}
            </div>
            <div className="mt-1 tabular-nums text-[11px] text-[var(--text-muted)]">
              {formatUSD(monteCarlo.p50ProfitKHR, rate)}
            </div>
          </div>

          <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3.5">
            <div className="km-label text-[11px] font-semibold text-[var(--text-muted)]">
              {bi('Heavy Hit Risk (1 in 10)', 'ហានិភ័យធ្ងន់ (១០%)', lang)}
            </div>
            <div
              className={`mt-1 tabular-nums text-2xl sm:text-[1.75rem] leading-tight font-extrabold ${
                monteCarlo.p10ProfitKHR >= 0
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-rose-600 dark:text-rose-400'
              }`}
            >
              {formatKHR(monteCarlo.p10ProfitKHR)}
            </div>
            <div className="mt-1 tabular-nums text-[11px] text-[var(--text-muted)]">
              {formatUSD(monteCarlo.p10ProfitKHR, rate)}
            </div>
          </div>

          <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3.5">
            <div className="km-label text-[11px] font-semibold text-[var(--text-muted)]">
              {bi('Best Case (Top 10%)', 'លទ្ធផលល្អបំផុត (៩០%)', lang)}
            </div>
            <div className="mt-1 tabular-nums text-2xl sm:text-[1.75rem] leading-tight font-extrabold text-emerald-600 dark:text-emerald-400">
              {formatKHR(monteCarlo.p90ProfitKHR)}
            </div>
            <div className="mt-1 tabular-nums text-[11px] text-[var(--text-muted)]">
              {formatUSD(monteCarlo.p90ProfitKHR, rate)}
            </div>
          </div>
        </div>

        {/* Visual Profit vs Loss Odds Bar */}
        <div className="mt-3.5 space-y-1.5">
          <div className="flex items-center justify-between text-[11px] font-semibold">
            <span className="km-label tabular-nums text-emerald-600 dark:text-emerald-400">
              {bi('Profit Odds', 'ឱកាសចំណេញ', lang)}: {monteCarlo.probabilityOfProfitPct.toFixed(1)}%
            </span>
            <span className="km-label tabular-nums text-rose-600 dark:text-rose-400">
              {bi('Loss Odds', 'ឱកាសខាត', lang)}: {(100 - monteCarlo.probabilityOfProfitPct).toFixed(1)}%
            </span>
          </div>
          <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-rose-100 dark:bg-rose-950/50 gap-0.5">
            <div
              className="h-full rounded-l-full bg-emerald-500 transition-all duration-300"
              style={{ width: `${Math.max(0, Math.min(100, monteCarlo.probabilityOfProfitPct))}%` }}
            />
            <div
              className="h-full rounded-r-full bg-rose-500 transition-all duration-300"
              style={{ width: `${Math.max(0, 100 - monteCarlo.probabilityOfProfitPct)}%` }}
            />
          </div>
        </div>

        {/* Margin Distribution Chart */}
        <div className="mt-4 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-bold text-[var(--text-primary)]">
              <TrendingUp className="h-4 w-4 text-[#2563EB]" />
              <span className="km-label">
                {bi('Profit & Loss Outcome Distribution (10,000 Draws)', 'បែងចែកលទ្ធផលចំណេញ និងខាត (១០,០០០ ដង)', lang)}
              </span>
            </div>
            <div className="flex items-center gap-4 text-[11px] font-semibold">
              <span className="inline-flex items-center gap-1.5 text-rose-600 dark:text-rose-400">
                <span className="h-2 w-2 rounded-full bg-rose-500" />
                {bi('Deficit (< 0)', 'ខាត (< 0)', lang)}
              </span>
              <span className="inline-flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400">
                <span className="h-2 w-2 rounded-full bg-emerald-500" />
                {bi('Surplus (≥ 0)', 'ចំណេញ (≥ 0)', lang)}
              </span>
            </div>
          </div>

          <div className="space-y-2">
            {monteCarlo.buckets.map((bucket, idx) => {
              const barWidth = Math.max(2, (bucket.percentage / maxBucketPct) * 100);
              return (
                <div key={idx} className="grid grid-cols-12 items-center gap-3 text-xs">
                  <div className="col-span-4 sm:col-span-3 tabular-nums font-semibold text-[var(--text-secondary)] truncate">
                    {bucket.label} ៛
                  </div>
                  <div className="col-span-5 sm:col-span-7">
                    <div className="h-3.5 w-full rounded-full bg-slate-200/80 dark:bg-slate-800 overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${
                          bucket.isProfitZone ? 'bg-emerald-500' : 'bg-rose-500'
                        }`}
                        style={{ width: `${barWidth}%` }}
                      />
                    </div>
                  </div>
                  <div className="col-span-3 sm:col-span-2 text-right tabular-nums font-bold text-[var(--text-primary)]">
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
        {/* What-If Stress Tester + Clickable Hot Numbers */}
        <section className="md:col-span-6 ledger-card rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[var(--border-hairline)] pb-3">
            <div className="flex items-center gap-2">
              <Sliders className="h-4 w-4 text-[var(--accent-primary)]" />
              <h3 className="apple-display km-label text-sm font-semibold text-[var(--text-primary)]">
                {bi('What-If Hit Scenario Tester', 'តេស្តសាកល្បងលេខត្រូវរង្វាន់', lang)}
              </h3>
            </div>
            <div className="flex items-center gap-0.5 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-0.5">
              <button
                type="button"
                onClick={() => setStressMode('WORST_CASE')}
                className={`apple-btn-press km-label h-7 rounded-[5px] px-2.5 text-[11px] font-semibold ${
                  stressMode === 'WORST_CASE'
                    ? 'bg-[#0066cc] text-white dark:bg-[rgba(201,168,106,0.16)] dark:text-[#C9A86A]'
                    : 'text-[var(--text-muted)]'
                }`}
              >
                {bi('Peak Liability', 'ករណីធ្ងន់បំផុត', lang)}
              </button>
              <button
                type="button"
                onClick={() => setStressMode('AVERAGE')}
                className={`apple-btn-press km-label h-7 rounded-[5px] px-2.5 text-[11px] font-semibold ${
                  stressMode === 'AVERAGE'
                    ? 'bg-[#0066cc] text-white dark:bg-[rgba(201,168,106,0.16)] dark:text-[#C9A86A]'
                    : 'text-[var(--text-muted)]'
                }`}
              >
                {bi('Average Rate', 'អត្រាមធ្យម', lang)}
              </button>
            </div>
          </div>

          <div className="mt-3.5 space-y-3">
            {/* Click-to-test Top 6 Hot Numbers */}
            {exposures.length > 0 && (
              <div className="rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3">
                <div className="flex items-center justify-between gap-2 mb-2">
                  <span className="km-label text-xs font-semibold text-[var(--text-primary)]">
                    {bi('Tap Hot Numbers to Simulate Simultaneous Hits', 'ចុចលេខក្តៅដើម្បីសាកល្បងត្រូវដំណាលគ្នា', lang)}
                  </span>
                  {selectedHotKeys.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setSelectedHotKeys([])}
                      className="km-label text-[11px] font-semibold text-[var(--accent-primary)] hover:underline"
                    >
                      {bi('Clear', 'សម្អាត', lang)}
                    </button>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {exposures.slice(0, 6).map((e) => {
                    const active = selectedHotKeys.includes(e.key);
                    const ch = e.allocationMode === 'LO' ? 'Lo' : formatPostBadge(e.post);
                    return (
                      <button
                        key={e.key}
                        type="button"
                        onClick={() =>
                          setSelectedHotKeys((prev) =>
                            prev.includes(e.key) ? prev.filter((k) => k !== e.key) : [...prev, e.key]
                          )
                        }
                        aria-pressed={active}
                        className={`apple-btn-press rounded-[6px] border px-2.5 py-1 font-mono-digits text-xs font-semibold ${
                          active
                            ? 'border-[#0066cc] bg-[#0066cc] text-white dark:border-[#C9A86A] dark:bg-[rgba(201,168,106,0.18)] dark:text-[#C9A86A]'
                            : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)]'
                        }`}
                      >
                        {ch}:{e.number}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* 2D Match Stepper */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3">
              <div>
                <div className="km-label text-xs font-semibold text-[var(--text-primary)]">
                  {bi(`If ${matchesT2} × 2D numbers hit`, `បើត្រូវ ២ខ្ទង់ ចំនួន ${matchesT2} លេខ`, lang)}
                </div>
                <div className="km-label text-[11px] text-[var(--text-muted)]">
                  {bi('Test 0 to 5 matched 2D post numbers', 'សាកល្បងពី ០ ដល់ ៥ លេខ', lang)}
                </div>
              </div>
              <div className="inline-flex items-center rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
                <button
                  type="button"
                  onClick={() => setMatchesT2((v) => Math.max(0, v - 1))}
                  aria-label={bi('Decrease 2D match count', 'បន្ថយចំនួនលេខត្រូវ ២ខ្ទង់', lang)}
                  className="apple-btn-press h-9 w-9 inline-flex items-center justify-center text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
                >
                  <Minus className="h-3.5 w-3.5" />
                </button>
                <span className="font-mono-digits min-w-[36px] text-center text-sm font-semibold text-[var(--text-primary)]">
                  {matchesT2}
                </span>
                <button
                  type="button"
                  onClick={() => setMatchesT2((v) => Math.min(5, v + 1))}
                  aria-label={bi('Increase 2D match count', 'បន្ថែមចំនួនលេខត្រូវ ២ខ្ទង់', lang)}
                  className="apple-btn-press h-9 w-9 inline-flex items-center justify-center text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {/* 3D Match Stepper */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3">
              <div>
                <div className="km-label text-xs font-semibold text-[var(--text-primary)]">
                  {bi(`If ${matchesT3} × 3D numbers hit`, `បើត្រូវ ៣ខ្ទង់ ចំនួន ${matchesT3} លេខ`, lang)}
                </div>
                <div className="km-label text-[11px] text-[var(--text-muted)]">
                  {bi('Test 0 to 5 matched 3D post numbers', 'សាកល្បងពី ០ ដល់ ៥ លេខ', lang)}
                </div>
              </div>
              <div className="inline-flex items-center rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)]">
                <button
                  type="button"
                  onClick={() => setMatchesT3((v) => Math.max(0, v - 1))}
                  aria-label={bi('Decrease 3D match count', 'បន្ថយចំនួនលេខត្រូវ ៣ខ្ទង់', lang)}
                  className="apple-btn-press h-9 w-9 inline-flex items-center justify-center text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
                >
                  <Minus className="h-3.5 w-3.5" />
                </button>
                <span className="font-mono-digits min-w-[36px] text-center text-sm font-semibold text-[var(--text-primary)]">
                  {matchesT3}
                </span>
                <button
                  type="button"
                  onClick={() => setMatchesT3((v) => Math.min(5, v + 1))}
                  aria-label={bi('Increase 3D match count', 'បន្ថែមចំនួនលេខត្រូវ ៣ខ្ទង់', lang)}
                  className="apple-btn-press h-9 w-9 inline-flex items-center justify-center text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {/* Projected Outcome Box */}
            {(() => {
              const displayPayout = hotPickedSummary ? hotPickedSummary.payoutKHR : stressOutput.projectedLiabilityKHR;
              const displayProfit = hotPickedSummary ? hotPickedSummary.netProfitKHR : stressOutput.netProfitKHR;
              return (
                <div
                  className={`rounded-[8px] border p-3.5 ${
                    displayProfit >= 0
                      ? 'border-[var(--status-success-border)] bg-[var(--status-success-bg)]'
                      : 'border-[var(--status-danger-border)] bg-[var(--status-danger-bg)]'
                  }`}
                >
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <div className="km-label text-[11px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                        {bi('Projected Payout', 'ប្រាក់សងរង្វាន់', lang)}
                      </div>
                      <div className="mt-1 font-mono-digits text-lg font-semibold text-[var(--text-primary)]">
                        {formatKHR(displayPayout)}
                      </div>
                      <div className="text-[11px] text-[var(--text-muted)] font-mono-digits">
                        {formatUSD(displayPayout, rate)}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="km-label text-[11px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                        {displayProfit >= 0 ? bi('Net Surplus', 'ចំណេញសុទ្ធ', lang) : bi('Net Deficit', 'ខាតសុទ្ធ', lang)}
                      </div>
                      <div
                        className={`mt-1 font-mono-digits text-lg font-semibold ${
                          displayProfit >= 0 ? 'text-[var(--status-success-fg)]' : 'text-[var(--status-danger-fg)]'
                        }`}
                      >
                        {formatMoney(displayProfit, rate, settings.currencyDisplay)}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })()}
          </div>
        </section>

        {/* Auto-Rebalance / Lay-off Advisor */}
        <section className="md:col-span-6 ledger-card rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[var(--border-hairline)] pb-3">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-[var(--accent-primary)]" />
              <h3 className="apple-display km-label text-sm font-semibold text-[var(--text-primary)]">
                {bi('Auto-Rebalance Advisor (Lay-off)', 'ណែនាំបែងចែកកូដ (បញ្ជូនបន្ត)', lang)}
              </h3>
            </div>
            {rebalanceRecs.length > 0 && (
              <button
                type="button"
                onClick={handleCopyLayoffPlan}
                className="apple-btn-secondary-pill km-label h-7 inline-flex items-center gap-1 px-2.5 text-[11px] font-semibold"
              >
                {copiedHedge ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                <span>{copiedHedge ? bi('Copied', 'បានចម្លង', lang) : bi('Copy Lay-off Batch', 'ចម្លងបញ្ជូនបន្ត', lang)}</span>
              </button>
            )}
          </div>

          <div className="mt-3.5 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor="max-loss-input"
                className="km-label mb-1 block text-xs font-medium text-[var(--text-secondary)]"
              >
                {bi('Max Variance Reserve (KHR)', 'កម្រិតខាតអតិបរមាដែលអាចទទួល (រៀល)', lang)}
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
                className="h-9 w-full rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 font-mono-digits text-sm font-semibold text-[var(--text-primary)] focus:border-[var(--focus-ring)] focus:outline-none"
              />
            </div>

            <div>
              <span className="km-label mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                {bi('Simultaneous Match Buffer', 'ចំនួនលេខត្រូវដំណាលគ្នា', lang)}
              </span>
              <div className="grid grid-cols-3 gap-0.5 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-0.5">
                {[1, 2, 3].map((cnt) => (
                  <button
                    key={cnt}
                    type="button"
                    onClick={() => setProtectionMatches(cnt)}
                    className={`apple-btn-press km-label h-8 rounded-[5px] text-xs font-semibold tabular-nums ${
                      protectionMatches === cnt
                        ? 'bg-[#0066cc] text-white dark:bg-[rgba(201,168,106,0.16)] dark:text-[#C9A86A]'
                        : 'text-[var(--text-muted)]'
                    }`}
                  >
                    {bi(`${cnt}-Hit`, `${cnt} លេខ`, lang)}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="km-label mt-2.5 text-xs text-[var(--text-muted)] tabular-nums">
            {bi('Safe per-code cap', 'កម្រិតសុវត្ថិភាពក្នុង ១ លេខ', lang)}:{' '}
            <span className="font-mono-digits font-semibold text-[var(--text-primary)]">
              {formatKHR(
                Math.floor(
                  (monteCarlo.totalNetCollectedKHR + settings.maxAcceptableSessionLossKHR) /
                    protectionMatches
                )
              )}
            </span>
          </div>

          <div
            role="region"
            aria-label={bi('Auto-rebalance lay-off table', 'តារាងណែនាំបញ្ជូនបន្ត', lang)}
            tabIndex={0}
            className="mt-3.5 overflow-x-auto focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            {rebalanceRecs.length === 0 ? (
              <div className="km-label rounded-[8px] border border-[var(--status-success-border)] bg-[var(--status-success-bg)] p-5 text-center text-xs font-semibold text-[var(--status-success-fg)]">
                {bi(
                  `All active codes are within your ${protectionMatches}-hit safety reserve. No lay-off required.`,
                  `លេខទាំងអស់ស្ថិតក្នុងកម្រិតសុវត្ថិភាព (${protectionMatches}-Hit)។ មិនចាំបាច់បញ្ជូនបន្តទេ។`,
                  lang
                )}
              </div>
            ) : (
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="km-label border-b border-[var(--border-hairline)] text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                    <th className="py-2 pr-2">{bi('Code', 'លេខ', lang)}</th>
                    <th className="py-2 pr-2">{bi('Post', 'ប៉ុស្តិ៍', lang)}</th>
                    <th className="py-2 pr-2 text-right">{bi('Current Payout', 'សងបច្ចុប្បន្ន', lang)}</th>
                    <th className="py-2 text-right">{bi('Transfer Out', 'បញ្ជូនបន្ត', lang)}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-hairline)]">
                  {rebalanceRecs.slice(0, 12).map((rec) => (
                    <tr key={`${rec.post}_${rec.skuTier}_${rec.number}`}>
                      <td className="py-2 pr-2">
                        <span className="font-mono-digits text-lg font-medium tracking-wider text-[var(--text-primary)]">
                          {rec.number}
                        </span>{' '}
                        <span className="km-label text-[11px] font-normal text-[var(--text-muted)]">
                          {formatSkuTierLabel(rec.skuTier)}
                        </span>
                      </td>
                      <td className="py-2 pr-2 km-label font-semibold text-[var(--text-secondary)]">
                        {formatPostBadge(rec.post)}
                      </td>
                      <td className="py-2 pr-2 text-right font-mono-digits text-sm text-[var(--status-danger-fg)] font-semibold">
                        {formatKHR(rec.currentLiabilityKHR)}
                      </td>
                      <td className="py-2 text-right font-mono-digits text-sm font-semibold text-[var(--status-warning-fg)]">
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
