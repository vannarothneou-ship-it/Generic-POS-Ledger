import React, { useEffect, useRef, useState } from 'react';
import { Calendar, Check, ChevronDown, ChevronLeft, ChevronRight, Clock, ShieldAlert } from 'lucide-react';
import {
  getSessionGameMode,
  isKhmerSession,
  KH_NEW_SESSIONS,
  KH_OLD_SESSIONS,
  LanguageMode,
  SessionId,
  SESSION_CONFIGS,
  VN_EXTRA_SESSIONS,
} from '../types/pos';
import { bi, getCutoffStatus, getTodayISO } from '../utils/formatters';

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
  const [openMenu, setOpenMenu] = useState<'VN_EXTRA' | 'KH_TIME' | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (!openMenu) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setOpenMenu(null);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenu(null);
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [openMenu]);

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
  const isExtraVnSelected = VN_EXTRA_SESSIONS.includes(selectedSession as (typeof VN_EXTRA_SESSIONS)[number]);
  const khVariant: 'OLD' | 'NEW' = cfg.khVariant ?? 'OLD';
  const khSlotIndex = Math.max(
    0,
    (khVariant === 'OLD' ? KH_OLD_SESSIONS : KH_NEW_SESSIONS).indexOf(
      selectedSession as (typeof KH_OLD_SESSIONS)[number]
    )
  );

  const handleSwitchGameMode = (mode: 'VN' | 'KH') => {
    if (mode === gameMode) return;
    onChangeSession(mode === 'VN' ? 'PM_1630' : 'KH_OLD_0835');
  };

  const handleSwitchKhVariant = (variant: 'OLD' | 'NEW') => {
    const list = variant === 'OLD' ? KH_OLD_SESSIONS : KH_NEW_SESSIONS;
    onChangeSession(list[khSlotIndex] ?? list[0]);
  };

  const renderGameAndSessionControls = () => (
    <div ref={menuRef} className="flex flex-wrap items-center gap-1.5">
      {/* 1. Separate VN vs Khmer Lottery Mode Switcher */}
      <div
        role="group"
        aria-label={bi('Lottery Type', 'ប្រភេទឆ្នោត', languageMode)}
        className="inline-flex items-center gap-[2px] rounded-[9px] border border-[var(--border-hairline)] bg-[var(--surface-inset)] p-[2px]"
      >
        <button
          type="button"
          onClick={() => {
            setOpenMenu(null);
            handleSwitchGameMode('VN');
          }}
          aria-pressed={gameMode === 'VN'}
          className={`apple-btn-press km-label h-[28px] rounded-[7px] px-2.5 text-[11.5px] font-bold whitespace-nowrap transition-all ${
            gameMode === 'VN'
              ? 'bg-[#0265DC] text-white shadow-xs dark:bg-[#d4b170] dark:text-[#0b0e14]'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          {bi('VN', 'ឆ្នោត VN', languageMode)}
        </button>
        <button
          type="button"
          onClick={() => {
            setOpenMenu(null);
            handleSwitchGameMode('KH');
          }}
          aria-pressed={gameMode === 'KH'}
          className={`apple-btn-press km-label h-[28px] rounded-[7px] px-2.5 text-[11.5px] font-bold whitespace-nowrap transition-all ${
            gameMode === 'KH'
              ? 'bg-[#DC2626] text-white shadow-xs'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          {bi('KH', 'ឆ្នោតខ្មែរ', languageMode)}
        </button>
      </div>

      {/* 2. Session Time Controls (VN vs KH) */}
      {gameMode === 'VN' ? (
        <div
          role="group"
          aria-label={bi('VN Session Selector', 'ជ្រើសរើសវគ្គឆ្នោត VN', languageMode)}
          className="relative inline-flex items-center gap-[2px] rounded-[9px] border border-[var(--border-hairline)] bg-[var(--surface-inset)] p-[2px]"
        >
          {(['PM_1630', 'EV_1830'] as SessionId[]).map((sId) => {
            const sCfg = SESSION_CONFIGS[sId];
            const isSelected = selectedSession === sId;
            const slotName =
              languageMode === 'KM'
                ? sId === 'PM_1630'
                  ? 'រសៀល'
                  : 'ល្ងាច'
                : sId === 'PM_1630'
                  ? 'PM'
                  : 'EV';
            return (
              <button
                key={sId}
                type="button"
                onClick={() => {
                  setOpenMenu(null);
                  onChangeSession(sId);
                }}
                aria-pressed={isSelected}
                className={`apple-btn-press km-label h-[28px] rounded-[7px] px-2.5 text-[12px] font-semibold tabular-nums whitespace-nowrap shrink-0 transition-all ${
                  isSelected
                    ? 'bg-[var(--bg-surface)] text-[var(--accent-primary)] shadow-xs ring-1 ring-[var(--border-hairline)] dark:bg-[rgba(212,177,112,0.16)] dark:text-[#d4b170] dark:ring-[#d4b170]/40'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {sCfg.windowTimeLabel} {slotName}
              </button>
            );
          })}

          <div className="relative">
            <button
              type="button"
              aria-haspopup="menu"
              aria-expanded={openMenu === 'VN_EXTRA'}
              onClick={() => setOpenMenu((cur) => (cur === 'VN_EXTRA' ? null : 'VN_EXTRA'))}
              className={`apple-btn-press km-label inline-flex h-[28px] items-center gap-1 rounded-[7px] px-2.5 text-[11.5px] font-semibold tabular-nums whitespace-nowrap transition-all ${
                isExtraVnSelected
                  ? 'bg-[var(--bg-surface)] text-[var(--accent-primary)] shadow-xs ring-1 ring-[var(--border-hairline)] dark:bg-[rgba(212,177,112,0.16)] dark:text-[#d4b170]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <span>
                {isExtraVnSelected
                  ? SESSION_CONFIGS[selectedSession].windowTimeLabel
                  : bi('More VN', 'ម៉ោងផ្សេង', languageMode)}
              </span>
              <ChevronDown
                className={`h-3.5 w-3.5 transition-transform ${openMenu === 'VN_EXTRA' ? 'rotate-180' : ''}`}
                aria-hidden="true"
              />
            </button>

            {openMenu === 'VN_EXTRA' && (
              <div
                role="menu"
                className="popover-in absolute left-0 top-full z-50 mt-1.5 w-56 rounded-xl border border-slate-200 dark:border-[var(--border-hairline)] bg-white dark:bg-[#161920] p-1.5 shadow-xl"
              >
                <div className="km-label px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                  {bi('Extra VN Draw Sessions', 'ម៉ោងឆ្នោត VN បន្ថែម', languageMode)}
                </div>
                {VN_EXTRA_SESSIONS.map((sId) => {
                  const sCfg = SESSION_CONFIGS[sId];
                  const active = selectedSession === sId;
                  const providerShort = sCfg.sourceName.split('·')[0].trim();
                  return (
                    <button
                      key={sId}
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        onChangeSession(sId);
                        setOpenMenu(null);
                      }}
                      className={`w-full flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors ${
                        active
                          ? 'bg-blue-50 dark:bg-blue-950/40 text-[#0265DC] dark:text-blue-300 font-bold'
                          : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/70 font-medium'
                      }`}
                    >
                      <span className="flex items-center gap-2 tabular-nums">
                        <Clock className="h-3.5 w-3.5 opacity-60 shrink-0" aria-hidden="true" />
                        <span>{sCfg.windowTimeLabel}</span>
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">
                          · {providerShort}
                        </span>
                      </span>
                      {active && <Check className="h-3.5 w-3.5 shrink-0 text-[#0265DC]" aria-hidden="true" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      ) : (
        <div
          role="group"
          aria-label={bi('Khmer Lottery Session Selector', 'ជ្រើសរើសវគ្គឆ្នោតខ្មែរ', languageMode)}
          className="relative inline-flex items-center gap-[2px] rounded-[9px] border border-[var(--border-hairline)] bg-[var(--surface-inset)] p-[2px]"
        >
          <button
            type="button"
            onClick={() => handleSwitchKhVariant('OLD')}
            aria-pressed={khVariant === 'OLD'}
            className={`apple-btn-press km-label h-[28px] rounded-[7px] px-2.5 text-[11.5px] font-semibold whitespace-nowrap transition-all ${
              khVariant === 'OLD'
                ? 'bg-rose-600 text-white shadow-xs'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            {bi('Old KH', 'ខ្មែរចាស់', languageMode)}
          </button>
          <button
            type="button"
            onClick={() => handleSwitchKhVariant('NEW')}
            aria-pressed={khVariant === 'NEW'}
            className={`apple-btn-press km-label h-[28px] rounded-[7px] px-2.5 text-[11.5px] font-semibold whitespace-nowrap transition-all ${
              khVariant === 'NEW'
                ? 'bg-sky-600 text-white shadow-xs'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            {bi('New KH', 'ខ្មែរថ្មី', languageMode)}
          </button>

          <div className="relative">
            <button
              type="button"
              aria-haspopup="menu"
              aria-expanded={openMenu === 'KH_TIME'}
              onClick={() => setOpenMenu((cur) => (cur === 'KH_TIME' ? null : 'KH_TIME'))}
              className="apple-btn-press km-label inline-flex h-[28px] items-center gap-1 rounded-[7px] bg-[var(--bg-surface)] px-2.5 text-[12px] font-bold text-[var(--text-primary)] tabular-nums ring-1 ring-[var(--border-hairline)] whitespace-nowrap"
            >
              <span>{cfg.windowTimeLabel}</span>
              <ChevronDown
                className={`h-3.5 w-3.5 transition-transform ${openMenu === 'KH_TIME' ? 'rotate-180' : ''}`}
                aria-hidden="true"
              />
            </button>

            {openMenu === 'KH_TIME' && (
              <div
                role="menu"
                className="popover-in absolute right-0 sm:left-0 top-full z-50 mt-1.5 w-48 rounded-xl border border-slate-200 dark:border-[var(--border-hairline)] bg-white dark:bg-[#161920] p-1.5 shadow-xl"
              >
                <div className="km-label px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                  {khVariant === 'OLD'
                    ? bi('Khmer Old Times', 'ម៉ោងឆ្នោតខ្មែរចាស់', languageMode)
                    : bi('Khmer New Times', 'ម៉ោងឆ្នោតខ្មែរថ្មី', languageMode)}
                </div>
                {(khVariant === 'OLD' ? KH_OLD_SESSIONS : KH_NEW_SESSIONS).map((sId) => {
                  const sCfg = SESSION_CONFIGS[sId];
                  const active = selectedSession === sId;
                  return (
                    <button
                      key={sId}
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        onChangeSession(sId);
                        setOpenMenu(null);
                      }}
                      className={`w-full flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs tabular-nums transition-colors ${
                        active
                          ? khVariant === 'OLD'
                            ? 'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 font-bold'
                            : 'bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 font-bold'
                          : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/70 font-medium'
                      }`}
                    >
                      <span className="flex items-center gap-2">
                        <Clock className="h-3.5 w-3.5 opacity-60 shrink-0" aria-hidden="true" />
                        <span>{sCfg.windowTimeLabel}</span>
                      </span>
                      {active && <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );

  if (embedded) {
    return (
      <div
        role="region"
        aria-label={bi('Session and Cutoff Controls', 'ការគ្រប់គ្រងវគ្គ និងម៉ោងបិទ', languageMode)}
        className="flex flex-wrap items-center gap-2"
      >
        {/* Sleek Date Stepper Pill (< | Date | > | Today) */}
        <div className="inline-flex h-[34px] items-center rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1 shadow-2xs transition-colors hover:border-[var(--border-strong)]">
          <button
            type="button"
            onClick={() => onChangeDate(shiftIsoDate(selectedDate, -1))}
            aria-label={bi('Previous day', 'ថ្ងៃមុន', languageMode)}
            title={bi('Previous day', 'ថ្ងៃមុន', languageMode)}
            className="apple-btn-press inline-flex h-[26px] w-[26px] items-center justify-center rounded-[7px] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
          >
            <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
          </button>

          <div className="relative flex items-center px-1">
            <Calendar
              className="pointer-events-none mr-1.5 h-3.5 w-3.5 text-[var(--text-muted)] shrink-0"
              aria-hidden="true"
            />
            <input
              id="session-date-picker"
              aria-label={bi('Session Date', 'កាលបរិច្ឆេទវគ្គ', languageMode)}
              type="date"
              value={selectedDate}
              onChange={(e) => e.target.value && onChangeDate(e.target.value)}
              className="lottery-digits h-[26px] bg-transparent text-[12px] font-semibold text-[var(--text-primary)] tabular-nums focus:outline-none cursor-pointer"
            />
          </div>

          <button
            type="button"
            onClick={() => onChangeDate(shiftIsoDate(selectedDate, 1))}
            aria-label={bi('Next day', 'ថ្ងៃបន្ទាប់', languageMode)}
            title={bi('Next day', 'ថ្ងៃបន្ទាប់', languageMode)}
            className="apple-btn-press inline-flex h-[26px] w-[26px] items-center justify-center rounded-[7px] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
          >
            <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>

          {!isToday && (
            <button
              type="button"
              onClick={() => onChangeDate(todayIso)}
              className="apple-btn-press km-label ml-0.5 h-[24px] rounded-[6px] bg-[var(--accent-tint)] px-2 text-[10.5px] font-semibold text-[var(--accent-primary)] hover:opacity-90"
            >
              {bi('Today', 'ថ្ងៃនេះ', languageMode)}
            </button>
          )}
        </div>

        {renderGameAndSessionControls()}

        {/* Single unified Window Status + Override toggle pill */}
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
          <span className="km-label">{statusText}</span>
          {showLiveCountdown && (
            <span className="font-mono-digits text-[10px] opacity-85">
              · {cutoff.countdownText}
            </span>
          )}
        </button>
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
