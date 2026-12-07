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
      <div className="ledger-card min-h-[48px] flex flex-wrap items-center justify-between gap-2.5 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5">
        {/* Left: Date Picker + Window Slot Tabs */}
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-1.5">
            <Calendar
              className="h-3.5 w-3.5 text-[var(--text-muted)] shrink-0"
              aria-hidden="true"
            />
            <input
              id="session-date-picker"
              aria-label={bi('Session Date', 'កាលបរិច្ឆេទវគ្គ', languageMode)}
              type="date"
              value={selectedDate}
              onChange={(e) => e.target.value && onChangeDate(e.target.value)}
              className="h-10 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 text-[13px] font-medium text-[var(--text-primary)] tabular-nums focus:border-[var(--focus-ring)] focus:outline-none"
            />
          </div>

          <div
            role="group"
            aria-label="Window Session Selector"
            className="inline-flex items-center gap-1 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--surface-inset)] p-0.5"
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
                  className={`apple-btn-press km-label min-h-[38px] rounded-[5px] px-3 text-[13px] font-semibold tabular-nums whitespace-nowrap shrink-0 ${
                    isSelected
                      ? 'bg-[#0066cc] text-white dark:bg-[rgba(201,168,106,0.14)] dark:text-[#C9A86A] dark:border dark:border-[#C9A86A]/45'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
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
          <div className="flex items-center gap-1.5 text-[13px] text-[var(--text-secondary)]">
            <Clock
              className="h-3.5 w-3.5 text-[var(--text-muted)] shrink-0"
              aria-hidden="true"
            />
            <span className="font-mono-digits font-semibold">{cutoff.countdownText}</span>
          </div>

          <div
            className={`inline-flex min-h-[38px] items-center gap-2 rounded-[6px] border px-2.5 text-xs font-semibold whitespace-nowrap ${
              !cutoff.isLocked
                ? 'border-[var(--status-success-border)] bg-[var(--status-success-bg)] text-[var(--status-success-fg)]'
                : hostOverrideCutoff
                ? 'border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] text-[var(--status-warning-fg)]'
                : 'border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] text-[var(--status-danger-fg)]'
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
            className={`apple-btn-press km-label min-h-[40px] inline-flex items-center gap-1.5 rounded-[6px] border px-2.5 text-xs font-semibold whitespace-nowrap shrink-0 ${
              hostOverrideCutoff
                ? 'border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] text-[var(--status-warning-fg)]'
                : 'border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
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
      <div className="km-label mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 px-1 text-[11px] text-[var(--text-muted)]">
        <span>{cfg.sourceName}</span>
        <span aria-hidden="true">·</span>
        <span className="tabular-nums">{bi('Cutoff', 'ម៉ោងបិទ', languageMode)} {cfg.cutoffTimeLabel}</span>
        <span aria-hidden="true">·</span>
        <span className="tabular-nums">{bi('Settlement', 'ម៉ោងចេញលទ្ធផល', languageMode)} {cfg.windowTimeLabel}</span>
        <span aria-hidden="true">·</span>
        <span className="tabular-nums font-medium text-[var(--text-primary)]">
          {activeOrderCount} {effectiveOpen ? bi('Active Batches', 'សំបុត្រកំពុងដំណើរការ', languageMode) : bi('Locked Batches', 'សំបុត្របានបិទ', languageMode)}
        </span>
      </div>
    </section>
  );
};
