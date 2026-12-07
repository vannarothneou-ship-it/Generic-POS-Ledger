import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Search } from 'lucide-react';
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

  const highThresholdCount = allExposures.filter((e) => e.exceedsThreshold).length;

  return (
    <div className="space-y-4">
      {/* Top Controls & Threshold Config */}
      <section className="ledger-card rounded-md border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] p-4 sm:p-5">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h2 className="apple-display km-label text-base font-semibold text-[#111827] dark:text-[#F3F4F6]">
              {bi('Allocation Monitor', 'តាមដានការបែងចែក និងកម្រិតកូដ', lang)}
            </h2>
            <p className="km-label text-xs text-[#6b7280] dark:text-[#8B93A1]">
              {bi(
                `Sorted by highest projected payout liability per post (${sessionPosts.join(', ')}, Lo).`,
                `តម្រៀបតាមទំហំសងខ្ពស់បំផុតតាមប៉ុស្តិ៍ (${sessionPosts.join(', ')}, Lo)។`,
                lang
              )}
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
                className="h-9 w-44 rounded-md border border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] px-3 font-mono-digits text-sm font-medium text-[#111827] dark:text-[#F3F4F6] focus:border-[#0071e3] dark:focus:border-[#C9A86A] focus:outline-none"
              />
            </div>

            <button
              type="button"
              onClick={() => setOnlyHighThreshold((v) => !v)}
              aria-pressed={onlyHighThreshold}
              className={`apple-btn-press km-label mt-5 h-9 inline-flex items-center gap-1.5 rounded-md border px-3 text-xs font-medium tabular-nums ${
                onlyHighThreshold
                  ? 'border-[#DC2626]/60 bg-[#DC2626]/12 text-[#DC2626] dark:text-[#FCA5A5]'
                  : 'border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] text-[#374151] dark:text-[#D1D5DB]'
              }`}
            >
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              <span>{bi('Exceeds Cap', 'លើសកម្រិត', lang)} ({highThresholdCount})</span>
            </button>
          </div>
        </div>

        {/* Channel Peak Liability Summary Strip (session-aware) */}
        <div
          className={`mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3 ${
            selectedSession === 'PM_1630' ? 'lg:grid-cols-4' : 'md:grid-cols-5'
          }`}
        >
          {sessionPosts.map((post) => {
            const pStat = postTotals[post];
            const isSelected = channelFilter === post;
            return (
              <button
                key={post}
                type="button"
                onClick={() => setChannelFilter(isSelected ? 'ALL' : post)}
                className={`apple-btn-press rounded-md border p-3 text-left ${
                  isSelected
                    ? 'border-[#0066cc] bg-[#0066cc] text-white dark:border-[#C9A86A] dark:bg-[rgba(201,168,106,0.14)] dark:text-[#C9A86A]'
                    : 'border-[#dce1e8] dark:border-[#262B36] bg-[#f4f6f9] dark:bg-[#1E232D] text-[#111827] dark:text-[#F3F4F6]'
                }`}
              >
                <div className="km-label text-[11px] font-medium opacity-80">
                  {lang === 'KM' ? POST_LABELS[post].km : POST_LABELS[post].en}
                </div>
                <div className="mt-1 font-mono-digits text-base font-semibold">
                  {formatKHR(pStat.maxLiabilityKHR)}
                </div>
                <div className="km-label mt-0.5 text-[11px] opacity-70 tabular-nums">
                  {bi('Peak single payout', 'សងអតិបរមាមួយលេខ', lang)}
                </div>
              </button>
            );
          })}

          <button
            type="button"
            onClick={() =>
              setChannelFilter(channelFilter === 'LO' ? 'ALL' : 'LO')
            }
            className={`apple-btn-press rounded-md border p-3 text-left ${
              channelFilter === 'LO'
                ? 'border-[#0066cc] bg-[#0066cc] text-white dark:border-[#C9A86A] dark:bg-[rgba(201,168,106,0.14)] dark:text-[#C9A86A]'
                : 'border-[#dce1e8] dark:border-[#262B36] bg-[#f4f6f9] dark:bg-[#1E232D] text-[#111827] dark:text-[#F3F4F6]'
            }`}
          >
            <div className="km-label text-[11px] font-medium opacity-80">Lo (ឡូ)</div>
            <div className="mt-1 font-mono-digits text-base font-semibold">
              {formatKHR(postTotals.LO.maxLiabilityKHR)}
            </div>
            <div className="km-label mt-0.5 text-[11px] opacity-70 tabular-nums">
              {bi('Peak per-hit payout', 'សងអតិបរមាក្នុងមួយប៉ុស្តិ៍', lang)}
            </div>
          </button>
        </div>
      </section>

      {/* Filters & Allocation Table */}
      <section className="ledger-card rounded-md border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[#edf0f5] dark:border-[#262B36] pb-3.5">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex flex-wrap items-center gap-0.5 rounded-md border border-[#dce1e8] dark:border-[#262B36] bg-[#f4f6f9] dark:bg-[#1E232D] p-0.5">
              <button
                type="button"
                onClick={() => setChannelFilter('ALL')}
                className={`apple-btn-press km-label h-8 rounded-[5px] px-2.5 text-xs font-medium ${
                  channelFilter === 'ALL'
                    ? 'bg-[#0066cc] text-white dark:bg-[rgba(201,168,106,0.14)] dark:text-[#C9A86A]'
                    : 'text-[#374151] dark:text-[#8B93A1]'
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
                      ? 'bg-[#0066cc] text-white dark:bg-[rgba(201,168,106,0.14)] dark:text-[#C9A86A]'
                      : 'text-[#374151] dark:text-[#8B93A1]'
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
                    ? 'bg-[#0066cc] text-white dark:bg-[rgba(201,168,106,0.14)] dark:text-[#C9A86A]'
                    : 'text-[#374151] dark:text-[#8B93A1]'
                }`}
              >
                Lo
              </button>
            </div>

            <div className="flex items-center gap-0.5 rounded-md border border-[#dce1e8] dark:border-[#262B36] bg-[#f4f6f9] dark:bg-[#1E232D] p-0.5">
              {(['ALL', 'TIER_2', 'TIER_3'] as const).map((tp) => (
                <button
                  key={tp}
                  type="button"
                  onClick={() => setTierFilter(tp)}
                  className={`apple-btn-press km-label h-8 rounded-[5px] px-2.5 text-xs font-medium ${
                    tierFilter === tp
                      ? 'bg-[#0066cc] text-white dark:bg-[rgba(201,168,106,0.14)] dark:text-[#C9A86A]'
                      : 'text-[#374151] dark:text-[#8B93A1]'
                  }`}
                >
                  {tp === 'ALL' ? '2D + 3D' : formatSkuTierLabel(tp)}
                </button>
              ))}
            </div>
          </div>

          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#6b7280] dark:text-[#8B93A1]" />
            <input
              type="text"
              value={searchNum}
              onChange={(e) => setSearchNum(e.target.value)}
              placeholder={bi('Filter number (e.g. 68)...', 'ច្រោះតាមលេខ (ឧ. 68)...', lang)}
              className="h-9 rounded-md border border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] pl-8 pr-3 font-mono-digits text-xs text-[#111827] dark:text-[#F3F4F6] focus:border-[#0071e3] dark:focus:border-[#C9A86A] focus:outline-none"
            />
          </div>
        </div>

        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[680px] text-left text-[13px]">
            <thead>
              <tr className="km-label border-b border-[#dce1e8] dark:border-[#262B36] text-[11px] font-semibold uppercase tracking-wider text-[#6b7280] dark:text-[#8B93A1]">
                <th className="py-2 pr-3">{bi('Number', 'លេខ', lang)}</th>
                <th className="py-2 pr-3">{bi('Post / Mode', 'ប៉ុស្តិ៍ / ប្រភេទ', lang)}</th>
                <th className="py-2 pr-3">{bi('Type', 'ខ្ទង់', lang)}</th>
                <th className="py-2 pr-3 text-right">{bi('Tickets', 'សំបុត្រ', lang)}</th>
                <th className="py-2 pr-3 text-right">{bi('Total Bet Volume', 'ទឹកប្រាក់សរុប', lang)}</th>
                <th className="py-2 pr-3 text-right">{bi('Projected Payout', 'ប្រាក់សងប៉ាន់ស្មាន', lang)}</th>
                <th className="py-2 text-right">{bi('Cap Status', 'ស្ថានភាពកម្រិត', lang)}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#edf0f5] dark:divide-[#262B36]">
              {filteredExposures.length === 0 ? (
                <tr>
                  <td colSpan={7} className="km-label py-8 text-center text-xs text-[#6b7280] dark:text-[#8B93A1]">
                    {bi('No allocation entries match your filters.', 'គ្មានទិន្នន័យត្រូវនឹងការច្រោះទេ។', lang)}
                  </td>
                </tr>
              ) : (
                filteredExposures.slice(0, 80).map((entry) => (
                  <tr
                    key={entry.key}
                    className={
                      entry.exceedsThreshold
                        ? 'bg-[#DC2626]/10'
                        : 'hover:bg-[#f4f6f9] dark:hover:bg-[#1E232D]/70'
                    }
                  >
                    <td className="py-2 pr-3">
                      <span className="font-mono-digits inline-block rounded-md border border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] px-2.5 py-0.5 text-base font-medium tracking-wide text-[#111827] dark:text-[#F3F4F6]">
                        {entry.number}
                      </span>
                    </td>
                    <td className="py-2 pr-3 km-label text-sm font-medium text-[#111827] dark:text-[#F3F4F6]">
                      {entry.allocationMode === 'LO'
                        ? 'Lo (ឡូ)'
                        : formatPostBadge(entry.post)}
                    </td>
                    <td className="py-2 pr-3 km-label text-xs font-normal text-[#6b7280] dark:text-[#8B93A1]">
                      {formatSkuTierLabel(entry.skuTier)}
                    </td>
                    <td className="py-2 pr-3 text-right font-mono-digits text-sm text-[#374151] dark:text-[#D1D5DB]">
                      {entry.orderCount}
                    </td>
                    <td className="py-2 pr-3 text-right font-mono-digits text-sm font-medium text-[#111827] dark:text-[#F3F4F6]">
                      {formatKHR(entry.totalUnitVolumeKHR)}
                    </td>
                    <td className="py-2 pr-3 text-right font-mono-digits">
                      <div
                        className={`text-sm font-medium ${
                          entry.exceedsThreshold
                            ? 'text-[#DC2626] dark:text-[#FCA5A5]'
                            : 'text-[#111827] dark:text-[#F3F4F6]'
                        }`}
                      >
                        {formatKHR(entry.projectedSettlementKHR)}
                      </div>
                      <div className="text-[11px] text-[#6b7280] dark:text-[#8B93A1]">
                        {formatUSD(entry.projectedSettlementKHR, rate)}
                      </div>
                    </td>
                    <td className="py-2 text-right">
                      {entry.exceedsThreshold ? (
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-[#DC2626] dark:text-[#FCA5A5]">
                          <AlertTriangle className="h-3.5 w-3.5" />
                          EXCEEDS CAP
                        </span>
                      ) : (
                        <span className="text-xs font-medium text-[#1F8F7A] dark:text-[#34D399]">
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
            <div className="mt-2.5 text-center text-xs text-[#6b7280] dark:text-[#8B93A1]">
              Showing top 80 of {filteredExposures.length} active number allocations sorted by projected payout.
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
