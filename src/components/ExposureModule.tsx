import React, { useMemo, useState } from 'react';
import { AlertTriangle, Search } from 'lucide-react';
import {
  ALL_POSTS,
  AppSettings,
  BatchOrder,
  POST_LABELS,
  PostId,
  SkuTier,
} from '../types/pos';
import {
  bi,
  formatKHR,
  formatPostBadge,
  formatSkuTierLabel,
  formatUSD,
} from '../utils/formatters';
import { computeSessionExposure, getPostExposureTotals } from '../utils/riskEngine';

interface ExposureModuleProps {
  sessionOrders: BatchOrder[];
  settings: AppSettings;
  onUpdateThreshold: (thresholdKHR: number) => void;
}

export const ExposureModule: React.FC<ExposureModuleProps> = ({
  sessionOrders,
  settings,
  onUpdateThreshold,
}) => {
  const lang = settings.languageMode;
  const rate = settings.exchangeRateKHRPerUSD;

  const [channelFilter, setChannelFilter] = useState<PostId | 'ALL' | 'STANDARD'>('ALL');
  const [tierFilter, setTierFilter] = useState<SkuTier | 'ALL'>('ALL');
  const [searchNum, setSearchNum] = useState<string>('');
  const [onlyHighThreshold, setOnlyHighThreshold] = useState<boolean>(false);

  const allExposures = useMemo(
    () => computeSessionExposure(sessionOrders, settings.riskAlertThresholdKHR),
    [sessionOrders, settings.riskAlertThresholdKHR]
  );

  const postTotals = useMemo(() => getPostExposureTotals(allExposures), [allExposures]);

  const filteredExposures = useMemo(() => {
    const q = searchNum.trim();
    return allExposures.filter((e) => {
      if (channelFilter === 'STANDARD') {
        if (e.allocationMode !== 'STANDARD') return false;
      } else if (channelFilter !== 'ALL') {
        if (e.allocationMode === 'STANDARD' || e.post !== channelFilter) return false;
      }
      if (tierFilter !== 'ALL' && e.skuTier !== tierFilter) return false;
      if (onlyHighThreshold && !e.exceedsThreshold) return false;
      if (q && !e.number.includes(q)) return false;
      return true;
    });
  }, [allExposures, channelFilter, tierFilter, onlyHighThreshold, searchNum]);

  const highThresholdCount = allExposures.filter((e) => e.exceedsThreshold).length;

  return (
    <div className="space-y-4">
      {/* Top Controls & Threshold Config */}
      <section className="ledger-card rounded-[6px] border border-[#dce1e8] dark:border-[#222730] bg-white dark:bg-[#12151A] p-4 sm:p-5">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h2 className="apple-display km-label text-base font-semibold text-[#111827] dark:text-[#F3F4F6]">
              {bi('Allocation Monitor', 'តាមដានការបែងចែក និងកម្រិតកូដ', lang)}
            </h2>
            <p className="text-xs text-[#6b7280] dark:text-[#7D8590]">
              Sorted by highest projected settlement liability per channel (ហូ, A, B, C, D, F, S).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div>
              <label
                htmlFor="risk-threshold-input"
                className="km-label mb-1 block text-xs font-medium text-[#374151] dark:text-[#D1D5DB]"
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
                className="h-9 w-44 rounded-[6px] border border-[#dce1e8] dark:border-[#2A303C] bg-[#fafbfc] dark:bg-[#171B22] px-3 font-mono-digits text-sm font-semibold text-[#111827] dark:text-[#F3F4F6] focus:border-[#0071e3] dark:focus:border-[#C9A86A] focus:outline-none"
              />
            </div>

            <button
              type="button"
              onClick={() => setOnlyHighThreshold((v) => !v)}
              aria-pressed={onlyHighThreshold}
              className={`apple-btn-press mt-5 h-9 inline-flex items-center gap-1.5 rounded-[6px] border px-3 text-xs font-semibold tabular-nums ${
                onlyHighThreshold
                  ? 'border-[#DC2626]/60 bg-[#DC2626]/12 text-[#DC2626] dark:text-[#FCA5A5]'
                  : 'border-[#dce1e8] dark:border-[#2A303C] bg-[#fafbfc] dark:bg-[#171B22] text-[#374151] dark:text-[#D1D5DB]'
              }`}
            >
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              <span>Exceeds Cap ({highThresholdCount})</span>
            </button>
          </div>
        </div>

        {/* 7-Channel Peak Liability Summary Strip (ហូ, A, B, C, D, F, S) */}
        <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4 md:grid-cols-7">
          {ALL_POSTS.map((post) => {
            const pStat = postTotals[post];
            const isSelected = channelFilter === post;
            return (
              <button
                key={post}
                type="button"
                onClick={() => setChannelFilter(isSelected ? 'ALL' : post)}
                className={`apple-btn-press rounded-[6px] border p-3 text-left ${
                  isSelected
                    ? 'border-[#0066cc] bg-[#0066cc] text-white dark:border-[#C9A86A] dark:bg-[rgba(201,168,106,0.14)] dark:text-[#C9A86A]'
                    : 'border-[#dce1e8] dark:border-[#2A303C] bg-[#f4f6f9] dark:bg-[#171B22] text-[#111827] dark:text-[#F3F4F6]'
                }`}
              >
                <div className="km-label text-[11px] font-semibold opacity-80">
                  {POST_LABELS[post].en}
                </div>
                <div className="mt-1 font-mono-digits text-base font-bold">
                  {formatKHR(pStat.maxLiabilityKHR)}
                </div>
                <div className="mt-0.5 text-[11px] opacity-70 tabular-nums">
                  Peak single liability
                </div>
              </button>
            );
          })}

          <button
            type="button"
            onClick={() =>
              setChannelFilter(channelFilter === 'STANDARD' ? 'ALL' : 'STANDARD')
            }
            className={`apple-btn-press rounded-[6px] border p-3 text-left ${
              channelFilter === 'STANDARD'
                ? 'border-[#0066cc] bg-[#0066cc] text-white dark:border-[#C9A86A] dark:bg-[rgba(201,168,106,0.14)] dark:text-[#C9A86A]'
                : 'border-[#dce1e8] dark:border-[#2A303C] bg-[#f4f6f9] dark:bg-[#171B22] text-[#111827] dark:text-[#F3F4F6]'
            }`}
          >
            <div className="km-label text-[11px] font-semibold opacity-80">Standard (S)</div>
            <div className="mt-1 font-mono-digits text-base font-bold">
              {formatKHR(postTotals.STANDARD.maxLiabilityKHR)}
            </div>
            <div className="mt-0.5 text-[11px] opacity-70 tabular-nums">
              Peak single liability
            </div>
          </button>
        </div>
      </section>

      {/* Filters & Allocation Table */}
      <section className="ledger-card rounded-[6px] border border-[#dce1e8] dark:border-[#222730] bg-white dark:bg-[#12151A] p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[#edf0f5] dark:border-[#222730] pb-3.5">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex flex-wrap items-center gap-0.5 rounded-[6px] border border-[#dce1e8] dark:border-[#2A303C] bg-[#f4f6f9] dark:bg-[#171B22] p-0.5">
              <button
                type="button"
                onClick={() => setChannelFilter('ALL')}
                className={`apple-btn-press h-8 rounded-[5px] px-2.5 text-xs font-semibold ${
                  channelFilter === 'ALL'
                    ? 'bg-[#0066cc] text-white dark:bg-[rgba(201,168,106,0.14)] dark:text-[#C9A86A]'
                    : 'text-[#374151] dark:text-[#7D8590]'
                }`}
              >
                All
              </button>
              {ALL_POSTS.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setChannelFilter(p)}
                  className={`apple-btn-press km-label h-8 min-w-[32px] rounded-[5px] px-2 text-xs font-semibold ${
                    channelFilter === p
                      ? 'bg-[#0066cc] text-white dark:bg-[rgba(201,168,106,0.14)] dark:text-[#C9A86A]'
                      : 'text-[#374151] dark:text-[#7D8590]'
                  }`}
                >
                  {formatPostBadge(p)}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setChannelFilter('STANDARD')}
                className={`apple-btn-press h-8 min-w-[32px] rounded-[5px] px-2 text-xs font-semibold ${
                  channelFilter === 'STANDARD'
                    ? 'bg-[#0066cc] text-white dark:bg-[rgba(201,168,106,0.14)] dark:text-[#C9A86A]'
                    : 'text-[#374151] dark:text-[#7D8590]'
                }`}
              >
                S
              </button>
            </div>

            <div className="flex items-center gap-0.5 rounded-[6px] border border-[#dce1e8] dark:border-[#2A303C] bg-[#f4f6f9] dark:bg-[#171B22] p-0.5">
              {(['ALL', 'TIER_2', 'TIER_3'] as const).map((tp) => (
                <button
                  key={tp}
                  type="button"
                  onClick={() => setTierFilter(tp)}
                  className={`apple-btn-press km-label h-8 rounded-[5px] px-2.5 text-xs font-semibold ${
                    tierFilter === tp
                      ? 'bg-[#0066cc] text-white dark:bg-[rgba(201,168,106,0.14)] dark:text-[#C9A86A]'
                      : 'text-[#374151] dark:text-[#7D8590]'
                  }`}
                >
                  {tp === 'ALL' ? 'Tier-2 + Tier-3' : formatSkuTierLabel(tp)}
                </button>
              ))}
            </div>
          </div>

          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#6b7280] dark:text-[#7D8590]" />
            <input
              type="text"
              value={searchNum}
              onChange={(e) => setSearchNum(e.target.value)}
              placeholder="Filter code (e.g. 68)..."
              className="h-9 rounded-[6px] border border-[#dce1e8] dark:border-[#2A303C] bg-[#fafbfc] dark:bg-[#171B22] pl-8 pr-3 font-mono-digits text-xs text-[#111827] dark:text-[#F3F4F6] focus:border-[#0071e3] dark:focus:border-[#C9A86A] focus:outline-none"
            />
          </div>
        </div>

        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[680px] text-left text-[13px]">
            <thead>
              <tr className="border-b border-[#dce1e8] dark:border-[#222730] text-[11px] font-semibold uppercase tracking-wider text-[#6b7280] dark:text-[#7D8590]">
                <th className="py-2 pr-3">Code</th>
                <th className="py-2 pr-3">Channel</th>
                <th className="py-2 pr-3">Tier</th>
                <th className="py-2 pr-3 text-right">Orders</th>
                <th className="py-2 pr-3 text-right">Total Unit Volume</th>
                <th className="py-2 pr-3 text-right">Projected Liability</th>
                <th className="py-2 text-right">Cap Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#edf0f5] dark:divide-[#222730]">
              {filteredExposures.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-xs text-[#6b7280] dark:text-[#7D8590]">
                    No allocation entries match your filters.
                  </td>
                </tr>
              ) : (
                filteredExposures.slice(0, 80).map((entry) => (
                  <tr
                    key={entry.key}
                    className={
                      entry.exceedsThreshold
                        ? 'bg-[#DC2626]/10'
                        : 'hover:bg-[#f4f6f9] dark:hover:bg-[#171B22]/70'
                    }
                  >
                    <td className="py-2 pr-3">
                      <span className="font-code-condensed inline-block rounded-[5px] border border-[#dce1e8] dark:border-[#2A303C] bg-[#fafbfc] dark:bg-[#171B22] px-2.5 py-0.5 text-xl font-extrabold tracking-wider text-[#111827] dark:text-[#F3F4F6]">
                        {entry.number}
                      </span>
                    </td>
                    <td className="py-2 pr-3 km-label text-sm font-semibold text-[#111827] dark:text-[#F3F4F6]">
                      {entry.allocationMode === 'STANDARD'
                        ? `S ${entry.regionId ?? 'S1'}`
                        : formatPostBadge(entry.post)}
                    </td>
                    <td className="py-2 pr-3 km-label text-xs font-medium text-[#6b7280] dark:text-[#7D8590]">
                      {formatSkuTierLabel(entry.skuTier)}
                    </td>
                    <td className="py-2 pr-3 text-right font-mono-digits text-sm text-[#374151] dark:text-[#D1D5DB]">
                      {entry.orderCount}
                    </td>
                    <td className="py-2 pr-3 text-right font-mono-digits text-sm font-semibold text-[#111827] dark:text-[#F3F4F6]">
                      {formatKHR(entry.totalUnitVolumeKHR)}
                    </td>
                    <td className="py-2 pr-3 text-right font-mono-digits">
                      <div
                        className={`text-sm font-bold ${
                          entry.exceedsThreshold
                            ? 'text-[#DC2626] dark:text-[#FCA5A5]'
                            : 'text-[#111827] dark:text-[#F3F4F6]'
                        }`}
                      >
                        {formatKHR(entry.projectedSettlementKHR)}
                      </div>
                      <div className="text-[11px] text-[#6b7280] dark:text-[#7D8590]">
                        {formatUSD(entry.projectedSettlementKHR, rate)}
                      </div>
                    </td>
                    <td className="py-2 text-right">
                      {entry.exceedsThreshold ? (
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#DC2626] dark:text-[#FCA5A5]">
                          <AlertTriangle className="h-3.5 w-3.5" />
                          EXCEEDS CAP
                        </span>
                      ) : (
                        <span className="text-xs font-semibold text-[#1F8F7A] dark:text-[#34D399]">
                          Nominal
                        </span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
          {filteredExposures.length > 80 && (
            <div className="mt-2.5 text-center text-xs text-[#6b7280] dark:text-[#7D8590]">
              Showing top 80 of {filteredExposures.length} active code allocations sorted by projected liability.
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
