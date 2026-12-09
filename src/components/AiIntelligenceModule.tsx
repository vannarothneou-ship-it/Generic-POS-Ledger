import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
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
import { bi, formatKHR, formatUSD } from '../utils/formatters';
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
  const [insightDays, setInsightDays] = useState<7 | 30>(7);
  const [briefText, setBriefText] = useState<string>('');
  const [briefSource, setBriefSource] = useState<'local' | 'gemini' | null>(null);
  const [briefLoading, setBriefLoading] = useState<boolean>(false);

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

  return (
    <div className="space-y-4">
      {/* Header & Executive Daily Brief */}
      <section className="ledger-card rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Sparkles className="h-5 w-5 text-[var(--accent-primary)]" aria-hidden="true" />
              <h2 className="apple-display km-label text-lg font-bold text-[var(--text-primary)]">
                {bi('AI Central Intelligence', 'មជ្ឈមណ្ឌលវិភាគឆ្លាតវៃ', lang)}
              </h2>
            </div>
            <p className="km-label mt-1 text-xs text-[var(--text-muted)]">
              {bi(
                'Real-time exposure concentration, historical draw frequency statistics, and rolling ledger profitability.',
                'ការវិភាគហានិភ័យផ្ទាល់ ស្ថិតិប្រវត្តិសាស្ត្រលទ្ធផល និងប្រាក់ចំណេញហិរញ្ញវត្ថុ។',
                lang
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-inset)] p-0.5 text-xs font-semibold">
              {([7, 30] as const).map((days) => (
                <button
                  key={days}
                  type="button"
                  aria-pressed={insightDays === days}
                  onClick={() => setInsightDays(days)}
                  className={`min-h-[34px] rounded-lg px-2.5 ${
                    insightDays === days
                      ? 'bg-[var(--bg-surface)] text-[var(--accent-primary)] shadow-xs'
                      : 'text-[var(--text-secondary)]'
                  }`}
                >
                  {days}d
                </button>
              ))}
            </div>

            <button
              type="button"
              disabled={briefLoading}
              onClick={() => void handleGenerateBrief()}
              className="apple-btn-primary km-label min-h-[38px] inline-flex items-center gap-1.5 px-3.5 text-xs font-semibold disabled:opacity-60"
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
          <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3.5 text-sm">
            <div className="flex items-center justify-between gap-2 mb-1">
              <span className="km-label text-[11px] font-semibold uppercase text-[var(--accent-primary)]">
                {briefSource === 'gemini'
                  ? bi('AI Executive Summary (Gemini)', 'សង្ខេបប្រតិបត្តិ AI (Gemini)', lang)
                  : bi('Local Statistical Brief (Offline-Ready)', 'សង្ខេបស្ថិតិផ្ទាល់ (ដំណើរការក្រៅបណ្តាញ)', lang)}
              </span>
            </div>
            <p className="km-label text-xs sm:text-sm leading-relaxed text-[var(--text-primary)]">
              {briefText}
            </p>
          </div>
        )}
      </section>

      {/* Top Row: Real-Time Risk Concentration + Rolling Ledger Insights */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Real-Time Risk & Exposure Intelligence */}
        <section className="ledger-card rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 text-amber-600 dark:text-amber-400" aria-hidden="true" />
              <h3 className="km-label text-sm font-bold text-[var(--text-primary)]">
                {bi('Real-Time Exposure Intelligence', 'ការវិភាគហានិភ័យវគ្គនេះ', lang)}
              </h3>
            </div>
            <span
              className={`status-badge font-mono-digits ${
                concentrationScore >= 75
                  ? 'status-badge--danger'
                  : concentrationScore >= 40
                    ? 'status-badge--warning'
                    : 'status-badge--success'
              }`}
            >
              {bi('Risk Score', 'ពិន្ទុហានិភ័យ', lang)}: {concentrationScore}/100
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2.5 text-xs">
            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3">
              <div className="km-label text-[11px] text-[var(--text-muted)]">
                {bi('Peak Single Liability', 'ហានិភ័យខ្ពស់បំផុត ១ លេខ', lang)}
              </div>
              <div className="mt-1 font-mono-digits text-base font-bold text-[var(--text-primary)]">
                {formatKHR(maxSingleLiabilityKHR)}
              </div>
              <div className="font-mono-digits text-[11px] text-[var(--text-muted)]">
                {formatUSD(maxSingleLiabilityKHR, rate)}
              </div>
            </div>

            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3">
              <div className="km-label text-[11px] text-[var(--text-muted)]">
                {bi('Over-Cap Numbers', 'លេខលើសដែនកំណត់', lang)}
              </div>
              <div className="mt-1 font-mono-digits text-base font-bold text-[var(--text-primary)]">
                {overThresholdCount}
              </div>
              <div className="km-label text-[11px] text-[var(--text-muted)]">
                {rebalanceRecs.length} {bi('split suggestions', 'សំណើបែងចែក', lang)}
              </div>
            </div>
          </div>

          {rebalanceRecs.length > 0 ? (
            <div className="space-y-1.5">
              <div className="km-label text-[11px] font-semibold text-[var(--text-muted)]">
                {bi('Top Suggested Lay-off / Reserve Splits', 'សំណើបែងចែកហានិភ័យកំពូល', lang)}
              </div>
              {rebalanceRecs.slice(0, 4).map((rec) => (
                <div
                  key={`${rec.post}_${rec.skuTier}_${rec.number}`}
                  className="flex items-center justify-between gap-2 rounded-lg border border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] px-3 py-1.5 text-xs"
                >
                  <span className="font-mono-digits font-bold text-[var(--status-warning-fg)]">
                    {rec.post} · {rec.number}
                  </span>
                  <span className="km-label font-mono-digits text-[var(--status-warning-fg)]">
                    {bi('Transfer', 'ផ្ទេរចេញ', lang)} {formatKHR(rec.excessVolumeToTransferKHR)}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <p className="km-label text-xs text-[var(--status-success-fg)]">
              {bi(
                'All active numbers are within your current session risk threshold.',
                'គ្រប់លេខសកម្មទាំងអស់ស្ថិតនៅក្រោមដែនកំណត់ហានិភ័យ។',
                lang
              )}
            </p>
          )}
        </section>

        {/* Rolling Ledger Insights */}
        <section className="ledger-card rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <TrendingUp className="h-4 w-4 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
              <h3 className="km-label text-sm font-bold text-[var(--text-primary)]">
                {bi(`Rolling ${insightDays}-Day Ledger Health`, `សុខភាពហិរញ្ញវត្ថុ ${insightDays} ថ្ងៃ`, lang)}
              </h3>
            </div>
            <span className="font-mono-digits text-[11px] text-[var(--text-muted)]">
              {insights.fromDate} → {insights.toDate}
            </span>
          </div>

          <div className="grid grid-cols-3 gap-2 text-xs">
            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-2.5">
              <div className="km-label text-[10px] text-[var(--text-muted)]">
                {bi('Payout Ratio', 'អត្រាសង', lang)}
              </div>
              <div className="mt-0.5 font-mono-digits text-sm font-bold text-[var(--text-primary)]">
                {insights.payoutRatioPct}%
              </div>
            </div>
            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-2.5">
              <div className="km-label text-[10px] text-[var(--text-muted)]">
                {bi('Net Margin', 'ចំណេញសុទ្ធ', lang)}
              </div>
              <div className="mt-0.5 font-mono-digits text-sm font-bold text-[var(--text-primary)]">
                {formatKHR(insights.totalMarginKHR)}
              </div>
            </div>
            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-2.5">
              <div className="km-label text-[10px] text-[var(--text-muted)]">
                {bi('Reserve Buffer', 'សមតុល្យបម្រុង', lang)}
              </div>
              <div
                className={`mt-0.5 font-mono-digits text-sm font-bold ${
                  insights.reserveHealthKHR >= 0
                    ? 'text-[var(--status-success-fg)]'
                    : 'text-[var(--status-danger-fg)]'
                }`}
              >
                {formatKHR(insights.reserveHealthKHR)}
              </div>
            </div>
          </div>

          {/* Channel Mix Bar */}
          <div className="space-y-1.5">
            <div className="km-label text-[11px] font-semibold text-[var(--text-muted)]">
              {bi('Volume Share by Channel', 'សមាមាត្រការលក់តាមប៉ុស្តិ៍', lang)}
            </div>
            <div className="grid grid-cols-3 gap-2 text-xs">
              {insights.channelShares.map((ch) => (
                <div
                  key={ch.channel}
                  className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1.5"
                >
                  <div className="flex justify-between font-mono-digits font-semibold">
                    <span>{ch.channel}</span>
                    <span>{ch.sharePct}%</span>
                  </div>
                  <div className="font-mono-digits text-[10px] text-[var(--text-muted)]">
                    {formatKHR(ch.grossKHR)}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>
      </div>

      {/* Historical Draw Analytics (Auto-Updating Statistical Reference) */}
      <section className="ledger-card rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-[var(--accent-primary)]" aria-hidden="true" />
            <h3 className="km-label text-sm font-bold text-[var(--text-primary)]">
              {bi('Historical Draw Statistics (2D)', 'ស្ថិតិលទ្ធផលប្រវត្តិសាស្ត្រ (២ លេខ)', lang)}
            </h3>
            <span className="font-mono-digits rounded-md bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px] text-[var(--text-muted)]">
              {historical.drawCount} {bi('confirmed draws', 'វគ្គបានបញ្ជាក់', lang)} ·{' '}
              {bi('Repeat', 'ចេញផ្ទួន', lang)} {historical.repeatRatePct}%
            </span>
          </div>

          <div className="inline-flex rounded-xl border border-[var(--border-hairline)] bg-[var(--surface-inset)] p-0.5 text-xs font-semibold">
            {[7, 30, 0].map((n) => (
              <button
                key={n}
                type="button"
                aria-pressed={drawWindow === n}
                onClick={() => setDrawWindow(n)}
                className={`min-h-[32px] rounded-lg px-2.5 ${
                  drawWindow === n
                    ? 'bg-[var(--bg-surface)] text-[var(--accent-primary)] shadow-xs'
                    : 'text-[var(--text-secondary)]'
                }`}
              >
                {n === 0 ? bi('All', 'ទាំងអស់', lang) : `${n}d`}
              </button>
            ))}
          </div>
        </div>

        {/* Clear Non-Predictive Statistical Disclaimer */}
        <div className="flex items-start gap-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-2 text-[11px] text-[var(--text-muted)]">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--accent-primary)]" aria-hidden="true" />
          <span className="km-label">{bi(historical.disclaimerEn, historical.disclaimerKm, lang)}</span>
        </div>

        {historical.drawCount === 0 ? (
          <p className="km-label py-6 text-center text-xs text-[var(--text-muted)]">
            {bi(
              'Confirm draw results in Results & Settle to populate historical frequency statistics.',
              'សូមបញ្ជាក់លទ្ធផលក្នុងទំព័រ "លទ្ធផល និងទូទាត់" ដើម្បីមើលស្ថិតិប្រវត្តិសាស្ត្រ។',
              lang
            )}
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            {/* Hot Numbers */}
            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3 space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-bold text-rose-600 dark:text-rose-400">
                <Flame className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="km-label">{bi('Most Frequent (Hot)', 'ចេញញឹកញាប់បំផុត', lang)}</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {historical.hot2D.map((item) => (
                  <span
                    key={item.number}
                    className="inline-flex items-center gap-1 rounded-lg border border-rose-200 dark:border-rose-800/60 bg-white dark:bg-[var(--bg-surface)] px-2 py-1 font-mono-digits text-xs font-bold"
                  >
                    <span>{item.number}</span>
                    <span className="text-[10px] text-rose-600 dark:text-rose-400">×{item.count}</span>
                  </span>
                ))}
              </div>
            </div>

            {/* Cold Numbers */}
            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3 space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-bold text-sky-600 dark:text-sky-400">
                <Snowflake className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="km-label">{bi('Least Frequent (Cold)', 'ចេញតិចបំផុត', lang)}</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {historical.cold2D.map((item) => (
                  <span
                    key={item.number}
                    className="inline-flex items-center gap-1 rounded-lg border border-sky-200 dark:border-sky-800/60 bg-white dark:bg-[var(--bg-surface)] px-2 py-1 font-mono-digits text-xs font-bold"
                  >
                    <span>{item.number}</span>
                    <span className="text-[10px] text-sky-600 dark:text-sky-400">×{item.count}</span>
                  </span>
                ))}
              </div>
            </div>

            {/* Overdue / Longest Gap */}
            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3 space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-bold text-amber-600 dark:text-amber-400">
                <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="km-label">{bi('Longest Gap (Skip)', 'ខានចេញយូរជាងគេ', lang)}</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {historical.overdue2D.map((item) => (
                  <span
                    key={item.number}
                    className="inline-flex items-center gap-1 rounded-lg border border-amber-200 dark:border-amber-800/60 bg-white dark:bg-[var(--bg-surface)] px-2 py-1 lottery-digits text-xs font-bold"
                  >
                    <span>{item.number}</span>
                    <span className="text-[10px] text-amber-600 dark:text-amber-400">
                      {item.drawsSinceLastSeen}d
                    </span>
                  </span>
                ))}
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Historical Draw Analytics (3D / ៣ លេខ) */}
      <section className="ledger-card rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-[#7C3AED] dark:text-violet-400" aria-hidden="true" />
            <h3 className="km-label text-sm font-bold text-[var(--text-primary)]">
              {bi('Historical Draw Statistics (3D)', 'ស្ថិតិលទ្ធផលប្រវត្តិសាស្ត្រ (៣ លេខ)', lang)}
            </h3>
            <span className="lottery-digits rounded-md bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px] text-[var(--text-muted)]">
              {historical.drawCount} {bi('confirmed draws', 'វគ្គបានបញ្ជាក់', lang)} ·{' '}
              {bi('Repeat', 'ចេញផ្ទួន', lang)} {historical.repeatRate3DPct}%
            </span>
          </div>
        </div>

        {historical.drawCount === 0 ? (
          <p className="km-label py-6 text-center text-xs text-[var(--text-muted)]">
            {bi(
              'Confirm draw results in Results & Settle to populate 3D frequency statistics.',
              'សូមបញ្ជាក់លទ្ធផលក្នុងទំព័រ "លទ្ធផល និងទូទាត់" ដើម្បីមើលស្ថិតិ ៣ លេខ។',
              lang
            )}
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            {/* Hot 3D Numbers */}
            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3 space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-bold text-rose-600 dark:text-rose-400">
                <Flame className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="km-label">{bi('Most Frequent (Hot 3D)', 'ចេញញឹកញាប់បំផុត (៣ លេខ)', lang)}</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {historical.hot3D.map((item) => (
                  <span
                    key={item.number}
                    className="inline-flex items-center gap-1 rounded-lg border border-rose-200 dark:border-rose-800/60 bg-white dark:bg-[var(--bg-surface)] px-2 py-1 lottery-digits text-xs font-bold"
                  >
                    <span>{item.number}</span>
                    <span className="text-[10px] text-rose-600 dark:text-rose-400">×{item.count}</span>
                  </span>
                ))}
              </div>
            </div>

            {/* Cold 3D Numbers */}
            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3 space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-bold text-sky-600 dark:text-sky-400">
                <Snowflake className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="km-label">{bi('Least Frequent (Cold 3D)', 'ចេញតិចបំផុត (៣ លេខ)', lang)}</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {historical.cold3D.map((item) => (
                  <span
                    key={item.number}
                    className="inline-flex items-center gap-1 rounded-lg border border-sky-200 dark:border-sky-800/60 bg-white dark:bg-[var(--bg-surface)] px-2 py-1 lottery-digits text-xs font-bold"
                  >
                    <span>{item.number}</span>
                    <span className="text-[10px] text-sky-600 dark:text-sky-400">×{item.count}</span>
                  </span>
                ))}
              </div>
            </div>

            {/* Overdue 3D / Longest Gap */}
            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3 space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-bold text-amber-600 dark:text-amber-400">
                <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="km-label">{bi('Longest Gap (Skip 3D)', 'ខានចេញយូរជាងគេ (៣ លេខ)', lang)}</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {historical.overdue3D.map((item) => (
                  <span
                    key={item.number}
                    className="inline-flex items-center gap-1 rounded-lg border border-amber-200 dark:border-amber-800/60 bg-white dark:bg-[var(--bg-surface)] px-2 py-1 lottery-digits text-xs font-bold"
                  >
                    <span>{item.number}</span>
                    <span className="text-[10px] text-amber-600 dark:text-amber-400">
                      {item.drawsSinceLastSeen}d
                    </span>
                  </span>
                ))}
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  );
};
