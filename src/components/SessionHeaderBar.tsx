import React, { useEffect, useState } from 'react';
import { Calendar, Clock, ShieldAlert } from 'lucide-react';
import { LanguageMode, SessionId, SESSION_CONFIGS } from '../types/pos';
import { bi, getCutoffStatus } from '../utils/formatters';

interface SessionHeaderBarProps {
  selectedDate: string;
  onChangeDate: (date: string) => void;
  selectedSession: SessionId;
  onChangeSession: (session: SessionId) => void;
  hostOverrideCutoff: boolean;
  onToggleHostOverride: () => void;
  activeOrderCount: number;
  languageMode: LanguageMode;
}

export const SessionHeaderBar: React.FC<SessionHeaderBarProps> = ({
  selectedDate,
  onChangeDate,
  selectedSession,
  onChangeSession,
  hostOverrideCutoff,
  onToggleHostOverride,
  activeOrderCount,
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

  const statusText = !cutoff.isLocked
    ? bi('OPEN', 'បើកទទួល', languageMode)
    : hostOverrideCutoff
    ? bi('OVERRIDE', 'បើកពិសេស', languageMode)
    : bi('LOCKED', 'បិទទទួល', languageMode);

  return (
    <section aria-label="Session and Cutoff Controls">
      {/* Unified Single-Row 48px Session Strip */}
      <div className="ledger-card min-h-[48px] flex flex-wrap items-center justify-between gap-2.5 rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] px-3 py-1.5">
        {/* Left: Date Picker + Window Slot Tabs */}
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-1.5">
            <Calendar
              className="h-3.5 w-3.5 text-[#6b7280] dark:text-[#7D8590] shrink-0"
              aria-hidden="true"
            />
            <input
              id="session-date-picker"
              aria-label={bi('Session Date', 'កាលបរិច្ឆេទវគ្គ', languageMode)}
              type="date"
              value={selectedDate}
              onChange={(e) => e.target.value && onChangeDate(e.target.value)}
              className="h-9 rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] px-2.5 text-[13px] font-medium text-[#111827] dark:text-[#F3F4F6] tabular-nums focus:border-[#0071e3] dark:focus:border-[#C9A86A] focus:outline-none"
            />
          </div>

          <div
            role="group"
            aria-label="Window Session Selector"
            className="inline-flex items-center gap-1 rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#f4f6f9] dark:bg-[#1E232D] p-0.5"
          >
            {(['PM_1630', 'EV_1830'] as SessionId[]).map((sId) => {
              const sCfg = SESSION_CONFIGS[sId];
              const isSelected = selectedSession === sId;
              const slotName =
                languageMode === 'KM'
                  ? sId === 'PM_1630'
                    ? 'រសៀល'
                    : 'ល្ងាច'
                  : languageMode === 'BILINGUAL'
                  ? sId === 'PM_1630'
                    ? 'Afternoon / រសៀល'
                    : 'Evening / ល្ងាច'
                  : sId === 'PM_1630'
                  ? 'Afternoon'
                  : 'Evening';
              return (
                <button
                  key={sId}
                  type="button"
                  onClick={() => onChangeSession(sId)}
                  aria-pressed={isSelected}
                  className={`apple-btn-press km-label h-8 rounded-[5px] px-3 text-[13px] font-semibold tabular-nums whitespace-nowrap shrink-0 ${
                    isSelected
                      ? 'bg-[#0066cc] text-white dark:bg-[rgba(201,168,106,0.14)] dark:text-[#C9A86A] dark:border dark:border-[#C9A86A]/45'
                      : 'text-[#374151] dark:text-[#7D8590] hover:text-[#111827] dark:hover:text-[#F3F4F6]'
                  }`}
                >
                  {sCfg.windowTimeLabel} {slotName}
                </button>
              );
            })}
          </div>
        </div>

        {/* Right: Countdown + Semantic Status Dot + Override Toggle */}
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-1.5 text-[13px] text-[#374151] dark:text-[#D1D5DB]">
            <Clock
              className="h-3.5 w-3.5 text-[#6b7280] dark:text-[#7D8590] shrink-0"
              aria-hidden="true"
            />
            <span className="font-mono-digits font-semibold">{cutoff.countdownText}</span>
          </div>

          <div
            className={`inline-flex h-8 items-center gap-2 rounded-[6px] border px-2.5 text-xs font-semibold whitespace-nowrap ${
              !cutoff.isLocked
                ? 'border-[#1F8F7A]/40 bg-[#1F8F7A]/12 text-[#1F8F7A] dark:text-[#34D399]'
                : hostOverrideCutoff
                ? 'border-[#D97706]/45 bg-[#D97706]/14 text-[#D97706] dark:text-[#F59E0B]'
                : 'border-[#DC2626]/45 bg-[#DC2626]/12 text-[#DC2626] dark:text-[#F87171]'
            }`}
          >
            <span
              aria-hidden="true"
              className={`h-2 w-2 rounded-full ${
                !cutoff.isLocked
                  ? 'bg-[#1F8F7A]'
                  : hostOverrideCutoff
                  ? 'bg-[#D97706]'
                  : 'bg-[#DC2626]'
              }`}
            />
            <span className="km-label">{statusText}</span>
          </div>

          <button
            type="button"
            onClick={onToggleHostOverride}
            aria-pressed={hostOverrideCutoff}
            className={`apple-btn-press km-label h-8 inline-flex items-center gap-1.5 rounded-[6px] border px-2.5 text-xs font-semibold whitespace-nowrap shrink-0 ${
              hostOverrideCutoff
                ? 'border-[#D97706]/50 bg-[#D97706]/15 text-[#b45309] dark:text-[#F59E0B]'
                : 'border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] text-[#374151] dark:text-[#7D8590] hover:text-[#111827] dark:hover:text-[#F3F4F6]'
            }`}
          >
            <ShieldAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="tabular-nums">
              {bi('Override', 'បើកពិសេស', languageMode)}: {hostOverrideCutoff ? 'ON' : 'OFF'}
            </span>
          </button>
        </div>
      </div>

      {/* Compact Cycle Metadata Sub-caption */}
      <div className="km-label mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 px-1 text-[11px] text-[#6b7280] dark:text-[#7D8590]">
        <span>{cfg.sourceName}</span>
        <span aria-hidden="true">·</span>
        <span className="tabular-nums">{bi('Cutoff', 'ម៉ោងបិទ', languageMode)} {cfg.cutoffTimeLabel}</span>
        <span aria-hidden="true">·</span>
        <span className="tabular-nums">{bi('Settlement', 'ម៉ោងចេញលទ្ធផល', languageMode)} {cfg.windowTimeLabel}</span>
        <span aria-hidden="true">·</span>
        <span className="tabular-nums font-medium text-[#111827] dark:text-[#D1D5DB]">
          {activeOrderCount} {effectiveOpen ? bi('Active Batches', 'សំបុត្រកំពុងដំណើរការ', languageMode) : bi('Locked Batches', 'សំបុត្របានបិទ', languageMode)}
        </span>
      </div>
    </section>
  );
};
