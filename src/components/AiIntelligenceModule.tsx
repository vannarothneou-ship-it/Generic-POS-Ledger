import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Check,
  Copy,
  Flame,
  Info,
  RefreshCw,
  Search,
  ShieldAlert,
  Snowflake,
  Sparkles,
  TrendingUp,
  Users,
  Zap,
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
import { supabaseBrowserRuntime } from '../services/supabaseBrowser';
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
  ABCD: { bar: 'bg-[#0265DC]', dot: 'bg-[#0265DC]' },
  FIN: { bar: 'bg-[#60A5FA]', dot: 'bg-[#60A5FA]' },
  LO: { bar: 'bg-[#64748B]', dot: 'bg-[#64748B]' },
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
  const [lookupQuery, setLookupQuery] = useState<string>('');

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
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      const sb = supabaseBrowserRuntime.client;
      if (sb) {
        try {
          const { data: sessionData } = await sb.auth.getSession();
          const token = sessionData.session?.access_token;
          if (token) {
            headers.Authorization = `Bearer ${token}`;
          }
        } catch {
          // Proceed without auth header; server falls back cleanly
        }
      }
      const response = await fetch('/api/ai-summary', {
        method: 'POST',
        headers,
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
  // Calm, executive Slate + Royal Blue gauge palette (no loud green/orange/purple)
  const riskColor =
    concentrationScore >= 75 ? '#334155' : concentrationScore >= 40 ? '#0265DC' : '#3B82F6';
  const riskLabel =
    concentrationScore >= 75
      ? bi('High Exposure', 'ហានិភ័យខ្ពស់', lang)
      : concentrationScore >= 40
        ? bi('Moderate', 'មធ្យម', lang)
        : bi('Balanced', 'សុវត្ថិភាព', lang);

  // Payout ratio meter (clamped to 120% max visual width; 100% tick at 83.3%)
  const payoutBarPct = Math.min(100, Math.round((insights.payoutRatioPct / 120) * 100));
  const payoutBarColor =
    insights.payoutRatioPct > 95
      ? 'bg-slate-700 dark:bg-slate-300'
      : insights.payoutRatioPct >= 75
        ? 'bg-[#0265DC]'
        : 'bg-[#3B82F6]';

  // Active 2D or 3D historical stats
  const activeHot = histTier === '2D' ? historical.hot2D : historical.hot3D;
  const activeCold = histTier === '2D' ? historical.cold2D : historical.cold3D;
  const activeOverdue = histTier === '2D' ? historical.overdue2D : historical.overdue3D;
  const activeRepeatPct = histTier === '2D' ? historical.repeatRatePct : historical.repeatRate3DPct;
  const maxHotHits = Math.max(1, ...activeHot.map((n) => n.count));

  const liveBriefText = useMemo(
    () => briefText || buildDeterministicDailyBrief(insights, lang),
    [briefText, insights, lang]
  );

  // Cross-reference active high-exposure numbers against Hot & Overdue historical lists
  const riskOverlaps = useMemo(() => {
    const hot2Set = new Map(historical.hot2D.map((h) => [h.number, h.count]));
    const hot3Set = new Map(historical.hot3D.map((h) => [h.number, h.count]));
    const over2Set = new Map(historical.overdue2D.map((o) => [o.number, o.drawsSinceLastSeen]));
    const over3Set = new Map(historical.overdue3D.map((o) => [o.number, o.drawsSinceLastSeen]));
    return exposures
      .slice(0, 20)
      .map((e) => {
        const hotCount = e.skuTier === 'TIER_2' ? hot2Set.get(e.number) : hot3Set.get(e.number);
        const overdueGap = e.skuTier === 'TIER_2' ? over2Set.get(e.number) : over3Set.get(e.number);
        if (!hotCount && !overdueGap) return null;
        return {
          ...e,
          hotCount: hotCount ?? null,
          overdueGap: overdueGap ?? null,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
      .slice(0, 4);
  }, [exposures, historical]);

  // Top 3 buyers over the selected insight window (7D / 30D)
  const topBuyers = useMemo(() => {
    const map = new Map<string, { name: string; netKHR: number; ticketCount: number }>();
    for (const o of orders) {
      if (o.status !== 'ACTIVE') continue;
      if (o.date < insights.fromDate || o.date > insights.toDate) continue;
      const prev = map.get(o.buyerId) ?? { name: o.buyerName, netKHR: 0, ticketCount: 0 };
      prev.netKHR += o.netTotalKHR;
      prev.ticketCount += 1;
      map.set(o.buyerId, prev);
    }
    return Array.from(map.values())
      .sort((a, b) => b.netKHR - a.netKHR)
      .slice(0, 3);
  }, [orders, insights.fromDate, insights.toDate]);

  // Interactive 2D/3D number lookup across history + current session exposure
  const lookupResult = useMemo(() => {
    const clean = lookupQuery.replace(/\D/g, '');
    if (clean.length !== 2 && clean.length !== 3) return null;
    const is2D = clean.length === 2;
    const hotHit = (is2D ? historical.hot2D : historical.hot3D).find((x) => x.number === clean);
    const coldHit = (is2D ? historical.cold2D : historical.cold3D).find((x) => x.number === clean);
    const overdueHit = (is2D ? historical.overdue2D : historical.overdue3D).find((x) => x.number === clean);
    const matchedExposures = exposures.filter((e) => e.number === clean);
    const totalBetKHR = matchedExposures.reduce((s, e) => s + e.totalUnitVolumeKHR, 0);
    const maxPayoutKHR = matchedExposures.reduce((s, e) => Math.max(s, e.projectedSettlementKHR), 0);
    return {
      number: clean,
      tier: is2D ? '2D' : '3D',
      histCount: hotHit?.count ?? coldHit?.count ?? overdueHit?.count ?? null,
      overdueDays: overdueHit?.drawsSinceLastSeen ?? hotHit?.drawsSinceLastSeen ?? null,
      isHot: Boolean(hotHit),
      isOverdue: Boolean(overdueHit),
      totalBetKHR,
      maxPayoutKHR,
      posts: matchedExposures.map((e) => (e.allocationMode === 'LO' ? 'Lo' : e.post)),
    };
  }, [lookupQuery, historical, exposures]);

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
                  className={`tabular-nums h-8 rounded-lg px-3 transition-colors ${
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

        {/* Upgraded Executive Infographic Brief (Scannable KPIs + Visual Progress + Concise Summary) */}
        <div className="rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)]/70 p-3.5 sm:p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="inline-flex h-6 w-6 items-center justify-center rounded-lg bg-[#0265DC]/10 text-[#0265DC]">
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              </span>
              <span className="km-label text-xs font-bold text-[var(--text-primary)]">
                {briefSource === 'gemini'
                  ? bi('AI Executive Summary (Gemini)', 'សង្ខេបប្រតិបត្តិ AI (Gemini)', lang)
                  : bi('Live Statistical Brief', 'សង្ខេបស្ថិតិប្រតិបត្តិផ្ទាល់', lang)}
              </span>
              <span className="lottery-digits rounded-md bg-[var(--bg-surface)] border border-[var(--border-hairline)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--text-muted)]">
                {insightDays}D
              </span>
            </div>
            <button
              type="button"
              onClick={() => void copyLayoffText('DAILY_BRIEF', liveBriefText)}
              className="apple-btn-press km-label inline-flex items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] font-semibold text-[#0265DC] hover:border-[#0265DC]"
            >
              {copiedKey === 'DAILY_BRIEF' ? (
                <>
                  <Check className="h-3 w-3 text-[#0265DC]" />
                  <span>{bi('Copied', 'បានចម្លង', lang)}</span>
                </>
              ) : (
                <>
                  <Copy className="h-3 w-3" />
                  <span>{bi('Copy', 'ចម្លង', lang)}</span>
                </>
              )}
            </button>
          </div>

          {/* 3-Column Visual Brief Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-2.5">
              <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                <span className="km-label">{bi('Net Volume', 'ការលក់សុទ្ធ', lang)}</span>
                <span className="lottery-digits font-bold text-[var(--text-secondary)]">
                  {formatUSD(insights.totalNetSalesKHR, rate)}
                </span>
              </div>
              <div className="mt-1 lottery-digits text-base font-extrabold text-[var(--text-primary)]">
                {formatCompactKHR(insights.totalNetSalesKHR)}
              </div>
              <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                <div className="h-full rounded-full bg-[#0265DC]" style={{ width: '100%' }} />
              </div>
            </div>

            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-2.5">
              <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                <span className="km-label">{bi('Payout Ratio', 'អត្រាសងរង្វាន់', lang)}</span>
                <span className="lottery-digits font-bold text-[var(--text-primary)]">
                  {insights.payoutRatioPct}%
                </span>
              </div>
              <div className="mt-1 lottery-digits text-base font-extrabold text-[var(--text-primary)]">
                {formatCompactKHR(insights.totalSettlementKHR)}
              </div>
              <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                <div
                  className="h-full rounded-full bg-[#3B82F6]"
                  style={{ width: `${Math.min(100, Math.round(insights.payoutRatioPct))}%` }}
                />
              </div>
            </div>

            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-2.5">
              <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                <span className="km-label">{bi('Operator Net', 'ចំណេញសុទ្ធ', lang)}</span>
                <span className="lottery-digits font-bold text-[#0265DC] dark:text-blue-300">
                  {insights.channelShares[0]?.channel ?? 'ABCD'} {insights.channelShares[0]?.sharePct ?? 0}%
                </span>
              </div>
              <div className="mt-1 lottery-digits text-base font-extrabold text-[var(--text-primary)]">
                {insights.totalMarginKHR >= 0 ? '+' : ''}
                {formatCompactKHR(insights.totalMarginKHR)}
              </div>
              <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                <div
                  className="h-full rounded-full bg-[#0265DC]"
                  style={{
                    width: `${Math.min(
                      100,
                      Math.max(8, Math.round(100 - Math.min(100, insights.payoutRatioPct)))
                    )}%`,
                  }}
                />
              </div>
            </div>
          </div>

          {briefText && (
            <p className="km-label rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 text-xs leading-relaxed text-[var(--text-secondary)]">
              {briefText}
            </p>
          )}
        </div>
      </section>

      {/* 2. Top Row: Semi-Circle Risk Gauge + Rolling Financial Health Infographics */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Left: Real-Time Exposure Intelligence with SVG Risk Gauge */}
        <section className="ledger-card rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5 flex flex-col justify-between gap-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 text-[#0265DC]" aria-hidden="true" />
              <h3 className="km-label text-sm font-bold text-[var(--text-primary)]">
                {bi('Session Risk Concentration', 'ការវិភាគហានិភ័យវគ្គនេះ', lang)}
              </h3>
            </div>
            <span
              className={`km-label rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                concentrationScore >= 75
                  ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                  : concentrationScore >= 40
                    ? 'bg-blue-50 text-[#0265DC] dark:bg-blue-950/50 dark:text-blue-300'
                    : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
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
                <div className="tabular-nums text-2xl font-extrabold leading-none text-[var(--text-primary)]">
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
                <div className="mt-1 tabular-nums text-lg font-extrabold text-[var(--text-primary)] leading-tight">
                  {formatCompactKHR(maxSingleLiabilityKHR)}
                </div>
                <div className="tabular-nums text-[11px] text-[var(--text-muted)]">
                  {formatUSD(maxSingleLiabilityKHR, rate)}
                </div>
              </div>

              <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3">
                <div className="km-label text-[11px] text-[var(--text-muted)]">
                  {bi('Over-Cap Numbers', 'លេខលើសដែនកំណត់', lang)}
                </div>
                <div className="mt-1 tabular-nums text-lg font-extrabold text-[var(--text-primary)] leading-tight">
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
                      className="w-full text-left rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-2 hover:border-[#0265DC]/50 transition-colors"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="tabular-nums font-bold text-[var(--text-primary)]">
                          {rec.post} · {rec.number}
                        </span>
                        <span className="inline-flex items-center gap-1.5 tabular-nums font-bold text-[#0265DC] dark:text-blue-300">
                          <span>{bi('Transfer', 'ផ្ទេរ', lang)} {formatKHR(rec.excessVolumeToTransferKHR)}</span>
                          {copiedKey === rowKey ? (
                            <Check className="h-3.5 w-3.5 text-[#0265DC]" />
                          ) : (
                            <Copy className="h-3 w-3 opacity-60" />
                          )}
                        </span>
                      </div>
                      <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                        <div
                          className="h-full rounded-full bg-[#0265DC]"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="km-label rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-2.5 text-xs font-semibold text-[var(--text-secondary)]">
              {bi(
                'All active numbers are safely within your session risk threshold.',
                'គ្រប់លេខសកម្មទាំងអស់ស្ថិតនៅក្រោមដែនកំណត់ហានិភ័យដោយសុវត្ថិភាព។',
                lang
              )}
            </div>
          )}

          {/* Hot / Overdue × Active Risk Overlap Watch */}
          {riskOverlaps.length > 0 && (
            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-2.5 space-y-1.5">
              <div className="flex items-center gap-1.5 text-[11px] font-bold text-[var(--text-primary)]">
                <Zap className="h-3.5 w-3.5 text-[#0265DC]" aria-hidden="true" />
                <span className="km-label">
                  {bi('Hot/Overdue Overlap with Live Bets', 'លេខក្តៅ/ខានចេញ ដែលកំពុងមានអ្នកចាក់ច្រើន', lang)}
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {riskOverlaps.map((ov) => {
                  const key = `OV_${ov.key}`;
                  const tag = ov.hotCount
                    ? `${bi('Hot', 'ក្តៅ', lang)} ×${ov.hotCount}`
                    : `${ov.overdueGap}d`;
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() =>
                        void copyLayoffText(
                          key,
                          `${ov.number}-${ov.totalUnitVolumeKHR}${ov.allocationMode === 'LO' ? 'lo' : ov.post}`
                        )
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] font-semibold tabular-nums hover:border-[#0265DC]"
                    >
                      <span className="font-bold text-[var(--text-primary)]">
                        {ov.allocationMode === 'LO' ? 'Lo' : ov.post}:{ov.number}
                      </span>
                      <span className="text-[#0265DC] dark:text-blue-300">{tag}</span>
                      <span className="text-[var(--text-muted)]">
                        · {formatCompactKHR(ov.projectedSettlementKHR)}
                      </span>
                      {copiedKey === key ? (
                        <Check className="h-3 w-3 text-[#0265DC]" />
                      ) : (
                        <Copy className="h-2.5 w-2.5 opacity-50" />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </section>

        {/* Right: Rolling Financial Health with Payout Meter & Stacked Channel Bar */}
        <section className="ledger-card rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5 flex flex-col justify-between gap-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <TrendingUp className="h-4 w-4 text-[#0265DC]" aria-hidden="true" />
              <h3 className="km-label text-sm font-bold text-[var(--text-primary)]">
                {bi(`${insightDays}-Day Financial Health`, `សុខភាពហិរញ្ញវត្ថុ ${insightDays} ថ្ងៃ`, lang)}
              </h3>
            </div>
            <span className="tabular-nums rounded-md bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-muted)]">
              {insights.fromDate} → {insights.toDate}
            </span>
          </div>

          {/* 3 Clean KPI Cards */}
          <div className="grid grid-cols-3 gap-2.5">
            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3">
              <div className="km-label text-[11px] text-[var(--text-muted)]">
                {bi('Payout Ratio', 'អត្រាសង', lang)}
              </div>
              <div className="mt-1 tabular-nums text-lg font-extrabold text-[var(--text-primary)] leading-tight">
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
                className={`mt-1 tabular-nums text-lg font-extrabold leading-tight ${
                  insights.totalMarginKHR >= 0
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                {insights.totalMarginKHR >= 0 ? '+' : ''}
                {formatCompactKHR(insights.totalMarginKHR)}
              </div>
              <div className="tabular-nums text-[10px] text-[var(--text-muted)]">
                {formatUSD(insights.totalMarginKHR, rate)}
              </div>
            </div>

            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3">
              <div className="km-label text-[11px] text-[var(--text-muted)]">
                {bi('Reserve Buffer', 'សមតុល្យបម្រុង', lang)}
              </div>
              <div
                className={`mt-1 tabular-nums text-lg font-extrabold leading-tight ${
                  insights.reserveHealthKHR >= 0
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                {formatCompactKHR(insights.reserveHealthKHR)}
              </div>
              <div className="tabular-nums text-[10px] text-[var(--text-muted)]">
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
              <span className="tabular-nums font-bold text-[var(--text-primary)]">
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
              <span className="tabular-nums font-semibold text-[var(--text-secondary)]">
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
                    <div className="flex items-center justify-between gap-1 tabular-nums">
                      <span className="inline-flex items-center gap-1.5 font-bold text-[var(--text-primary)]">
                        <span className={`h-2 w-2 rounded-full ${dot}`} aria-hidden="true" />
                        {ch.channel}
                      </span>
                      <span className="font-bold text-[var(--text-secondary)]">{ch.sharePct}%</span>
                    </div>
                    <div className="mt-0.5 tabular-nums text-[11px] text-[var(--text-muted)]">
                      {formatCompactKHR(ch.grossKHR)}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Top Active Agents / Buyers over Window */}
            {topBuyers.length > 0 && (
              <div className="pt-2 border-t border-[var(--border-hairline)] space-y-1.5">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--text-muted)]">
                  <Users className="h-3.5 w-3.5 text-[#2563EB]" aria-hidden="true" />
                  <span className="km-label">
                    {bi(`Top Volume Buyers (${insightDays}D)`, `ភ្នាក់ងារលក់ច្រើនបំផុត (${insightDays}D)`, lang)}
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5">
                  {topBuyers.map((tb, i) => (
                    <div
                      key={tb.name}
                      className="flex items-center justify-between sm:flex-col sm:items-start gap-0.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)]/70 px-2.5 py-1.5"
                    >
                      <span className="km-label truncate max-w-[130px] text-[11px] font-bold text-[var(--text-primary)]">
                        #{i + 1} {tb.name.replace(/\s*\(\d+%\)\s*$/g, '')}
                      </span>
                      <span className="tabular-nums text-[11px] font-semibold text-[#2563EB] dark:text-blue-300">
                        {formatCompactKHR(tb.netKHR)} · {tb.ticketCount}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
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
            <span className="tabular-nums km-label rounded-full bg-[var(--bg-subtle)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--text-muted)]">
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
                  className={`tabular-nums km-label h-8 rounded-lg px-2.5 transition-colors ${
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

        {/* Compact Statistical Disclaimer + Interactive Number Lookup */}
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-1 min-w-[220px] items-center gap-2 rounded-lg bg-[var(--bg-subtle)] px-3 py-1.5 text-[11px] text-[var(--text-muted)]">
            <Info className="h-3.5 w-3.5 shrink-0 text-[#2563EB]" aria-hidden="true" />
            <span className="km-label">
              {bi(historical.disclaimerEn, historical.disclaimerKm, lang)}
            </span>
          </div>

          <div className="relative">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]"
              aria-hidden="true"
            />
            <input
              type="text"
              inputMode="numeric"
              maxLength={3}
              value={lookupQuery}
              onChange={(e) => setLookupQuery(e.target.value.replace(/\D/g, '').slice(0, 3))}
              placeholder={bi('Check # (e.g. 88 or 273)', 'ស្វែងរកលេខ (ឧ. 88 ឬ 273)', lang)}
              className="tabular-nums h-8 w-48 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] pl-8 pr-2.5 text-xs font-semibold text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[#2563EB] focus:outline-none"
            />
          </div>
        </div>

        {lookupResult && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-blue-200 dark:border-blue-800/60 bg-blue-50/50 dark:bg-blue-950/25 px-3.5 py-2 text-xs">
            <div className="flex flex-wrap items-center gap-2 tabular-nums">
              <span className="rounded-md bg-[#2563EB] px-2 py-0.5 font-extrabold text-white">
                {lookupResult.number}
              </span>
              <span className="km-label font-semibold text-[var(--text-primary)]">
                {lookupResult.isHot
                  ? bi(`Hot (${lookupResult.histCount}× hits)`, `លេខក្តៅ (ចេញ ${lookupResult.histCount}×)`, lang)
                  : lookupResult.isOverdue
                    ? bi(`Overdue (${lookupResult.overdueDays}d gap)`, `ខានចេញយូរ (${lookupResult.overdueDays} វគ្គ)`, lang)
                    : lookupResult.histCount !== null
                      ? bi(`${lookupResult.histCount}× hits in window`, `ចេញ ${lookupResult.histCount}× ក្នុងចន្លោះនេះ`, lang)
                      : bi('Normal frequency in this window', 'កម្រិតចេញធម្មតាក្នុងចន្លោះនេះ', lang)}
              </span>
            </div>
            <div className="km-label tabular-nums font-semibold text-[var(--text-secondary)]">
              {lookupResult.totalBetKHR > 0 ? (
                <>
                  {bi('Live Session Bet', 'ចាក់វគ្គនេះ', lang)}:{' '}
                  <strong className="text-[var(--text-primary)]">{formatKHR(lookupResult.totalBetKHR)}</strong>{' '}
                  ({lookupResult.posts.join(', ')}) ·{' '}
                  <span className="text-rose-600 dark:text-rose-400">
                    {bi('Peak Payout', 'សងខ្ពស់បំផុត', lang)}: {formatCompactKHR(lookupResult.maxPayoutKHR)}
                  </span>
                </>
              ) : (
                bi('No active bets on this number this session.', 'គ្មានអ្នកចាក់លេខនេះក្នុងវគ្គបច្ចុប្បន្នទេ។', lang)
              )}
            </div>
          </div>
        )}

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
              <div className="flex items-center gap-1.5 text-xs font-bold text-[#0265DC] dark:text-blue-300">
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
                      <span className="tabular-nums w-9 text-sm font-extrabold text-[var(--text-primary)]">
                        {item.number}
                      </span>
                      <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                        <div
                          className="h-full rounded-full bg-[#0265DC] transition-all duration-300"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      <span className="tabular-nums w-9 text-right text-xs font-bold text-[#0265DC] dark:text-blue-300">
                        {item.count}×
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Cold Numbers */}
            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)]/70 p-3.5 space-y-2.5">
              <div className="flex items-center gap-1.5 text-xs font-bold text-slate-700 dark:text-slate-300">
                <Snowflake className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="km-label">
                  {bi(`Cold ${histTier} Numbers`, `ចេញតិចបំផុត (${histTier})`, lang)}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {activeCold.slice(0, 10).map((item) => (
                  <div
                    key={item.number}
                    className="flex items-center justify-between rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5 tabular-nums"
                  >
                    <span className="text-sm font-bold text-[var(--text-primary)]">{item.number}</span>
                    <span className="text-xs font-semibold text-[var(--text-muted)]">
                      ×{item.count}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {/* Overdue Numbers */}
            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)]/70 p-3.5 space-y-2.5">
              <div className="flex items-center gap-1.5 text-xs font-bold text-slate-700 dark:text-slate-300">
                <AlertTriangle className="h-3.5 w-3.5 text-[#0265DC]" aria-hidden="true" />
                <span className="km-label">
                  {bi(`Most Overdue (${histTier})`, `ខានចេញយូរជាងគេ (${histTier})`, lang)}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {activeOverdue.slice(0, 10).map((item) => (
                  <div
                    key={item.number}
                    className="flex items-center justify-between rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5 tabular-nums"
                  >
                    <span className="text-sm font-bold text-[var(--text-primary)]">{item.number}</span>
                    <span className="text-xs font-semibold text-[#0265DC] dark:text-blue-300">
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
