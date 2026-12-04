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

  const [postFilter, setPostFilter] = useState<PostId | 'ALL'>('ALL');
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
      if (postFilter !== 'ALL' && e.post !== postFilter) return false;
      if (typeFilter !== 'ALL' && e.betType !== typeFilter) return false;
      if (onlyHighRisk && !e.exceedsThreshold) return false;
      if (q && !e.number.includes(q)) return false;
      return true;
    });
  }, [allExposures, postFilter, typeFilter, onlyHighRisk, searchNum]);

  const highRiskCount = allExposures.filter((e) => e.exceedsThreshold).length;

  return (
    <div className="space-y-6">
      {/* Top Controls & Threshold Config */}
      <section className="ledger-card rounded-[18px] border border-[#e0e0e0] dark:border-[#3a3a3d] bg-white dark:bg-[#272729] p-5">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h2 className="apple-display text-lg font-semibold text-[#1d1d1f] dark:text-white">
              {bi('Number Exposure & Risk Monitor', 'ត្រួតពិនិត្យហានិភ័យលេខ (កាន់លេខ / កាត់លេខ)', lang)}
            </h2>
            <p className="text-sm text-[#7a7a7a] dark:text-[#cccccc]">
              Sorted by highest potential payout liability per post across active tickets.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div>
              <label
                htmlFor="risk-threshold-input"
                className="mb-1 block text-xs font-semibold text-[#333333] dark:text-[#cccccc]"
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
                className="min-h-[44px] w-44 rounded-[11px] border border-[#e0e0e0] dark:border-[#3a3a3d] bg-[#fafafc] dark:bg-[#2a2a2c] px-3 py-2 font-mono-digits text-sm font-semibold text-[#1d1d1f] dark:text-white focus:border-[#0071e3] focus:outline-none"
              />
            </div>

            <button
              type="button"
              onClick={() => setOnlyHighRisk((v) => !v)}
              aria-pressed={onlyHighRisk}
              className={`apple-btn-press mt-5 min-h-[44px] inline-flex items-center gap-2 rounded-full border px-4 py-2 text-sm font-semibold ${
                onlyHighRisk
                  ? 'border-red-400 dark:border-red-700 bg-red-50 dark:bg-red-950/60 text-red-900 dark:text-red-200'
                  : 'border-[#e0e0e0] dark:border-[#3a3a3d] bg-[#fafafc] dark:bg-[#2a2a2c] text-[#333333] dark:text-[#cccccc] hover:bg-[#f5f5f7] dark:hover:bg-[#3a3a3d]'
              }`}
            >
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>High Risk Only ({highRiskCount})</span>
            </button>
          </div>
        </div>

        {/* 5-Post Peak Liability Summary Strip */}
        <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-5">
          {ALL_POSTS.map((post) => {
            const pStat = postTotals[post];
            const isSelected = postFilter === post;
            return (
              <button
                key={post}
                type="button"
                onClick={() => setPostFilter(isSelected ? 'ALL' : post)}
                className={`apple-btn-press rounded-[14px] border p-3.5 text-left ${
                  isSelected
                    ? 'border-[#0066cc] bg-[#0066cc] text-white'
                    : 'border-[#e0e0e0] dark:border-[#3a3a3d] bg-[#f5f5f7] dark:bg-[#2a2a2c] text-[#1d1d1f] dark:text-white hover:bg-[#ebebef] dark:hover:bg-[#3a3a3d]'
                }`}
              >
                <div className="text-xs font-semibold opacity-80">
                  {POST_LABELS[post].en}
                </div>
                <div className="mt-1 font-mono-digits text-base font-semibold">
                  {formatKHR(pStat.maxPayoutKHR)}
                </div>
                <div className="mt-0.5 text-xs opacity-75 tabular-nums">
                  Max 1-hit liability
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Filters & Exposure Table */}
      <section className="ledger-card rounded-[18px] border border-[#e0e0e0] dark:border-[#3a3a3d] bg-white dark:bg-[#272729] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#f0f0f0] dark:border-[#3a3a3d] pb-4">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 rounded-full border border-[#e0e0e0] dark:border-[#3a3a3d] bg-[#f5f5f7] dark:bg-[#2a2a2c] p-1">
              <button
                type="button"
                onClick={() => setPostFilter('ALL')}
                className={`apple-btn-press min-h-[38px] rounded-full px-3.5 py-1.5 text-xs font-semibold ${
                  postFilter === 'ALL'
                    ? 'bg-[#0066cc] text-white'
                    : 'text-[#333333] dark:text-[#cccccc]'
                }`}
              >
                All Posts
              </button>
              {ALL_POSTS.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setPostFilter(p)}
                  className={`apple-btn-press min-h-[38px] rounded-full px-3 py-1.5 text-xs font-semibold ${
                    postFilter === p
                      ? 'bg-[#0066cc] text-white'
                      : 'text-[#333333] dark:text-[#cccccc]'
                  }`}
                >
                  {formatPostBadge(p)}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1 rounded-full border border-[#e0e0e0] dark:border-[#3a3a3d] bg-[#f5f5f7] dark:bg-[#2a2a2c] p-1">
              {(['ALL', '2D', '3D'] as const).map((tp) => (
                <button
                  key={tp}
                  type="button"
                  onClick={() => setTypeFilter(tp)}
                  className={`apple-btn-press min-h-[38px] rounded-full px-3 py-1.5 text-xs font-semibold ${
                    typeFilter === tp
                      ? 'bg-[#0066cc] text-white'
                      : 'text-[#333333] dark:text-[#cccccc]'
                  }`}
                >
                  {tp === 'ALL' ? '2 លេខ + 3 លេខ' : formatBetTypeLabel(tp)}
                </button>
              ))}
            </div>
          </div>

          <div className="relative">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#7a7a7a]" />
            <input
              type="text"
              value={searchNum}
              onChange={(e) => setSearchNum(e.target.value)}
              placeholder="Filter number (e.g. 68)..."
              className="min-h-[44px] rounded-full border border-[#e0e0e0] dark:border-[#3a3a3d] bg-[#fafafc] dark:bg-[#2a2a2c] pl-10 pr-4 py-2 font-mono-digits text-sm text-[#1d1d1f] dark:text-white focus:border-[#0071e3] focus:outline-none"
            />
          </div>
        </div>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[680px] text-left text-sm">
            <thead>
              <tr className="border-b border-[#e0e0e0] dark:border-[#3a3a3d] text-xs font-semibold text-[#7a7a7a] dark:text-[#cccccc]">
                <th className="py-3 pr-3">Number</th>
                <th className="py-3 pr-3">Post</th>
                <th className="py-3 pr-3">Type</th>
                <th className="py-3 pr-3 text-right">Tickets</th>
                <th className="py-3 pr-3 text-right">Total Unit Stake</th>
                <th className="py-3 pr-3 text-right">Potential Payout</th>
                <th className="py-3 text-right">Risk Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#f0f0f0] dark:divide-[#3a3a3d]">
              {filteredExposures.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-[#7a7a7a] dark:text-[#cccccc]">
                    No number exposure entries match your filters.
                  </td>
                </tr>
              ) : (
                filteredExposures.slice(0, 80).map((entry) => (
                  <tr
                    key={entry.key}
                    className={
                      entry.exceedsThreshold
                        ? 'bg-red-50/70 dark:bg-red-950/30'
                        : 'hover:bg-[#f5f5f7] dark:hover:bg-[#2a2a2c]'
                    }
                  >
                    <td className="py-2.5 pr-3">
                      <span className="font-mono-digits inline-block rounded-[8px] border border-[#e0e0e0] dark:border-[#3a3a3d] bg-[#fafafc] dark:bg-[#1d1d1f] px-2.5 py-1 text-base font-semibold tracking-wider text-[#1d1d1f] dark:text-white">
                        {entry.number}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3 font-semibold text-[#1d1d1f] dark:text-white">
                      {formatPostBadge(entry.post)}
                    </td>
                    <td className="py-2.5 pr-3 text-xs font-semibold text-[#7a7a7a] dark:text-[#cccccc]">
                      {formatBetTypeLabel(entry.betType)}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono-digits text-[#333333] dark:text-[#cccccc]">
                      {entry.ticketCount}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono-digits font-semibold text-[#1d1d1f] dark:text-white">
                      {formatKHR(entry.totalUnitStakeKHR)}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono-digits">
                      <div
                        className={`font-semibold ${
                          entry.exceedsThreshold
                            ? 'text-red-800 dark:text-red-300'
                            : 'text-[#1d1d1f] dark:text-white'
                        }`}
                      >
                        {formatKHR(entry.potentialPayoutKHR)}
                      </div>
                      <div className="text-xs text-[#7a7a7a] dark:text-[#cccccc]">
                        {formatUSD(entry.potentialPayoutKHR, rate)}
                      </div>
                    </td>
                    <td className="py-2.5 text-right">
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
            <div className="mt-3 text-center text-xs text-[#7a7a7a] dark:text-[#cccccc]">
              Showing top 80 of {filteredExposures.length} active number combinations sorted by highest payout liability.
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
