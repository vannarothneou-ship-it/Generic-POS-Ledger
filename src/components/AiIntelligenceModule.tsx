import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Check,
  Copy,
  Flame,
  Info,
  RefreshCw,
  ShieldAlert,
  Snowflake,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import type {
  AppSettings,
  BatchOrder,
  BuyerProfile,
  LedgerPayment,
  SessionId,
  WindowReferenceRecord,
} from '../types/pos';
import { bi, formatCompactKHR, formatKHR, formatUSD } from '../utils/formatters';
import { computeHistoricalDrawAnalytics } from '../utils/historicalAnalytics';
import {
  buildDeterministicDailyBrief,
  computeRollingLedgerInsights,
} from '../utils/ledgerInsights';
import {
  computeAutoRebalanceRecommendations,
  computeSessionExposure,
} from '../utils/riskEngine';

interface AiIntelligenceModuleProps {
  selectedDate: string;
  selectedSession: SessionId;
  orders: BatchOrder[];
  sessionOrders: BatchOrder[];
  windowResults: Record<string, WindowReferenceRecord>;
  payments: LedgerPayment[];
  buyers: BuyerProfile[];
  settings: AppSettings;
}

const CHANNEL_COLORS: Record<string, { bar: string; dot: string }> = {
  ABCD: { bar: 'bg-[#2563EB]', dot: 'bg-[#2563EB]' },
  FIN: { bar: 'bg-[#7C3AED]', dot: 'bg-[#7C3AED]' },
  LO: { bar: 'bg-[#0D9488]', dot: 'bg-[#0D9488]' },
};

