import React, { useMemo, useState } from 'react';
import { AlertTriangle, Search } from 'lucide-react';
import {
  ALL_POSTS,
  AppSettings,
  BetType,
  POST_LABELS,
  PostId,
  Ticket,
} from '../types/lottery';
import {
  bi,
  formatBetTypeLabel,
  formatKHR,
  formatPostBadge,
  formatUSD,
} from '../utils/formatters';
import { computeSessionExposure, getPostExposureTotals } from '../utils/riskEngine';

interface ExposureModuleProps {
  sessionTickets: Ticket[];
  settings: AppSettings;
  onUpdateThreshold: (thresholdKHR: number) => void;
}

export const ExposureModule: React.FC<ExposureModuleProps> = ({
  sessionTickets,
  settings,
  onUpdateThreshold,
}) => {
  const lang = settings.languageMode;
  const rate = settings.exchangeRateKHRPerUSD;

  const [channelFilter, setChannelFilter] = useState<PostId | 'ALL' | 'LO'>('ALL');
  const [typeFilter, setTypeFilter] = useState<BetType | 'ALL'>('ALL');
  const [searchNum, setSearchNum] = useState<string>('');
  const [onlyHighRisk, setOnlyHighRisk] = useState<boolean>(false);

  const allExposures = useMemo(
    () => computeSessionExposure(sessionTickets, settings.riskAlertThresholdKHR),
    [sessionTickets, settings.riskAlertThresholdKHR]
  );

  const postTotals = useMemo(() => getPostExposureTotals(allExposures), [allExposures]);

  const filteredExposures = useMemo(() => {
    const q = searchNum.trim();
    return allExposures.filter((e) => {
      if (channelFilter === 'LO') {
        if (e.betMode !== 'LO') return false;
      } else if (channelFilter !== 'ALL') {
        if (e.betMode === 'LO' || e.post !== channelFilter) return false;
      }
      if (typeFilter !== 'ALL' && e.betType !== typeFilter) return false;
      if (onlyHighRisk && !e.exceedsThreshold) return false;
      if (q && !e.number.includes(q)) return false;
      return true;
    });
  }, [allExposures, channelFilter, typeFilter, onlyHighRisk, searchNum]);

  const highRiskCount = allExposures.filter((e) => e.exceedsThreshold).length;

  return (
    <div className="space-y-6">
      {/* Top Controls & Threshold Config */}
      <section className="ledger-card rounded-[18px] border border-[#dce1e8] dark:border-[#2A303C] bg-white dark:bg-[#181e29] p-5">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h2 className="apple-display km-label text-lg font-semibold text-[#111827] dark:text-white">
              {bi('Code Exposure & Risk Monitor', 'ត្រួតពិនិត្យហានិភ័យលេខ (កាន់លេខ / កាត់លេខ)', lang)}
            </h2>
            <p className="text-sm text-[#6b7280] dark:text-[#94a3b8]">
              Sorted by highest potential payout liability per channel (ហូ, A, B, C, D, F, Lo).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div>
              <label
                htmlFor="risk-threshold-input"
                className="km-label mb-1 block text-xs font-semibold text-[#374151] dark:text-[#e2e8f0]"
              >
                {bi('Risk Alert Threshold (KHR)', 'កម្រិតព្រមានហានិភ័យ (រៀល)', lang)}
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
                className="min-h-[44px] w-48 rounded-[11px] border border-[#dce1e8] dark:border-[#374151] bg-[#fafbfc] dark:bg-[#1f2634] px-3 py-2 font-mono-digits text-base font-semibold text-[#111827] dark:text-white focus:border-[#0071e3] focus:outline-none"
              />
            </div>

            <button
              type="button"
              onClick={() => setOnlyHighRisk((v) => !v)}
              aria-pressed={onlyHighRisk}
              className={`apple-btn-press mt-5 min-h-[44px] inline-flex items-center gap-2 rounded-full border px-4 py-2 text-sm font-semibold tabular-nums ${
                onlyHighRisk
                  ? 'border-red-400 dark:border-red-700 bg-red-50 dark:bg-red-950/60 text-red-900 dark:text-red-200'
                  : 'border-[#dce1e8] dark:border-[#374151] bg-[#fafbfc] dark:bg-[#1f2634] text-[#374151] dark:text-[#e2e8f0] hover:bg-[#f4f6f9] dark:hover:bg-[#262f40]'
              }`}
            >
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>High Risk Only ({highRiskCount})</span>
            </button>
          </div>
        </div>

        {/* 7-Channel Peak Liability Summary Strip (ហូ, A, B, C, D, F, Lo) */}
        <div className="mt-5 grid grid-cols-2 gap-2.5 sm:grid-cols-4 md:grid-cols-7">
          {ALL_POSTS.map((post) => {
            const pStat = postTotals[post];
            const isSelected = channelFilter === post;
            return (
              <button
                key={post}
                type="button"
                onClick={() => setChannelFilter(isSelected ? 'ALL' : post)}
                className={`apple-btn-press min-h-[44px] rounded-[14px] border p-3.5 text-left ${
                  isSelected
                    ? 'border-[#0066cc] bg-[#0066cc] text-white'
                    : 'border-[#dce1e8] dark:border-[#374151] bg-[#f4f6f9] dark:bg-[#1f2634] text-[#111827] dark:text-white hover:bg-[#eaedf3] dark:hover:bg-[#262f40]'
                }`}
              >
                <div className="km-label text-xs font-semibold opacity-85">
                  {POST_LABELS[post].en}
                </div>
                <div className="mt-1.5 font-mono-digits text-lg sm:text-xl font-bold">
                  {formatKHR(pStat.maxPayoutKHR)}
                </div>
                <div className="mt-0.5 text-xs opacity-75 tabular-nums">
                  Max 1-hit liability
                </div>
              </button>
            );
          })}

          <button
            type="button"
            onClick={() => setChannelFilter(channelFilter === 'LO' ? 'ALL' : 'LO')}
            className={`apple-btn-press min-h-[44px] rounded-[14px] border p-3.5 text-left ${
              channelFilter === 'LO'
                ? 'border-[#0066cc] bg-[#0066cc] text-white'
                : 'border-[#dce1e8] dark:border-[#374151] bg-[#f4f6f9] dark:bg-[#1f2634] text-[#111827] dark:text-white hover:bg-[#eaedf3] dark:hover:bg-[#262f40]'
            }`}
          >
            <div className="km-label text-xs font-semibold opacity-85">ឡូ (Lo)</div>
            <div className="mt-1.5 font-mono-digits text-lg sm:text-xl font-bold">
              {formatKHR(postTotals.LO.maxPayoutKHR)}
            </div>
            <div className="mt-0.5 text-xs opacity-75 tabular-nums">
              Max 1-hit liability
            </div>
          </button>
        </div>
      </section>

      {/* Filters & Exposure Table */}
      <section className="ledger-card rounded-[18px] border border-[#dce1e8] dark:border-[#2A303C] bg-white dark:bg-[#181e29] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#edf0f5] dark:border-[#2A303C] pb-4">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex flex-wrap items-center gap-1 rounded-full border border-[#dce1e8] dark:border-[#374151] bg-[#f4f6f9] dark:bg-[#1f2634] p-1">
              <button
                type="button"
                onClick={() => setChannelFilter('ALL')}
                className={`apple-btn-press min-h-[44px] rounded-full px-3.5 py-1.5 text-xs font-semibold ${
                  channelFilter === 'ALL'
                    ? 'bg-[#0066cc] text-white'
                    : 'text-[#374151] dark:text-[#e2e8f0]'
                }`}
              >
                All Channels
              </button>
              {ALL_POSTS.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setChannelFilter(p)}
                  className={`apple-btn-press km-label min-h-[44px] min-w-[44px] rounded-full px-3 py-1.5 text-xs font-semibold ${
                    channelFilter === p
                      ? 'bg-[#0066cc] text-white'
                      : 'text-[#374151] dark:text-[#e2e8f0]'
                  }`}
                >
                  {formatPostBadge(p)}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setChannelFilter('LO')}
                className={`apple-btn-press km-label min-h-[44px] min-w-[44px] rounded-full px-3 py-1.5 text-xs font-semibold ${
                  channelFilter === 'LO'
                    ? 'bg-[#0066cc] text-white'
                    : 'text-[#374151] dark:text-[#e2e8f0]'
                }`}
              >
                ឡូ
              </button>
            </div>

            <div className="flex items-center gap-1 rounded-full border border-[#dce1e8] dark:border-[#374151] bg-[#f4f6f9] dark:bg-[#1f2634] p-1">
              {(['ALL', '2D', '3D'] as const).map((tp) => (
                <button
                  key={tp}
                  type="button"
                  onClick={() => setTypeFilter(tp)}
                  className={`apple-btn-press km-label min-h-[44px] rounded-full px-3.5 py-1.5 text-xs font-semibold ${
                    typeFilter === tp
                      ? 'bg-[#0066cc] text-white'
                      : 'text-[#374151] dark:text-[#e2e8f0]'
                  }`}
                >
                  {tp === 'ALL' ? '2 លេខ + 3 លេខ' : formatBetTypeLabel(tp)}
                </button>
              ))}
            </div>
          </div>

          <div className="relative">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6b7280]" />
            <input
              type="text"
              value={searchNum}
              onChange={(e) => setSearchNum(e.target.value)}
              placeholder="Filter code (e.g. 68)..."
              className="min-h-[44px] rounded-full border border-[#dce1e8] dark:border-[#374151] bg-[#fafbfc] dark:bg-[#1f2634] pl-10 pr-4 py-2 font-mono-digits text-sm text-[#111827] dark:text-white focus:border-[#0071e3] focus:outline-none"
            />
          </div>
        </div>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[680px] text-left text-sm">
            <thead>
              <tr className="border-b border-[#dce1e8] dark:border-[#374151] text-xs font-semibold text-[#6b7280] dark:text-[#94a3b8]">
                <th className="py-3 pr-3">Code</th>
                <th className="py-3 pr-3">Channel</th>
                <th className="py-3 pr-3">Type</th>
                <th className="py-3 pr-3 text-right">Orders</th>
                <th className="py-3 pr-3 text-right">Total Unit Stake</th>
                <th className="py-3 pr-3 text-right">Potential Payout</th>
                <th className="py-3 text-right">Risk Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#edf0f5] dark:divide-[#2A303C]">
              {filteredExposures.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-[#6b7280] dark:text-[#94a3b8]">
                    No code exposure entries match your filters.
                  </td>
                </tr>
              ) : (
                filteredExposures.slice(0, 80).map((entry) => (
                  <tr
                    key={entry.key}
                    className={
                      entry.exceedsThreshold
                        ? 'bg-red-50/70 dark:bg-red-950/30'
                        : 'hover:bg-[#f4f6f9] dark:hover:bg-[#1f2634]'
                    }
                  >
                    <td className="py-3 pr-3">
                      <span className="font-code-condensed inline-block rounded-[8px] border border-[#dce1e8] dark:border-[#374151] bg-[#fafbfc] dark:bg-[#111620] px-3.5 py-1 text-2xl font-extrabold tracking-wider text-[#111827] dark:text-white">
                        {entry.number}
                      </span>
                    </td>
                    <td className="py-3 pr-3 km-label text-base font-semibold text-[#111827] dark:text-white">
                      {entry.betMode === 'LO'
                        ? `ឡូ ${entry.stationId ?? 'S1'}`
                        : formatPostBadge(entry.post)}
                    </td>
                    <td className="py-3 pr-3 km-label text-xs font-semibold text-[#6b7280] dark:text-[#94a3b8]">
                      {formatBetTypeLabel(entry.betType)}
                    </td>
                    <td className="py-3 pr-3 text-right font-mono-digits text-base text-[#374151] dark:text-[#e2e8f0]">
                      {entry.ticketCount}
                    </td>
                    <td className="py-3 pr-3 text-right font-mono-digits text-base font-semibold text-[#111827] dark:text-white">
                      {formatKHR(entry.totalUnitStakeKHR)}
                    </td>
                    <td className="py-3 pr-3 text-right font-mono-digits">
                      <div
                        className={`text-base font-bold ${
                          entry.exceedsThreshold
                            ? 'text-red-800 dark:text-red-300'
                            : 'text-[#111827] dark:text-white'
                        }`}
                      >
                        {formatKHR(entry.potentialPayoutKHR)}
                      </div>
                      <div className="text-xs text-[#6b7280] dark:text-[#94a3b8]">
                        {formatUSD(entry.potentialPayoutKHR, rate)}
                      </div>
                    </td>
                    <td className="py-3 text-right">
                      {entry.exceedsThreshold ? (
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-red-800 dark:text-red-300">
                          <AlertTriangle className="h-3.5 w-3.5" />
                          EXCEEDS CAP
                        </span>
                      ) : (
                        <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">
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
            <div className="mt-3 text-center text-xs text-[#6b7280] dark:text-[#94a3b8]">
              Showing top 80 of {filteredExposures.length} active code combinations sorted by highest payout liability.
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
