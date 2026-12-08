import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Check, Copy, Search } from 'lucide-react';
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

export const ExposureModule: React.FC<ExposureModuleProps> = ({
  selectedSession = 'PM_1630',
  sessionOrders,
  settings,
  onUpdateThreshold,
}) => {
  const lang = settings.languageMode;
  const rate = settings.exchangeRateKHRPerUSD;
  const sessionPosts = useMemo(() => getSessionPosts(selectedSession), [selectedSession]);

  const [channelFilter, setChannelFilter] = useState<PostId | 'ALL' | 'LO'>('ALL');
  const [tierFilter, setTierFilter] = useState<SkuTier | 'ALL'>('ALL');
  const [searchNum, setSearchNum] = useState<string>('');
  const [onlyHighThreshold, setOnlyHighThreshold] = useState<boolean>(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    if (
      channelFilter !== 'ALL' &&
      channelFilter !== 'LO' &&
      !isPostAllowedInSession(channelFilter, selectedSession)
    ) {
      setChannelFilter('ALL');
    }
  }, [channelFilter, selectedSession]);

  const allExposures = useMemo(
    () =>
      computeSessionExposure(
        sessionOrders,
        settings.riskAlertThresholdKHR,
        selectedSession
      ),
    [sessionOrders, settings.riskAlertThresholdKHR, selectedSession]
  );

  const postTotals = useMemo(() => getPostExposureTotals(allExposures), [allExposures]);

  const filteredExposures = useMemo(() => {
    const q = searchNum.trim();
    return allExposures.filter((e) => {
      if (channelFilter === 'LO') {
        if (e.allocationMode !== 'LO') return false;
      } else if (channelFilter !== 'ALL') {
        if (e.allocationMode === 'LO' || e.post !== channelFilter) return false;
      }
      if (tierFilter !== 'ALL' && e.skuTier !== tierFilter) return false;
      if (onlyHighThreshold && !e.exceedsThreshold) return false;
      if (q && !e.number.includes(q)) return false;
      return true;
    });
  }, [allExposures, channelFilter, tierFilter, onlyHighThreshold, searchNum]);

  // 00-99 2D concentration map for the selected channel scope
  const heatmap2D = useMemo(() => {
    const map = new Map<string, { payoutKHR: number; volumeKHR: number }>();
    for (const e of allExposures) {
      if (e.skuTier !== 'TIER_2') continue;
      if (channelFilter === 'LO' && e.allocationMode !== 'LO') continue;
      if (channelFilter !== 'ALL' && channelFilter !== 'LO' && (e.allocationMode === 'LO' || e.post !== channelFilter)) {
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
  const highThresholdCount = highThresholdEntries.length;

  const totalNetCollectedKHR = useMemo(
    () => sessionOrders.filter((o) => o.status === 'ACTIVE').reduce((s, o) => s + o.netTotalKHR, 0),
    [sessionOrders]
  );

  const buildLayoffShorthand = (entry: (typeof allExposures)[number]): string | null => {
    if (!entry.exceedsThreshold) return null;
    const excessLiability = Math.max(0, entry.projectedSettlementKHR - settings.riskAlertThresholdKHR);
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

  const handleCopyAllOverCap = () => {
    const lines = highThresholdEntries
      .map(buildLayoffShorthand)
      .filter((s): s is string => Boolean(s));
    if (lines.length === 0) return;
    void copyText('ALL_HEDGE', lines.join('\n'));
  };

  const threshold = Math.max(1, settings.riskAlertThresholdKHR);

  return (
    <div className="space-y-4">
      {/* Top Controls, Threshold Config & Quick Lay-off Export */}
      <section className="ledger-card rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h2 className="apple-display km-label text-base font-semibold text-[var(--text-primary)]">
              {bi('Allocation & Exposure Desk', 'តាមដានការបែងចែក និងកាត់បញ្ជូនបន្ត', lang)}
            </h2>
            <p className="km-label text-xs text-[var(--text-muted)]">
              {bi(
                `Spot hot numbers across ${sessionPosts.join(', ')} & Lo, monitor cap limits, and copy excess volume to lay off.`,
                `ពិនិត្យលេខក្តៅតាមប៉ុស្តិ៍ (${sessionPosts.join(', ')}, Lo) និងចម្លងលេខលើសកម្រិតដើម្បីបញ្ជូនបន្ត។`,
                lang
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div>
              <label
                htmlFor="risk-threshold-input"
                className="km-label mb-1 block text-xs font-medium text-[var(--text-secondary)]"
              >
                {bi('Alert Threshold (KHR)', 'កម្រិតព្រមានទំហំបែងចែក (រៀល)', lang)}
              </label>
              <input
                id="risk-threshold-input"
                type="number"
                step={50000}
                min={10000}
                value={settings.riskAlertThresholdKHR}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (Number.isFinite(v) && v >= 0) onUpdateThreshold(v);
                }}
                className="h-9 w-40 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 font-mono-digits text-sm font-medium text-[var(--text-primary)] focus:border-[var(--focus-ring)] focus:outline-none"
              />
            </div>

            <button
              type="button"
              onClick={() => setOnlyHighThreshold((v) => !v)}
              aria-pressed={onlyHighThreshold}
              className={`apple-btn-press km-label mt-5 h-9 inline-flex items-center gap-1.5 rounded-[6px] border px-3 text-xs font-medium tabular-nums ${
                onlyHighThreshold
                  ? 'border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] text-[var(--status-danger-fg)]'
                  : 'border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-secondary)]'
              }`}
            >
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              <span>{bi('Exceeds Cap', 'លើសកម្រិត', lang)} ({highThresholdCount})</span>
            </button>

            {highThresholdCount > 0 && (
              <button
                type="button"
                onClick={handleCopyAllOverCap}
                className="apple-btn-secondary-pill km-label mt-5 h-9 inline-flex items-center gap-1.5 px-3 text-xs font-semibold whitespace-nowrap"
              >
                {copiedKey === 'ALL_HEDGE' ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-[var(--status-success-fg)]" />
                    <span>{bi('Copied Lay-off', 'បានចម្លងបញ្ជូនបន្ត', lang)}</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    <span>{bi('Copy Over-Cap Lay-off', 'ចម្លងលេខលើសបញ្ជូនបន្ត', lang)}</span>
                  </>
                )}
              </button>
            )}
          </div>
        </div>

        {/* Channel Peak Liability Summary Strip */}
        <div
          className={`mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3 ${
            selectedSession === 'PM_1630' ? 'lg:grid-cols-4' : 'md:grid-cols-5'
          }`}
        >
          {sessionPosts.map((post) => {
            const pStat = postTotals[post];
            const isSelected = channelFilter === post;
            const isOver = pStat.maxLiabilityKHR >= settings.riskAlertThresholdKHR;
            return (
              <button
                key={post}
                type="button"
                onClick={() => setChannelFilter(isSelected ? 'ALL' : post)}
                className={`apple-btn-press rounded-[8px] border p-3 text-left transition-colors ${
                  isSelected
                    ? 'border-[#0066cc] bg-[#0066cc] text-white dark:border-[#C9A86A] dark:bg-[rgba(201,168,106,0.16)] dark:text-[#C9A86A]'
                    : isOver
                    ? 'border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] text-[var(--text-primary)]'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-primary)]'
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="km-label text-[11px] font-medium opacity-85">
                    {lang === 'KM' ? POST_LABELS[post].km : POST_LABELS[post].en}
                  </span>
                  <span className="font-mono-digits text-[10px] opacity-75">
                    {formatCompactKHR(pStat.volumeKHR)}
                  </span>
                </div>
                <div className="mt-1 font-mono-digits text-base font-semibold">
                  {formatKHR(pStat.maxLiabilityKHR)}
                </div>
                <div className="km-label mt-0.5 text-[11px] opacity-75 tabular-nums">
                  {bi('Peak single payout', 'សងអតិបរមាមួយលេខ', lang)}
                </div>
              </button>
            );
          })}

          <button
            type="button"
            onClick={() => setChannelFilter(channelFilter === 'LO' ? 'ALL' : 'LO')}
            className={`apple-btn-press rounded-[8px] border p-3 text-left transition-colors ${
              channelFilter === 'LO'
                ? 'border-[#0066cc] bg-[#0066cc] text-white dark:border-[#C9A86A] dark:bg-[rgba(201,168,106,0.16)] dark:text-[#C9A86A]'
                : 'border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-primary)]'
            }`}
          >
            <div className="flex items-center justify-between gap-1">
              <span className="km-label text-[11px] font-medium opacity-85">Lo (ឡូ)</span>
              <span className="font-mono-digits text-[10px] opacity-75">
                {formatCompactKHR(postTotals.LO.volumeKHR)}
              </span>
            </div>
            <div className="mt-1 font-mono-digits text-base font-semibold">
              {formatKHR(postTotals.LO.maxLiabilityKHR)}
            </div>
            <div className="km-label mt-0.5 text-[11px] opacity-75 tabular-nums">
              {bi('Peak per-hit payout', 'សងអតិបរមាក្នុងមួយប៉ុស្តិ៍', lang)}
            </div>
          </button>
        </div>
      </section>

      {/* 00-99 2D Concentration Heatmap */}
      <section className="ledger-card rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] pb-3">
          <div>
            <h3 className="apple-display km-label text-sm font-semibold text-[var(--text-primary)]">
              {bi('00–99 2D Exposure Heatmap', 'តារាងពណ៌ហានិភ័យ ២ ខ្ទង់ (00–99)', lang)}
            </h3>
            <p className="km-label text-[11px] text-[var(--text-muted)]">
              {bi(
                `Click any number to filter tickets below · Net sales pool: ${formatKHR(totalNetCollectedKHR)}`,
                `ចុចលើលេខណាមួយដើម្បីច្រោះតារាងខាងក្រោម · លក់សុទ្ធ៖ ${formatKHR(totalNetCollectedKHR)}`,
                lang
              )}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-[11px] text-[var(--text-muted)]">
            <span className="inline-flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-xs bg-[var(--accent-tint)] border border-[var(--border-hairline)]" />
              &lt;50%
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-xs bg-[var(--status-warning-bg)] border border-[var(--status-warning-border)]" />
              50–99%
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-xs bg-[var(--status-danger-bg)] border border-[var(--status-danger-border)]" />
              ≥100% {bi('Cap', 'លើសកម្រិត', lang)}
            </span>
          </div>
        </div>

        <div className="mt-3 grid grid-cols-10 gap-1">
          {Array.from({ length: 100 }, (_, i) => {
            const num = String(i).padStart(2, '0');
            const entry = heatmap2D.get(num);
            const ratio = entry ? entry.payoutKHR / threshold : 0;
            const isSelected = searchNum.trim() === num;
            const toneClass = !entry
              ? 'bg-[var(--bg-subtle)] text-[var(--text-muted)] opacity-60 border-[var(--border-hairline)]'
              : ratio >= 1
              ? 'bg-[var(--status-danger-bg)] text-[var(--status-danger-fg)] border-[var(--status-danger-border)] font-bold'
              : ratio >= 0.5
              ? 'bg-[var(--status-warning-bg)] text-[var(--status-warning-fg)] border-[var(--status-warning-border)] font-semibold'
              : 'bg-[var(--accent-tint)] text-[var(--accent-primary)] border-[var(--border-hairline)] font-semibold';

            return (
              <button
                key={num}
                type="button"
                onClick={() => setSearchNum((cur) => (cur.trim() === num ? '' : num))}
                title={
                  entry
                    ? `${num}: ${formatKHR(entry.payoutKHR)} (${Math.round(ratio * 100)}% of cap)`
                    : `${num}: 0 ៛`
                }
                aria-pressed={isSelected}
                className={`apple-btn-press h-8 rounded-[5px] border font-mono-digits text-xs transition-all ${toneClass} ${
                  isSelected ? 'ring-2 ring-[var(--focus-ring)] opacity-100 scale-[1.03]' : ''
                }`}
              >
                {num}
              </button>
            );
          })}
        </div>
      </section>

      {/* Filters & Allocation Table */}
      <section className="ledger-card rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[var(--border-hairline)] pb-3.5">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex flex-wrap items-center gap-0.5 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-0.5">
              <button
                type="button"
                onClick={() => setChannelFilter('ALL')}
                className={`apple-btn-press km-label h-8 rounded-[5px] px-2.5 text-xs font-medium ${
                  channelFilter === 'ALL'
                    ? 'bg-[#0066cc] text-white dark:bg-[rgba(201,168,106,0.16)] dark:text-[#C9A86A]'
                    : 'text-[var(--text-secondary)]'
                }`}
              >
                {bi('All', 'ទាំងអស់', lang)}
              </button>
              {sessionPosts.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setChannelFilter(p)}
                  className={`apple-btn-press km-label h-8 min-w-[32px] rounded-[5px] px-2 text-xs font-medium ${
                    channelFilter === p
                      ? 'bg-[#0066cc] text-white dark:bg-[rgba(201,168,106,0.16)] dark:text-[#C9A86A]'
                      : 'text-[var(--text-secondary)]'
                  }`}
                >
                  {formatPostBadge(p)}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setChannelFilter('LO')}
                className={`apple-btn-press h-8 min-w-[32px] rounded-[5px] px-2 text-xs font-medium ${
                  channelFilter === 'LO'
                    ? 'bg-[#0066cc] text-white dark:bg-[rgba(201,168,106,0.16)] dark:text-[#C9A86A]'
                    : 'text-[var(--text-secondary)]'
                }`}
              >
                Lo
              </button>
            </div>

            <div className="flex items-center gap-0.5 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-0.5">
              {(['ALL', 'TIER_2', 'TIER_3'] as const).map((tp) => (
                <button
                  key={tp}
                  type="button"
                  onClick={() => setTierFilter(tp)}
                  className={`apple-btn-press km-label h-8 rounded-[5px] px-2.5 text-xs font-medium ${
                    tierFilter === tp
                      ? 'bg-[#0066cc] text-white dark:bg-[rgba(201,168,106,0.16)] dark:text-[#C9A86A]'
                      : 'text-[var(--text-secondary)]'
                  }`}
                >
                  {tp === 'ALL' ? '2D + 3D' : formatSkuTierLabel(tp)}
                </button>
              ))}
            </div>
          </div>

          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
            <input
              type="text"
              value={searchNum}
              onChange={(e) => setSearchNum(e.target.value)}
              placeholder={bi('Filter number (e.g. 68)...', 'ច្រោះតាមលេខ (ឧ. 68)...', lang)}
              className="h-9 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] pl-8 pr-3 font-mono-digits text-xs text-[var(--text-primary)] focus:border-[var(--focus-ring)] focus:outline-none"
            />
          </div>
        </div>

        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[700px] text-left text-[13px]">
            <thead>
              <tr className="km-label border-b border-[var(--border-hairline)] text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                <th className="py-2 pr-3">{bi('Number', 'លេខ', lang)}</th>
                <th className="py-2 pr-3">{bi('Post / Mode', 'ប៉ុស្តិ៍ / ប្រភេទ', lang)}</th>
                <th className="py-2 pr-3">{bi('Type', 'ខ្ទង់', lang)}</th>
                <th className="py-2 pr-3 text-right">{bi('Tickets', 'សំបុត្រ', lang)}</th>
                <th className="py-2 pr-3 text-right">{bi('Total Bet Volume', 'ទឹកប្រាក់សរុប', lang)}</th>
                <th className="py-2 pr-3 text-right">{bi('Projected Payout', 'ប្រាក់សងប៉ាន់ស្មាន', lang)}</th>
                <th className="py-2 text-right">{bi('Cap & Lay-off', 'កម្រិត និងបញ្ជូនបន្ត', lang)}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-hairline)]">
              {filteredExposures.length === 0 ? (
                <tr>
                  <td colSpan={7} className="km-label py-8 text-center text-xs text-[var(--text-muted)]">
                    {bi('No allocation entries match your filters.', 'គ្មានទិន្នន័យត្រូវនឹងការច្រោះទេ។', lang)}
                  </td>
                </tr>
              ) : (
                filteredExposures.slice(0, 80).map((entry) => {
                  const capPct = Math.min(100, Math.round((entry.projectedSettlementKHR / threshold) * 100));
                  const layoffLine = buildLayoffShorthand(entry);
                  return (
                    <tr
                      key={entry.key}
                      className={
                        entry.exceedsThreshold
                          ? 'bg-[var(--status-danger-bg)]/65'
                          : 'hover:bg-[var(--bg-subtle)]'
                      }
                    >
                      <td className="py-2 pr-3">
                        <span className="font-mono-digits inline-block rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-0.5 text-base font-semibold tracking-wide text-[var(--text-primary)]">
                          {entry.number}
                        </span>
                      </td>
                      <td className="py-2 pr-3 km-label text-sm font-medium text-[var(--text-primary)]">
                        {entry.allocationMode === 'LO'
                          ? 'Lo (ឡូ)'
                          : formatPostBadge(entry.post)}
                      </td>
                      <td className="py-2 pr-3 km-label text-xs font-normal text-[var(--text-muted)]">
                        {formatSkuTierLabel(entry.skuTier)}
                      </td>
                      <td className="py-2 pr-3 text-right font-mono-digits text-sm text-[var(--text-secondary)]">
                        {entry.orderCount}
                      </td>
                      <td className="py-2 pr-3 text-right font-mono-digits text-sm font-medium text-[var(--text-primary)]">
                        {formatKHR(entry.totalUnitVolumeKHR)}
                      </td>
                      <td className="py-2 pr-3 text-right font-mono-digits">
                        <div
                          className={`text-sm font-medium ${
                            entry.exceedsThreshold
                              ? 'text-[var(--status-danger-fg)]'
                              : 'text-[var(--text-primary)]'
                          }`}
                        >
                          {formatKHR(entry.projectedSettlementKHR)}
                        </div>
                        <div className="text-[11px] text-[var(--text-muted)]">
                          {formatUSD(entry.projectedSettlementKHR, rate)}
                        </div>
                      </td>
                      <td className="py-2 text-right">
                        <div className="flex flex-col items-end gap-1">
                          <div className="flex items-center gap-2">
                            <div className="h-1.5 w-16 overflow-hidden rounded-full bg-[var(--surface-inset)]">
                              <div
                                className={`h-full rounded-full ${
                                  entry.exceedsThreshold ? 'bg-[#DC2626]' : capPct >= 60 ? 'bg-[#D97706]' : 'bg-[#1F8F7A]'
                                }`}
                                style={{ width: `${capPct}%` }}
                              />
                            </div>
                            <span className="font-mono-digits text-[11px] text-[var(--text-muted)]">
                              {capPct}%
                            </span>
                          </div>
                          {layoffLine ? (
                            <button
                              type="button"
                              onClick={() => void copyText(entry.key, layoffLine)}
                              className="apple-btn-press inline-flex items-center gap-1 rounded-[5px] border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-2 py-0.5 font-mono-digits text-[11px] font-semibold text-[var(--status-danger-fg)]"
                            >
                              {copiedKey === entry.key ? (
                                <Check className="h-3 w-3" />
                              ) : (
                                <Copy className="h-3 w-3" />
                              )}
                              <span>{layoffLine}</span>
                            </button>
                          ) : (
                            <span className="km-label text-xs font-medium text-[var(--status-success-fg)]">
                              {bi('Nominal', 'ធម្មតា', lang)}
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
          {filteredExposures.length > 80 && (
            <div className="mt-2.5 text-center text-xs text-[var(--text-muted)]">
              Showing top 80 of {filteredExposures.length} active number allocations sorted by projected payout.
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
