import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  RotateCcw,
  Search,
  Shield,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react';
import {
  AppSettings,
  BatchOrder,
  getSessionPosts,
  PostId,
  SessionId,
} from '../types/pos';
import {
  bi,
  formatCompactKHR,
  formatKHR,
  formatPostBadge,
  formatUSD,
} from '../utils/formatters';
import { computeSessionExposure } from '../utils/riskEngine';

interface ExposureModuleProps {
  selectedSession?: SessionId;
  sessionOrders: BatchOrder[];
  settings: AppSettings;
  onUpdateThreshold: (thresholdKHR: number) => void;
}

type StatusFilter = 'ALL' | 'OVER' | 'WARNING';

const CAP_PRESETS = [500_000, 1_000_000, 2_000_000, 5_000_000];

export const ExposureModule: React.FC<ExposureModuleProps> = ({
  selectedSession = 'PM_1630',
  sessionOrders,
  settings,
  onUpdateThreshold,
}) => {
  const lang = settings.languageMode;
  const rate = settings.exchangeRateKHRPerUSD;
  const sessionPosts = useMemo(() => getSessionPosts(selectedSession), [selectedSession]);

  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');
  const [channelFilter, setChannelFilter] = useState<PostId | 'ALL' | 'LO'>('ALL');
  const [searchNum, setSearchNum] = useState('');
  const [capDraft, setCapDraft] = useState(String(settings.riskAlertThresholdKHR));
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [dispatchedKeys, setDispatchedKeys] = useState<Set<string>>(() => new Set());
  const [copyFormat, setCopyFormat] = useState<'POS' | 'TELEGRAM'>('POS');

  const capKHR = Math.max(10_000, settings.riskAlertThresholdKHR);

  const allExposures = useMemo(
    () => computeSessionExposure(sessionOrders, capKHR, selectedSession),
    [sessionOrders, capKHR, selectedSession]
  );

  const activeOrders = useMemo(
    () => sessionOrders.filter((o) => o.status === 'ACTIVE'),
    [sessionOrders]
  );

  const computeTransferKHR = (entry: (typeof allExposures)[number]): number => {
    if (entry.projectedSettlementKHR <= capKHR) return 0;
    const excessLiability = entry.projectedSettlementKHR - capKHR;
    const factor =
      entry.totalUnitVolumeKHR > 0
        ? entry.projectedSettlementKHR / entry.totalUnitVolumeKHR
        : entry.skuTier === 'TIER_2'
          ? 80
          : 700;
    const rawExcess = excessLiability / factor;
    return Math.min(entry.totalUnitVolumeKHR, Math.max(100, Math.ceil(rawExcess / 100) * 100));
  };

  // Per-post utilization bars
  const channelRows = useMemo(() => {
    const channels: Array<{ key: PostId | 'LO'; label: string }> = [
      ...sessionPosts.map((p) => ({ key: p, label: formatPostBadge(p) })),
      { key: 'LO', label: 'Lo' },
    ];
    return channels.map((ch) => {
      const entries = allExposures.filter((e) =>
        ch.key === 'LO' ? e.allocationMode === 'LO' : e.allocationMode !== 'LO' && e.post === ch.key
      );
      const peakEntry = entries[0];
      const peakLiabilityKHR = peakEntry?.projectedSettlementKHR ?? 0;
      const volumeKHR = entries.reduce((s, e) => s + e.totalUnitVolumeKHR, 0);
      const utilPct = capKHR > 0 ? Math.round((peakLiabilityKHR / capKHR) * 100) : 0;
      const overCount = entries.filter((e) => e.projectedSettlementKHR > capKHR).length;
      return {
        ...ch,
        peakEntry,
        peakLiabilityKHR,
        volumeKHR,
        utilPct,
        overCount,
      };
    });
  }, [allExposures, sessionPosts, capKHR]);

  // Financial split summary
  const splitSummary = useMemo(() => {
    const grossKHR = activeOrders.reduce((s, o) => s + o.grossTotalKHR, 0);
    const commissionKHR = activeOrders.reduce((s, o) => s + o.discountAmountKHR, 0);
    const layoffKHR = allExposures.reduce((s, e) => s + computeTransferKHR(e), 0);
    const clampedLayoff = Math.min(Math.max(0, grossKHR - commissionKHR), layoffKHR);
    const houseKeepKHR = Math.max(0, grossKHR - commissionKHR - clampedLayoff);
    const denom = Math.max(1, grossKHR);
    const peakLiabilityKHR = allExposures[0]?.projectedSettlementKHR ?? 0;
    const peakUtilPct = Math.min(200, Math.round((peakLiabilityKHR / capKHR) * 100));
    const overEntries = allExposures.filter((e) => e.projectedSettlementKHR > capKHR);
    const pendingOverEntries = overEntries.filter((e) => !dispatchedKeys.has(e.key));
    const pendingLayoffKHR = pendingOverEntries.reduce((s, e) => s + computeTransferKHR(e), 0);
    return {
      grossKHR,
      commissionKHR,
      layoffKHR: clampedLayoff,
      pendingLayoffKHR: Math.min(clampedLayoff, pendingLayoffKHR),
      houseKeepKHR,
      housePct: Math.round((houseKeepKHR / denom) * 100),
      commPct: Math.round((commissionKHR / denom) * 100),
      layoffPct: Math.round((clampedLayoff / denom) * 100),
      peakLiabilityKHR,
      peakUtilPct,
      overCount: overEntries.length,
      pendingOverCount: pendingOverEntries.length,
      dispatchedCount: overEntries.length - pendingOverEntries.length,
      warningCount: allExposures.filter(
        (e) => e.projectedSettlementKHR <= capKHR && e.projectedSettlementKHR >= capKHR * 0.7
      ).length,
    };
  }, [activeOrders, allExposures, capKHR, dispatchedKeys]);

  const filteredRows = useMemo(() => {
    const q = searchNum.trim().toLowerCase();
    return allExposures
      .filter((e) => {
        if (channelFilter === 'LO' && e.allocationMode !== 'LO') return false;
        if (channelFilter !== 'ALL' && channelFilter !== 'LO') {
          if (e.allocationMode === 'LO' || e.post !== channelFilter) return false;
        }
        if (statusFilter === 'OVER' && e.projectedSettlementKHR <= capKHR) return false;
        if (
          statusFilter === 'WARNING' &&
          (e.projectedSettlementKHR > capKHR || e.projectedSettlementKHR < capKHR * 0.7)
        ) {
          return false;
        }
        if (q && !e.number.toLowerCase().includes(q) && !e.post.toLowerCase().includes(q)) {
          return false;
        }
        return true;
      })
      .slice(0, 40);
  }, [allExposures, channelFilter, statusFilter, searchNum, capKHR]);

  const copyText = async (key: string, text: string) => {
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

  const toggleDispatched = (key: string) => {
    setDispatchedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const handleAutoSafeCap = () => {
    const netSales = activeOrders.reduce((s, o) => s + o.netTotalKHR, 0);
    const suggested = Math.max(250_000, Math.round((netSales * 0.25) / 100_000) * 100_000);
    onUpdateThreshold(suggested);
    setCapDraft(String(suggested));
  };

  const handleCopyAllOverCap = () => {
    const targets = allExposures
      .map((e) => {
        const amt = computeTransferKHR(e);
        if (amt <= 0 || dispatchedKeys.has(e.key)) return null;
        return {
          entry: e,
          amt,
          shorthand: `${e.number}-${amt}${e.allocationMode === 'LO' ? 'lo' : e.post}`,
        };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x));
    if (targets.length === 0) return;
    const text =
      copyFormat === 'TELEGRAM'
        ? [
            `📤 ${bi('Lay-off Transfer List', 'បញ្ជីផ្ទេរលេខលើសដែនកំណត់', lang)} (${selectedSession === 'PM_1630' ? '4:30 PM' : '6:30 PM'})`,
            ...targets.map(
              (t, idx) =>
                `${idx + 1}. ${t.shorthand} (${formatKHR(t.amt)})`
            ),
            `${bi('Total Transfer', 'សរុបផ្ទេរចេញ', lang)}: ${formatKHR(targets.reduce((s, t) => s + t.amt, 0))}`,
          ].join('\n')
        : targets.map((t) => t.shorthand).join('\n');
    void copyText('ALL_OVER', text);
  };

  const handleExportCsv = () => {
    const headers = ['Number', 'Channel', 'Tier', 'Bet_Volume_KHR', 'Peak_Payout_KHR', 'Suggested_Layoff_KHR'];
    const rows = allExposures.map((e) => [
      e.number,
      e.allocationMode === 'LO' ? 'LO' : e.post,
      e.skuTier,
      e.totalUnitVolumeKHR,
      e.projectedSettlementKHR,
      computeTransferKHR(e),
    ]);
    const csv = [headers, ...rows].map((r) => r.join(',')).join('\n');
    const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `limits-split-${selectedSession.toLowerCase()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const applyCustomCap = () => {
    const parsed = Number(capDraft.replace(/,/g, '').trim());
    if (Number.isFinite(parsed) && parsed >= 10_000) {
      onUpdateThreshold(Math.round(parsed));
    }
  };

  // Circular SVG Capacity Ring geometry (r = 26, circ = 163.36)
  const ringR = 26;
  const ringCirc = 2 * Math.PI * ringR;
  const ringOffset = ringCirc * (1 - Math.min(100, splitSummary.peakUtilPct) / 100);
  const ringColor =
    splitSummary.peakUtilPct > 100 ? '#EF4444' : splitSummary.peakUtilPct >= 70 ? '#F59E0B' : '#10B981';

  return (
    <div className="space-y-4">
      {/* 1. Clean Top Header + Circular Capacity Ring & Risk Cap Control */}
      <section className="ledger-card rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3.5">
            <div className="relative flex h-[64px] w-[64px] shrink-0 items-center justify-center rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)]">
              <svg width="62" height="62" viewBox="0 0 64 64" className="-rotate-90" aria-hidden="true">
                <circle
                  cx="32"
                  cy="32"
                  r={ringR}
                  fill="none"
                  stroke="currentColor"
                  className="text-slate-200 dark:text-slate-700"
                  strokeWidth="6"
                />
                <circle
                  cx="32"
                  cy="32"
                  r={ringR}
                  fill="none"
                  stroke={ringColor}
                  strokeWidth="6"
                  strokeLinecap="round"
                  strokeDasharray={ringCirc}
                  strokeDashoffset={ringOffset}
                  style={{ transition: 'stroke-dashoffset 300ms cubic-bezier(0.22, 1, 0.36, 1)' }}
                />
              </svg>
              <span className="absolute tabular-nums text-xs font-bold text-[var(--text-primary)]">
                {splitSummary.peakUtilPct}%
              </span>
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <Shield className="h-4 w-4 text-[#0265DC]" aria-hidden="true" />
                <h2 className="apple-display km-label text-base sm:text-lg font-bold text-[var(--text-primary)]">
                  {bi('Limits & Risk Split', 'ដែនកំណត់ & បែងចែកហានិភ័យ', lang)}
                </h2>
                {splitSummary.pendingOverCount > 0 ? (
                  <span className="km-label tabular-nums inline-flex items-center gap-1 rounded-full bg-[#A31C18] px-2.5 py-0.5 text-[11px] font-semibold text-white">
                    <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                    {bi(
                      `Needs Attention · ${splitSummary.pendingOverCount} pending`,
                      `ត្រូវផ្ទេរចេញ · នៅសល់ ${splitSummary.pendingOverCount} លេខ`,
                      lang
                    )}
                  </span>
                ) : splitSummary.overCount > 0 ? (
                  <span className="km-label tabular-nums inline-flex items-center gap-1 rounded-full bg-emerald-600 px-2.5 py-0.5 text-[11px] font-semibold text-white">
                    <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                    {bi('All Over-Cap Dispatched', 'បានផ្ទេរលេខលើសទាំងអស់រួចរាល់', lang)}
                  </span>
                ) : null}
              </div>
              <p className="km-label text-xs text-[var(--text-muted)]">
                {bi(
                  'Set your max payout per number and copy over-limit bets to forward to a master host.',
                  'កំណត់ប្រាក់សងអតិបរមាក្នុង ១ លេខ និងចម្លងលេខលើសដែនកំណត់ដើម្បីផ្ទេរចេញទៅមេធំ។',
                  lang
                )}
              </p>
            </div>
          </div>

          {/* Cap Selector + Export */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-1 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-1">
              <SlidersHorizontal className="ml-1.5 h-3.5 w-3.5 text-[var(--text-muted)]" aria-hidden="true" />
              {CAP_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => {
                    onUpdateThreshold(preset);
                    setCapDraft(String(preset));
                  }}
                  className={`tabular-nums h-7 rounded-lg px-2 text-[11px] font-bold transition-colors ${
                    capKHR === preset
                      ? 'bg-[#2563EB] text-white shadow-xs'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {formatCompactKHR(preset).replace(' ៛', '')}
                </button>
              ))}
              <input
                type="text"
                inputMode="numeric"
                value={capDraft}
                onChange={(e) => setCapDraft(e.target.value)}
                onBlur={applyCustomCap}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') applyCustomCap();
                }}
                aria-label={bi('Custom risk cap in KHR', 'ដែនកំណត់ផ្ទាល់ខ្លួន', lang)}
                className="tabular-nums h-7 w-24 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-right text-xs font-bold text-[var(--text-primary)] focus:border-[#2563EB] focus:outline-none"
              />
            </div>

            <button
              type="button"
              onClick={handleAutoSafeCap}
              title={bi('Auto-set safe cap (25% of net sales)', 'កំណត់ដែនសុវត្ថិភាពស្វ័យប្រវត្តិ (២៥% នៃលក់សុទ្ធ)', lang)}
              className="apple-btn-press km-label inline-flex h-9 items-center gap-1.5 rounded-xl border border-blue-200 dark:border-blue-800/60 bg-blue-50/70 dark:bg-blue-950/30 px-2.5 text-[11px] font-semibold text-[#2563EB] dark:text-blue-300 hover:bg-blue-100/70"
            >
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{bi('Auto Cap', 'ដែនសុវត្ថិភាព', lang)}</span>
            </button>

            <button
              type="button"
              onClick={handleExportCsv}
              title={bi('Export CSV', 'នាំចេញ CSV', lang)}
              aria-label={bi('Export CSV', 'នាំចេញ CSV', lang)}
              className="apple-btn-press inline-flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-slate-300 hover:text-[var(--text-primary)]"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      </section>

      {/* 2. Middle Infographic Row: Post Risk Bars + Session Capital Split */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Left (7 cols): Post Utilization Bars */}
        <section className="lg:col-span-7 ledger-card rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="km-label text-sm font-bold text-[var(--text-primary)]">
              {bi('Risk Fill by Post', 'កម្រិតហានិភ័យតាមប៉ុស្តិ៍', lang)}
            </h3>
            <span className="tabular-nums km-label text-[11px] font-semibold text-[var(--text-muted)]">
              {bi('Cap', 'ដែនកំណត់', lang)}: {formatKHR(capKHR)}
            </span>
          </div>

          <div className="space-y-2.5">
            {channelRows.map((ch) => {
              const barColor =
                ch.utilPct > 100
                  ? 'bg-rose-500'
                  : ch.utilPct >= 70
                    ? 'bg-amber-500'
                    : 'bg-emerald-500';
              const isSelected = channelFilter === ch.key;
              return (
                <button
                  key={ch.key}
                  type="button"
                  onClick={() => setChannelFilter((cur) => (cur === ch.key ? 'ALL' : ch.key))}
                  className={`w-full text-left rounded-xl border p-2.5 transition-colors ${
                    isSelected
                      ? 'border-[#2563EB] bg-blue-50/50 dark:bg-blue-950/30'
                      : 'border-[var(--border-hairline)] bg-[var(--bg-subtle)]/60 hover:bg-[var(--bg-subtle)]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2">
                      <span className="tabular-nums inline-flex h-6 min-w-[32px] items-center justify-center rounded-md bg-white dark:bg-[var(--bg-surface)] border border-[var(--border-hairline)] px-1.5 font-extrabold text-[var(--text-primary)]">
                        {ch.label}
                      </span>
                      {ch.peakEntry ? (
                        <span className="km-label tabular-nums text-[11px] text-[var(--text-secondary)]">
                          {bi('Top', 'ខ្ពស់បំផុត', lang)}:{' '}
                          <strong className="text-[var(--text-primary)]">{ch.peakEntry.number}</strong>{' '}
                          ({formatCompactKHR(ch.peakLiabilityKHR)})
                        </span>
                      ) : (
                        <span className="km-label text-[11px] text-[var(--text-muted)]">
                          {bi('No bets', 'គ្មានលេខ', lang)}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2 tabular-nums">
                      {ch.overCount > 0 && (
                        <span className="rounded-full bg-rose-50 dark:bg-rose-950/50 px-2 py-0.5 text-[10px] font-bold text-rose-600 dark:text-rose-300">
                          {ch.overCount} {bi('over', 'លើស', lang)}
                        </span>
                      )}
                      <span
                        className={`text-xs font-extrabold ${
                          ch.utilPct > 100
                            ? 'text-rose-600 dark:text-rose-400'
                            : ch.utilPct >= 70
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-emerald-600 dark:text-emerald-400'
                        }`}
                      >
                        {ch.utilPct}%
                      </span>
                    </div>
                  </div>
                  <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-200/80 dark:bg-slate-800">
                    <div
                      className={`motion-bar-scale h-full w-full rounded-full ${barColor}`}
                      style={{ transform: `scaleX(${ch.peakLiabilityKHR > 0 ? Math.max(0.02, Math.min(1, ch.utilPct / 100)) : 0})` }}
                    />
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* Right (5 cols): Capital Split Summary */}
        <section className="lg:col-span-5 ledger-card rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5 flex flex-col justify-between gap-4">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="km-label text-sm font-bold text-[var(--text-primary)]">
                {bi('Session Volume Split', 'ការបែងចែកទំហំលក់វគ្គនេះ', lang)}
              </h3>
              <span className="tabular-nums text-xs font-bold text-[var(--text-secondary)]">
                {formatKHR(splitSummary.grossKHR)}
              </span>
            </div>

            {/* Inline SVG Allocation Flow Sankey */}
            <svg viewBox="0 0 320 96" className="w-full h-24" role="img" aria-label="Session Allocation Flow">
              <rect x="4" y="10" width="10" height="76" rx="5" fill="#2563EB" />
              <path
                d="M 14 26 C 120 26, 180 20, 306 20"
                fill="none"
                stroke="#10B981"
                strokeOpacity="0.65"
                strokeWidth={Math.max(4, (splitSummary.housePct / 100) * 38)}
              />
              <path
                d="M 14 54 C 120 54, 180 52, 306 52"
                fill="none"
                stroke="#7C3AED"
                strokeOpacity="0.65"
                strokeWidth={Math.max(3, (splitSummary.commPct / 100) * 38)}
              />
              <path
                d="M 14 76 C 120 76, 180 80, 306 80"
                fill="none"
                stroke={splitSummary.overCount > 0 ? '#EF4444' : '#F59E0B'}
                strokeOpacity="0.7"
                strokeWidth={Math.max(3, (splitSummary.layoffPct / 100) * 38)}
              />
              <rect x="306" y="8" width="10" height="24" rx="5" fill="#10B981" />
              <rect x="306" y="40" width="10" height="24" rx="5" fill="#7C3AED" />
              <rect x="306" y="68" width="10" height="22" rx="5" fill={splitSummary.overCount > 0 ? '#EF4444' : '#F59E0B'} />
            </svg>

            {/* 3 Clear Breakdown Tiles */}
            <div className="space-y-2">
              <div className="flex items-center justify-between rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-2.5">
                <div className="flex items-center gap-2">
                  <span className="h-2.5 w-2.5 rounded-full bg-[#2563EB]" />
                  <span className="km-label text-xs font-semibold text-[var(--text-primary)]">
                    {bi('House Net Keep', 'ចំណែករក្សាទុកផ្ទះ', lang)}
                  </span>
                </div>
                <div className="text-right tabular-nums">
                  <div className="text-sm font-bold text-[var(--text-primary)]">
                    {formatKHR(splitSummary.houseKeepKHR)}
                  </div>
                  <div className="text-[10px] text-[var(--text-muted)]">
                    {splitSummary.housePct}% · {formatUSD(splitSummary.houseKeepKHR, rate)}
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-2.5">
                <div className="flex items-center gap-2">
                  <span className="h-2.5 w-2.5 rounded-full bg-[#7C3AED]" />
                  <span className="km-label text-xs font-semibold text-[var(--text-primary)]">
                    {bi('Agent Commission', 'កាត់ទឹកភ្នាក់ងារ', lang)}
                  </span>
                </div>
                <div className="text-right tabular-nums">
                  <div className="text-sm font-bold text-[var(--text-primary)]">
                    {formatKHR(splitSummary.commissionKHR)}
                  </div>
                  <div className="text-[10px] text-[var(--text-muted)]">
                    {splitSummary.commPct}% · {formatUSD(splitSummary.commissionKHR, rate)}
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between rounded-xl border border-amber-200 dark:border-amber-800/60 bg-amber-50/70 dark:bg-amber-950/30 px-3 py-2.5">
                <div className="flex items-center gap-2">
                  <span className="h-2.5 w-2.5 rounded-full bg-amber-500" />
                  <span className="km-label text-xs font-bold text-amber-900 dark:text-amber-200">
                    {bi('Suggested Lay-off', 'គួរផ្ទេរចេញទៅមេធំ', lang)}
                  </span>
                </div>
                <div className="text-right tabular-nums">
                  <div className="text-sm font-extrabold text-amber-800 dark:text-amber-300">
                    {formatKHR(splitSummary.layoffKHR)}
                  </div>
                  <div className="text-[10px] text-amber-700/80 dark:text-amber-400">
                    {splitSummary.overCount} {bi('over-cap numbers', 'លេខលើសដែន', lang)}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {splitSummary.overCount > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <div className="inline-flex rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-inset)] p-0.5 font-semibold">
                  {(['POS', 'TELEGRAM'] as const).map((fmt) => (
                    <button
                      key={fmt}
                      type="button"
                      onClick={() => setCopyFormat(fmt)}
                      className={`h-6 rounded-md px-2 text-[10.5px] transition-colors ${
                        copyFormat === fmt
                          ? 'bg-[var(--bg-surface)] text-[#2563EB] shadow-xs'
                          : 'text-[var(--text-secondary)]'
                      }`}
                    >
                      {fmt === 'POS' ? 'POS (88-20000A)' : 'Telegram'}
                    </button>
                  ))}
                </div>
                {splitSummary.dispatchedCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setDispatchedKeys(new Set())}
                    className="km-label inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--text-muted)] hover:text-[#2563EB]"
                  >
                    <RotateCcw className="h-3 w-3" />
                    <span>{bi(`Reset (${splitSummary.dispatchedCount})`, `កំណត់ឡើងវិញ (${splitSummary.dispatchedCount})`, lang)}</span>
                  </button>
                )}
              </div>

              <button
                type="button"
                disabled={splitSummary.pendingOverCount === 0}
                onClick={handleCopyAllOverCap}
                className="apple-btn-primary km-label h-10 w-full inline-flex items-center justify-center gap-2 rounded-xl text-xs font-semibold disabled:opacity-50"
              >
                {copiedKey === 'ALL_OVER' ? (
                  <>
                    <Check className="h-4 w-4" aria-hidden="true" />
                    <span>{bi('Copied Remaining Lay-offs!', 'បានចម្លងលេខត្រូវផ្ទេររួច!', lang)}</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-4 w-4" aria-hidden="true" />
                    <span>
                      {bi(
                        `Copy Remaining (${splitSummary.pendingOverCount}) · ${formatCompactKHR(splitSummary.pendingLayoffKHR)}`,
                        `ចម្លងនៅសល់ (${splitSummary.pendingOverCount}) · ${formatCompactKHR(splitSummary.pendingLayoffKHR)}`,
                        lang
                      )}
                    </span>
                  </>
                )}
              </button>
            </div>
          )}
        </section>
      </div>

      {/* 3. Actionable Number Exposure & Lay-off Table */}
      <section className="ledger-card rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[var(--border-hairline)] pb-3">
          <div className="flex flex-wrap items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-amber-500" aria-hidden="true" />
            <h3 className="km-label text-sm font-bold text-[var(--text-primary)]">
              {bi('Hot & Over-Limit Numbers', 'តារាងលេខហានិភ័យ និងផ្ទេរចេញ', lang)}
            </h3>
            {channelFilter !== 'ALL' && (
              <button
                type="button"
                onClick={() => setChannelFilter('ALL')}
                className="km-label rounded-full bg-blue-50 dark:bg-blue-950/40 px-2.5 py-0.5 text-[11px] font-bold text-[#2563EB] dark:text-blue-300"
              >
                {channelFilter} ×
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg border border-[var(--border-hairline)] bg-[var(--surface-inset)] p-0.5 text-[11px] font-semibold">
              {(
                [
                  { id: 'ALL', label: bi('All', 'ទាំងអស់', lang) },
                  { id: 'OVER', label: `${bi('Over', 'លើស', lang)} (${splitSummary.overCount})` },
                  { id: 'WARNING', label: `${bi('Near', 'ជិតពេញ', lang)} (${splitSummary.warningCount})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id)}
                  className={`km-label h-7 rounded-md px-2.5 transition-colors ${
                    statusFilter === tab.id
                      ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                      : 'text-[var(--text-secondary)]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
              <input
                type="text"
                value={searchNum}
                onChange={(e) => setSearchNum(e.target.value)}
                placeholder={bi('Search #...', 'ស្វែងរកលេខ...', lang)}
                className="h-8 w-36 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] pl-8 pr-2.5 text-xs focus:border-[#2563EB] focus:outline-none"
              />
            </div>
          </div>
        </div>

        {filteredRows.length === 0 ? (
          <div className="km-label py-8 text-center text-xs text-[var(--text-muted)]">
            {bi('No numbers match this filter.', 'គ្មានលេខត្រូវនឹងការច្រោះនេះទេ។', lang)}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[13px]">
              <thead>
                <tr className="km-label border-b border-[var(--border-hairline)] text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  <th className="py-2 pr-3 whitespace-nowrap">{bi('Number · Post', 'លេខ · ប៉ុស្តិ៍', lang)}</th>
                  <th className="py-2 pr-3 text-right whitespace-nowrap">{bi('Bet Volume', 'ទំហំលក់', lang)}</th>
                  <th className="py-2 pr-3 text-right whitespace-nowrap">{bi('Max Payout', 'ហានិភ័យសង', lang)}</th>
                  <th className="py-2 pr-3 text-right whitespace-nowrap">{bi('Lay-off', 'ផ្ទេរចេញ', lang)}</th>
                  <th className="py-2 text-right whitespace-nowrap">{bi('Dispatch / Copy', 'ផ្ទេរ / ចម្លង', lang)}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)]">
                {filteredRows.map((entry) => {
                  const transferKHR = computeTransferKHR(entry);
                  const pct = Math.round((entry.projectedSettlementKHR / capKHR) * 100);
                  const channelTag = entry.allocationMode === 'LO' ? 'Lo' : formatPostBadge(entry.post);
                  const shorthand = `${entry.number}-${transferKHR > 0 ? transferKHR : entry.totalUnitVolumeKHR}${entry.allocationMode === 'LO' ? 'lo' : entry.post}`;
                  const isDispatched = dispatchedKeys.has(entry.key);
                  return (
                    <tr
                      key={entry.key}
                      className={`hover:bg-[var(--bg-subtle)]/60 ${isDispatched ? 'opacity-60' : ''}`}
                    >
                      <td className="py-2.5 pr-3 whitespace-nowrap tabular-nums">
                        <span className={`text-sm font-extrabold text-[var(--text-primary)] ${isDispatched ? 'line-through' : ''}`}>
                          {entry.number}
                        </span>
                        <span className="ml-2 rounded-md bg-[var(--bg-subtle)] border border-[var(--border-hairline)] px-1.5 py-0.5 text-[11px] font-bold text-[var(--text-secondary)]">
                          {channelTag}
                        </span>
                        <span className="ml-1.5 text-[10.5px] text-[var(--text-muted)]">
                          ({entry.orderCount})
                        </span>
                      </td>
                      <td className="py-2.5 pr-3 text-right whitespace-nowrap tabular-nums text-[var(--text-secondary)]">
                        {formatKHR(entry.totalUnitVolumeKHR)}
                      </td>
                      <td className="py-2.5 pr-3 text-right whitespace-nowrap tabular-nums">
                        <span
                          className={`font-bold ${
                            pct > 100
                              ? 'text-rose-600 dark:text-rose-400'
                              : pct >= 70
                                ? 'text-amber-600 dark:text-amber-400'
                                : 'text-[var(--text-primary)]'
                          }`}
                        >
                          {formatKHR(entry.projectedSettlementKHR)}
                        </span>
                        <span className="ml-1.5 text-[11px] text-[var(--text-muted)]">({pct}%)</span>
                      </td>
                      <td className="py-2.5 pr-3 text-right whitespace-nowrap tabular-nums font-bold text-amber-700 dark:text-amber-300">
                        {transferKHR > 0 ? formatKHR(transferKHR) : '—'}
                      </td>
                      <td className="py-2.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {transferKHR > 0 && (
                            <button
                              type="button"
                              onClick={() => toggleDispatched(entry.key)}
                              aria-pressed={isDispatched}
                              className={`apple-btn-press km-label inline-flex h-8 items-center gap-1 rounded-lg border px-2 text-[11px] font-semibold transition-colors ${
                                isDispatched
                                  ? 'border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300'
                                  : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-emerald-400'
                              }`}
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>{isDispatched ? bi('Sent', 'ផ្ទេររួច', lang) : bi('Mark', 'គូសធីក', lang)}</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void copyText(entry.key, shorthand)}
                            title={bi(`Copy ${shorthand}`, `ចម្លង ${shorthand}`, lang)}
                            className="apple-btn-press inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-[11px] font-semibold text-[var(--text-secondary)] hover:border-[#2563EB] hover:text-[#2563EB]"
                          >
                            {copiedKey === entry.key ? (
                              <Check className="h-3.5 w-3.5 text-emerald-600" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                            <span className="tabular-nums">{shorthand}</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
