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
import { bi, formatKHR, formatPostBadge, formatUSD } from '../utils/formatters';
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
      <section className="ledger-card rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h2 className="text-lg font-bold text-slate-900">
              {bi('Number Exposure & Risk Monitor', 'ត្រួតពិនិត្យហានិភ័យលេខ (កាន់លេខ / កាត់លេខ)', lang)}
            </h2>
            <p className="text-sm text-slate-600">
              Sorted by highest potential payout liability per post across active tickets.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div>
              <label
                htmlFor="risk-threshold-input"
                className="mb-1 block text-xs font-semibold text-slate-700"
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
                className="min-h-[44px] w-44 rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono-digits text-sm font-bold text-slate-900"
              />
            </div>

            <button
              type="button"
              onClick={() => setOnlyHighRisk((v) => !v)}
              aria-pressed={onlyHighRisk}
              className={`mt-5 min-h-[44px] inline-flex items-center gap-2 rounded-lg border px-3.5 py-2 text-sm font-semibold transition-colors ${
                onlyHighRisk
                  ? 'border-red-400 bg-red-50 text-red-900'
                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span>
                High Risk Only ({highRiskCount})
              </span>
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
                className={`rounded-xl border p-3.5 text-left transition-colors ${
                  isSelected
                    ? 'border-slate-900 bg-slate-900 text-white'
                    : 'border-slate-200 bg-slate-50 text-slate-900 hover:bg-slate-100'
                }`}
              >
                <div className="text-xs font-semibold opacity-80">
                  {POST_LABELS[post].en}
                </div>
                <div className="mt-1 font-mono-digits text-base font-bold">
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
      <section className="ledger-card rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-100 p-1">
              <button
                type="button"
                onClick={() => setPostFilter('ALL')}
                className={`min-h-[40px] rounded-md px-3 py-1.5 text-xs font-semibold ${
                  postFilter === 'ALL'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600'
                }`}
              >
                All Posts
              </button>
              {ALL_POSTS.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setPostFilter(p)}
                  className={`min-h-[40px] rounded-md px-3 py-1.5 text-xs font-semibold ${
                    postFilter === p
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600'
                  }`}
                >
                  {formatPostBadge(p)}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-100 p-1">
              {(['ALL', '2D', '3D'] as const).map((tp) => (
                <button
                  key={tp}
                  type="button"
                  onClick={() => setTypeFilter(tp)}
                  className={`min-h-[40px] rounded-md px-3 py-1.5 text-xs font-semibold ${
                    typeFilter === tp
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600'
                  }`}
                >
                  {tp === 'ALL' ? '2D + 3D' : tp}
                </button>
              ))}
            </div>
          </div>

          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchNum}
              onChange={(e) => setSearchNum(e.target.value)}
              placeholder="Filter number (e.g. 68)..."
              className="min-h-[44px] rounded-lg border border-slate-300 bg-white pl-9 pr-3 py-2 font-mono-digits text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
            />
          </div>
        </div>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[680px] text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs font-semibold text-slate-600">
                <th className="py-3 pr-3">Number</th>
                <th className="py-3 pr-3">Post</th>
                <th className="py-3 pr-3">Type</th>
                <th className="py-3 pr-3 text-right">Tickets</th>
                <th className="py-3 pr-3 text-right">Total Unit Stake</th>
                <th className="py-3 pr-3 text-right">Potential Payout</th>
                <th className="py-3 text-right">Risk Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredExposures.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-slate-500">
                    No number exposure entries match your filters.
                  </td>
                </tr>
              ) : (
                filteredExposures.slice(0, 80).map((entry) => (
                  <tr
                    key={entry.key}
                    className={
                      entry.exceedsThreshold ? 'bg-red-50/70' : 'hover:bg-slate-50'
                    }
                  >
                    <td className="py-2.5 pr-3">
                      <span className="font-mono-digits inline-block rounded-md border border-slate-300 bg-white px-2.5 py-1 text-base font-bold tracking-wider text-slate-900">
                        {entry.number}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3 font-bold text-slate-800">
                      {formatPostBadge(entry.post)}
                    </td>
                    <td className="py-2.5 pr-3 text-xs font-semibold text-slate-600">
                      {entry.betType}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono-digits text-slate-700">
                      {entry.ticketCount}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono-digits font-semibold text-slate-900">
                      {formatKHR(entry.totalUnitStakeKHR)}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono-digits">
                      <div
                        className={`font-bold ${
                          entry.exceedsThreshold ? 'text-red-800' : 'text-slate-900'
                        }`}
                      >
                        {formatKHR(entry.potentialPayoutKHR)}
                      </div>
                      <div className="text-xs text-slate-500">
                        {formatUSD(entry.potentialPayoutKHR, rate)}
                      </div>
                    </td>
                    <td className="py-2.5 text-right">
                      {entry.exceedsThreshold ? (
                        <span className="inline-flex items-center gap-1 text-xs font-bold text-red-800">
                          <AlertTriangle className="h-3.5 w-3.5" />
                          EXCEEDS CAP
                        </span>
                      ) : (
                        <span className="text-xs font-semibold text-emerald-700">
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
            <div className="mt-3 text-center text-xs text-slate-500">
              Showing top 80 of {filteredExposures.length} active number combinations sorted by highest payout liability.
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
