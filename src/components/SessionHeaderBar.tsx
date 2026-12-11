import React, { useEffect, useRef, useState } from 'react';
import { Calendar, ChevronLeft, ChevronRight, Clock, ShieldAlert } from 'lucide-react';
import {
  getSessionGameMode,
  KH_NEW_SESSIONS,
  LanguageMode,
  SessionId,
  SESSION_CONFIGS,
  VN_ALL_SESSIONS,
} from '../types/pos';
import { bi, getCutoffStatus, getTodayISO } from '../utils/formatters';
import { getCurrentOrNextSession, getOnAirSession } from '../utils/drawSchedule';

function shiftIsoDate(isoDate: string, deltaDays: number): string {
  const m = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return isoDate;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + deltaDays));
  const y = d.getUTCFullYear();
  const mo = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${mo}-${day}`;
}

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
  part?: 'all' | 'date-mode' | 'times';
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
  part = 'all',
}) => {
  const [now, setNow] = useState<Date>(() => new Date());
  const railRef = useRef<HTMLDivElement | null>(null);
  const dragStateRef = useRef<{ active: boolean; startX: number; scrollLeft: number; moved: boolean }>({
    active: false,
    startX: 0,
    scrollLeft: 0,
    moved: false,
  });

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    const rail = railRef.current;
    if (!rail) return;
    const activeBtn = rail.querySelector<HTMLElement>('[data-session-active="true"]');
    if (activeBtn && typeof activeBtn.scrollIntoView === 'function') {
      activeBtn.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
    }
  }, [selectedSession]);

  const handleRailMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    const rail = railRef.current;
    if (!rail || e.button !== 0) return;
    dragStateRef.current = {
      active: true,
      startX: e.pageX - rail.offsetLeft,
      scrollLeft: rail.scrollLeft,
      moved: false,
    };
  };

  const handleRailMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const rail = railRef.current;
    const st = dragStateRef.current;
    if (!rail || !st.active) return;
    const x = e.pageX - rail.offsetLeft;
    const walk = x - st.startX;
    if (Math.abs(walk) > 4) {
      st.moved = true;
      e.preventDefault();
      rail.scrollLeft = st.scrollLeft - walk;
    }
  };

  const handleRailMouseUp = () => {
    dragStateRef.current.active = false;
  };

  const cfg = SESSION_CONFIGS[selectedSession];
  const cutoff = getCutoffStatus(selectedDate, selectedSession, now);
  const effectiveOpen = !cutoff.isLocked || hostOverrideCutoff;

  const statusText = !cutoff.isLocked
    ? bi('OPEN', 'បើកទទួល', languageMode)
    : hostOverrideCutoff
      ? bi('OVERRIDE', 'បើកពិសេស', languageMode)
      : bi('LOCKED', 'បិទទទួល', languageMode);

  const tooltipDetail = `${cfg.sourceName} · ${bi('Cutoff', 'បិទ', languageMode)} ${cfg.cutoffTimeLabel} · ${activeOrderCount} ${effectiveOpen ? bi('Active', 'សកម្ម', languageMode) : bi('Locked', 'បានបិទ', languageMode)} · ${cutoff.countdownText} — ${bi('Click to toggle Override', 'ចុចដើម្បីបើក/បិទ ការបើកពិសេស', languageMode)}`;

  const showLiveCountdown = !cutoff.isLocked && /\d/.test(cutoff.countdownText);

  const todayIso = getTodayISO();
  const isToday = selectedDate === todayIso;
  const gameMode = getSessionGameMode(selectedSession);
  // Strict chronological order from morning -> night (9:30AM, 10:30AM, ..., 4:30PM, 5:30PM, 6:30PM, 7:15PM, 8:30PM)
  const visibleSessions: SessionId[] = gameMode === 'VN' ? VN_ALL_SESSIONS : KH_NEW_SESSIONS;
  const onAirSession = isToday ? getOnAirSession(gameMode, now) : null;
  const nextUpSession = isToday ? getCurrentOrNextSession(gameMode, now) : null;

  const handleSwitchGameMode = (mode: 'VN' | 'KH') => {
    if (mode === gameMode) return;
    onChangeSession(getCurrentOrNextSession(mode, now));
  };

  const renderDateAndModeControls = () => (
    <div className="flex items-center gap-1.5 shrink-0">
      {/* Sleek Date Stepper Pill (< | Date | > | Today) */}
      <div className="inline-flex h-[34px] shrink-0 items-center rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1 shadow-2xs transition-colors hover:border-[var(--border-strong)]">
        <button
          type="button"
          onClick={() => onChangeDate(shiftIsoDate(selectedDate, -1))}
          aria-label={bi('Previous day', 'ថ្ងៃមុន', languageMode)}
          title={bi('Previous day', 'ថ្ងៃមុន', languageMode)}
          className="apple-btn-press inline-flex h-[26px] w-[24px] items-center justify-center rounded-[7px] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
        >
          <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
        </button>

        <div className="relative flex h-[26px] items-center justify-center px-1.5 sm:px-2">
          <Calendar
            className="pointer-events-none mr-1 h-3 w-3 text-[var(--text-muted)] shrink-0 hidden sm:block"
            aria-hidden="true"
          />
          <span className="pointer-events-none font-mono-digits text-[12px] sm:text-[12.5px] font-bold text-[var(--text-primary)] tabular-nums whitespace-nowrap select-none">
            {(() => {
              const parts = selectedDate.split('-');
              return parts.length === 3 ? `${parts[2]}-${parts[1]}-${parts[0]}` : selectedDate;
            })()}
          </span>
          <input
            id="session-date-picker"
            aria-label={bi('Session Date', 'កាលបរិច្ឆេទវគ្គ', languageMode)}
            type="date"
            value={selectedDate}
            onChange={(e) => e.target.value && onChangeDate(e.target.value)}
            className="absolute inset-0 h-full w-full opacity-0 cursor-pointer"
          />
        </div>

        <button
          type="button"
          onClick={() => onChangeDate(shiftIsoDate(selectedDate, 1))}
          aria-label={bi('Next day', 'ថ្ងៃបន្ទាប់', languageMode)}
          title={bi('Next day', 'ថ្ងៃបន្ទាប់', languageMode)}
          className="apple-btn-press inline-flex h-[26px] w-[24px] items-center justify-center rounded-[7px] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
        >
          <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
        </button>

        {!isToday && (
          <button
            type="button"
            onClick={() => onChangeDate(todayIso)}
            className="apple-btn-press km-label ml-0.5 h-[24px] rounded-[6px] bg-[var(--accent-tint)] px-1.5 text-[10px] font-semibold text-[var(--accent-primary)] hover:opacity-90 whitespace-nowrap"
          >
            {bi('Today', 'ថ្ងៃនេះ', languageMode)}
          </button>
        )}
      </div>

      {/* Compact VN vs KH Mode Toggle */}
      <div
        role="group"
        aria-label={bi('Lottery Type', 'ប្រភេទឆ្នោត', languageMode)}
        className="inline-flex h-[34px] shrink-0 items-center gap-[2px] rounded-[10px] border border-[var(--border-hairline)] bg-[var(--surface-inset)] p-[2px]"
      >
        <button
          type="button"
          onClick={() => handleSwitchGameMode('VN')}
          aria-pressed={gameMode === 'VN'}
          className={`apple-btn-press km-label h-[28px] rounded-[7px] px-2.5 text-[11.5px] font-bold whitespace-nowrap transition-all ${
            gameMode === 'VN'
              ? 'bg-[#0265DC] text-white shadow-xs dark:bg-[#d4b170] dark:text-[#0b0e14]'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          {bi('VN', 'យួន', languageMode)}
        </button>
        <button
          type="button"
          onClick={() => handleSwitchGameMode('KH')}
          aria-pressed={gameMode === 'KH'}
          className={`apple-btn-press km-label h-[28px] rounded-[7px] px-2.5 text-[11.5px] font-bold whitespace-nowrap transition-all ${
            gameMode === 'KH'
              ? 'bg-[#DC2626] text-white shadow-xs'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          {bi('KH', 'ខ្មែរ', languageMode)}
        </button>
      </div>
    </div>
  );

  const renderSessionTimeRail = () => (
    <div className="flex w-full items-center gap-1.5 min-w-0">
      <button
        type="button"
        onClick={() => {
          const idx = visibleSessions.indexOf(selectedSession);
          const prevIdx = idx <= 0 ? visibleSessions.length - 1 : idx - 1;
          onChangeSession(visibleSessions[prevIdx]);
        }}
        aria-label={bi('Previous session', 'ម៉ោងមុន', languageMode)}
        title={bi('Previous session', 'ម៉ោងមុន', languageMode)}
        className="apple-btn-press inline-flex h-[34px] w-[28px] shrink-0 items-center justify-center rounded-[9px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
      >
        <ChevronLeft className="h-4 w-4" aria-hidden="true" />
      </button>

      <div
        ref={railRef}
        onMouseDown={handleRailMouseDown}
        onMouseMove={handleRailMouseMove}
        onMouseUp={handleRailMouseUp}
        onMouseLeave={handleRailMouseUp}
        role="group"
        aria-label={bi('Session Time Selector', 'ជ្រើសរើសម៉ោងឆ្នោត', languageMode)}
        style={{ WebkitOverflowScrolling: 'touch' }}
        className="no-scrollbar flex flex-1 flex-nowrap items-center gap-1.5 overflow-x-auto overscroll-x-contain touch-pan-x select-none cursor-grab active:cursor-grabbing py-0.5"
      >
        {visibleSessions.map((sId) => {
          const sCfg = SESSION_CONFIGS[sId];
          const isSelected = selectedSession === sId;
          const isOnAir = onAirSession === sId;
          const isNextUp = !onAirSession && nextUpSession === sId;
          const isPrimaryDraw = sId === 'PM_1630' || sId === 'EV_1830';
          const compactTime = sCfg.windowTimeLabel.replace(' AM', ' AM').replace(' PM', ' PM');
          return (
            <button
              key={sId}
              type="button"
              data-session-active={isSelected ? 'true' : undefined}
              onClick={() => {
                if (dragStateRef.current.moved) return;
                onChangeSession(sId);
              }}
              aria-pressed={isSelected}
              title={sCfg.sourceName}
              className={`apple-btn-press pos-compact-btn h-[32px] inline-flex items-center gap-1.5 rounded-[9px] border px-2.5 text-[12px] font-bold tabular-nums whitespace-nowrap shrink-0 transition-colors duration-150 ${
                isSelected
                  ? gameMode === 'KH'
                    ? 'border-[#DC2626] bg-[#DC2626] text-white shadow-sm'
                    : 'border-[#0265DC] bg-[#0265DC] text-white shadow-sm dark:border-[#d4b170] dark:bg-[#d4b170] dark:text-[#0b0e14]'
                  : isOnAir
                    ? 'border-emerald-300 bg-emerald-50/90 text-emerald-800 hover:bg-emerald-100/80 dark:border-emerald-700/60 dark:bg-emerald-950/40 dark:text-emerald-300'
                    : isPrimaryDraw
                      ? 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:border-[var(--border-strong)]'
                      : 'border-transparent bg-[var(--surface-inset)] text-[var(--text-secondary)] hover:border-[var(--border-hairline)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]'
              }`}
            >
              {isOnAir && (
                <span className="relative flex h-2 w-2 shrink-0" aria-hidden="true">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                  <span
                    className={`relative inline-flex h-2 w-2 rounded-full ${
                      isSelected ? 'bg-emerald-300' : 'bg-emerald-500'
                    }`}
                  />
                </span>
              )}
              {!isOnAir && isNextUp && (
                <span
                  className={`h-1.5 w-1.5 rounded-full shrink-0 ${
                    isSelected ? 'bg-white/90' : 'bg-[#0265DC] dark:bg-[#d4b170]'
                  }`}
                  aria-hidden="true"
                />
              )}
              <span className="lottery-digits">{compactTime}</span>
              {isOnAir && (
                <span
                  className={`km-label rounded px-1 py-0.2 text-[9px] font-bold uppercase tracking-wide ${
                    isSelected
                      ? 'bg-white/20 text-white'
                      : 'bg-emerald-600 text-white'
                  }`}
                >
                  {bi('LIVE', 'ផ្ទាល់', languageMode)}
                </span>
              )}
            </button>
          );
        })}
      </div>

      <button
        type="button"
        onClick={() => {
          const idx = visibleSessions.indexOf(selectedSession);
          const nextIdx = idx < 0 || idx >= visibleSessions.length - 1 ? 0 : idx + 1;
          onChangeSession(visibleSessions[nextIdx]);
        }}
        aria-label={bi('Next session', 'ម៉ោងបន្ទាប់', languageMode)}
        title={bi('Next session', 'ម៉ោងបន្ទាប់', languageMode)}
        className="apple-btn-press inline-flex h-[34px] w-[28px] shrink-0 items-center justify-center rounded-[9px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
      >
        <ChevronRight className="h-4 w-4" aria-hidden="true" />
      </button>

      {/* Compact Window Status + Override toggle pill */}
      <button
        type="button"
        onClick={onToggleHostOverride}
        aria-pressed={hostOverrideCutoff}
        title={tooltipDetail}
        className={`apple-btn-press h-[34px] inline-flex items-center gap-1.5 rounded-[9px] border px-2.5 text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors ${
          !cutoff.isLocked
            ? 'border-[var(--status-success-border)] bg-[var(--status-success-bg)] text-[var(--status-success-fg)]'
            : hostOverrideCutoff
              ? 'border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] text-[var(--status-warning-fg)]'
              : 'border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] text-[var(--status-danger-fg)]'
        }`}
      >
        <span
          aria-hidden="true"
          className={`h-[7px] w-[7px] rounded-full shrink-0 ${
            !cutoff.isLocked
              ? 'bg-[#10b981]'
              : hostOverrideCutoff
                ? 'bg-[#d97706]'
                : 'bg-[#dc2626]'
          }`}
        />
        <span className="km-label hidden sm:inline">{statusText}</span>
      </button>
    </div>
  );

  if (embedded) {
    if (part === 'date-mode') {
      return renderDateAndModeControls();
    }
    if (part === 'times') {
      return (
        <div
          role="region"
          aria-label={bi('Session and Cutoff Controls', 'ការគ្រប់គ្រងវគ្គ និងម៉ោងបិទ', languageMode)}
          className="w-full min-w-0"
        >
          {renderSessionTimeRail()}
        </div>
      );
    }
    return (
      <div
        role="region"
        aria-label={bi('Session and Cutoff Controls', 'ការគ្រប់គ្រងវគ្គ និងម៉ោងបិទ', languageMode)}
        className="flex w-full flex-wrap items-center gap-2 min-w-0"
      >
        {renderDateAndModeControls()}
        <div className="flex-1 min-w-0">{renderSessionTimeRail()}</div>
      </div>
    );
  }

  return (
    <section
      aria-label={bi('Session and Cutoff Controls', 'ការគ្រប់គ្រងវគ្គ និងម៉ោងបិទ', languageMode)}
      className=""
    >
      <div className="ledger-card min-h-[48px] flex flex-wrap items-center justify-between gap-2.5 rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3.5 py-2">
        {/* Left: Date Picker + Crisp Segmented Window Selector */}
        <div className="flex flex-wrap items-center gap-[8px]">
          <input
            id="session-date-picker"
            aria-label={bi('Session Date', 'កាលបរិច្ឆេទវគ្គ', languageMode)}
            type="date"
            value={selectedDate}
            onChange={(e) => e.target.value && onChangeDate(e.target.value)}
            className="h-[34px] rounded-[9px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-[11px] text-[12px] font-medium text-[var(--text-primary)] tabular-nums transition-colors hover:border-[var(--border-strong)] focus:border-[var(--focus-ring)] focus:outline-none"
          />

          <div
            role="group"
            aria-label={bi('Window Session Selector', 'ជ្រើសរើសវគ្គចេញលទ្ធផល', languageMode)}
            className="inline-flex items-center gap-[3px] rounded-[9px] border border-[var(--border-hairline)] bg-[var(--surface-inset)] p-[2px]"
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
                  className={`apple-btn-press km-label min-h-[30px] rounded-[7px] px-[11px] text-[12px] font-semibold tabular-nums whitespace-nowrap shrink-0 transition-all ${
                    isSelected
                      ? 'bg-[var(--bg-surface)] text-[var(--accent-primary)] shadow-xs ring-1 ring-[var(--border-hairline)] dark:bg-[rgba(212,177,112,0.16)] dark:text-[#d4b170] dark:ring-[#d4b170]/40'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {sCfg.windowTimeLabel} {slotName}
                </button>
              );
            })}
          </div>
        </div>

        {/* Right: Clean Metadata + Monospace Countdown + Semantic Status + Override */}
        <div className="flex flex-wrap items-center gap-[10px]">
          <span className="km-label hidden xl:inline-flex items-center gap-[6px] text-[11px] text-[var(--text-muted)] tabular-nums">
            <span className="font-medium text-[var(--text-secondary)]">{cfg.sourceName}</span>
            <span aria-hidden="true">·</span>
            <span>
              {bi('Cutoff', 'បិទ', languageMode)} {cfg.cutoffTimeLabel}
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-semibold text-[var(--text-primary)]">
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
                  ? 'bg-[#10b981]'
                  : hostOverrideCutoff
                    ? 'bg-[#d97706]'
                    : 'bg-[#dc2626]'
              }`}
            />
            <span className="km-label">{statusText}</span>
          </div>

          <button
            type="button"
            onClick={onToggleHostOverride}
            aria-pressed={hostOverrideCutoff}
            className={`apple-btn-press km-label min-h-[30px] inline-flex items-center gap-[5px] rounded-[8px] border px-[10px] text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors ${
              hostOverrideCutoff
                ? 'border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] text-[var(--status-warning-fg)]'
                : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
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
          <span className="tabular-nums">
            {bi('Cutoff', 'ម៉ោងបិទ', languageMode)} {cfg.cutoffTimeLabel}
          </span>
          <span aria-hidden="true">·</span>
          <span className="tabular-nums">
            {bi('Settlement', 'ម៉ោងចេញលទ្ធផល', languageMode)} {cfg.windowTimeLabel}
          </span>
          <span aria-hidden="true">·</span>
          <span className="tabular-nums font-medium text-[var(--text-primary)]">
            {activeOrderCount}{' '}
            {effectiveOpen
              ? bi('Active Batches', 'សំបុត្រកំពុងដំណើរការ', languageMode)
              : bi('Locked Batches', 'សំបុត្របានបិទ', languageMode)}
          </span>
        </div>
      )}
    </section>
  );
};
