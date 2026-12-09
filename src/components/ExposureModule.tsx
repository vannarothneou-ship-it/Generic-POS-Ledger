import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  ArrowUpRight,
  Check,
  CheckCircle2,
  Copy,
  Download,
  Info,
  PauseCircle,
  PlayCircle,
  Search,
  Shield,
  SlidersHorizontal,
  Wallet,
  X,
} from 'lucide-react';
import {
  AppSettings,
  BatchOrder,
  getSessionPosts,
  isPostAllowedInSession,
  POST_LABELS,
  PostId,
  SessionId,
  SkuTier,
} from '../types/pos';
import {
  bi,
  formatCompactKHR,
  formatKHR,
  formatPostBadge,
  formatSkuTierLabel,
  formatUSD,
} from '../utils/formatters';
import { computeSessionExposure, getPostExposureTotals } from '../utils/riskEngine';

interface ExposureModuleProps {
  selectedSession?: SessionId;
  sessionOrders: BatchOrder[];
  settings: AppSettings;
  onUpdateThreshold: (thresholdKHR: number) => void;
}

type StatusFilter = 'ALL' | 'WARNING' | 'OVER';
type ChannelKey = PostId | 'LO';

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
  const [tierFilter, setTierFilter] = useState<SkuTier | 'ALL'>('ALL');
  const [searchNum, setSearchNum] = useState<string>('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Per-channel inline custom caps & temporary pause states (persisted across tab switches)
  const [channelCaps, setChannelCaps] = useState<Partial<Record<ChannelKey, number>>>(() => {
    try {
      const raw = window.localStorage.getItem('pos_exposure_channel_caps_v1');
      return raw ? (JSON.parse(raw) as Partial<Record<ChannelKey, number>>) : {};
    } catch {
      return {};
    }
  });
  const [pausedChannels, setPausedChannels] = useState<Record<string, boolean>>(() => {
    try {
      const raw = window.localStorage.getItem('pos_exposure_paused_channels_v1');
      return raw ? (JSON.parse(raw) as Record<string, boolean>) : {};
    } catch {
      return {};
    }
  });

  useEffect(() => {
    try {
      window.localStorage.setItem('pos_exposure_channel_caps_v1', JSON.stringify(channelCaps));
    } catch {
      // ignore storage errors
    }
  }, [channelCaps]);

  useEffect(() => {
    try {
      window.localStorage.setItem('pos_exposure_paused_channels_v1', JSON.stringify(pausedChannels));
    } catch {
      // ignore storage errors
    }
  }, [pausedChannels]);
  const [editingChannel, setEditingChannel] = useState<ChannelKey | null>(null);
  const [capDraftInput, setCapDraftInput] = useState<string>('');
  const [globalCapOpen, setGlobalCapOpen] = useState<boolean>(false);
  const [globalCapDraft, setGlobalCapDraft] = useState<string>(
    String(settings.riskAlertThresholdKHR)
  );
  const [infoTooltip, setInfoTooltip] = useState<string | null>(null);

  const popoverRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setGlobalCapDraft(String(settings.riskAlertThresholdKHR));
  }, [settings.riskAlertThresholdKHR]);

  useEffect(() => {
    if (
      channelFilter !== 'ALL' &&
      channelFilter !== 'LO' &&
      !isPostAllowedInSession(channelFilter, selectedSession)
    ) {
      setChannelFilter('ALL');
    }
  }, [channelFilter, selectedSession]);

  useEffect(() => {
    if (!editingChannel && !globalCapOpen) return;
    const handleOutside = (ev: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(ev.target as Node)) {
        setEditingChannel(null);
        setGlobalCapOpen(false);
      }
    };
    const handleEsc = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        setEditingChannel(null);
        setGlobalCapOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [editingChannel, globalCapOpen]);

  const baseThreshold = Math.max(10_000, settings.riskAlertThresholdKHR);

  const allExposures = useMemo(
    () =>
      computeSessionExposure(
        sessionOrders,
        baseThreshold,
        selectedSession
      ),
    [sessionOrders, baseThreshold, selectedSession]
  );

  const postTotals = useMemo(() => getPostExposureTotals(allExposures), [allExposures]);

  const activeOrders = useMemo(
    () => sessionOrders.filter((o) => o.status === 'ACTIVE'),
    [sessionOrders]
  );

  // Build channel-level risk monitor rows, auto-sorted by highest utilization % first
  const channelRiskRows = useMemo(() => {
    const keys: ChannelKey[] = [...sessionPosts, 'LO'];
    return keys
      .map((key) => {
        const stat = postTotals[key];
        const capKHR = Math.max(10_000, channelCaps[key] ?? baseThreshold);
        const peakLiabilityKHR = stat?.maxLiabilityKHR ?? 0;
        const volumeKHR = stat?.volumeKHR ?? 0;
        const utilizationPct = Math.round((peakLiabilityKHR / capKHR) * 100);
        const excessLiabilityKHR = Math.max(0, peakLiabilityKHR - capKHR);
        const status: 'SAFE' | 'WARNING' | 'OVER' =
          utilizationPct > 90 ? 'OVER' : utilizationPct >= 70 ? 'WARNING' : 'SAFE';

        // Find top offending entry for 1-click layoff shorthand
        const topEntry = allExposures.find((e) =>
          key === 'LO' ? e.allocationMode === 'LO' : e.allocationMode !== 'LO' && e.post === key
        );

        return {
          key,
          labelEn: key === 'LO' ? 'Lo (All Slots)' : POST_LABELS[key].en,
          labelKm: key === 'LO' ? 'ឡូ (Lo)' : POST_LABELS[key].km,
          badge: key === 'LO' ? 'Lo' : formatPostBadge(key),
          peakLiabilityKHR,
          volumeKHR,
          capKHR,
          utilizationPct,
          excessLiabilityKHR,
          status,
          isPaused: Boolean(pausedChannels[key]),
          topEntry,
        };
      })
      .sort((a, b) => b.utilizationPct - a.utilizationPct || b.peakLiabilityKHR - a.peakLiabilityKHR);
  }, [sessionPosts, postTotals, channelCaps, baseThreshold, allExposures, pausedChannels]);

  const filteredChannelRows = useMemo(() => {
    return channelRiskRows.filter((row) => {
      if (statusFilter === 'OVER') return row.status === 'OVER';
      if (statusFilter === 'WARNING') return row.status === 'WARNING';
      return true;
    });
  }, [channelRiskRows, statusFilter]);

  // Financial & split calculations for KPI cards + Right Panel breakdown
  const financialSplit = useMemo(() => {
    let grossKHR = 0;
    let commissionKHR = 0;
    let netCollectedKHR = 0;
    let usdVolumeKHR = 0;
    let khrVolumeKHR = 0;

    for (const o of activeOrders) {
      grossKHR += o.grossTotalKHR;
      commissionKHR += o.discountAmountKHR;
      netCollectedKHR += o.netTotalKHR;
      for (const line of o.lines) {
        if (line.currency === 'USD') {
          usdVolumeKHR += line.lineGrossKHR;
        } else {
          khrVolumeKHR += line.lineGrossKHR;
        }
      }
    }

    // Estimated layoff stake across all over-cap exposures
    const layoffStakeKHR = allExposures.reduce((sum, entry) => {
      if (!entry.exceedsThreshold) return sum;
      const excessLiability = Math.max(0, entry.projectedSettlementKHR - baseThreshold);
      const factor =
        entry.totalUnitVolumeKHR > 0
          ? entry.projectedSettlementKHR / entry.totalUnitVolumeKHR
          : entry.skuTier === 'TIER_2'
          ? 80
          : 700;
      const stake = Math.min(entry.totalUnitVolumeKHR, Math.ceil(excessLiability / factor / 100) * 100);
      return sum + stake;
    }, 0);

    const reserveLayoffKHR = Math.min(netCollectedKHR, layoffStakeKHR);
    const houseNetKeepKHR = Math.max(0, netCollectedKHR - reserveLayoffKHR);

    const totalPool = Math.max(1, grossKHR);
    const housePct = Math.round((houseNetKeepKHR / totalPool) * 100);
    const commissionPct = Math.round((commissionKHR / totalPool) * 100);
    const reservePct = Math.max(0, 100 - housePct - commissionPct);

    const totalCurrencyVol = Math.max(1, usdVolumeKHR + khrVolumeKHR);
    const usdSharePct = Math.round((usdVolumeKHR / totalCurrencyVol) * 100);
    const khrSharePct = 100 - usdSharePct;

    const totalPeakExposureKHR = channelRiskRows.reduce((s, r) => s + r.peakLiabilityKHR, 0);
    const totalCapacityKHR = Math.max(1, channelRiskRows.reduce((s, r) => s + r.capKHR, 0));
    const capacityUsagePct = Math.round((totalPeakExposureKHR / totalCapacityKHR) * 100);
    const overLimitChannels = channelRiskRows.filter((r) => r.status === 'OVER').length;
    const warningChannels = channelRiskRows.filter((r) => r.status === 'WARNING').length;

    return {
      grossKHR,
      commissionKHR,
      netCollectedKHR,
      reserveLayoffKHR,
      houseNetKeepKHR,
      housePct,
      commissionPct,
      reservePct,
      usdVolumeKHR,
      khrVolumeKHR,
      usdSharePct,
      khrSharePct,
      totalPeakExposureKHR,
      totalCapacityKHR,
      capacityUsagePct,
      overLimitChannels,
      warningChannels,
    };
  }, [activeOrders, allExposures, baseThreshold, channelRiskRows]);

  const filteredExposures = useMemo(() => {
    const q = searchNum.trim();
    return allExposures.filter((e) => {
      if (channelFilter === 'LO') {
        if (e.allocationMode !== 'LO') return false;
      } else if (channelFilter !== 'ALL') {
        if (e.allocationMode === 'LO' || e.post !== channelFilter) return false;
      }
      if (tierFilter !== 'ALL' && e.skuTier !== tierFilter) return false;
      const util = (e.projectedSettlementKHR / baseThreshold) * 100;
      if (statusFilter === 'OVER' && util <= 90) return false;
      if (statusFilter === 'WARNING' && (util < 70 || util > 90)) return false;
      if (q && !e.number.includes(q)) return false;
      return true;
    });
  }, [allExposures, channelFilter, tierFilter, statusFilter, baseThreshold, searchNum]);

  // 00-99 2D concentration map
  const heatmap2D = useMemo(() => {
    const map = new Map<string, { payoutKHR: number; volumeKHR: number }>();
    for (const e of allExposures) {
      if (e.skuTier !== 'TIER_2') continue;
      if (channelFilter === 'LO' && e.allocationMode !== 'LO') continue;
      if (
        channelFilter !== 'ALL' &&
        channelFilter !== 'LO' &&
        (e.allocationMode === 'LO' || e.post !== channelFilter)
      ) {
        continue;
      }
      const prev = map.get(e.number) ?? { payoutKHR: 0, volumeKHR: 0 };
      const nextPayout =
        channelFilter === 'ALL'
          ? Math.max(prev.payoutKHR, e.projectedSettlementKHR)
          : prev.payoutKHR + e.projectedSettlementKHR;
      map.set(e.number, {
        payoutKHR: nextPayout,
        volumeKHR: prev.volumeKHR + e.totalUnitVolumeKHR,
      });
    }
    return map;
  }, [allExposures, channelFilter]);

  const highThresholdEntries = useMemo(
    () => allExposures.filter((e) => e.exceedsThreshold),
    [allExposures]
  );

  const buildLayoffShorthand = (
    entry: (typeof allExposures)[number],
    customCap = baseThreshold
  ): string | null => {
    if (entry.projectedSettlementKHR <= customCap) return null;
    const excessLiability = Math.max(0, entry.projectedSettlementKHR - customCap);
    const factor =
      entry.totalUnitVolumeKHR > 0
        ? entry.projectedSettlementKHR / entry.totalUnitVolumeKHR
        : entry.skuTier === 'TIER_2'
        ? 80
        : 700;
    const rawExcess = excessLiability / factor;
    const transferKHR = Math.min(
      entry.totalUnitVolumeKHR,
      Math.max(100, Math.ceil(rawExcess / 100) * 100)
    );
    const channel = entry.allocationMode === 'LO' ? 'lo' : entry.post;
    return `${entry.number}-${transferKHR}${channel}`;
  };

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
    window.setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 1800);
  };

  const handleCopyChannelLayoff = (row: (typeof channelRiskRows)[number]) => {
    const channelEntries = allExposures.filter((e) =>
      row.key === 'LO' ? e.allocationMode === 'LO' : e.allocationMode !== 'LO' && e.post === row.key
    );
    const lines = channelEntries
      .map((entry) => buildLayoffShorthand(entry, row.capKHR))
      .filter((s): s is string => Boolean(s));
    const fallbackLine = row.topEntry
      ? `${row.topEntry.number}-${Math.max(100, Math.round(row.topEntry.totalUnitVolumeKHR / 2 / 100) * 100)}${row.key === 'LO' ? 'lo' : row.key}`
      : `${row.badge} 0`;
    void copyText(`ROW_${row.key}`, lines.length > 0 ? lines.join('\n') : fallbackLine);
  };

  const handleExportSplitReport = () => {
    const headers = [
      'Channel',
      'Volume_KHR',
      'Peak_Liability_KHR',
      'Cap_KHR',
      'Utilization_Pct',
      'Status',
      'Paused',
    ];
    const rows = channelRiskRows.map((r) => [
      r.badge,
      r.volumeKHR,
      r.peakLiabilityKHR,
      r.capKHR,
      `${r.utilizationPct}%`,
      r.status,
      r.isPaused ? 'YES' : 'NO',
    ]);
    const summaryRows = [
      [],
      ['Metric', 'Amount_KHR', 'Share_Pct'],
      ['Gross_Volume', financialSplit.grossKHR, '100%'],
      ['House_Net_Keep', financialSplit.houseNetKeepKHR, `${financialSplit.housePct}%`],
      ['Agent_Commission', financialSplit.commissionKHR, `${financialSplit.commissionPct}%`],
      ['Reserve_Layoff', financialSplit.reserveLayoffKHR, `${financialSplit.reservePct}%`],
    ];
    const csv = [headers, ...rows, ...summaryRows].map((r) => r.join(',')).join('\n');
    const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `risk-split-summary-${selectedSession.toLowerCase()}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  // SVG Donut Geometry (r = 52, circumference ~ 326.73)
  const donutRadius = 52;
  const donutCirc = 2 * Math.PI * donutRadius;
  const houseDash = (financialSplit.housePct / 100) * donutCirc;
  const commDash = (financialSplit.commissionPct / 100) * donutCirc;
  const reserveDash = Math.max(0, donutCirc - houseDash - commDash);

  return (
    <div className="space-y-4">
      {/* 1. Top Control Bar: Breadcrumb + Status Filter Pills + Global Cap CTA */}
      <section className="ledger-card rounded-2xl border border-slate-200 dark:border-[var(--border-hairline)] bg-white dark:bg-[var(--bg-surface)] p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2">
              <h2 className="apple-display km-label text-base font-bold text-slate-900 dark:text-[var(--text-primary)]">
                {bi('Limits & Allocation Split', 'ដែនកំណត់ & បែងចែកហានិភ័យ', lang)}
              </h2>
              <div className="relative">
                <button
                  type="button"
                  onClick={() =>
                    setInfoTooltip((cur) => (cur === 'header' ? null : 'header'))
                  }
                  aria-label={bi('About risk limit monitor', 'ព័ត៌មានបន្ថែមអំពីដែនកំណត់', lang)}
                  className="inline-flex min-h-[28px] min-w-[28px] items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-[var(--text-muted)] dark:hover:bg-[var(--bg-subtle)]"
                >
                  <Info className="h-4 w-4" aria-hidden="true" />
                </button>
                {infoTooltip === 'header' && (
                  <div className="popover-in absolute left-0 z-30 mt-1.5 w-72 rounded-xl border border-slate-200 dark:border-[var(--border-hairline)] bg-white dark:bg-[var(--bg-surface)] p-3 text-xs text-slate-600 dark:text-[var(--text-secondary)] shadow-xl">
                    <span className="km-label">
                      {bi(
                        'Monitors real-time peak liability per post against your cap so you can lay off excess or adjust limits in one click.',
                        'តាមដានហានិភ័យអតិបរមាតាមប៉ុស្តិ៍ធៀបនឹងដែនកំណត់ ដើម្បីផ្ទេរចេញ ឬកែដែនបានភ្លាមៗ។',
                        lang
                      )}
                    </span>
                  </div>
                )}
              </div>
            </div>
            <p className="km-label text-xs text-slate-500 dark:text-[var(--text-muted)]">
              {bi(
                `Session ${selectedSession === 'PM_1630' ? '4:30 PM (XSMN)' : '6:30 PM (XSMB)'} · Cap ${formatKHR(baseThreshold)}`,
                `វគ្គម៉ោង ${selectedSession === 'PM_1630' ? '4:30 រសៀល (XSMN)' : '6:30 ល្ងាច (XSMB)'} · ដែនកំណត់ ${formatKHR(baseThreshold)}`,
                lang
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Status Filter Pills */}
            <div
              role="group"
              aria-label={bi('Filter risk rows by utilization status', 'ច្រោះតាមកម្រិតហានិភ័យ', lang)}
              className="inline-flex flex-wrap items-center gap-0.5 rounded-xl border border-slate-200 dark:border-[var(--border-hairline)] bg-slate-100 dark:bg-[var(--bg-subtle)] p-1"
            >
              {(
                [
                  { id: 'ALL', label: bi('All', 'ទាំងអស់', lang), count: channelRiskRows.length },
                  {
                    id: 'WARNING',
                    label: bi('Warning 70–90%', 'ជិតពេញ', lang),
                    count: financialSplit.warningChannels,
                  },
                  {
                    id: 'OVER',
                    label: bi('Over Limit >90%', 'លើសកំណត់', lang),
                    count: financialSplit.overLimitChannels,
                  },
                ] as const
              ).map((pill) => {
                const active = statusFilter === pill.id;
                return (
                  <button
                    key={pill.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setStatusFilter(pill.id)}
                    className={`apple-btn-press km-label min-h-[32px] rounded-lg px-3 text-xs font-semibold tabular-nums transition-colors ${
                      active
                        ? 'bg-[#0265DC] text-white shadow-xs dark:bg-[#d4b170] dark:text-[#0b0e14]'
                        : 'text-slate-600 dark:text-[var(--text-secondary)] hover:text-slate-900 dark:hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {pill.label}{' '}
                    <span>({pill.count})</span>
                  </button>
                );
              })}
            </div>

            {/* Primary CTA: + Set Risk Limit Popover */}
            <div className="relative" ref={globalCapOpen ? popoverRef : undefined}>
              <button
                type="button"
                onClick={() => {
                  setEditingChannel(null);
                  setGlobalCapOpen((v) => !v);
                }}
                className="apple-btn-press km-label inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[#0265DC] px-3.5 text-xs font-semibold text-white shadow-xs hover:bg-[#0052B4] dark:bg-[#d4b170] dark:text-[#0b0e14]"
              >
                <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{bi('+ Set Risk Limit', '+ កំណត់ដែនហានិភ័យ', lang)}</span>
              </button>

              {globalCapOpen && (
                <div className="popover-in absolute right-0 z-30 mt-2 w-72 rounded-2xl border border-slate-200 dark:border-[var(--border-hairline)] bg-white dark:bg-[var(--bg-surface)] p-4 shadow-2xl">
                  <div className="flex items-center justify-between">
                    <label
                      htmlFor="risk-threshold-input"
                      className="km-label text-xs font-bold text-slate-900 dark:text-[var(--text-primary)]"
                    >
                      {bi('Default Risk Cap (KHR)', 'ដែនកំណត់ហានិភ័យស្តង់ដារ (រៀល)', lang)}
                    </label>
                    <button
                      type="button"
                      onClick={() => setGlobalCapOpen(false)}
                      aria-label={bi('Close', 'បិទ', lang)}
                      className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                  <input
                    id="risk-threshold-input"
                    type="number"
                    step={50_000}
                    min={10_000}
                    value={globalCapDraft}
                    onChange={(e) => setGlobalCapDraft(e.target.value)}
                    className="mt-2.5 min-h-[38px] w-full rounded-xl border border-slate-200 dark:border-[var(--border-hairline)] bg-slate-50 dark:bg-[var(--bg-subtle)] px-3 font-mono text-sm font-semibold text-slate-900 dark:text-[var(--text-primary)] focus:border-[#0265DC] focus:outline-none"
                  />
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {[1_000_000, 2_500_000, 4_500_000, 6_000_000].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => {
                          setGlobalCapDraft(String(preset));
                          onUpdateThreshold(preset);
                        }}
                        className="rounded-lg border border-slate-200 dark:border-[var(--border-hairline)] bg-slate-50 dark:bg-[var(--bg-subtle)] px-2 py-1 font-mono text-[11px] font-semibold text-slate-700 dark:text-[var(--text-secondary)] hover:border-[#0265DC]"
                      >
                        {formatCompactKHR(preset)}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const v = Number(globalCapDraft);
                      if (Number.isFinite(v) && v >= 10_000) {
                        onUpdateThreshold(v);
                        setGlobalCapOpen(false);
                      }
                    }}
                    className="apple-btn-press km-label mt-3 min-h-[36px] w-full rounded-xl bg-[#0265DC] text-xs font-semibold text-white hover:bg-[#0052B4] dark:bg-[#d4b170] dark:text-[#0b0e14]"
                  >
                    {bi('Apply Cap', 'អនុវត្តដែនកំណត់', lang)}
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* 2. Top Summary Strip (4 Compact Bento KPI Cards) */}
      <div className="bento-stagger grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {/* KPI 1: Total Exposure */}
        <div className="ledger-card rounded-2xl border border-slate-200 dark:border-[var(--border-hairline)] bg-white dark:bg-[var(--bg-surface)] p-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="km-label text-xs font-semibold text-slate-500 dark:text-[var(--text-muted)]">
                {bi('Total Exposure', 'ហានិភ័យសរុប', lang)}
              </div>
              <div className="mt-1.5 font-mono text-xl font-bold text-slate-900 dark:text-[var(--text-primary)] tabular-nums">
                {formatKHR(financialSplit.totalPeakExposureKHR)}
              </div>
              <div className="mt-1 font-mono text-xs text-slate-500 dark:text-[var(--text-muted)] tabular-nums">
                {financialSplit.capacityUsagePct}%{' '}
                <span className="km-label">{bi('of total capacity', 'នៃដែនសរុប', lang)}</span>
              </div>
            </div>
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-[#0265DC] dark:bg-blue-950/50 dark:text-blue-300">
              <Shield className="h-4.5 w-4.5" aria-hidden="true" />
            </div>
          </div>
        </div>

        {/* KPI 2: Over Limit */}
        <div
          className={`ledger-card rounded-2xl border p-4 ${
            financialSplit.overLimitChannels > 0
              ? 'border-rose-200 bg-rose-50/40 dark:border-rose-800/60 dark:bg-rose-950/20'
              : 'border-emerald-200 bg-emerald-50/40 dark:border-emerald-800/60 dark:bg-emerald-950/20'
          }`}
        >
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="km-label text-xs font-semibold text-slate-600 dark:text-[var(--text-muted)]">
                {bi('Over Limit', 'លើសដែនកំណត់', lang)}
              </div>
              <div
                className={`mt-1.5 font-mono text-xl font-bold tabular-nums ${
                  financialSplit.overLimitChannels > 0
                    ? 'text-rose-700 dark:text-rose-300'
                    : 'text-emerald-700 dark:text-emerald-300'
                }`}
              >
                {financialSplit.overLimitChannels}{' '}
                <span className="km-label text-sm font-semibold">
                  {bi('channels', 'ប៉ុស្តិ៍', lang)}
                </span>
              </div>
              <div className="km-label mt-1 text-xs text-slate-600 dark:text-[var(--text-muted)] tabular-nums">
                {highThresholdEntries.length}{' '}
                {bi('hot numbers > cap', 'លេខលើសដែនកំណត់', lang)}
              </div>
            </div>
            <div
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                financialSplit.overLimitChannels > 0
                  ? 'bg-rose-100 text-rose-700 dark:bg-rose-900/60 dark:text-rose-300'
                  : 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/60 dark:text-emerald-300'
              }`}
            >
              <AlertTriangle className="h-4.5 w-4.5" aria-hidden="true" />
            </div>
          </div>
        </div>

        {/* KPI 3: Net Keep */}
        <div className="ledger-card rounded-2xl border border-slate-200 dark:border-[var(--border-hairline)] bg-white dark:bg-[var(--bg-surface)] p-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="km-label text-xs font-semibold text-slate-500 dark:text-[var(--text-muted)]">
                {bi('Net Keep', 'ចំណែកសុទ្ធ', lang)}
              </div>
              <div className="mt-1.5 font-mono text-xl font-bold text-emerald-700 dark:text-emerald-300 tabular-nums">
                {formatKHR(financialSplit.houseNetKeepKHR)}
              </div>
              <div className="mt-1 font-mono text-xs text-slate-500 dark:text-[var(--text-muted)] tabular-nums">
                {financialSplit.housePct}%{' '}
                <span className="km-label">{bi('retained by house', 'រក្សាទុកដោយហាង', lang)}</span>
              </div>
            </div>
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300">
              <Wallet className="h-4.5 w-4.5" aria-hidden="true" />
            </div>
          </div>
        </div>

        {/* KPI 4: Commission / Transferred */}
        <div className="ledger-card rounded-2xl border border-slate-200 dark:border-[var(--border-hairline)] bg-white dark:bg-[var(--bg-surface)] p-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="km-label text-xs font-semibold text-slate-500 dark:text-[var(--text-muted)]">
                {bi('Commission / Transfer', 'កម្រៃ / ផ្ទេរចេញ', lang)}
              </div>
              <div className="mt-1.5 font-mono text-xl font-bold text-slate-900 dark:text-[var(--text-primary)] tabular-nums">
                {formatKHR(financialSplit.commissionKHR + financialSplit.reserveLayoffKHR)}
              </div>
              <div className="mt-1 font-mono text-xs text-slate-500 dark:text-[var(--text-muted)] tabular-nums">
                {formatCompactKHR(financialSplit.commissionKHR)}{' '}
                <span className="km-label">{bi('comm', 'កម្រៃ', lang)}</span> ·{' '}
                {formatCompactKHR(financialSplit.reserveLayoffKHR)}{' '}
                <span className="km-label">{bi('layoff', 'ផ្ទេរ', lang)}</span>
              </div>
            </div>
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300">
              <ArrowRightLeft className="h-4.5 w-4.5" aria-hidden="true" />
            </div>
          </div>
        </div>
      </div>

      {/* 3. Main 12-Column Bento Workspace */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Left Panel (8 Cols): Risk Limit Monitor */}
        <section className="lg:col-span-8 ledger-card rounded-2xl border border-slate-200 dark:border-[var(--border-hairline)] bg-white dark:bg-[var(--bg-surface)] p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-[var(--border-hairline)] pb-3">
            <div>
              <h3 className="apple-display km-label text-sm font-bold text-slate-900 dark:text-[var(--text-primary)]">
                {bi('Risk Limit Monitor', 'ដែនកំណត់ហានិភ័យ', lang)}
              </h3>
              <p className="km-label text-xs text-slate-500 dark:text-[var(--text-muted)]">
                {bi(
                  'Auto-sorted by highest utilization % · Click a channel to filter heatmap & numbers below.',
                  'តម្រៀបដោយស្វ័យប្រវត្តិតាម % ខ្ពស់បំផុត · ចុចលើប៉ុស្តិ៍ដើម្បីច្រោះតារាងខាងក្រោម។',
                  lang
                )}
              </p>
            </div>

            {highThresholdEntries.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  const lines = highThresholdEntries
                    .map((e) => buildLayoffShorthand(e))
                    .filter((s): s is string => Boolean(s));
                  if (lines.length > 0) void copyText('ALL_HEDGE', lines.join('\n'));
                }}
                className="apple-btn-press km-label inline-flex min-h-[34px] items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 text-xs font-semibold text-rose-800 hover:bg-rose-100 dark:border-rose-800 dark:bg-rose-950/50 dark:text-rose-300"
              >
                {copiedKey === 'ALL_HEDGE' ? (
                  <>
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{bi('Copied Lay-off', 'បានចម្លងបញ្ជូនបន្ត', lang)}</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{bi('Copy Over-Cap Lay-off', 'ចម្លងលេខលើសបញ្ជូនបន្ត', lang)}</span>
                  </>
                )}
              </button>
            )}
          </div>

          {/* Scannable Risk Progress Rows */}
          <div className="mt-3.5 space-y-2.5">
            {filteredChannelRows.length === 0 ? (
              <div className="flex flex-col items-center justify-center rounded-2xl border border-emerald-200 bg-emerald-50/50 dark:border-emerald-800/60 dark:bg-emerald-950/20 px-6 py-10 text-center">
                <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-emerald-100 text-emerald-700 dark:bg-emerald-900/60 dark:text-emerald-300">
                  <CheckCircle2 className="h-6 w-6" aria-hidden="true" />
                </div>
                <div className="km-label mt-3 text-sm font-bold text-emerald-900 dark:text-emerald-200">
                  {bi('All limits are within safe range', 'គ្មានហានិភ័យលើសកំណត់ទេ', lang)}
                </div>
                <p className="km-label mt-1 text-xs text-emerald-700 dark:text-emerald-300/90">
                  {bi(
                    'No channels match this risk alert filter right now.',
                    'ប៉ុស្តិ៍ទាំងអស់ស្ថិតក្នុងដែនសុវត្ថិភាព។',
                    lang
                  )}
                </p>
              </div>
            ) : (
              filteredChannelRows.map((row) => {
                const barWidth = Math.min(100, row.utilizationPct);
                const barTone =
                  row.status === 'OVER'
                    ? 'bg-rose-500'
                    : row.status === 'WARNING'
                    ? 'bg-amber-500'
                    : 'bg-emerald-500';
                const dotTone =
                  row.status === 'OVER'
                    ? 'bg-rose-500'
                    : row.status === 'WARNING'
                    ? 'bg-amber-500'
                    : 'bg-emerald-500';
                const isSelected = channelFilter === row.key;
                const isEditing = editingChannel === row.key;

                return (
                  <div
                    key={row.key}
                    className={`relative rounded-xl border p-3 transition-colors ${
                      row.isPaused
                        ? 'border-slate-200 bg-slate-100/70 opacity-75 dark:border-[var(--border-hairline)] dark:bg-[var(--bg-subtle)]/50'
                        : isSelected
                        ? 'border-[#0265DC] bg-blue-50/40 dark:border-[#d4b170] dark:bg-[rgba(212,177,112,0.08)]'
                        : 'border-slate-200 dark:border-[var(--border-hairline)] bg-slate-50/50 dark:bg-[var(--bg-subtle)]/40 hover:border-slate-300 dark:hover:border-[var(--border-strong)]'
                    }`}
                  >
                    <div className="flex flex-wrap items-center gap-3">
                      {/* Left: Channel Badge + Status Dot */}
                      <button
                        type="button"
                        onClick={() => setChannelFilter(isSelected ? 'ALL' : row.key)}
                        className="flex min-w-[106px] items-center gap-2.5 text-left"
                      >
                        <span
                          className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl font-mono text-sm font-bold ${
                            isSelected
                              ? 'bg-[#0265DC] text-white dark:bg-[#d4b170] dark:text-[#0b0e14]'
                              : 'border border-slate-200 dark:border-[var(--border-hairline)] bg-white dark:bg-[var(--bg-surface)] text-slate-900 dark:text-[var(--text-primary)]'
                          }`}
                        >
                          {row.badge}
                        </span>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className={`h-2 w-2 shrink-0 rounded-full ${dotTone}`} aria-hidden="true" />
                            <span className="km-label truncate text-xs font-bold text-slate-900 dark:text-[var(--text-primary)]">
                              {lang === 'KM' ? row.labelKm : row.labelEn}
                            </span>
                          </div>
                          <div className="font-mono text-[11px] text-slate-500 dark:text-[var(--text-muted)] tabular-nums">
                            {bi('Vol:', 'លក់៖', lang)} {formatCompactKHR(row.volumeKHR)}
                          </div>
                        </div>
                      </button>

                      {/* Middle: Animated Progress Bar + % */}
                      <div className="min-w-[160px] flex-1">
                        <div className="mb-1 flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5">
                            <span
                              className={`font-mono text-xs font-bold tabular-nums ${
                                row.status === 'OVER'
                                  ? 'text-rose-700 dark:text-rose-300'
                                  : row.status === 'WARNING'
                                  ? 'text-amber-800 dark:text-amber-300'
                                  : 'text-emerald-700 dark:text-emerald-300'
                              }`}
                            >
                              {row.utilizationPct}%
                            </span>
                            {row.status === 'OVER' && (
                              <span className="km-label inline-flex items-center rounded-full border border-rose-200 bg-rose-100 px-2 py-0.5 text-[10px] font-bold text-rose-800 dark:border-rose-800 dark:bg-rose-950/70 dark:text-rose-300">
                                {bi('Over Limit', 'លើសកំណត់', lang)}
                              </span>
                            )}
                            {row.isPaused && (
                              <span className="km-label inline-flex items-center rounded-full border border-slate-300 bg-slate-200 px-2 py-0.5 text-[10px] font-bold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                                {bi('Paused', 'បានផ្អាក', lang)}
                              </span>
                            )}
                          </div>
                          <span className="font-mono text-xs font-semibold text-slate-700 dark:text-[var(--text-secondary)] tabular-nums">
                            {formatCompactKHR(row.peakLiabilityKHR)} / {formatCompactKHR(row.capKHR)}
                          </span>
                        </div>
                        <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-200/80 dark:bg-[var(--surface-inset)]">
                          <div
                            className={`progress-spring h-full rounded-full ${barTone}`}
                            style={{ width: `${barWidth}%` }}
                          />
                        </div>
                      </div>

                      {/* Right: 1-Click Tactile Icon Buttons */}
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleCopyChannelLayoff(row)}
                          title={bi('Transfer / Layoff excess', 'ផ្ទេរចេញ (ចម្លងលេខលើស)', lang)}
                          aria-label={bi(
                            `Layoff excess for ${row.badge}`,
                            `ផ្ទេរចេញសម្រាប់ ${row.badge}`,
                            lang
                          )}
                          className={`apple-btn-press inline-flex min-h-[34px] items-center gap-1 rounded-lg border px-2 text-xs font-semibold ${
                            copiedKey === `ROW_${row.key}`
                              ? 'border-emerald-300 bg-emerald-50 text-emerald-800 dark:border-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300'
                              : 'border-slate-200 dark:border-[var(--border-hairline)] bg-white dark:bg-[var(--bg-surface)] text-slate-700 dark:text-[var(--text-primary)] hover:border-[#0265DC] hover:text-[#0265DC]'
                          }`}
                        >
                          {copiedKey === `ROW_${row.key}` ? (
                            <Check className="h-3.5 w-3.5" aria-hidden="true" />
                          ) : (
                            <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                          <span className="km-label hidden sm:inline">
                            {bi('Layoff', 'ផ្ទេរចេញ', lang)}
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setGlobalCapOpen(false);
                            setEditingChannel(isEditing ? null : row.key);
                            setCapDraftInput(String(row.capKHR));
                          }}
                          title={bi('Edit channel limit', 'កែដែនកំណត់ប៉ុស្តិ៍', lang)}
                          aria-label={bi(
                            `Edit limit for ${row.badge}`,
                            `កែដែនសម្រាប់ ${row.badge}`,
                            lang
                          )}
                          className="apple-btn-press inline-flex min-h-[34px] min-w-[34px] items-center justify-center rounded-lg border border-slate-200 dark:border-[var(--border-hairline)] bg-white dark:bg-[var(--bg-surface)] text-slate-600 dark:text-[var(--text-secondary)] hover:border-[#0265DC] hover:text-[#0265DC]"
                        >
                          <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>

                        <button
                          type="button"
                          onClick={() =>
                            setPausedChannels((prev) => ({
                              ...prev,
                              [row.key]: !prev[row.key],
                            }))
                          }
                          aria-pressed={row.isPaused}
                          title={
                            row.isPaused
                              ? bi('Resume channel', 'បន្តទទួលវិញ', lang)
                              : bi('Pause channel', 'ផ្អាកបណ្តោះអាសន្ន', lang)
                          }
                          aria-label={
                            row.isPaused
                              ? bi(`Resume ${row.badge}`, `បន្ត ${row.badge}`, lang)
                              : bi(`Pause ${row.badge}`, `ផ្អាក ${row.badge}`, lang)
                          }
                          className={`apple-btn-press inline-flex min-h-[34px] min-w-[34px] items-center justify-center rounded-lg border ${
                            row.isPaused
                              ? 'border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-700 dark:bg-amber-950/50 dark:text-amber-300'
                              : 'border-slate-200 dark:border-[var(--border-hairline)] bg-white dark:bg-[var(--bg-surface)] text-slate-600 dark:text-[var(--text-secondary)] hover:border-amber-400 hover:text-amber-700'
                          }`}
                        >
                          {row.isPaused ? (
                            <PlayCircle className="h-3.5 w-3.5" aria-hidden="true" />
                          ) : (
                            <PauseCircle className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                        </button>
                      </div>
                    </div>

                    {/* Inline Floating Edit Limit Popover */}
                    {isEditing && (
                      <div
                        ref={popoverRef}
                        className="popover-in mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-blue-200 dark:border-[var(--border-strong)] bg-white dark:bg-[var(--bg-surface)] p-2.5 shadow-md"
                      >
                        <div className="flex items-center gap-2">
                          <span className="km-label text-xs font-semibold text-slate-700 dark:text-[var(--text-primary)]">
                            {bi(`Cap for ${row.badge} (KHR):`, `ដែនកំណត់ ${row.badge} (រៀល)៖`, lang)}
                          </span>
                          <input
                            type="number"
                            step={50_000}
                            min={10_000}
                            value={capDraftInput}
                            onChange={(e) => setCapDraftInput(e.target.value)}
                            className="min-h-[34px] w-36 rounded-lg border border-slate-200 dark:border-[var(--border-hairline)] bg-slate-50 dark:bg-[var(--bg-subtle)] px-2.5 font-mono text-xs font-semibold text-slate-900 dark:text-[var(--text-primary)] focus:border-[#0265DC] focus:outline-none"
                          />
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setEditingChannel(null)}
                            className="apple-btn-press km-label min-h-[32px] rounded-lg border border-slate-200 dark:border-[var(--border-hairline)] px-2.5 text-xs font-semibold text-slate-600 dark:text-[var(--text-secondary)]"
                          >
                            {bi('Cancel', 'បោះបង់', lang)}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const parsed = Number(capDraftInput);
                              if (Number.isFinite(parsed) && parsed >= 10_000) {
                                setChannelCaps((prev) => ({ ...prev, [row.key]: parsed }));
                                setEditingChannel(null);
                              }
                            }}
                            className="apple-btn-press km-label min-h-[32px] rounded-lg bg-[#0265DC] px-3 text-xs font-semibold text-white hover:bg-[#0052B4] dark:bg-[#d4b170] dark:text-[#0b0e14]"
                          >
                            {bi('Save', 'រក្សាទុក', lang)}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </section>

        {/* Right Panel (4 Cols): Financial & Split Breakdown */}
        <section className="lg:col-span-4 ledger-card flex flex-col justify-between rounded-2xl border border-slate-200 dark:border-[var(--border-hairline)] bg-white dark:bg-[var(--bg-surface)] p-4 sm:p-5 space-y-4">
          <div className="space-y-4">
            <div className="border-b border-slate-200 dark:border-[var(--border-hairline)] pb-3">
              <h3 className="apple-display km-label text-sm font-bold text-slate-900 dark:text-[var(--text-primary)]">
                {bi('Financial & Split Breakdown', 'ការបែងចែកហិរញ្ញវត្ថុ', lang)}
              </h3>
              <p className="km-label text-xs text-slate-500 dark:text-[var(--text-muted)]">
                {bi(
                  'House keep vs. agent commissions & layoff reserve',
                  'ចំណែកសុទ្ធហាង ធៀបនឹងកម្រៃជើងសារ និងបម្រុងផ្ទេរចេញ',
                  lang
                )}
              </p>
            </div>

            {/* Clean SVG Donut Chart */}
            <div className="flex items-center justify-center gap-4">
              <div className="relative h-32 w-32 shrink-0">
                <svg
                  viewBox="0 0 132 132"
                  className="h-full w-full -rotate-90"
                  role="img"
                  aria-label={bi('Financial split donut chart', 'ក្រាហ្វបែងចែកហិរញ្ញវត្ថុ', lang)}
                >
                  <circle
                    cx="66"
                    cy="66"
                    r={donutRadius}
                    fill="none"
                    stroke="currentColor"
                    className="text-slate-100 dark:text-slate-800"
                    strokeWidth="16"
                  />
                  {/* House Net Keep */}
                  <circle
                    cx="66"
                    cy="66"
                    r={donutRadius}
                    fill="none"
                    stroke="#0F766E"
                    strokeWidth="16"
                    strokeDasharray={`${houseDash} ${donutCirc}`}
                    strokeDashoffset="0"
                    strokeLinecap="butt"
                  />
                  {/* Agent Commission */}
                  <circle
                    cx="66"
                    cy="66"
                    r={donutRadius}
                    fill="none"
                    stroke="#0265DC"
                    strokeWidth="16"
                    strokeDasharray={`${commDash} ${donutCirc}`}
                    strokeDashoffset={-houseDash}
                  />
                  {/* Reserve / Layoff */}
                  <circle
                    cx="66"
                    cy="66"
                    r={donutRadius}
                    fill="none"
                    stroke="#D97706"
                    strokeWidth="16"
                    strokeDasharray={`${reserveDash} ${donutCirc}`}
                    strokeDashoffset={-(houseDash + commDash)}
                  />
                </svg>
                <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
                  <span className="font-mono text-lg font-bold text-slate-900 dark:text-[var(--text-primary)] tabular-nums">
                    {financialSplit.housePct}%
                  </span>
                  <span className="km-label text-[10px] font-semibold text-slate-500 dark:text-[var(--text-muted)]">
                    {bi('Net Keep', 'ចំណែកសុទ្ធ', lang)}
                  </span>
                </div>
              </div>

              <div className="flex-1 space-y-2 text-xs">
                <div>
                  <div className="flex items-center justify-between gap-1">
                    <span className="inline-flex items-center gap-1.5 km-label font-semibold text-slate-700 dark:text-[var(--text-primary)]">
                      <span className="h-2.5 w-2.5 rounded-xs bg-[#0F766E]" />
                      {bi('House Net', 'ចំណែកសុទ្ធ', lang)}
                    </span>
                    <span className="font-mono font-bold text-slate-900 dark:text-[var(--text-primary)] tabular-nums">
                      {financialSplit.housePct}%
                    </span>
                  </div>
                  <div className="pl-4 font-mono text-[11px] text-slate-500 dark:text-[var(--text-muted)] tabular-nums">
                    {formatKHR(financialSplit.houseNetKeepKHR)}
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between gap-1">
                    <span className="inline-flex items-center gap-1.5 km-label font-semibold text-slate-700 dark:text-[var(--text-primary)]">
                      <span className="h-2.5 w-2.5 rounded-xs bg-[#0265DC]" />
                      {bi('Commission', 'កម្រៃជើងសារ', lang)}
                    </span>
                    <span className="font-mono font-bold text-slate-900 dark:text-[var(--text-primary)] tabular-nums">
                      {financialSplit.commissionPct}%
                    </span>
                  </div>
                  <div className="pl-4 font-mono text-[11px] text-slate-500 dark:text-[var(--text-muted)] tabular-nums">
                    {formatKHR(financialSplit.commissionKHR)}
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between gap-1">
                    <span className="inline-flex items-center gap-1.5 km-label font-semibold text-slate-700 dark:text-[var(--text-primary)]">
                      <span className="h-2.5 w-2.5 rounded-xs bg-[#D97706]" />
                      {bi('Reserve/Layoff', 'បម្រុង/ផ្ទេរ', lang)}
                    </span>
                    <span className="font-mono font-bold text-slate-900 dark:text-[var(--text-primary)] tabular-nums">
                      {financialSplit.reservePct}%
                    </span>
                  </div>
                  <div className="pl-4 font-mono text-[11px] text-slate-500 dark:text-[var(--text-muted)] tabular-nums">
                    {formatKHR(financialSplit.reserveLayoffKHR)}
                  </div>
                </div>
              </div>
            </div>

            {/* Currency Split Mini-Card (KHR vs USD) */}
            <div className="rounded-xl border border-slate-200 dark:border-[var(--border-hairline)] bg-slate-50 dark:bg-[var(--bg-subtle)] p-3">
              <div className="flex items-center justify-between text-xs">
                <span className="km-label font-semibold text-slate-700 dark:text-[var(--text-primary)]">
                  {bi('Currency Mix (KHR vs USD)', 'សមាមាត្ររូបិយប័ណ្ណ (KHR vs USD)', lang)}
                </span>
                <span className="font-mono text-[11px] font-semibold text-slate-500 dark:text-[var(--text-muted)] tabular-nums">
                  {financialSplit.khrSharePct}% / {financialSplit.usdSharePct}%
                </span>
              </div>
              <div className="mt-2 flex h-2.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-[var(--surface-inset)]">
                <div
                  className="progress-spring bg-[#0265DC]"
                  style={{ width: `${financialSplit.khrSharePct}%` }}
                  title={`KHR: ${formatKHR(financialSplit.khrVolumeKHR)}`}
                />
                <div
                  className="progress-spring bg-[#0F766E]"
                  style={{ width: `${financialSplit.usdSharePct}%` }}
                  title={`USD: ${formatUSD(financialSplit.usdVolumeKHR, rate)}`}
                />
              </div>
              <div className="mt-1.5 flex items-center justify-between font-mono text-[11px] text-slate-600 dark:text-[var(--text-secondary)] tabular-nums">
                <span>KHR ៛: {formatCompactKHR(financialSplit.khrVolumeKHR)}</span>
                <span>USD $: {formatUSD(financialSplit.usdVolumeKHR, rate)}</span>
              </div>
            </div>
          </div>

          {/* Quick Summary Footer: 1-Click CSV Export */}
          <div className="border-t border-slate-200 dark:border-[var(--border-hairline)] pt-3">
            <button
              type="button"
              onClick={handleExportSplitReport}
              className="apple-btn-press km-label inline-flex min-h-[38px] w-full items-center justify-center gap-2 rounded-xl border border-slate-200 dark:border-[var(--border-hairline)] bg-slate-50 dark:bg-[var(--bg-subtle)] px-3 text-xs font-semibold text-slate-800 dark:text-[var(--text-primary)] hover:border-[#0265DC] hover:text-[#0265DC]"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{bi('Download Split Report (CSV)', 'ទាញយករបាយការណ៍បែងចែក (CSV)', lang)}</span>
            </button>
          </div>
        </section>
      </div>

      {/* 4. 00–99 2D Exposure Heatmap (Preserved & Upgraded to Bento Card) */}
      <section className="ledger-card rounded-2xl border border-slate-200 dark:border-[var(--border-hairline)] bg-white dark:bg-[var(--bg-surface)] p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-[var(--border-hairline)] pb-3">
          <div>
            <h3 className="apple-display km-label text-sm font-bold text-slate-900 dark:text-[var(--text-primary)]">
              {bi('00–99 2D Exposure Heatmap', 'តារាងពណ៌ហានិភ័យ ២ ខ្ទង់ (00–99)', lang)}
            </h3>
            <p className="km-label text-xs text-slate-500 dark:text-[var(--text-muted)]">
              {bi(
                `Click any number to filter tickets below · Net sales pool: ${formatKHR(financialSplit.netCollectedKHR)}`,
                `ចុចលើលេខណាមួយដើម្បីច្រោះតារាងខាងក្រោម · លក់សុទ្ធ៖ ${formatKHR(financialSplit.netCollectedKHR)}`,
                lang
              )}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-[11px] font-medium text-slate-600 dark:text-[var(--text-muted)]">
            <span className="inline-flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-xs bg-[var(--accent-tint)] border border-[var(--border-hairline)]" />
              &lt;70%
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-xs bg-[var(--status-warning-bg)] border border-[var(--status-warning-border)]" />
              70–90%
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-xs bg-[var(--status-danger-bg)] border border-[var(--status-danger-border)]" />
              &gt;90% {bi('Cap', 'លើសកំណត់', lang)}
            </span>
          </div>
        </div>

        <div className="mt-3 grid grid-cols-10 gap-1">
          {Array.from({ length: 100 }, (_, i) => {
            const num = String(i).padStart(2, '0');
            const entry = heatmap2D.get(num);
            const ratio = entry ? entry.payoutKHR / baseThreshold : 0;
            const isSelected = searchNum.trim() === num;
            const toneClass = !entry
              ? 'bg-[var(--bg-subtle)] text-[var(--text-muted)] border-[var(--border-hairline)]'
              : ratio > 0.9
              ? 'bg-[var(--status-danger-bg)] text-[var(--status-danger-fg)] border-[var(--status-danger-border)] font-bold'
              : ratio >= 0.7
              ? 'bg-[var(--status-warning-bg)] text-[var(--status-warning-fg)] border-[var(--status-warning-border)] font-semibold'
              : 'bg-[var(--accent-tint)] text-[var(--accent-primary)] border-[var(--border-hairline)] font-semibold';

            return (
              <button
                key={num}
                type="button"
                onClick={() => setSearchNum((cur) => (cur.trim() === num ? '' : num))}
                title={
                  entry
                    ? bi(
                        `${num}: ${formatKHR(entry.payoutKHR)} (${Math.round(ratio * 100)}% of cap)`,
                        `${num}: ${formatKHR(entry.payoutKHR)} (${Math.round(ratio * 100)}% នៃកម្រិត)`,
                        lang
                      )
                    : `${num}: 0 ៛`
                }
                aria-pressed={isSelected}
                className={`apple-btn-press heatmap-cell-btn h-8 rounded-md border font-mono text-xs transition-all ${toneClass} ${
                  isSelected ? 'ring-2 ring-[var(--focus-ring)] opacity-100 scale-[1.03]' : ''
                }`}
              >
                {num}
              </button>
            );
          })}
        </div>
      </section>

      {/* 5. Detailed Number Allocation Drill-Down Table */}
      <section className="ledger-card rounded-2xl border border-slate-200 dark:border-[var(--border-hairline)] bg-white dark:bg-[var(--bg-surface)] p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-200 dark:border-[var(--border-hairline)] pb-3.5">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex flex-wrap items-center gap-0.5 rounded-xl border border-slate-200 dark:border-[var(--border-hairline)] bg-slate-100 dark:bg-[var(--bg-subtle)] p-1">
              <button
                type="button"
                onClick={() => setChannelFilter('ALL')}
                className={`apple-btn-press km-label min-h-[30px] rounded-lg px-2.5 text-xs font-semibold ${
                  channelFilter === 'ALL'
                    ? 'bg-[#0265DC] text-white dark:bg-[#d4b170] dark:text-[#0b0e14]'
                    : 'text-slate-600 dark:text-[var(--text-secondary)]'
                }`}
              >
                {bi('All', 'ទាំងអស់', lang)}
              </button>
              {sessionPosts.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setChannelFilter(p)}
                  className={`apple-btn-press km-label min-h-[30px] min-w-[30px] rounded-lg px-2 text-xs font-semibold ${
                    channelFilter === p
                      ? 'bg-[#0265DC] text-white dark:bg-[#d4b170] dark:text-[#0b0e14]'
                      : 'text-slate-600 dark:text-[var(--text-secondary)]'
                  }`}
                >
                  {formatPostBadge(p)}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setChannelFilter('LO')}
                className={`apple-btn-press min-h-[30px] min-w-[30px] rounded-lg px-2 text-xs font-semibold ${
                  channelFilter === 'LO'
                    ? 'bg-[#0265DC] text-white dark:bg-[#d4b170] dark:text-[#0b0e14]'
                    : 'text-slate-600 dark:text-[var(--text-secondary)]'
                }`}
              >
                Lo
              </button>
            </div>

            <div className="flex items-center gap-0.5 rounded-xl border border-slate-200 dark:border-[var(--border-hairline)] bg-slate-100 dark:bg-[var(--bg-subtle)] p-1">
              {(['ALL', 'TIER_2', 'TIER_3'] as const).map((tp) => (
                <button
                  key={tp}
                  type="button"
                  onClick={() => setTierFilter(tp)}
                  className={`apple-btn-press km-label min-h-[30px] rounded-lg px-2.5 text-xs font-semibold ${
                    tierFilter === tp
                      ? 'bg-[#0265DC] text-white dark:bg-[#d4b170] dark:text-[#0b0e14]'
                      : 'text-slate-600 dark:text-[var(--text-secondary)]'
                  }`}
                >
                  {tp === 'ALL' ? '2D + 3D' : formatSkuTierLabel(tp)}
                </button>
              ))}
            </div>
          </div>

          <div className="relative">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500 dark:text-[var(--text-muted)]"
              aria-hidden="true"
            />
            <input
              type="text"
              value={searchNum}
              onChange={(e) => setSearchNum(e.target.value)}
              aria-label={bi('Filter exposure number', 'ច្រោះតាមលេខ', lang)}
              placeholder={bi('Filter number (e.g. 68)...', 'ច្រោះតាមលេខ (ឧ. 68)...', lang)}
              className="min-h-[36px] rounded-xl border border-slate-200 dark:border-[var(--border-hairline)] bg-slate-50 dark:bg-[var(--bg-subtle)] pl-8 pr-3 font-mono text-xs text-slate-900 dark:text-[var(--text-primary)] focus:border-[#0265DC] focus:outline-none"
            />
          </div>
        </div>

        <div
          className="mt-3 overflow-x-auto focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          role="region"
          aria-label={bi('Exposure table', 'តារាងហានិភ័យ', lang)}
          tabIndex={0}
        >
          <table className="w-full min-w-[700px] text-left text-[13px]">
            <thead>
              <tr className="km-label border-b border-slate-200 dark:border-[var(--border-hairline)] text-[11px] font-semibold uppercase tracking-wider text-slate-600 dark:text-[var(--text-muted)]">
                <th className="py-2 pr-3">{bi('Number', 'លេខ', lang)}</th>
                <th className="py-2 pr-3">{bi('Post / Mode', 'ប៉ុស្តិ៍ / ប្រភេទ', lang)}</th>
                <th className="py-2 pr-3">{bi('Type', 'ខ្ទង់', lang)}</th>
                <th className="py-2 pr-3 text-right">{bi('Tickets', 'សំបុត្រ', lang)}</th>
                <th className="py-2 pr-3 text-right">{bi('Total Bet Volume', 'ទឹកប្រាក់សរុប', lang)}</th>
                <th className="py-2 pr-3 text-right">{bi('Projected Payout', 'ប្រាក់សងប៉ាន់ស្មាន', lang)}</th>
                <th className="py-2 text-right">{bi('Cap & Lay-off', 'កម្រិត និងបញ្ជូនបន្ត', lang)}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-[var(--border-hairline)]">
              {filteredExposures.length === 0 ? (
                <tr>
                  <td
                    colSpan={7}
                    className="km-label py-8 text-center text-xs text-slate-500 dark:text-[var(--text-muted)]"
                  >
                    {bi(
                      'No allocation entries match your filters.',
                      'គ្មានទិន្នន័យត្រូវនឹងការច្រោះទេ។',
                      lang
                    )}
                  </td>
                </tr>
              ) : (
                filteredExposures.slice(0, 60).map((entry) => {
                  const capPct = Math.min(
                    100,
                    Math.round((entry.projectedSettlementKHR / baseThreshold) * 100)
                  );
                  const layoffLine = buildLayoffShorthand(entry);
                  return (
                    <tr
                      key={entry.key}
                      className={
                        entry.exceedsThreshold
                          ? 'bg-rose-50/45 dark:bg-rose-950/20'
                          : 'hover:bg-slate-50/80 dark:hover:bg-[var(--bg-subtle)]'
                      }
                    >
                      <td className="py-2 pr-3">
                        <span className="font-mono inline-block rounded-lg border border-slate-200 dark:border-[var(--border-hairline)] bg-slate-50 dark:bg-[var(--bg-subtle)] px-2.5 py-0.5 text-base font-bold tracking-wide text-slate-900 dark:text-[var(--text-primary)]">
                          {entry.number}
                        </span>
                      </td>
                      <td className="py-2 pr-3 km-label text-sm font-semibold text-slate-800 dark:text-[var(--text-primary)]">
                        {entry.allocationMode === 'LO' ? 'Lo (ឡូ)' : formatPostBadge(entry.post)}
                      </td>
                      <td className="py-2 pr-3 km-label text-xs text-slate-500 dark:text-[var(--text-muted)]">
                        {formatSkuTierLabel(entry.skuTier)}
                      </td>
                      <td className="py-2 pr-3 text-right font-mono text-sm text-slate-600 dark:text-[var(--text-secondary)]">
                        {entry.orderCount}
                      </td>
                      <td className="py-2 pr-3 text-right font-mono text-sm font-semibold text-slate-900 dark:text-[var(--text-primary)]">
                        {formatKHR(entry.totalUnitVolumeKHR)}
                      </td>
                      <td className="py-2 pr-3 text-right font-mono">
                        <div
                          className={`text-sm font-bold ${
                            entry.exceedsThreshold
                              ? 'text-rose-700 dark:text-rose-300'
                              : 'text-slate-900 dark:text-[var(--text-primary)]'
                          }`}
                        >
                          {formatKHR(entry.projectedSettlementKHR)}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-[var(--text-muted)]">
                          {formatUSD(entry.projectedSettlementKHR, rate)}
                        </div>
                      </td>
                      <td className="py-2 text-right">
                        <div className="flex flex-col items-end gap-1">
                          <div className="flex items-center gap-2">
                            <div className="h-1.5 w-16 overflow-hidden rounded-full bg-slate-200 dark:bg-[var(--surface-inset)]">
                              <div
                                className={`progress-spring h-full rounded-full ${
                                  entry.exceedsThreshold
                                    ? 'bg-rose-500'
                                    : capPct >= 70
                                    ? 'bg-amber-500'
                                    : 'bg-emerald-500'
                                }`}
                                style={{ width: `${capPct}%` }}
                              />
                            </div>
                            <span className="font-mono text-[11px] font-semibold text-slate-600 dark:text-[var(--text-muted)]">
                              {capPct}%
                            </span>
                          </div>
                          {layoffLine ? (
                            <button
                              type="button"
                              onClick={() => void copyText(entry.key, layoffLine)}
                              className="apple-btn-press inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2 py-0.5 font-mono text-[11px] font-bold text-rose-800 dark:border-rose-800 dark:bg-rose-950/50 dark:text-rose-300"
                            >
                              {copiedKey === entry.key ? (
                                <Check className="h-3 w-3" aria-hidden="true" />
                              ) : (
                                <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                              )}
                              <span>{layoffLine}</span>
                            </button>
                          ) : (
                            <span className="km-label text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                              {bi('Safe', 'សុវត្ថិភាព', lang)}
                            </span>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
          {filteredExposures.length > 60 && (
            <div className="km-label mt-2.5 text-center text-xs text-slate-500 dark:text-[var(--text-muted)]">
              {bi(
                `Showing top 60 of ${filteredExposures.length} active number allocations sorted by projected payout.`,
                `បង្ហាញលេខកំពូល ៦០ ក្នុងចំណោម ${filteredExposures.length} តម្រៀបតាមប្រាក់សងប៉ាន់ស្មាន។`,
                lang
              )}
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
