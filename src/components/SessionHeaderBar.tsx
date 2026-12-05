import React, { useEffect, useState } from 'react';
import { Calendar, Clock, Lock, ShieldAlert, Unlock } from 'lucide-react';
import { LanguageMode, SessionId, SESSION_CONFIGS } from '../types/lottery';
import { bi, getCutoffStatus } from '../utils/formatters';

interface SessionHeaderBarProps {
  selectedDate: string;
  onChangeDate: (date: string) => void;
  selectedSession: SessionId;
  onChangeSession: (session: SessionId) => void;
  hostOverrideCutoff: boolean;
  onToggleHostOverride: () => void;
  activeTicketCount: number;
  languageMode: LanguageMode;
}

export const SessionHeaderBar: React.FC<SessionHeaderBarProps> = ({
  selectedDate,
  onChangeDate,
  selectedSession,
  onChangeSession,
  hostOverrideCutoff,
  onToggleHostOverride,
  activeTicketCount,
  languageMode,
}) => {
  const [now, setNow] = useState<Date>(() => new Date());

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const cfg = SESSION_CONFIGS[selectedSession];
  const cutoff = getCutoffStatus(selectedDate, selectedSession, now);
  const effectiveOpen = !cutoff.isLocked || hostOverrideCutoff;

  return (
    <section
      aria-label="Session and Cutoff Controls"
      className="ledger-card rounded-[18px] border border-[#dce1e8] dark:border-[#2A303C] bg-white dark:bg-[#181e29] p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-4">
        {/* Date & Session Switcher */}
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <label
              htmlFor="session-date-picker"
              className="km-label flex items-center gap-1.5 text-sm font-semibold text-[#374151] dark:text-[#e2e8f0]"
            >
              <Calendar className="h-4 w-4 text-[#6b7280] dark:text-[#94a3b8]" aria-hidden="true" />
              <span>{bi('Date', 'កាលបរិច្ឆេទ', languageMode)}</span>
            </label>
            <input
              id="session-date-picker"
              type="date"
              value={selectedDate}
              onChange={(e) => e.target.value && onChangeDate(e.target.value)}
              className="min-h-[44px] rounded-[11px] border border-[#dce1e8] dark:border-[#374151] bg-[#fafbfc] dark:bg-[#1f2634] px-3 py-2 text-sm font-semibold text-[#111827] dark:text-white tabular-nums focus:border-[#0071e3] focus:outline-none"
            />
          </div>

          <div
            role="group"
            aria-label="Draw Session Selector"
            className="flex flex-wrap items-center gap-1 rounded-full border border-[#dce1e8] dark:border-[#374151] bg-[#f4f6f9] dark:bg-[#1f2634] p-1"
          >
            {(['PM_1630', 'EV_1830'] as SessionId[]).map((sId) => {
              const sCfg = SESSION_CONFIGS[sId];
              const isSelected = selectedSession === sId;
              return (
                <button
                  key={sId}
                  type="button"
                  onClick={() => onChangeSession(sId)}
                  className={`apple-btn-press km-label min-h-[44px] rounded-full px-4 py-2 text-sm font-semibold tabular-nums whitespace-nowrap shrink-0 ${
                    isSelected
                      ? 'bg-[#0066cc] text-white'
                      : 'text-[#374151] dark:text-[#e2e8f0] hover:bg-white dark:hover:bg-[#181e29] hover:text-[#111827] dark:hover:text-white'
                  }`}
                >
                  {sCfg.drawTimeLabel} ·{' '}
                  {languageMode === 'EN'
                    ? sId === 'PM_1630'
                      ? 'Afternoon'
                      : 'Evening'
                    : sId === 'PM_1630'
                    ? 'ពេលរសៀល'
                    : 'ពេលយប់'}
                </button>
              );
            })}
          </div>
        </div>

        {/* Cutoff Countdown, Lock Status & Operator Override */}
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2 text-sm text-[#374151] dark:text-[#e2e8f0]">
            <Clock className="h-4 w-4 text-[#6b7280] dark:text-[#94a3b8] shrink-0" aria-hidden="true" />
            <span className="font-mono-digits font-semibold">{cutoff.countdownText}</span>
          </div>

          <div
            className={`km-label inline-flex min-h-[44px] items-center gap-2 rounded-full border px-3.5 py-2 text-sm font-semibold whitespace-nowrap ${
              effectiveOpen
                ? 'border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-200'
                : 'border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/60 text-red-800 dark:text-red-200'
            }`}
          >
            {effectiveOpen ? (
              <Unlock className="h-4 w-4 shrink-0" aria-hidden="true" />
            ) : (
              <Lock className="h-4 w-4 shrink-0" aria-hidden="true" />
            )}
            <span>
              {!cutoff.isLocked
                ? bi('OPEN', 'បើកទទួល', languageMode)
                : hostOverrideCutoff
                ? bi('OVERRIDE OPEN', 'បើកពិសេស', languageMode)
                : bi('LOCKED', 'បិទទទួល', languageMode)}
            </span>
          </div>

          <button
            type="button"
            onClick={onToggleHostOverride}
            aria-pressed={hostOverrideCutoff}
            className={`apple-btn-press km-label min-h-[44px] inline-flex items-center gap-2 rounded-[8px] border px-3.5 py-2 text-sm font-semibold whitespace-nowrap shrink-0 ${
              hostOverrideCutoff
                ? 'border-amber-400 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/60 text-amber-900 dark:text-amber-200'
                : 'border-[#dce1e8] dark:border-[#374151] bg-[#fafbfc] dark:bg-[#1f2634] text-[#374151] dark:text-[#e2e8f0] hover:bg-[#f4f6f9] dark:hover:bg-[#262f40]'
            }`}
          >
            <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              {bi('Operator Override', 'អនុញ្ញាតប្រតិបត្តិករ', languageMode)}:{' '}
              {hostOverrideCutoff ? 'ON' : 'OFF'}
            </span>
          </button>
        </div>
      </div>

      {/* Quiet unboxed session metadata strip */}
      <div className="mt-3 flex flex-wrap items-center gap-x-2.5 gap-y-1 border-t border-[#edf0f5] dark:border-[#2A303C] pt-2.5 text-xs text-[#6b7280] dark:text-[#94a3b8]">
        <span>{cfg.sourceName}</span>
        <span aria-hidden="true">·</span>
        <span className="km-label">
          {bi('Cutoff', 'ម៉ោងបិទ', languageMode)} <span className="tabular-nums">{cfg.cutoffTimeLabel}</span>
        </span>
        <span aria-hidden="true">·</span>
        <span className="km-label">
          {bi('Draw', 'ម៉ោងទូទាត់', languageMode)} <span className="tabular-nums">{cfg.drawTimeLabel}</span>
        </span>
        <span aria-hidden="true">·</span>
        <span className="km-label tabular-nums font-semibold text-[#111827] dark:text-white">
          {activeTicketCount} {bi('Active Orders', 'វិក្កយបត្រសកម្ម', languageMode)}
        </span>
      </div>
    </section>
  );
};
