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
  embedded?: boolean;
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
  embedded = false,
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
    <section
      aria-label="Session and Cutoff Controls"
      className={embedded ? 'pt-2 mt-2 border-t border-[var(--glass-border)]' : ''}
    >
      {/* Unified Single-Row Session Strip */}
      <div
        className={
          embedded
            ? 'flex flex-wrap items-center justify-between gap-[8px]'
            : 'ledger-card min-h-[48px] flex flex-wrap items-center justify-between gap-2.5 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5'
        }
      >
        {/* Left: Date Picker + Window Slot Tabs */}
        <div className="flex flex-wrap items-center gap-[8px]">
          <div className="flex items-center gap-[6px]">
            <Calendar
              className="h-[14px] w-[14px] text-[var(--text-muted)] shrink-0"
              aria-hidden="true"
            />
            <input
              id="session-date-picker"
              aria-label={bi('Session Date', 'កាលបរិច្ឆេទវគ្គ', languageMode)}
              type="date"
              value={selectedDate}
              onChange={(e) => e.target.value && onChangeDate(e.target.value)}
              className="h-[34px] rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-[10px] text-[12px] font-medium text-[var(--text-primary)] tabular-nums focus:border-[var(--focus-ring)] focus:outline-none"
            />
          </div>

          <div
            role="group"
            aria-label="Window Session Selector"
            className="inline-flex items-center gap-[4px] rounded-[8px] border border-[var(--border-hairline)] bg-[var(--surface-inset)] p-[2px]"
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
                  className={`apple-btn-press km-label min-h-[30px] rounded-[6px] px-[10px] text-[12px] font-semibold tabular-nums whitespace-nowrap shrink-0 ${
                    isSelected
                      ? 'bg-[#0066cc] text-white dark:bg-[rgba(201,168,106,0.16)] dark:text-[#C9A86A] dark:border dark:border-[#C9A86A]/45'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {sCfg.windowTimeLabel} {slotName}
                </button>
              );
            })}
          </div>
        </div>

        {/* Right: Cycle Meta + Countdown + Semantic Status Dot + Override Toggle */}
        <div className="flex flex-wrap items-center gap-[8px]">
          <span className="km-label hidden xl:inline-flex items-center gap-[6px] text-[11px] text-[var(--text-muted)] tabular-nums">
            <span>{cfg.sourceName}</span>
            <span aria-hidden="true">·</span>
            <span>
              {bi('Cutoff', 'បិទ', languageMode)} {cfg.cutoffTimeLabel}
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-medium text-[var(--text-primary)]">
              {activeOrderCount}{' '}
              {effectiveOpen
                ? bi('Active', 'សកម្ម', languageMode)
                : bi('Locked', 'បានបិទ', languageMode)}
            </span>
          </span>

          <div className="flex items-center gap-[5px] text-[12px] text-[var(--text-secondary)]">
            <Clock
              className="h-[13px] w-[13px] text-[var(--text-muted)] shrink-0"
              aria-hidden="true"
            />
            <span className="font-mono-digits font-semibold">{cutoff.countdownText}</span>
          </div>

          <div
            className={`inline-flex min-h-[30px] items-center gap-[6px] rounded-[8px] border px-[9px] text-[11px] font-semibold whitespace-nowrap ${
              !cutoff.isLocked
                ? 'border-[var(--status-success-border)] bg-[var(--status-success-bg)] text-[var(--status-success-fg)]'
                : hostOverrideCutoff
                ? 'border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] text-[var(--status-warning-fg)]'
                : 'border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] text-[var(--status-danger-fg)]'
            }`}
          >
            <span
              aria-hidden="true"
              className={`h-[7px] w-[7px] rounded-full ${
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
            className={`apple-btn-press km-label min-h-[30px] inline-flex items-center gap-[5px] rounded-[8px] border px-[9px] text-[11px] font-semibold whitespace-nowrap shrink-0 ${
              hostOverrideCutoff
                ? 'border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] text-[var(--status-warning-fg)]'
                : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <ShieldAlert className="h-[13px] w-[13px] shrink-0" aria-hidden="true" />
            <span className="tabular-nums">
              {bi('Override', 'បើកពិសេស', languageMode)}: {hostOverrideCutoff ? 'ON' : 'OFF'}
            </span>
          </button>
        </div>
      </div>

      {!embedded && (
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
      )}
    </section>
  );
};