export const AiIntelligenceModule: React.FC<AiIntelligenceModuleProps> = ({
  selectedDate,
  selectedSession,
  orders,
  sessionOrders,
  windowResults,
  payments,
  buyers,
  settings,
}) => {
  const lang = settings.languageMode;
  const rate = settings.exchangeRateKHRPerUSD;
  const loRuleInput = settings.loRuleBySession ?? settings.loRuleConfig;

  const [drawWindow, setDrawWindow] = useState<number>(30);
  const [histTier, setHistTier] = useState<'2D' | '3D'>('2D');
  const [insightDays, setInsightDays] = useState<7 | 30>(7);
  const [briefText, setBriefText] = useState<string>('');
  const [briefSource, setBriefSource] = useState<'local' | 'gemini' | null>(null);
  const [briefLoading, setBriefLoading] = useState<boolean>(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const historical = useMemo(
    () => computeHistoricalDrawAnalytics(windowResults, selectedSession, drawWindow),
    [windowResults, selectedSession, drawWindow]
  );

  const exposures = useMemo(
    () =>
      computeSessionExposure(
        sessionOrders,
        settings.riskAlertThresholdKHR,
        selectedSession
      ),
    [sessionOrders, settings.riskAlertThresholdKHR, selectedSession]
  );

  const sessionNetSalesKHR = useMemo(
    () =>
      sessionOrders
        .filter((o) => o.status === 'ACTIVE')
        .reduce((sum, o) => sum + o.netTotalKHR, 0),
    [sessionOrders]
  );

  const rebalanceRecs = useMemo(
    () =>
      computeAutoRebalanceRecommendations(
        exposures,
        sessionNetSalesKHR,
        settings.maxAcceptableSessionLossKHR,
        2
      ),
    [exposures, sessionNetSalesKHR, settings.maxAcceptableSessionLossKHR]
  );

  const insights = useMemo(
    () =>
      computeRollingLedgerInsights(
        orders,
        windowResults,
        payments,
        buyers,
        selectedDate,
        insightDays,
        loRuleInput
      ),
    [orders, windowResults, payments, buyers, selectedDate, insightDays, loRuleInput]
  );

  const overThresholdCount = exposures.filter((e) => e.exceedsThreshold).length;
  const maxSingleLiabilityKHR = exposures[0]?.projectedSettlementKHR ?? 0;
  const concentrationScore = useMemo(() => {
    if (exposures.length === 0) return 0;
    const threshold = Math.max(10_000, settings.riskAlertThresholdKHR);
    const ratio = maxSingleLiabilityKHR / threshold;
    return Math.min(100, Math.round(ratio * 55 + overThresholdCount * 10));
  }, [exposures.length, maxSingleLiabilityKHR, settings.riskAlertThresholdKHR, overThresholdCount]);

  const copyLayoffText = async (key: string, text: string) => {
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
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 1600);
  };

  const handleGenerateBrief = async () => {
    setBriefLoading(true);
    const fallback = buildDeterministicDailyBrief(insights, lang);
    try {
      const response = await fetch('/api/ai-summary', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lang,
          selectedDate,
          selectedSession,
          insights: {
            windowDays: insights.windowDays,
            totalNetSalesKHR: insights.totalNetSalesKHR,
            totalSettlementKHR: insights.totalSettlementKHR,
            totalMarginKHR: insights.totalMarginKHR,
            payoutRatioPct: insights.payoutRatioPct,
            reserveHealthKHR: insights.reserveHealthKHR,
            channelShares: insights.channelShares,
          },
          risk: {
            concentrationScore,
            overThresholdCount,
            maxSingleLiabilityKHR,
            topRecommendationsCount: rebalanceRecs.length,
          },
        }),
      });
      if (response.ok) {
        const data = (await response.json()) as { summary?: string; source?: 'gemini' | 'local' };
        if (data.summary && data.summary.trim()) {
          setBriefText(data.summary.trim());
          setBriefSource(data.source === 'gemini' ? 'gemini' : 'local');
          return;
        }
      }
      setBriefText(fallback);
      setBriefSource('local');
    } catch {
      setBriefText(fallback);
      setBriefSource('local');
    } finally {
      setBriefLoading(false);
    }
  };

  // Semi-circle Risk Gauge SVG geometry (r = 44, semi-circumference = PI * 44 ≈ 138.23)
  const gaugeRadius = 44;
  const gaugeSemiCirc = Math.PI * gaugeRadius;
  const gaugeDashOffset = gaugeSemiCirc * (1 - Math.max(0, Math.min(100, concentrationScore)) / 100);
  const riskColor =
    concentrationScore >= 75 ? '#EF4444' : concentrationScore >= 40 ? '#F59E0B' : '#10B981';
  const riskLabel =
    concentrationScore >= 75
      ? bi('High Risk', 'ហានិភ័យខ្ពស់', lang)
      : concentrationScore >= 40
        ? bi('Moderate', 'មធ្យម', lang)
        : bi('Safe', 'សុវត្ថិភាព', lang);

  // Payout ratio meter (clamped to 120% max visual width; 100% tick at 83.3%)
  const payoutBarPct = Math.min(100, Math.round((insights.payoutRatioPct / 120) * 100));
  const payoutBarColor =
    insights.payoutRatioPct > 95
      ? 'bg-rose-500'
      : insights.payoutRatioPct >= 75
        ? 'bg-amber-500'
        : 'bg-emerald-500';

  // Active 2D or 3D historical stats
  const activeHot = histTier === '2D' ? historical.hot2D : historical.hot3D;
  const activeCold = histTier === '2D' ? historical.cold2D : historical.cold3D;
  const activeOverdue = histTier === '2D' ? historical.overdue2D : historical.overdue3D;
  const activeRepeatPct = histTier === '2D' ? historical.repeatRatePct : historical.repeatRate3DPct;
  const maxHotHits = Math.max(1, ...activeHot.map((n) => n.count));

  const maxTransferKHR = Math.max(
    1,
    ...rebalanceRecs.slice(0, 4).map((r) => r.excessVolumeToTransferKHR)
  );

  return (
    <div className="space-y-4">
      {/* 1. Compact Executive Header & AI Daily Brief */}
      <section className="ledger-card rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-[#2563EB] dark:bg-blue-950/50 dark:text-blue-300">
              <Sparkles className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h2 className="apple-display km-label text-base sm:text-lg font-bold text-[var(--text-primary)]">
                {bi('AI Central Intelligence', 'មជ្ឈមណ្ឌលវិភាគឆ្លាតវៃ', lang)}
              </h2>
              <p className="km-label text-xs text-[var(--text-muted)]">
                {bi(
                  'Live risk gauge, payout health, and 2D/3D draw frequency infographics.',
                  'រង្វាស់ហានិភ័យផ្ទាល់ សុខភាពហិរញ្ញវត្ថុ និងក្រាហ្វិកស្ថិតិលទ្ធផល ២ លេខ / ៣ លេខ។',
                  lang
                )}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-inset)] p-0.5 text-xs font-semibold">
              {([7, 30] as const).map((days) => (
                <button
                  key={days}
                  type="button"
                  aria-pressed={insightDays === days}
                  onClick={() => setInsightDays(days)}
                  className={`lottery-digits h-8 rounded-lg px-3 transition-colors ${
                    insightDays === days
                      ? 'bg-[var(--bg-surface)] text-[#2563EB] dark:text-blue-300 shadow-xs'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {days}D
                </button>
              ))}
            </div>

            <button
              type="button"
              disabled={briefLoading}
              onClick={() => void handleGenerateBrief()}
              className="apple-btn-primary km-label h-9 inline-flex items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold disabled:opacity-60"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${briefLoading ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>{bi('Generate Daily Brief', 'បង្កើតសង្ខេបប្រចាំថ្ងៃ', lang)}</span>
            </button>
          </div>
        </div>

        {(briefText || briefSource) && (
          <div className="rounded-xl border border-blue-200/80 dark:border-blue-800/60 border-l-4 border-l-[#2563EB] bg-blue-50/50 dark:bg-blue-950/25 px-3.5 py-2.5">
            <div className="flex items-center gap-1.5 mb-1">
              <Sparkles className="h-3.5 w-3.5 text-[#2563EB]" aria-hidden="true" />
              <span className="km-label text-[11px] font-bold text-[#2563EB] dark:text-blue-300">
                {briefSource === 'gemini'
                  ? bi('AI Executive Summary (Gemini)', 'សង្ខេបប្រតិបត្តិ AI (Gemini)', lang)
                  : bi('Live Statistical Brief', 'សង្ខេបស្ថិតិផ្ទាល់', lang)}
              </span>
            </div>
            <p className="km-label lottery-digits text-xs sm:text-[13px] leading-relaxed text-[var(--text-primary)]">
              {briefText}
            </p>
          </div>
        )}
      </section>

      {/* 2. Top Row: Semi-Circle Risk Gauge + Rolling Financial Health Infographics */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Left: Real-Time Exposure Intelligence with SVG Risk Gauge */}
        <section className="ledger-card rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5 flex flex-col justify-between gap-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 text-amber-500" aria-hidden="true" />
              <h3 className="km-label text-sm font-bold text-[var(--text-primary)]">
                {bi('Session Risk Concentration', 'ការវិភាគហានិភ័យវគ្គនេះ', lang)}
              </h3>
            </div>
            <span
              className={`km-label rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                concentrationScore >= 75
                  ? 'bg-rose-50 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300'
                  : concentrationScore >= 40
                    ? 'bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300'
                    : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
              }`}
            >
              {riskLabel}
            </span>
          </div>

          {/* Risk Gauge + Key Exposure Metrics */}
          <div className="flex flex-col sm:flex-row items-center gap-4">
            <div className="relative flex flex-col items-center justify-center shrink-0">
              <svg width="128" height="76" viewBox="0 0 128 76" aria-hidden="true">
                {/* Background Track */}
                <path
                  d="M 20 66 A 44 44 0 0 1 108 66"
                  fill="none"
                  stroke="currentColor"
                  className="text-slate-200 dark:text-slate-800"
                  strokeWidth="10"
                  strokeLinecap="round"
                />
                {/* Value Arc */}
                <path
                  d="M 20 66 A 44 44 0 0 1 108 66"
                  fill="none"
                  stroke={riskColor}
                  strokeWidth="10"
                  strokeLinecap="round"
                  strokeDasharray={gaugeSemiCirc}
                  strokeDashoffset={gaugeDashOffset}
                  style={{ transition: 'stroke-dashoffset 450ms ease' }}
                />
              </svg>
              <div className="absolute bottom-1 text-center">
                <div className="lottery-digits text-2xl font-extrabold leading-none text-[var(--text-primary)]">
                  {concentrationScore}
                </div>
                <div className="text-[10px] font-semibold text-[var(--text-muted)]">/ 100</div>
              </div>
            </div>

            <div className="grid flex-1 w-full grid-cols-2 gap-2.5">
              <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3">
                <div className="km-label text-[11px] text-[var(--text-muted)]">
                  {bi('Peak Single Liability', 'ហានិភ័យខ្ពស់បំផុត ១ លេខ', lang)}
                </div>
                <div className="mt-1 lottery-digits text-lg font-extrabold text-[var(--text-primary)] leading-tight">
                  {formatCompactKHR(maxSingleLiabilityKHR)}
                </div>
                <div className="lottery-digits text-[11px] text-[var(--text-muted)]">
                  {formatUSD(maxSingleLiabilityKHR, rate)}
                </div>
              </div>

              <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3">
                <div className="km-label text-[11px] text-[var(--text-muted)]">
                  {bi('Over-Cap Numbers', 'លេខលើសដែនកំណត់', lang)}
                </div>
                <div className="mt-1 lottery-digits text-lg font-extrabold text-[var(--text-primary)] leading-tight">
                  {overThresholdCount}
                </div>
                <div className="km-label text-[11px] text-[var(--text-muted)]">
                  {rebalanceRecs.length} {bi('layoff alerts', 'សំណើផ្ទេរចេញ', lang)}
                </div>
              </div>
            </div>
          </div>

          {/* Actionable Lay-off Recommendations with 1-click Copy */}
          {rebalanceRecs.length > 0 ? (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="km-label text-[11px] font-semibold text-[var(--text-muted)]">
                  {bi('Top Lay-off Splits (Click to Copy)', 'សំណើផ្ទេរចេញទៅមេធំ (ចុចដើម្បីចម្លង)', lang)}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    const allLines = rebalanceRecs
                      .slice(0, 6)
                      .map((r) => `${r.number}-${r.excessVolumeToTransferKHR}${r.post}`)
                      .join('\n');
                    void copyLayoffText('ALL_LAYOFF', allLines);
                  }}
                  className="km-label inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold text-[#2563EB] hover:bg-blue-50 dark:hover:bg-blue-950/40"
                >
                  {copiedKey === 'ALL_LAYOFF' ? (
                    <>
                      <Check className="h-3 w-3 text-emerald-600" />
                      <span>{bi('Copied', 'បានចម្លង', lang)}</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3" />
                      <span>{bi('Copy All', 'ចម្លងទាំងអស់', lang)}</span>
                    </>
                  )}
                </button>
              </div>
              <div className="space-y-1.5">
                {rebalanceRecs.slice(0, 4).map((rec) => {
                  const rowKey = `${rec.post}_${rec.skuTier}_${rec.number}`;
                  const shorthand = `${rec.number}-${rec.excessVolumeToTransferKHR}${rec.post}`;
                  const pct = Math.max(15, Math.round((rec.excessVolumeToTransferKHR / maxTransferKHR) * 100));
                  return (
                    <button
                      key={rowKey}
                      type="button"
                      onClick={() => void copyLayoffText(rowKey, shorthand)}
                      title={bi(`Copy ${shorthand}`, `ចម្លង ${shorthand}`, lang)}
                      className="w-full text-left rounded-xl border border-amber-200/90 dark:border-amber-800/60 bg-amber-50/70 dark:bg-amber-950/25 px-3 py-2 hover:bg-amber-100/70 dark:hover:bg-amber-950/40 transition-colors"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="lottery-digits font-bold text-amber-900 dark:text-amber-200">
                          {rec.post} · {rec.number}
                        </span>
                        <span className="inline-flex items-center gap-1.5 lottery-digits font-bold text-amber-800 dark:text-amber-300">
                          <span>{bi('Transfer', 'ផ្ទេរ', lang)} {formatKHR(rec.excessVolumeToTransferKHR)}</span>
                          {copiedKey === rowKey ? (
                            <Check className="h-3.5 w-3.5 text-emerald-600" />
                          ) : (
                            <Copy className="h-3 w-3 opacity-60" />
                          )}
                        </span>
                      </div>
                      <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-amber-200/70 dark:bg-amber-900/50">
                        <div
                          className="h-full rounded-full bg-amber-500"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="km-label rounded-xl border border-emerald-200 bg-emerald-50/60 dark:border-emerald-800/60 dark:bg-emerald-950/30 px-3 py-2.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
              {bi(
                'All active numbers are safely within your session risk threshold.',
                'គ្រប់លេខសកម្មទាំងអស់ស្ថិតនៅក្រោមដែនកំណត់ហានិភ័យដោយសុវត្ថិភាព។',
                lang
              )}
            </div>
          )}
        </section>

        {/* Right: Rolling Financial Health with Payout Meter & Stacked Channel Bar */}
        <section className="ledger-card rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5 flex flex-col justify-between gap-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <TrendingUp className="h-4 w-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
              <h3 className="km-label text-sm font-bold text-[var(--text-primary)]">
                {bi(`${insightDays}-Day Financial Health`, `សុខភាពហិរញ្ញវត្ថុ ${insightDays} ថ្ងៃ`, lang)}
              </h3>
            </div>
            <span className="lottery-digits rounded-md bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-muted)]">
              {insights.fromDate} → {insights.toDate}
            </span>
          </div>

          {/* 3 Clean KPI Cards */}
          <div className="grid grid-cols-3 gap-2.5">
            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3">
              <div className="km-label text-[11px] text-[var(--text-muted)]">
                {bi('Payout Ratio', 'អត្រាសង', lang)}
              </div>
              <div className="mt-1 lottery-digits text-lg font-extrabold text-[var(--text-primary)] leading-tight">
                {insights.payoutRatioPct}%
              </div>
              <div className="km-label text-[10px] text-[var(--text-muted)]">
                {insights.payoutRatioPct <= 85
                  ? bi('Healthy', 'ល្អប្រសើរ', lang)
                  : insights.payoutRatioPct <= 100
                    ? bi('Tight', 'ប្រកៀកប្រកិត', lang)
                    : bi('Over 100%', 'លើស ១០០%', lang)}
              </div>
            </div>

            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3">
              <div className="km-label text-[11px] text-[var(--text-muted)]">
                {bi('Net Profit', 'ចំណេញសុទ្ធ', lang)}
              </div>
              <div
                className={`mt-1 lottery-digits text-lg font-extrabold leading-tight ${
                  insights.totalMarginKHR >= 0
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                {insights.totalMarginKHR >= 0 ? '+' : ''}
                {formatCompactKHR(insights.totalMarginKHR)}
              </div>
              <div className="lottery-digits text-[10px] text-[var(--text-muted)]">
                {formatUSD(insights.totalMarginKHR, rate)}
              </div>
            </div>

            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3">
              <div className="km-label text-[11px] text-[var(--text-muted)]">
                {bi('Reserve Buffer', 'សមតុល្យបម្រុង', lang)}
              </div>
              <div
                className={`mt-1 lottery-digits text-lg font-extrabold leading-tight ${
                  insights.reserveHealthKHR >= 0
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                {formatCompactKHR(insights.reserveHealthKHR)}
              </div>
              <div className="lottery-digits text-[10px] text-[var(--text-muted)]">
                {formatUSD(insights.reserveHealthKHR, rate)}
              </div>
            </div>
          </div>

          {/* Payout Ratio Meter Bar */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="km-label font-semibold text-[var(--text-muted)]">
                {bi('Payout vs. Breakeven (100%)', 'អត្រាសងធៀបនឹងចំណុចស្មើដើម (100%)', lang)}
              </span>
              <span className="lottery-digits font-bold text-[var(--text-primary)]">
                {insights.payoutRatioPct}%
              </span>
            </div>
            <div className="relative h-2.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
              <div
                className={`h-full rounded-full transition-all duration-300 ${payoutBarColor}`}
                style={{ width: `${payoutBarPct}%` }}
              />
              {/* 100% breakeven vertical marker */}
              <div
                className="absolute top-0 bottom-0 w-0.5 bg-slate-900/50 dark:bg-white/60"
                style={{ left: '83.3%' }}
                title="100% Breakeven"
              />
            </div>
          </div>

          {/* 100% Stacked Channel Volume Infographic */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-[11px]">
              <span className="km-label font-semibold text-[var(--text-muted)]">
                {bi('Sales Share by Channel', 'សមាមាត្រការលក់តាមប៉ុស្តិ៍', lang)}
              </span>
              <span className="lottery-digits font-semibold text-[var(--text-secondary)]">
                {formatKHR(insights.totalNetSalesKHR)}
              </span>
            </div>

            {/* Stacked 100% Horizontal Bar */}
            <div className="flex h-3 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800 gap-0.5">
              {insights.channelShares.map((ch) => {
                const color = CHANNEL_COLORS[ch.channel]?.bar ?? 'bg-slate-400';
                return (
                  <div
                    key={ch.channel}
                    className={`${color} h-full transition-all duration-300 first:rounded-l-full last:rounded-r-full`}
                    style={{ width: `${Math.max(ch.sharePct > 0 ? 4 : 0, ch.sharePct)}%` }}
                    title={`${ch.channel}: ${ch.sharePct}% (${formatKHR(ch.grossKHR)})`}
                  />
                );
              })}
            </div>

            {/* Clean Legend Cards */}
            <div className="grid grid-cols-3 gap-2 text-xs">
              {insights.channelShares.map((ch) => {
                const dot = CHANNEL_COLORS[ch.channel]?.dot ?? 'bg-slate-400';
                return (
                  <div
                    key={ch.channel}
                    className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-2"
                  >
                    <div className="flex items-center justify-between gap-1 lottery-digits">
                      <span className="inline-flex items-center gap-1.5 font-bold text-[var(--text-primary)]">
                        <span className={`h-2 w-2 rounded-full ${dot}`} aria-hidden="true" />
                        {ch.channel}
                      </span>
                      <span className="font-bold text-[var(--text-secondary)]">{ch.sharePct}%</span>
                    </div>
                    <div className="mt-0.5 lottery-digits text-[11px] text-[var(--text-muted)]">
                      {formatCompactKHR(ch.grossKHR)}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </section>
      </div>

      {/* 3. Unified Tabbed Historical Draw Statistics Infographic (2D / 3D) */}
      <section className="ledger-card rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[var(--border-hairline)] pb-3">
          <div className="flex flex-wrap items-center gap-2">
            <Activity className="h-4 w-4 text-[#2563EB]" aria-hidden="true" />
            <h3 className="km-label text-sm font-bold text-[var(--text-primary)]">
              {bi('Historical Draw Statistics', 'ស្ថិតិលទ្ធផលប្រវត្តិសាស្ត្រ', lang)}
            </h3>
            <span className="lottery-digits km-label rounded-full bg-[var(--bg-subtle)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--text-muted)]">
              {historical.drawCount} {bi('draws', 'វគ្គ', lang)} · {bi('Repeat', 'ចេញផ្ទួន', lang)}{' '}
              {activeRepeatPct}%
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* 2D / 3D Segmented Toggle */}
            <div className="inline-flex rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-inset)] p-0.5 text-xs font-semibold">
              {(['2D', '3D'] as const).map((tier) => (
                <button
                  key={tier}
                  type="button"
                  aria-pressed={histTier === tier}
                  onClick={() => setHistTier(tier)}
                  className={`km-label h-8 rounded-lg px-3 transition-colors ${
                    histTier === tier
                      ? 'bg-[#2563EB] text-white shadow-xs'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {tier === '2D' ? bi('2-Digit (2D)', '២ លេខ (2D)', lang) : bi('3-Digit (3D)', '៣ លេខ (3D)', lang)}
                </button>
              ))}
            </div>

            {/* Draw Window Toggle */}
            <div className="inline-flex rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-inset)] p-0.5 text-xs font-semibold">
              {[7, 30, 0].map((n) => (
                <button
                  key={n}
                  type="button"
                  aria-pressed={drawWindow === n}
                  onClick={() => setDrawWindow(n)}
                  className={`lottery-digits km-label h-8 rounded-lg px-2.5 transition-colors ${
                    drawWindow === n
                      ? 'bg-[var(--bg-surface)] text-[#2563EB] dark:text-blue-300 shadow-xs'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {n === 0 ? bi('All', 'ទាំងអស់', lang) : `${n}D`}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Compact Statistical Disclaimer */}
        <div className="flex items-center gap-2 rounded-lg bg-[var(--bg-subtle)] px-3 py-1.5 text-[11px] text-[var(--text-muted)]">
          <Info className="h-3.5 w-3.5 shrink-0 text-[#2563EB]" aria-hidden="true" />
          <span className="km-label">
            {bi(historical.disclaimerEn, historical.disclaimerKm, lang)}
          </span>
        </div>

        {historical.drawCount === 0 ? (
          <p className="km-label py-6 text-center text-xs text-[var(--text-muted)]">
            {bi(
              'Confirm draw results in Results & Settle to build automatic historical statistics.',
              'សូមបញ្ជាក់លទ្ធផលក្នុង លទ្ធផល និងទូទាត់ ដើម្បីបង្កើតស្ថិតិប្រវត្តិសាស្ត្រដោយស្វ័យប្រវត្តិ។',
              lang
            )}
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-3.5 md:grid-cols-3">
            {/* Hot Numbers with Mini Frequency Bars */}
            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)]/70 p-3.5 space-y-2.5">
              <div className="flex items-center gap-1.5 text-xs font-bold text-rose-600 dark:text-rose-400">
                <Flame className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="km-label">
                  {bi(`Hot ${histTier} Numbers`, `ចេញញឹកញាប់បំផុត (${histTier})`, lang)}
                </span>
              </div>
              <div className="space-y-1.5">
                {activeHot.slice(0, 8).map((item) => {
                  const pct = Math.max(14, Math.round((item.count / maxHotHits) * 100));
                  return (
                    <div key={item.number} className="flex items-center gap-2.5">
                      <span className="lottery-digits w-9 text-sm font-extrabold text-[var(--text-primary)]">
                        {item.number}
                      </span>
                      <div className="h-2 flex-1 overflow-hidden rounded-full bg-rose-100 dark:bg-rose-950/60">
                        <div
                          className="h-full rounded-full bg-rose-500 transition-all duration-300"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      <span className="lottery-digits w-9 text-right text-xs font-bold text-rose-600 dark:text-rose-400">
                        {item.count}×
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Cold Numbers */}
            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)]/70 p-3.5 space-y-2.5">
              <div className="flex items-center gap-1.5 text-xs font-bold text-sky-600 dark:text-sky-400">
                <Snowflake className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="km-label">
                  {bi(`Cold ${histTier} Numbers`, `ចេញតិចបំផុត (${histTier})`, lang)}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {activeCold.slice(0, 10).map((item) => (
                  <div
                    key={item.number}
                    className="flex items-center justify-between rounded-lg border border-sky-200/80 dark:border-sky-800/60 bg-white dark:bg-[var(--bg-surface)] px-2.5 py-1.5 lottery-digits"
                  >
                    <span className="text-sm font-bold text-[var(--text-primary)]">{item.number}</span>
                    <span className="text-xs font-semibold text-sky-600 dark:text-sky-400">
                      ×{item.count}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {/* Overdue Numbers */}
            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)]/70 p-3.5 space-y-2.5">
              <div className="flex items-center gap-1.5 text-xs font-bold text-amber-600 dark:text-amber-400">
                <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="km-label">
                  {bi(`Most Overdue (${histTier})`, `ខានចេញយូរជាងគេ (${histTier})`, lang)}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {activeOverdue.slice(0, 10).map((item) => (
                  <div
                    key={item.number}
                    className="flex items-center justify-between rounded-lg border border-amber-200/80 dark:border-amber-800/60 bg-white dark:bg-[var(--bg-surface)] px-2.5 py-1.5 lottery-digits"
                  >
                    <span className="text-sm font-bold text-[var(--text-primary)]">{item.number}</span>
                    <span className="text-xs font-semibold text-amber-600 dark:text-amber-400">
                      {item.drawsSinceLastSeen}d
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  );
};
