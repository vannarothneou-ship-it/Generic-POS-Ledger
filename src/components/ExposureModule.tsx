import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  Search,
  Shield,
  SlidersHorizontal,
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
    return {
      grossKHR,
      commissionKHR,
      layoffKHR: clampedLayoff,
      houseKeepKHR,
      housePct: Math.round((houseKeepKHR / denom) * 100),
      commPct: Math.round((commissionKHR / denom) * 100),
      layoffPct: Math.round((clampedLayoff / denom) * 100),
      peakLiabilityKHR,
      peakUtilPct,
      overCount: allExposures.filter((e) => e.projectedSettlementKHR > capKHR).length,
      warningCount: allExposures.filter(
        (e) => e.projectedSettlementKHR <= capKHR && e.projectedSettlementKHR >= capKHR * 0.7
      ).length,
    };
  }, [activeOrders, allExposures, capKHR]);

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

  const handleCopyAllOverCap = () => {
    const lines = allExposures
      .map((e) => {
        const amt = computeTransferKHR(e);
        if (amt <= 0) return null;
        return `${e.number}-${amt}${e.allocationMode === 'LO' ? 'lo' : e.post}`;
      })
      .filter((x): x is string => Boolean(x));
    if (lines.length === 0) return;
    void copyText('ALL_OVER', lines.join('\n'));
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
    a.download = `risk-allocation-${selectedSession.toLowerCase()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const applyCustomCap = () => {
    const parsed = Number(capDraft.replace(/,/g, '').trim());
    if (Number.isFinite(parsed) && parsed >= 10_000) {
      onUpdateThreshold(Math.round(parsed));
    }
  };

  // Circular capacity ring geometry (r = 34, circ = 213.6)
  const ringR = 34;
  const ringCirc = 2 * Math.PI * ringR;
  const ringOffset = ringCirc * (1 - Math.min(100, splitSummary.peakUtilPct) / 100);
  const ringColor =
    splitSummary.peakUtilPct > 100 ? '#EF4444' : splitSummary.peakUtilPct >= 70 ? '#F59E0B' : '#10B981';

  return (
    <div className="space-y-4">
      {/* 1. Editorial Coral-Blush-Lavender Hero Insight Banner + Cap Control */}
      <section className="editorial-hero-gradient rounded-[24px] border border-[var(--border-hairline)] p-5 sm:p-6 shadow-[var(--card-shadow)] space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            {/* Circular Capacity Progress Ring */}
            <div className="relative flex h-[80px] w-[80px] shrink-0 items-center justify-center rounded-2xl bg-white/85 dark:bg-[#15171B]/90 shadow-xs">
              <svg width="78" height="78" viewBox="0 0 84 84" className="-rotate-90" aria-hidden="true">
                <circle
                  cx="42"
                  cy="42"
                  r={ringR}
                  fill="none"
                  stroke="currentColor"
                  className="text-black/10 dark:text-white/10"
                  strokeWidth="7"
                />
                <circle
                  cx="42"
                  cy="42"
                  r={ringR}
                  fill="none"
                  stroke={ringColor}
                  strokeWidth="7"
                  strokeLinecap="round"
                  strokeDasharray={ringCirc}
                  strokeDashoffset={ringOffset}
                  style={{ transition: 'stroke-dashoffset 320ms cubic-bezier(0.22, 1, 0.36, 1)' }}
                />
              </svg>
              <span className="absolute lottery-digits text-sm font-bold text-[#111214] dark:text-[#F5F4F0]">
                {splitSummary.peakUtilPct}%
              </span>
            </div>

            <div>
              <div className="flex flex-wrap items-center gap-2">
                <Shield className="h-4 w-4 text-[#111214] dark:text-[#F5F4F0]" aria-hidden="true" />
                <h2 className="apple-display km-label text-lg font-bold text-[#111214] dark:text-[#F5F4F0]">
                  {bi('Risk & Allocation Monitor', 'តាមដានការបែងចែក និងដែនកំណត់', lang)}
                </h2>
              </div>
              <p className="km-label mt-0.5 text-xs text-[#111214]/75 dark:text-[#F5F4F0]/80">
                {bi(
                  `Peak single-number liability ${formatKHR(splitSummary.peakLiabilityKHR)} against ${formatKHR(capKHR)} cap.`,
                  `ហានិភ័យខ្ពស់បំផុត ១ លេខ ${formatKHR(splitSummary.peakLiabilityKHR)} ធៀបនឹងដែនកំណត់ ${formatKHR(capKHR)}។`,
                  lang
                )}
              </p>
              {splitSummary.overCount > 0 && (
                <div className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-[#A31C18] px-3 py-0.5 text-[11px] font-semibold text-white">
                  <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                  <span className="km-label lottery-digits">
                    {bi(
                      `Needs Attention · ${splitSummary.overCount} numbers over cap`,
                      `ត្រូវយកចិត្តទុកដាក់ · ${splitSummary.overCount} លេខលើសដែនកំណត់`,
                      lang
                    )}
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* Cap Selector + Export */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-1 rounded-2xl border border-black/10 bg-white/90 dark:bg-[#15171B]/90 p-1 shadow-xs">
              <SlidersHorizontal className="ml-1.5 h-3.5 w-3.5 text-[var(--text-muted)]" aria-hidden="true" />
              {CAP_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => {
                    onUpdateThreshold(preset);
                    setCapDraft(String(preset));
                  }}
                  className={`lottery-digits h-8 rounded-xl px-2.5 text-[11px] font-medium transition-colors ${
                    capKHR === preset
                      ? 'bg-[#111214] text-white dark:bg-[#F5F4F0] dark:text-[#111214]'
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
                className="editorial-focus-input lottery-digits h-8 w-24 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2 text-right text-xs font-medium text-[var(--text-primary)]"
              />
            </div>

            <button
              type="button"
              onClick={handleExportCsv}
              title={bi('Export CSV', 'នាំចេញ CSV', lang)}
              aria-label={bi('Export CSV', 'នាំចេញ CSV', lang)}
              className="apple-btn-press inline-flex h-10 w-10 items-center justify-center rounded-2xl border border-black/10 bg-white/90 dark:bg-[#15171B]/90 text-[var(--text-primary)] hover:bg-white shadow-xs"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      </section>

      {/* 2. Middle Bento Row: Post Risk Comparison Bars + Inline Allocation Sankey */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Left (7 cols): Paired Exposure vs. Cap Bars (GPU scaleX) */}
        <section className="lg:col-span-7 ledger-card rounded-[22px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 shadow-[var(--card-shadow)] space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="km-label text-sm font-bold text-[var(--text-primary)]">
              {bi('Channel Exposure vs. Cap', 'ហានិភ័យតាមប៉ុស្តិ៍ធៀបនឹងដែនកំណត់', lang)}
            </h3>
            <span className="lottery-digits km-label text-[11px] text-[var(--text-muted)]">
              {bi('Cap', 'ដែនកំណត់', lang)}: {formatKHR(capKHR)}
            </span>
          </div>

          <div className="space-y-2.5">
            {channelRows.map((ch) => {
              const barColor =
                ch.utilPct > 100
                  ? 'bg-[#EF4444]'
                  : ch.utilPct >= 70
                    ? 'bg-[#F59E0B]'
                    : 'bg-[#10B981]';
              const isSelected = channelFilter === ch.key;
              const scaleRatio = Math.max(0.02, Math.min(1, ch.utilPct / 100));
              return (
                <button
                  key={ch.key}
                  type="button"
                  onClick={() => setChannelFilter((cur) => (cur === ch.key ? 'ALL' : ch.key))}
                  className={`w-full text-left rounded-2xl border p-3 transition-colors ${
                    isSelected
                      ? 'border-[#111214] dark:border-[#F5F4F0] bg-[var(--bg-subtle)]'
                      : 'border-[var(--border-hairline)] bg-[var(--bg-subtle)]/60 hover:bg-[var(--bg-subtle)]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2">
                      <span className="lottery-digits inline-flex h-7 min-w-[34px] items-center justify-center rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)] px-1.5 font-semibold text-[var(--text-primary)]">
                        {ch.label}
                      </span>
                      {ch.peakEntry ? (
                        <span className="km-label lottery-digits text-xs text-[var(--text-secondary)]">
                          {bi('Top', 'ខ្ពស់បំផុត', lang)}:{' '}
                          <strong className="text-[var(--text-primary)]">{ch.peakEntry.number}</strong>{' '}
                          ({formatCompactKHR(ch.peakLiabilityKHR)})
                        </span>
                      ) : (
                        <span className="km-label text-xs text-[var(--text-muted)]">
                          {bi('No bets', 'គ្មានលេខ', lang)}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2 lottery-digits">
                      {ch.overCount > 0 && (
                        <span className="rounded-full bg-[#FEF2F2] dark:bg-rose-950/50 px-2 py-0.5 text-[10px] font-semibold text-[#EF4444]">
                          {ch.overCount} {bi('over', 'លើស', lang)}
                        </span>
                      )}
                      <span
                        className={`text-xs font-semibold ${
                          ch.utilPct > 100
                            ? 'text-[#EF4444]'
                            : ch.utilPct >= 70
                              ? 'text-[#F59E0B]'
                              : 'text-[#10B981]'
                        }`}
                      >
                        {ch.utilPct}%
                      </span>
                    </div>
                  </div>
                  <div className="relative mt-2 h-2.5 w-full overflow-hidden rounded-full bg-black/6 dark:bg-white/10">
                    <div
                      className={`motion-bar-scale h-full w-full rounded-full ${barColor}`}
                      style={{ transform: `scaleX(${ch.peakLiabilityKHR > 0 ? scaleRatio : 0})` }}
                    />
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* Right (5 cols): Editorial Allocation Sankey & Approval Tray */}
        <section className="lg:col-span-5 ledger-card rounded-[22px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 shadow-[var(--card-shadow)] flex flex-col justify-between gap-4">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="km-label text-sm font-bold text-[var(--text-primary)]">
                {bi('Volume Allocation Flow', 'លំហូរបែងចែកទំហំលក់', lang)}
              </h3>
              <span className="lottery-digits text-xs font-semibold text-[var(--text-secondary)]">
                {formatKHR(splitSummary.grossKHR)}
              </span>
            </div>

            {/* Compact SVG Allocation Sankey */}
            <svg viewBox="0 0 320 116" className="w-full h-28" role="img" aria-label="Allocation Sankey Flow">
              {/* Source Gross Block */}
              <rect x="4" y="14" width="12" height="88" rx="6" fill="#111214" className="dark:fill-[#F5F4F0]" />
              {/* House Keep Ribbon (#10B981) */}
              <path
                d={`M 16 32 C 120 32, 180 24, 304 24`}
                fill="none"
                stroke="#10B981"
                strokeOpacity="0.65"
                strokeWidth={Math.max(4, (splitSummary.housePct / 100) * 44)}
              />
              {/* Commission Ribbon (#7C3AED) */}
              <path
                d={`M 16 66 C 120 66, 180 64, 304 64`}
                fill="none"
                stroke="#7C3AED"
                strokeOpacity="0.65"
                strokeWidth={Math.max(3, (splitSummary.commPct / 100) * 44)}
              />
              {/* Layoff Ribbon (#F59E0B / #EF4444) */}
              <path
                d={`M 16 90 C 120 90, 180 96, 304 96`}
                fill="none"
                stroke={splitSummary.overCount > 0 ? '#EF4444' : '#F59E0B'}
                strokeOpacity="0.7"
                strokeWidth={Math.max(3, (splitSummary.layoffPct / 100) * 44)}
              />
              <rect x="304" y="10" width="10" height="28" rx="5" fill="#10B981" />
              <rect x="304" y="50" width="10" height="28" rx="5" fill="#7C3AED" />
              <rect x="304" y="84" width="10" height="24" rx="5" fill={splitSummary.overCount > 0 ? '#EF4444' : '#F59E0B'} />
            </svg>

            {/* 3 Clear Breakdown Tiles */}
            <div className="space-y-2">
              <div className="flex items-center justify-between rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3.5 py-2.5">
                <div className="flex items-center gap-2">
                  <span className="h-2.5 w-2.5 rounded-full bg-[#10B981]" />
                  <span className="km-label text-xs font-semibold text-[var(--text-primary)]">
                    {bi('House Net Keep', 'ចំណែករក្សាទុកផ្ទះ', lang)}
                  </span>
                </div>
                <div className="text-right lottery-digits">
                  <div className="text-sm font-semibold text-[var(--text-primary)]">
                    {formatKHR(splitSummary.houseKeepKHR)}
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)]">
                    {splitSummary.housePct}% · {formatUSD(splitSummary.houseKeepKHR, rate)}
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3.5 py-2.5">
                <div className="flex items-center gap-2">
                  <span className="h-2.5 w-2.5 rounded-full bg-[#7C3AED]" />
                  <span className="km-label text-xs font-semibold text-[var(--text-primary)]">
                    {bi('Agent Commission', 'កាត់ទឹកភ្នាក់ងារ', lang)}
                  </span>
                </div>
                <div className="text-right lottery-digits">
                  <div className="text-sm font-semibold text-[var(--text-primary)]">
                    {formatKHR(splitSummary.commissionKHR)}
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)]">
                    {splitSummary.commPct}% · {formatUSD(splitSummary.commissionKHR, rate)}
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between rounded-2xl border border-[#FDE68A] dark:border-amber-800/60 bg-[#FFFBEB] dark:bg-amber-950/30 px-3.5 py-2.5">
                <div className="flex items-center gap-2">
                  <span className="h-2.5 w-2.5 rounded-full bg-[#F59E0B]" />
                  <span className="km-label text-xs font-semibold text-[#92400E] dark:text-amber-200">
                    {bi('Suggested Lay-off', 'គួរផ្ទេរចេញទៅមេធំ', lang)}
                  </span>
                </div>
                <div className="text-right lottery-digits">
                  <div className="text-sm font-semibold text-[#92400E] dark:text-amber-300">
                    {formatKHR(splitSummary.layoffKHR)}
                  </div>
                  <div className="text-[11px] text-[#B45309]/80 dark:text-amber-400">
                    {splitSummary.overCount} {bi('over-cap numbers', 'លេខលើសដែន', lang)}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {splitSummary.overCount > 0 && (
            <button
              type="button"
              onClick={handleCopyAllOverCap}
              className="apple-btn-primary km-label min-h-[44px] w-full inline-flex items-center justify-center gap-2 rounded-2xl text-xs font-semibold"
            >
              {copiedKey === 'ALL_OVER' ? (
                <>
                  <Check className="h-4 w-4" aria-hidden="true" />
                  <span>{bi('Copied All Over-Cap Lay-offs!', 'បានចម្លងលេខលើសទាំងអស់!', lang)}</span>
                </>
              ) : (
                <>
                  <Copy className="h-4 w-4" aria-hidden="true" />
                  <span>
                    {bi(
                      `Copy All Over-Cap (${splitSummary.overCount})`,
                      `ចម្លងលេខលើសទាំងអស់ (${splitSummary.overCount})`,
                      lang
                    )}
                  </span>
                </>
              )}
            </button>
          )}
        </section>
      </div>

      {/* 3. Actionable Number Exposure & Lay-off Approval Tray */}
      <section className="ledger-card rounded-[22px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 shadow-[var(--card-shadow)] space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[var(--border-hairline)] pb-3">
          <div className="flex flex-wrap items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-[#A31C18] dark:text-amber-400" aria-hidden="true" />
            <h3 className="km-label text-sm font-bold text-[var(--text-primary)]">
              {bi('Hot & Over-Limit Approval Tray', 'តារាងលេខហានិភ័យ និងផ្ទេរចេញ', lang)}
            </h3>
            {channelFilter !== 'ALL' && (
              <button
                type="button"
                onClick={() => setChannelFilter('ALL')}
                className="km-label rounded-full bg-[#111214] text-white dark:bg-[#F5F4F0] dark:text-[#111214] px-2.5 py-0.5 text-[11px] font-semibold"
              >
                {channelFilter} ×
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-0.5 text-[11px] font-semibold">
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
                  className={`km-label h-8 rounded-lg px-2.5 transition-colors ${
                    statusFilter === tab.id
                      ? 'bg-[#111214] text-white dark:bg-[#F5F4F0] dark:text-[#111214] shadow-xs'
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
                className="editorial-focus-input h-9 w-36 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] pl-8 pr-2.5 text-xs"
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
                  <th className="py-2.5 pr-3 whitespace-nowrap">{bi('Number · Post', 'លេខ · ប៉ុស្តិ៍', lang)}</th>
                  <th className="py-2.5 pr-3 text-right whitespace-nowrap">{bi('Bet Volume', 'ទំហំលក់', lang)}</th>
                  <th className="py-2.5 pr-3 text-right whitespace-nowrap">{bi('Max Payout', 'ហានិភ័យសង', lang)}</th>
                  <th className="py-2.5 pr-3 text-right whitespace-nowrap">{bi('Lay-off', 'ផ្ទេរចេញ', lang)}</th>
                  <th className="py-2.5 text-right whitespace-nowrap">{bi('Copy', 'ចម្លង', lang)}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)]">
                {filteredRows.map((entry) => {
                  const transferKHR = computeTransferKHR(entry);
                  const pct = Math.round((entry.projectedSettlementKHR / capKHR) * 100);
                  const channelTag = entry.allocationMode === 'LO' ? 'Lo' : formatPostBadge(entry.post);
                  const shorthand = `${entry.number}-${transferKHR > 0 ? transferKHR : entry.totalUnitVolumeKHR}${entry.allocationMode === 'LO' ? 'lo' : entry.post}`;
                  return (
                    <tr key={entry.key} className="hover:bg-[var(--bg-subtle)]/70">
                      <td className="py-2.5 pr-3 whitespace-nowrap lottery-digits">
                        <span className="text-sm font-semibold text-[var(--text-primary)]">
                          {entry.number}
                        </span>
                        <span className="ml-2 rounded-lg bg-[var(--bg-subtle)] border border-[var(--border-hairline)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]">
                          {channelTag}
                        </span>
                      </td>
                      <td className="py-2.5 pr-3 text-right whitespace-nowrap lottery-digits text-[var(--text-secondary)]">
                        {formatKHR(entry.totalUnitVolumeKHR)}
                      </td>
                      <td className="py-2.5 pr-3 text-right whitespace-nowrap lottery-digits">
                        <span
                          className={`font-semibold ${
                            pct > 100
                              ? 'text-[#EF4444]'
                              : pct >= 70
                                ? 'text-[#F59E0B]'
                                : 'text-[var(--text-primary)]'
                          }`}
                        >
                          {formatKHR(entry.projectedSettlementKHR)}
                        </span>
                        <span className="ml-1.5 text-[11px] text-[var(--text-muted)]">({pct}%)</span>
                      </td>
                      <td className="py-2.5 pr-3 text-right whitespace-nowrap lottery-digits font-semibold text-[#B45309] dark:text-amber-300">
                        {transferKHR > 0 ? formatKHR(transferKHR) : '—'}
                      </td>
                      <td className="py-2.5 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => void copyText(entry.key, shorthand)}
                          title={bi(`Copy ${shorthand}`, `ចម្លង ${shorthand}`, lang)}
                          className="apple-btn-press inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 text-[11px] font-medium text-[var(--text-primary)] hover:border-[#111214] dark:hover:border-[#F5F4F0]"
                        >
                          {copiedKey === entry.key ? (
                            <Check className="h-3.5 w-3.5 text-[#10B981]" />
                          ) : (
                            <Copy className="h-3.5 w-3.5" />
                          )}
                          <span className="lottery-digits">{shorthand}</span>
                        </button>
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
