import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRightCircle,
  CheckCircle2,
  DownloadCloud,
  RotateCcw,
  Trophy,
} from 'lucide-react';
import {
  ALL_POSTS,
  AppSettings,
  DrawPostMap,
  DrawResultRecord,
  POST_LABELS,
  PostId,
  SessionId,
  SESSION_CONFIGS,
  Ticket,
  TicketSettlement,
} from '../types/lottery';
import { bi, formatKHR, formatMoney, formatPostBadge, formatUSD } from '../utils/formatters';
import {
  createEmptyDrawPostMap,
  generateSimulatedLiveDraw,
  getDrawKey,
  settleSession,
} from '../utils/settlementEngine';

interface SettlementModuleProps {
  selectedDate: string;
  selectedSession: SessionId;
  sessionTickets: Ticket[];
  drawResult: DrawResultRecord | undefined;
  settings: AppSettings;
  onSaveDrawResult: (record: DrawResultRecord) => void;
  onMarkPayoutSettled: (ticketId: string) => void;
  onRolloverToEvening: (settlement: TicketSettlement) => void;
}

export const SettlementModule: React.FC<SettlementModuleProps> = ({
  selectedDate,
  selectedSession,
  sessionTickets,
  drawResult,
  settings,
  onSaveDrawResult,
  onMarkPayoutSettled,
  onRolloverToEvening,
}) => {
  const lang = settings.languageMode;
  const rate = settings.exchangeRateKHRPerUSD;
  const cfg = SESSION_CONFIGS[selectedSession];

  const [postsForm, setPostsForm] = useState<DrawPostMap>(
    () => drawResult?.posts ?? createEmptyDrawPostMap()
  );

  useEffect(() => {
    setPostsForm(drawResult?.posts ?? createEmptyDrawPostMap());
  }, [drawResult, selectedDate, selectedSession]);

  const activeTickets = useMemo(
    () => sessionTickets.filter((t) => t.status === 'ACTIVE'),
    [sessionTickets]
  );

  const previewRecord: DrawResultRecord = useMemo(
    () => ({
      key: getDrawKey(selectedDate, selectedSession),
      date: selectedDate,
      session: selectedSession,
      posts: postsForm,
      status: drawResult?.status ?? 'DRAFT',
      sourceLabel: drawResult?.sourceLabel ?? 'Manual Entry',
      fetchedAt: drawResult?.fetchedAt,
      confirmedAt: drawResult?.confirmedAt,
    }),
    [selectedDate, selectedSession, postsForm, drawResult]
  );

  const settlementSummary = useMemo(
    () => settleSession(activeTickets, previewRecord),
    [activeTickets, previewRecord]
  );

  const totalNetCollectedKHR = activeTickets.reduce((s, t) => s + t.netTotalKHR, 0);
  const netProfitKHR = totalNetCollectedKHR - settlementSummary.totalPaybackKHR;

  const handleFieldChange = (
    post: PostId,
    field: 'twoDigit' | 'threeDigit',
    value: string
  ) => {
    const digitsOnly = value.replace(/\D/g, '').slice(0, field === 'twoDigit' ? 2 : 3);
    setPostsForm((prev) => ({
      ...prev,
      [post]: {
        ...prev[post],
        [field]: digitsOnly,
      },
    }));
  };

  const handleFetchLiveResults = () => {
    const draft = generateSimulatedLiveDraw(selectedDate, selectedSession);
    setPostsForm(draft.posts);
    onSaveDrawResult(draft);
  };

  const handleConfirmAndSettle = () => {
    const confirmed: DrawResultRecord = {
      key: getDrawKey(selectedDate, selectedSession),
      date: selectedDate,
      session: selectedSession,
      posts: postsForm,
      status: 'CONFIRMED',
      sourceLabel: drawResult?.sourceLabel ?? `${cfg.sourceName} Verified`,
      fetchedAt: drawResult?.fetchedAt ?? new Date().toISOString(),
      confirmedAt: new Date().toISOString(),
    };
    onSaveDrawResult(confirmed);
  };

  const handleResetToDraft = () => {
    onSaveDrawResult({
      key: getDrawKey(selectedDate, selectedSession),
      date: selectedDate,
      session: selectedSession,
      posts: createEmptyDrawPostMap(),
      status: 'UNENTERED',
    });
  };

  const isConfirmed = drawResult?.status === 'CONFIRMED';
  const isDraft = drawResult?.status === 'DRAFT';

  const hasAnyDigitsEntered = ALL_POSTS.some(
    (p) => postsForm[p].twoDigit.length === 2 || postsForm[p].threeDigit.length === 3
  );

  return (
    <div className="space-y-6">
      {/* 5-Post Winning Number Entry & Sample Fetcher */}
      <section className="ledger-card rounded-[18px] border border-[#e0e0e0] dark:border-[#3a3a3d] bg-white dark:bg-[#272729] p-5">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#f0f0f0] dark:border-[#3a3a3d] pb-4">
          <div>
            <h2 className="apple-display text-lg font-semibold text-[#1d1d1f] dark:text-white">
              {bi('5-Post Draw Results & Settlement', 'បញ្ចូលលទ្ធផលឆ្នោត និងទូទាត់ប្រាក់', lang)}
            </h2>
            <p className="text-sm text-[#7a7a7a] dark:text-[#cccccc]">
              {selectedDate} · {cfg.enName} ({cfg.sourceName})
              {drawResult?.sourceLabel ? ` · ${drawResult.sourceLabel}` : ''}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={handleFetchLiveResults}
              title="Loads deterministic demo numbers for this date and session (offline sample mode; edit boxes to match official results)"
              className="apple-btn-secondary-pill min-h-[44px] inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold"
            >
              <DownloadCloud className="h-4 w-4" />
              <span>{bi('Load Demo Results', 'ទាញលទ្ធផលគំរូ', lang)}</span>
            </button>

            <button
              type="button"
              disabled={!hasAnyDigitsEntered}
              onClick={handleConfirmAndSettle}
              className="apple-btn-primary min-h-[44px] inline-flex items-center gap-2 px-5 py-2 text-sm font-semibold disabled:bg-[#d2d2d7] dark:disabled:bg-[#3a3a3d] disabled:text-[#7a7a7a] dark:disabled:text-[#999999]"
            >
              <CheckCircle2 className="h-4 w-4" />
              <span>
                {isConfirmed
                  ? bi('Update Confirmed Settlement', 'ធ្វើបច្ចុប្បន្នភាពលទ្ធផល', lang)
                  : bi('Confirm & Settle', 'បញ្ជាក់ និងទូទាត់ប្រាក់', lang)}
              </span>
            </button>

            {(isConfirmed || isDraft) && (
              <button
                type="button"
                onClick={handleResetToDraft}
                className="apple-btn-press min-h-[44px] inline-flex items-center gap-1.5 rounded-[8px] border border-[#e0e0e0] dark:border-[#3a3a3d] bg-[#fafafc] dark:bg-[#2a2a2c] px-3 py-2 text-xs font-semibold text-[#333333] dark:text-[#cccccc]"
              >
                <RotateCcw className="h-4 w-4" />
                <span>Clear</span>
              </button>
            )}
          </div>
        </div>

        {/* Status Indicator */}
        {isDraft && (
          <div className="mt-4 rounded-[11px] border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/50 px-4 py-2.5 text-sm font-semibold text-amber-900 dark:text-amber-200">
            DEMO SAMPLE DRAFT LOADED ({selectedDate}) — Not connected to an external live lottery API. Repeated clicks for the same date &amp; session load consistent sample numbers. Edit any 2 លេខ / 3 លេខ field to match official {cfg.sourceName} sheets before clicking “Confirm &amp; Settle”.
          </div>
        )}
        {isConfirmed && (
          <div className="mt-4 rounded-[11px] border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/50 px-4 py-2.5 text-sm font-semibold text-emerald-900 dark:text-emerald-200">
            CONFIRMED &amp; SETTLED — Results verified and recorded in session profit &amp; buyer ledgers.
          </div>
        )}

        {/* 5-Post Grid */}
        <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
          {ALL_POSTS.map((post) => (
            <div
              key={post}
              className="rounded-[14px] border border-[#e0e0e0] dark:border-[#3a3a3d] bg-[#f5f5f7] dark:bg-[#2a2a2c] p-4 space-y-3"
            >
              <div className="text-base font-semibold text-[#1d1d1f] dark:text-white">
                {POST_LABELS[post].en}
              </div>

              <div>
                <label
                  htmlFor={`res-${post}-2d`}
                  className="mb-1 block text-xs font-semibold text-[#7a7a7a] dark:text-[#cccccc]"
                >
                  2 លេខ (00-99)
                </label>
                <input
                  id={`res-${post}-2d`}
                  type="text"
                  inputMode="numeric"
                  maxLength={2}
                  value={postsForm[post].twoDigit}
                  onChange={(e) => handleFieldChange(post, 'twoDigit', e.target.value)}
                  placeholder="00"
                  className="font-mono-digits min-h-[52px] w-full rounded-[11px] border border-[#e0e0e0] dark:border-[#3a3a3d] bg-white dark:bg-[#1d1d1f] px-3 py-2 text-center text-2xl font-bold tracking-widest text-[#1d1d1f] dark:text-white focus:border-[#0071e3] focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor={`res-${post}-3d`}
                  className="mb-1 block text-xs font-semibold text-[#7a7a7a] dark:text-[#cccccc]"
                >
                  3 លេខ (000-999)
                </label>
                <input
                  id={`res-${post}-3d`}
                  type="text"
                  inputMode="numeric"
                  maxLength={3}
                  value={postsForm[post].threeDigit}
                  onChange={(e) => handleFieldChange(post, 'threeDigit', e.target.value)}
                  placeholder="000"
                  className="font-mono-digits min-h-[52px] w-full rounded-[11px] border border-[#e0e0e0] dark:border-[#3a3a3d] bg-white dark:bg-[#1d1d1f] px-3 py-2 text-center text-2xl font-bold tracking-widest text-[#1d1d1f] dark:text-white focus:border-[#0071e3] focus:outline-none"
                />
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Settlement Outcome KPIs */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="ledger-card rounded-[18px] border border-[#e0e0e0] dark:border-[#3a3a3d] bg-white dark:bg-[#272729] p-4">
          <div className="text-xs font-semibold text-[#7a7a7a] dark:text-[#cccccc]">
            Net Cash Collected
          </div>
          <div className="mt-1 font-mono-digits text-xl font-semibold text-[#1d1d1f] dark:text-white">
            {formatKHR(totalNetCollectedKHR)}
          </div>
          <div className="mt-0.5 font-mono-digits text-xs text-[#7a7a7a] dark:text-[#cccccc]">
            {formatUSD(totalNetCollectedKHR, rate)}
          </div>
        </div>

        <div className="ledger-card rounded-[18px] border border-[#e0e0e0] dark:border-[#3a3a3d] bg-white dark:bg-[#272729] p-4">
          <div className="text-xs font-semibold text-[#7a7a7a] dark:text-[#cccccc]">
            Winning Hits / Tickets
          </div>
          <div className="mt-1 font-mono-digits text-xl font-semibold text-[#1d1d1f] dark:text-white">
            {settlementSummary.totalHits} hits · {settlementSummary.winners.length} tickets
          </div>
          <div className="mt-0.5 text-xs text-[#7a7a7a] dark:text-[#cccccc]">
            Across {activeTickets.length} active tickets
          </div>
        </div>

        <div className="ledger-card rounded-[18px] border border-[#e0e0e0] dark:border-[#3a3a3d] bg-white dark:bg-[#272729] p-4">
          <div className="text-xs font-semibold text-[#7a7a7a] dark:text-[#cccccc]">
            Total Payback Owed
          </div>
          <div className="mt-1 font-mono-digits text-xl font-semibold text-amber-800 dark:text-amber-300">
            {formatKHR(settlementSummary.totalPaybackKHR)}
          </div>
          <div className="mt-0.5 font-mono-digits text-xs text-[#7a7a7a] dark:text-[#cccccc]">
            {formatUSD(settlementSummary.totalPaybackKHR, rate)}
          </div>
        </div>

        <div
          className={`ledger-card rounded-[18px] border p-4 ${
            netProfitKHR >= 0
              ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/50'
              : 'border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/50'
          }`}
        >
          <div className="text-xs font-semibold text-[#333333] dark:text-[#cccccc]">
            Session Net {netProfitKHR >= 0 ? 'PROFIT' : 'LOSS'}
          </div>
          <div
            className={`mt-1 font-mono-digits text-xl font-semibold ${
              netProfitKHR >= 0
                ? 'text-emerald-800 dark:text-emerald-300'
                : 'text-red-800 dark:text-red-300'
            }`}
          >
            {formatMoney(netProfitKHR, rate, settings.currencyDisplay)}
          </div>
          <div className="mt-0.5 text-xs font-semibold text-[#7a7a7a] dark:text-[#cccccc]">
            {isConfirmed ? 'Confirmed Ledger' : 'Live Preview'}
          </div>
        </div>
      </div>

      {/* Winners & Payouts Summary Table */}
      <section className="ledger-card rounded-[18px] border border-[#e0e0e0] dark:border-[#3a3a3d] bg-white dark:bg-[#272729] p-5">
        <div className="flex items-center gap-2 border-b border-[#f0f0f0] dark:border-[#3a3a3d] pb-3.5">
          <Trophy className="h-5 w-5 text-[#0066cc] dark:text-[#2997ff]" />
          <h3 className="apple-display text-lg font-semibold text-[#1d1d1f] dark:text-white">
            {bi('Winners & Payouts Summary', 'បញ្ជីអ្នកឈ្នះ និងប្រាក់ត្រូវទូទាត់', lang)}
          </h3>
        </div>

        {!hasAnyDigitsEntered ? (
          <div className="py-10 text-center text-sm text-[#7a7a7a] dark:text-[#cccccc]">
            Enter winning numbers above or click{' '}
            <span className="font-semibold text-[#0066cc] dark:text-[#2997ff]">
              Load Demo Results
            </span>{' '}
            to scan all active tickets for winning hits.
          </div>
        ) : settlementSummary.winners.length === 0 ? (
          <div className="py-10 text-center text-sm font-semibold text-emerald-800 dark:text-emerald-300">
            No winning hits found for these numbers across {activeTickets.length} active tickets. Host keeps 100% of Net Cash Collected.
          </div>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[780px] text-left text-sm">
              <thead>
                <tr className="border-b border-[#e0e0e0] dark:border-[#3a3a3d] text-xs font-semibold text-[#7a7a7a] dark:text-[#cccccc]">
                  <th className="py-3 pr-3">Ticket #</th>
                  <th className="py-3 pr-3">Buyer</th>
                  <th className="py-3 pr-3">Winning Hits</th>
                  <th className="py-3 pr-3 text-right">Total Winnings</th>
                  <th className="py-3 pr-3 text-right">Unpaid Ticket</th>
                  <th className="py-3 pr-3 text-right">Net Payout Due</th>
                  <th className="py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#f0f0f0] dark:divide-[#3a3a3d]">
                {settlementSummary.winners.map((ws) => (
                  <tr key={ws.ticket.id} className="hover:bg-[#f5f5f7] dark:hover:bg-[#2a2a2c]">
                    <td className="py-3 pr-3 align-top font-mono-digits font-semibold text-[#1d1d1f] dark:text-white">
                      #{ws.ticket.id}
                      <div className="text-xs font-normal text-[#7a7a7a] dark:text-[#cccccc]">
                        {ws.hitCount} hit{ws.hitCount > 1 ? 's' : ''}
                      </div>
                    </td>
                    <td className="py-3 pr-3 align-top font-semibold text-[#1d1d1f] dark:text-white">
                      {ws.ticket.buyerName}
                    </td>
                    <td className="py-3 pr-3 align-top">
                      <div className="flex flex-wrap gap-1.5">
                        {ws.hits.map((h, idx) => (
                          <span
                            key={idx}
                            className="font-mono-digits rounded border border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/60 px-2 py-0.5 text-xs font-semibold text-emerald-900 dark:text-emerald-200"
                          >
                            {formatPostBadge(h.post)}:{h.matchedNumber} (
                            {h.unitBetKHR.toLocaleString()}×{h.multiplier})
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="py-3 pr-3 text-right align-top font-mono-digits font-semibold text-[#1d1d1f] dark:text-white">
                      {formatKHR(ws.totalWinningsKHR)}
                    </td>
                    <td className="py-3 pr-3 text-right align-top font-mono-digits text-amber-700 dark:text-amber-300">
                      {ws.unpaidCostKHR > 0 ? `-${formatKHR(ws.unpaidCostKHR)}` : '—'}
                    </td>
                    <td className="py-3 pr-3 text-right align-top font-mono-digits">
                      <div className="font-semibold text-emerald-800 dark:text-emerald-300">
                        {formatKHR(ws.netPayoutDueKHR)}
                      </div>
                      <div className="text-xs text-[#7a7a7a] dark:text-[#cccccc]">
                        {formatUSD(ws.netPayoutDueKHR, rate)}
                      </div>
                    </td>
                    <td className="py-3 text-right align-top">
                      <div className="inline-flex flex-wrap justify-end gap-2">
                        {ws.ticket.payoutSettled ? (
                          <span className="inline-flex items-center gap-1 rounded-[8px] border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/60 px-2.5 py-1.5 text-xs font-semibold text-emerald-800 dark:text-emerald-200">
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            Paid Out
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => onMarkPayoutSettled(ws.ticket.id)}
                            className="apple-btn-press min-h-[40px] rounded-[8px] border border-[#e0e0e0] dark:border-[#3a3a3d] bg-[#fafafc] dark:bg-[#2a2a2c] px-3 py-1.5 text-xs font-semibold text-[#1d1d1f] dark:text-white hover:bg-[#f5f5f7] dark:hover:bg-[#3a3a3d]"
                          >
                            Mark Settled
                          </button>
                        )}

                        {selectedSession === 'PM_1630' && ws.netPayoutDueKHR > 0 && (
                          <button
                            type="button"
                            onClick={() => onRolloverToEvening(ws)}
                            className="apple-btn-primary min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold"
                          >
                            <span>Roll Over to 6:30 PM</span>
                            <ArrowRightCircle className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
