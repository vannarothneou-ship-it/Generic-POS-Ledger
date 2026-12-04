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
      className="ledger-card rounded-xl border border-slate-200 bg-white p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-4">
        {/* Date & Session Switcher */}
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <label
              htmlFor="session-date-picker"
              className="flex items-center gap-1.5 text-sm font-semibold text-slate-700"
            >
              <Calendar className="h-4 w-4 text-slate-500" aria-hidden="true" />
              <span>{bi('Date', 'កាលបរិច្ឆេទ', languageMode)}</span>
            </label>
            <input
              id="session-date-picker"
              type="date"
              value={selectedDate}
              onChange={(e) => e.target.value && onChangeDate(e.target.value)}
              className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-900 tabular-nums focus:border-slate-900 focus:outline-none"
            />
          </div>

          <div
            role="group"
            aria-label="Draw Session Selector"
            className="flex flex-wrap items-center gap-1 rounded-lg border border-slate-200 bg-slate-100 p-1"
          >
            {(['PM_1630', 'EV_1830'] as SessionId[]).map((sId) => {
              const sCfg = SESSION_CONFIGS[sId];
              const isSelected = selectedSession === sId;
              return (
                <button
                  key={sId}
                  type="button"
                  onClick={() => onChangeSession(sId)}
                  className={`min-h-[44px] rounded-md px-3.5 py-2 text-sm font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    isSelected
                      ? 'bg-slate-900 text-white shadow-sm'
                      : 'text-slate-700 hover:bg-white hover:text-slate-900'
                  }`}
                >
                  {sCfg.drawTimeLabel} · {languageMode === 'EN' ? (sId === 'PM_1630' ? 'Afternoon' : 'Evening') : sId === 'PM_1630' ? 'ពេលរសៀល' : 'ពេលយប់'}
                </button>
              );
            })}
          </div>
        </div>

        {/* Cutoff Countdown, Lock Status & Host Override */}
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2 text-sm text-slate-700">
            <Clock className="h-4 w-4 text-slate-500 shrink-0" aria-hidden="true" />
            <span className="font-mono font-medium tabular-nums">{cutoff.countdownText}</span>
          </div>

          <div
            className={`inline-flex min-h-[44px] items-center gap-2 rounded-lg border px-3 py-2 text-sm font-bold whitespace-nowrap ${
              effectiveOpen
                ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                : 'border-red-300 bg-red-50 text-red-800'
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
            className={`min-h-[44px] inline-flex items-center gap-2 rounded-lg border px-3.5 py-2 text-sm font-semibold transition-colors whitespace-nowrap shrink-0 ${
              hostOverrideCutoff
                ? 'border-amber-400 bg-amber-50 text-amber-900'
                : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              {bi('Host Override', 'អនុញ្ញាតម្ចាស់ឆ្នោត', languageMode)}:{' '}
              {hostOverrideCutoff ? 'ON' : 'OFF'}
            </span>
          </button>
        </div>
      </div>

      {/* Quiet unboxed session metadata strip */}
      <div className="mt-3 flex flex-wrap items-center gap-x-2.5 gap-y-1 border-t border-slate-100 pt-2.5 text-xs font-medium text-slate-600">
        <span>{cfg.sourceName}</span>
        <span aria-hidden="true">·</span>
        <span>
          {bi('Cutoff', 'ម៉ោងបិទ', languageMode)} {cfg.cutoffTimeLabel}
        </span>
        <span aria-hidden="true">·</span>
        <span>
          {bi('Draw', 'ចេញលទ្ធផល', languageMode)} {cfg.drawTimeLabel}
        </span>
        <span aria-hidden="true">·</span>
        <span className="tabular-nums font-semibold text-slate-800">
          {activeTicketCount} {bi('Active Tickets', 'សន្លឹកសកម្ម', languageMode)}
        </span>
      </div>
    </section>
  );
};
