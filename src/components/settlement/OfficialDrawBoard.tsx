import React, { useEffect, useMemo, useState } from 'react';
import { Camera, Eye, EyeOff, Printer, Send } from 'lucide-react';
import { postResultOptionAToTelegram } from '../../services/telegramResultBot';
import { renderSingleSlipPngBlob } from '../../utils/a4PdfGenerator';
import { copyOfficialBoardScreenshot, copyPngBlobForTelegram } from '../../utils/resultScreenshot';
import { emitAppToast } from '../ToastHost';
import {
  BatchTierKey,
  ChannelMatrixMap,
  isDaytimeVnSession,
  LanguageMode,
  PM_STATION_REGIONS,
  PostId,
  RegionCycleColumn,
  RegionId,
  SESSION_CONFIGS,
  SessionId,
} from '../../types/pos';
import { bi, formatDdMmYyyy, getTodayISO } from '../../utils/formatters';
import { getCycleTierSchema } from '../../utils/settlementEngine';

interface OfficialDrawBoardProps {
  lang: LanguageMode;
  selectedDate: string;
  selectedSession: SessionId;
  weekdayStationCount: number;
  resolvedMainRegionId: RegionId;
  mainStationLabel: string;
  getStationDisplayName: (regionId: RegionId, index: number) => string;
  regionsForm: Partial<Record<RegionId, RegionCycleColumn>>;
  onSetActiveMainRegion: (regionId: RegionId) => void;
  onRegionCellChange: (
    regionId: RegionId,
    tierKey: BatchTierKey,
    slotIndex: number,
    expectedDigits: number,
    rawVal: string
  ) => void;
  onRegionNameChange: (regionId: RegionId, name: string) => void;
  loSlot2D: number;
  loSlot3D: number;
  recentlyRevealedKeys?: Set<string>;
  isLiveWatching?: boolean;
  liveReelSpeed?: 'slow' | 'normal' | 'off';
  onPrintSlip4Up?: () => void;
  effectivePosts?: ChannelMatrixMap;
  sessionPosts?: PostId[];
  topStatusBar?: React.ReactNode;
}

const REEL_DIGITS = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '0'];

/**
 * 60fps GPU-composited mechanical rolling digit reel for live waiting draw slots.
 * Each digit column spins at a slightly staggered speed for an authentic live-draw feel.
 */
const RollingNumberReel: React.FC<{ digits: number; seed: number; speed?: 'slow' | 'normal' }> = ({
  digits,
  seed,
  speed = 'normal',
}) => (
  <span
    aria-label="Drawing number"
    className="inline-flex items-center justify-center gap-[0.04em]"
  >
    {Array.from({ length: digits }, (_, idx) => {
      const baseDur = speed === 'slow' ? 2800 : 1850;
      const spread = speed === 'slow' ? 1100 : 750;
      const durMs = baseDur + ((seed * 113 + idx * 211) % spread);
      const delayMs = -((seed * 277 + idx * 389) % baseDur);
      return (
        <span key={idx} className="lottery-reel-window">
          <span
            className="lottery-reel-strip"
            style={
              {
                '--reel-dur': `${durMs}ms`,
                '--reel-delay': `${delayMs}ms`,
              } as React.CSSProperties
            }
          >
            {REEL_DIGITS.map((d, dIdx) => (
              <span key={dIdx} className="lottery-reel-digit">
                {d}
              </span>
            ))}
          </span>
        </span>
      );
    })}
  </span>
);

const VI_WEEKDAYS = [
  'Chủ nhật',
  'Thứ hai',
  'Thứ ba',
  'Thứ tư',
  'Thứ năm',
  'Thứ sáu',
  'Thứ bảy',
];

const TIER_LABELS: Record<BatchTierKey, { vi: string; km: string }> = {
  tier8: { vi: 'Giải tám', km: 'ទី៨ · 2D' },
  tier7: { vi: 'Giải bảy', km: 'ទី៧ · 3D' },
  tier6: { vi: 'Giải sáu', km: 'ទី៦ · 4D' },
  tier5: { vi: 'Giải năm', km: 'ទី៥ · 4D' },
  tier4: { vi: 'Giải tư', km: 'ទី៤ · 5D' },
  tier3: { vi: 'Giải ba', km: 'ទី៣ · 5D' },
  tier2: { vi: 'Giải nhì', km: 'ទី២ · 5D' },
  tier1: { vi: 'Giải nhất', km: 'ទី១ · 5D' },
  primary: { vi: 'Giải Đặc Biệt', km: 'ពិសេស · 6D' },
};

const EV_TIER_LABELS: Record<BatchTierKey, { vi: string; km: string }> = {
  primary: { vi: 'Đặc Biệt', km: 'ពិសេស · 5D' },
  tier1: { vi: 'Giải nhất', km: 'ទី១ · 5D' },
  tier2: { vi: 'Giải nhì', km: 'ទី២ · 5D' },
  tier3: { vi: 'Giải ba', km: 'ទី៣ · 5D' },
  tier4: { vi: 'Giải tư', km: 'ទី៤ · 4D' },
  tier5: { vi: 'Giải năm', km: 'ទី៥ · 4D' },
  tier6: { vi: 'Giải sáu', km: 'ទី៦ · 3D' },
  tier7: { vi: 'Giải bảy', km: 'ទី៧ · 2D' },
  tier8: { vi: 'Giải tám', km: 'ទី៨' },
};

function getViWeekday(isoDate: string): string {
  const ts = Date.parse(`${isoDate}T12:00:00Z`);
  const dow = Number.isFinite(ts) ? new Date(ts).getUTCDay() : 1;
  return VI_WEEKDAYS[dow] ?? 'Thứ hai';
}

function hasAnyStationDigits(col: RegionCycleColumn | undefined): boolean {
  if (!col) return false;
  return Object.values(col.tiers).some((arr) =>
    (arr ?? []).some((v) => v && v.replace(/\D/g, '').length > 0)
  );
}

export const OfficialDrawBoard: React.FC<OfficialDrawBoardProps> = ({
  lang,
  selectedDate,
  selectedSession,
  weekdayStationCount,
  resolvedMainRegionId,
  mainStationLabel,
  getStationDisplayName,
  regionsForm,
  onSetActiveMainRegion,
  onRegionCellChange,
  onRegionNameChange,
  loSlot2D,
  loSlot3D,
  recentlyRevealedKeys,
  isLiveWatching = false,
  liveReelSpeed = 'normal',
  onPrintSlip4Up,
  effectivePosts,
  sessionPosts,
  topStatusBar,
}) => {
  const [editMode] = useState(false);
  const s4HasData = useMemo(() => hasAnyStationDigits(regionsForm.S4), [regionsForm.S4]);
  const [showS4, setShowS4] = useState<boolean>(
    () => weekdayStationCount >= 4 || s4HasData
  );

  // Reset to 3-table default on Sun–Fri and 4-table on Saturday when switching dates
  useEffect(() => {
    setShowS4(weekdayStationCount >= 4 || s4HasData);
  }, [selectedDate, weekdayStationCount, s4HasData]);

  const schema = useMemo(() => getCycleTierSchema(selectedSession), [selectedSession]);

  const visiblePmStations: RegionId[] = useMemo(() => {
    if (selectedSession !== 'PM_1630') return ['S1'];
    return showS4 ? [...PM_STATION_REGIONS] : ['S1', 'S2', 'S3'];
  }, [selectedSession, showS4]);

  const ddMmYyyy = formatDdMmYyyy(selectedDate);
  const viWeekday = getViWeekday(selectedDate);

  const getPostRoleForStation = (rid: RegionId): string => {
    if (rid === resolvedMainRegionId) return 'A–D';
    const others = PM_STATION_REGIONS.filter((r) => r !== resolvedMainRegionId);
    const pos = others.indexOf(rid);
    return pos === 0 ? 'F' : pos === 1 ? 'I' : 'N';
  };

  const isCellRevealed = (rid: RegionId, tierKey: BatchTierKey, idx: number): boolean =>
    Boolean(recentlyRevealedKeys?.has(`region:${rid}:${tierKey}:${idx}`));

  // Determine the next-to-drop active rolling slot per station on today's date
  // Rolls during Live Watch OR whenever a draw is partially revealed (waiting for remaining balls like Giải Đặc Biệt)
  const activeRollingSlotByRegion = useMemo(() => {
    const map = new Map<RegionId, string>();
    const isToday = selectedDate === getTodayISO();
    const hasAnyRevealedOnBoard = Object.values(regionsForm).some((col) =>
      Object.values(col?.tiers ?? {}).some((arr) => (arr ?? []).some((v) => v && v.trim() !== ''))
    );
    const shouldRoll = liveReelSpeed !== 'off' && isToday && (isLiveWatching || hasAnyRevealedOnBoard);
    if (!shouldRoll) return map;

    if (isDaytimeVnSession(selectedSession)) {
      for (const rid of visiblePmStations) {
        if (rid === 'S4' && weekdayStationCount < 4 && !s4HasData) continue;
        const col = regionsForm[rid];
        outerPm: for (const tier of schema) {
          const vals = col?.tiers?.[tier.key] ?? [];
          for (let i = 0; i < tier.count; i++) {
            if (!(vals[i] ?? '').trim()) {
              map.set(rid, `${tier.key}:${i}`);
              break outerPm;
            }
          }
        }
      }
    } else {
      const evDrawOrder: BatchTierKey[] = [
        'tier1',
        'tier2',
        'tier3',
        'tier4',
        'tier5',
        'tier6',
        'tier7',
        'primary',
      ];
      const col = regionsForm.S1;
      outerEv: for (const tKey of evDrawOrder) {
        const tier = schema.find((s) => s.key === tKey);
        if (!tier) continue;
        const vals = col?.tiers?.[tKey] ?? [];
        for (let i = 0; i < tier.count; i++) {
          if (!(vals[i] ?? '').trim()) {
            map.set('S1', `${tKey}:${i}`);
            break outerEv;
          }
        }
      }
    }
    return map;
  }, [regionsForm, isLiveWatching, liveReelSpeed, selectedDate, selectedSession, visiblePmStations, weekdayStationCount, s4HasData, schema]);

  return (
    <section className="ledger-card rounded-[16px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5">
      {/* Merged Live Status & Action Bar */}
      {topStatusBar && (
        <div className="mb-3.5 border-b border-[var(--border-hairline)] pb-3">
          {topStatusBar}
        </div>
      )}

      {/* Board Section Header */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2.5">
        <div>
          <h3 className="apple-display km-label text-base font-bold text-[var(--text-primary)]">
            {selectedSession === 'PM_1630'
              ? bi(
                  'Official XSMN Multi-Province Board (4:30 PM)',
                  'តារាងលទ្ធផលផ្លូវការ XSMN (ម៉ោង ៤:៣០)',
                  lang
                )
              : selectedSession === 'EV_1830'
                ? bi(
                    'Official XSMB Draw Board (6:30 PM)',
                    'តារាងលទ្ធផលផ្លូវការ XSMB (ម៉ោង ៦:៣០)',
                    lang
                  )
                : bi(
                    `Official Draw Board · ${SESSION_CONFIGS[selectedSession].sourceName}`,
                    `តារាងលទ្ធផលផ្លូវការ · ${SESSION_CONFIGS[selectedSession].kmName}`,
                    lang
                  )}
          </h3>
          <p className="mt-0.5 km-label text-xs text-[var(--text-muted)]">
            {selectedSession === 'PM_1630'
              ? `${bi('Posts', 'ប៉ុស្តិ៍', lang)} A, B, C, D, F, I, N, K, P, O, Z · ${bi('Lo', 'ឡូ', lang)} (${loSlot2D}× 2D / ${loSlot3D}× 3D) · ${bi('Main', 'ប៉ុស្តិ៍មេ', lang)}: ${mainStationLabel}`
              : isDaytimeVnSession(selectedSession)
                ? `${bi('Posts', 'ប៉ុស្តិ៍', lang)} A, B, C, D, F, I, N, K, P, O, Z · ${bi('Lo', 'ឡូ', lang)} (${loSlot2D}× 2D / ${loSlot3D}× 3D)`
                : `${bi('Posts', 'ប៉ុស្តិ៍', lang)} A, B, C, D · ${bi('Lo', 'ឡូ', lang)} (${loSlot2D}× 2D / ${loSlot3D}× 3D)`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {selectedSession === 'PM_1630' && (
            <button
              type="button"
              onClick={() => setShowS4((v) => !v)}
              aria-pressed={showS4}
              className={`apple-btn-press km-label h-8 inline-flex items-center gap-1.5 rounded-[8px] border px-2.5 text-xs font-semibold transition-colors ${
                showS4
                  ? 'border-[var(--accent-primary)] bg-[var(--accent-tint)] text-[var(--accent-primary)]'
                  : 'border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {showS4 ? (
                <>
                  <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{bi('Hide S4', 'លាក់ S4', lang)}</span>
                </>
              ) : (
                <>
                  <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{bi('Show S4', 'បង្ហាញ S4', lang)}</span>
                </>
              )}
            </button>
          )}
          <button
            type="button"
            onClick={async () => {
              try {
                let outcome: 'copied' | 'shared' | 'downloaded';
                if (effectivePosts && sessionPosts) {
                  const slipBottomPosts = sessionPosts.filter((p) => p !== 'A');
                  const blob = await renderSingleSlipPngBlob({
                    selectedDate,
                    selectedSession,
                    effectivePosts,
                    regionsForm,
                    resolvedMainRegionId,
                    slipBottomPosts,
                  });
                  outcome = await copyPngBlobForTelegram(
                    blob,
                    `result-slip-${selectedDate}-${selectedSession}.png`
                  );
                } else {
                  outcome = await copyOfficialBoardScreenshot({
                    selectedDate,
                    selectedSession,
                    regionsForm,
                    stationIds: selectedSession === 'PM_1630' ? visiblePmStations : ['S1'],
                    getStationDisplayName,
                  });
                }
                emitAppToast(
                  outcome === 'copied'
                    ? bi('Result slip image copied! Paste into Telegram.', 'បានចម្លងរូបភាពក្រដាសលទ្ធផល (4/A4)! អាច Paste ចូល Telegram បានភ្លាម។', lang)
                    : outcome === 'shared'
                      ? bi('Shared result image.', 'បានចែករំលែករូបភាពលទ្ធផល។', lang)
                      : bi('Downloaded result PNG.', 'បានទាញយករូបភាព PNG លទ្ធផល។', lang),
                  'success'
                );
              } catch {
                emitAppToast(bi('Screenshot failed.', 'មិនអាចថតរូបភាពបានទេ។', lang), 'error');
              }
            }}
            title={bi('Copy screenshot for Telegram', 'ថត និងចម្លងរូបភាពសម្រាប់ផ្ញើចូល Telegram', lang)}
            className="apple-btn-press km-label h-8 inline-flex items-center gap-1.5 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 text-xs font-semibold text-[var(--text-secondary)] hover:border-[#0265DC] hover:text-[#0265DC] transition-colors"
          >
            <Camera className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{bi('Copy Image', 'ចម្លងរូប', lang)}</span>
          </button>
          {effectivePosts && sessionPosts && (
            <button
              type="button"
              onClick={async () => {
                try {
                  const res = await postResultOptionAToTelegram({
                    slipOpts: {
                      selectedDate,
                      selectedSession,
                      effectivePosts,
                      regionsForm,
                      resolvedMainRegionId,
                      slipBottomPosts: sessionPosts.filter((p) => p !== 'A'),
                    },
                    posts: effectivePosts,
                  });
                  if (res.ok) {
                    emitAppToast(
                      bi(
                        `Posted Option A result to ${res.channelId ?? '@vnresult168'}!`,
                        `បានផ្សាយលទ្ធផលទៅ ${res.channelId ?? '@vnresult168'} រួចរាល់!`,
                        lang
                      ),
                      'success'
                    );
                  } else {
                    emitAppToast(res.error || bi('Telegram post failed.', 'ផ្សាយទៅ Telegram បរាជ័យ។', lang), 'error');
                  }
                } catch {
                  emitAppToast(bi('Telegram post failed.', 'ផ្សាយទៅ Telegram បរាជ័យ។', lang), 'error');
                }
              }}
              title={bi('Post Option A result image to @vnresult168', 'ផ្សាយរូបលទ្ធផល ១ តារាងទៅ @vnresult168', lang)}
              className="apple-btn-press km-label h-8 inline-flex items-center gap-1.5 rounded-[8px] border border-sky-300 dark:border-sky-700/60 bg-sky-50/80 dark:bg-sky-950/40 px-2.5 text-xs font-semibold text-sky-700 dark:text-sky-300 hover:border-sky-500 transition-colors"
            >
              <Send className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Telegram</span>
            </button>
          )}
          {onPrintSlip4Up && (
            <button
              type="button"
              onClick={onPrintSlip4Up}
              aria-label={bi('Print Official Sheet', 'ព្រីន ៤/A4', lang)}
              className="apple-btn-press km-label h-8 inline-flex items-center gap-1.5 rounded-[8px] border border-[#0265DC]/30 bg-blue-50/80 dark:bg-blue-950/40 px-2.5 text-xs font-semibold text-[#0265DC] dark:text-blue-300 hover:border-[#0265DC] transition-colors"
            >
              <Printer className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{bi('Print A4', 'ព្រីន ៤/A4', lang)}</span>
            </button>
          )}
        </div>
      </div>

      {/* Broadcast Table Frame (fit-to-screen responsive width & height across Mobile, Tablet, Desktop) */}
      <div className="overflow-hidden rounded-[12px] border border-[#cbd5e1] dark:border-[#334155] bg-white dark:bg-[#111622] shadow-xs">
        {/* Top Crimson Banner */}
        <div className="flex flex-wrap items-center justify-between gap-1.5 bg-[#b91c1c] dark:bg-[#8f181f] px-3 py-2 sm:px-4 sm:py-2.5 text-white">
          <div className="font-mono-digits text-xs sm:text-base font-extrabold tracking-wide truncate">
            {selectedSession === 'PM_1630'
              ? `KẾT QUẢ XỔ SỐ MIỀN NAM — ${ddMmYyyy}`
              : selectedSession === 'EV_1830'
                ? `KẾT QUẢ XỔ SỐ MIỀN BẮC — ${ddMmYyyy}`
                : `${SESSION_CONFIGS[selectedSession].sourceName.toUpperCase()} — ${ddMmYyyy}`}
          </div>
          <div className="km-label text-[11px] sm:text-xs font-semibold text-white/95 shrink-0">
            {selectedSession === 'PM_1630'
              ? `${viWeekday} · ${weekdayStationCount} ${bi('Provinces', 'ប៉ុស្តិ៍ខេត្ត', lang)}`
              : isDaytimeVnSession(selectedSession)
                ? `${viWeekday} · ${SESSION_CONFIGS[selectedSession].windowTimeLabel}`
                : `${viWeekday} · XSMB · 27 ${bi('Draws', 'លេខ', lang)}`}
          </div>
        </div>

        {isDaytimeVnSession(selectedSession) ? (
          <table className="w-full table-fixed border-collapse text-center">
            <thead>
              <tr className="border-b border-[#cbd5e1] dark:border-[#334155] bg-[#f8fafc] dark:bg-[#171e2c]">
                <th
                  className={`${
                    visiblePmStations.length === 1
                      ? 'w-[84px] sm:w-[120px]'
                      : visiblePmStations.length >= 4
                        ? 'w-[50px] sm:w-[98px]'
                        : 'w-[58px] sm:w-[108px]'
                  } border-r border-[#cbd5e1] dark:border-[#334155] px-1 sm:px-2 py-1.5 sm:py-2 text-center align-middle`}
                >
                  <div className="text-[10.5px] sm:text-xs font-bold text-[#991b1b] dark:text-rose-400 truncate">
                    {viWeekday}
                  </div>
                  <div className="font-mono-digits text-[9.5px] sm:text-[11px] font-medium text-slate-600 dark:text-slate-400 truncate">
                    {ddMmYyyy}
                  </div>
                </th>

                {visiblePmStations.map((rid, idx) => {
                  const isMain = resolvedMainRegionId === rid;
                  const postRole = getPostRoleForStation(rid);
                  const stationName = getStationDisplayName(rid, idx);
                  const isUnscheduledEmptyS4 =
                    rid === 'S4' && weekdayStationCount < 4 && !s4HasData;
                  const isMulti = visiblePmStations.length > 1;
                  return (
                    <th
                      key={rid}
                      className="border-r last:border-r-0 border-[#cbd5e1] dark:border-[#334155] px-1 sm:px-2 py-1.5 sm:py-2 align-middle"
                    >
                      {editMode ? (
                        <input
                          type="text"
                          aria-label={`${rid} province name`}
                          value={regionsForm[rid]?.name ?? stationName}
                          onChange={(e) => onRegionNameChange(rid, e.target.value)}
                          className="w-full max-w-[160px] rounded-[6px] border border-[var(--border-strong)] bg-white dark:bg-[#0f172a] px-2 py-1 text-center text-sm font-bold text-[#0265dc] dark:text-[#60a5fa] focus:border-[var(--focus-ring)] focus:outline-none"
                        />
                      ) : (
                        <div
                          className={`${
                            isMulti
                              ? 'text-[11px] sm:text-[15px] leading-tight truncate'
                              : 'text-[14px] sm:text-[17px]'
                          } font-extrabold tracking-tight text-[#0265dc] dark:text-[#60a5fa]`}
                        >
                          {isUnscheduledEmptyS4
                            ? bi('Sat Only', 'ថ្ងៃសៅរ៍', lang)
                            : stationName}
                        </div>
                      )}
                      <div className="mt-1 flex items-center justify-center">
                        <button
                          type="button"
                          onClick={() => onSetActiveMainRegion(rid)}
                          aria-pressed={isMain}
                          className={`apple-btn-press km-label inline-flex items-center gap-0.5 sm:gap-1 rounded-[5px] sm:rounded-[6px] border px-1.5 sm:px-2 py-0.5 text-[9.5px] sm:text-[11px] font-bold transition-colors ${
                            isMain
                              ? 'border-[#991b1b] bg-[#991b1b] text-white dark:border-rose-500 dark:bg-rose-600'
                              : 'border-[#cbd5e1] bg-white text-slate-700 hover:border-[#0265dc] hover:text-[#0265dc] dark:border-slate-600 dark:bg-[#1e2636] dark:text-slate-200'
                          }`}
                        >
                          <span className="font-mono-digits">{rid}</span>
                          <span aria-hidden="true" className="hidden sm:inline">·</span>
                          <span className="hidden sm:inline">
                            {isMain
                              ? bi('Main (A–D)', 'មេ (A–D)', lang)
                              : `${bi('Post', 'ប៉ុស្តិ៍', lang)} ${postRole}`}
                          </span>
                          <span className="sm:hidden">
                            {isMain ? 'A-D' : postRole}
                          </span>
                        </button>
                      </div>
                    </th>
                  );
                })}
              </tr>
            </thead>

            <tbody>
              {schema.map((tier, tierIdx) => {
                const isCrimsonTier = tier.key === 'tier8' || tier.key === 'primary';
                const labelMeta = TIER_LABELS[tier.key];
                const zebraBg = isCrimsonTier
                  ? 'bg-[#fff7f7] dark:bg-[#23141a]'
                  : tierIdx % 2 === 1
                    ? 'bg-[#f8fafc] dark:bg-[#141a26]'
                    : 'bg-white dark:bg-[#111622]';
                const isMulti = visiblePmStations.length > 1;
                const isFourCol = visiblePmStations.length >= 4;

                return (
                  <tr
                    key={tier.key}
                    className={`border-b last:border-b-0 border-[#cbd5e1] dark:border-[#334155] ${zebraBg}`}
                  >
                    <th
                      scope="row"
                      className="border-r border-[#cbd5e1] dark:border-[#334155] px-1.5 sm:px-2.5 py-1 sm:py-1.5 text-left align-middle"
                    >
                      <div
                        className={`${
                          isMulti ? 'text-[10px] sm:text-[13px]' : 'text-[11px] sm:text-[13px]'
                        } font-bold leading-tight truncate ${
                          isCrimsonTier
                            ? 'text-[#991b1b] dark:text-rose-400'
                            : 'text-slate-800 dark:text-slate-200'
                        }`}
                      >
                        {labelMeta.vi}
                      </div>
                      <div className="km-label text-[9px] sm:text-[10px] font-medium text-slate-600 dark:text-slate-400 truncate">
                        {labelMeta.km}
                      </div>
                    </th>

                    {visiblePmStations.map((rid) => {
                      const values = regionsForm[rid]?.tiers?.[tier.key] ?? [];
                      const isUnscheduledEmptyS4 =
                        rid === 'S4' && weekdayStationCount < 4 && !s4HasData;
                      return (
                        <td
                          key={`${rid}_${tier.key}`}
                          className="border-r last:border-r-0 border-[#cbd5e1] dark:border-[#334155] px-0.5 sm:px-2 py-1 sm:py-1.5 align-middle"
                        >
                          <div className="flex flex-col items-center justify-center gap-0">
                            {Array.from({ length: tier.count }, (_, slotIdx) => {
                              const val = values[slotIdx] ?? '';
                              const revealed = isCellRevealed(rid, tier.key, slotIdx);
                              const placeholder = isUnscheduledEmptyS4
                                ? '—'
                                : '•'.repeat(tier.digits);

                              if (editMode) {
                                return (
                                  <input
                                    key={slotIdx}
                                    type="text"
                                    inputMode="numeric"
                                    maxLength={tier.digits}
                                    aria-label={`${rid} ${labelMeta.vi} slot ${slotIdx + 1}`}
                                    value={val}
                                    placeholder={placeholder}
                                    onChange={(e) =>
                                      onRegionCellChange(
                                        rid,
                                        tier.key,
                                        slotIdx,
                                        tier.digits,
                                        e.target.value
                                      )
                                    }
                                    className={`lottery-digits w-full max-w-[140px] rounded-[6px] border border-[var(--border-strong)] bg-white dark:bg-[#0f172a] px-2 py-1 text-center font-bold focus:border-[var(--focus-ring)] focus:outline-none ${
                                      tier.key === 'tier8'
                                        ? 'text-xl text-[#991b1b] dark:text-rose-400'
                                        : tier.key === 'primary'
                                          ? 'text-lg text-[#991b1b] dark:text-rose-400'
                                          : 'text-base text-slate-950 dark:text-slate-50'
                                    }`}
                                  />
                                );
                              }

                              const numberClass = isFourCol
                                ? tier.key === 'tier8'
                                  ? 'text-[19px] sm:text-[32px] font-extrabold leading-[1.12] tracking-tight text-[#991b1b] dark:text-rose-400'
                                  : tier.key === 'primary'
                                    ? 'text-[12px] sm:text-[23px] font-extrabold leading-[1.18] tracking-tight sm:tracking-wide text-[#991b1b] dark:text-rose-400'
                                    : 'text-[11.5px] sm:text-[19px] font-bold leading-[1.2] tracking-tight sm:tracking-wider text-slate-950 dark:text-slate-50'
                                : isMulti
                                  ? tier.key === 'tier8'
                                    ? 'text-[22px] sm:text-[34px] font-extrabold leading-[1.12] tracking-tight text-[#991b1b] dark:text-rose-400'
                                    : tier.key === 'primary'
                                      ? 'text-[14px] sm:text-[25px] font-extrabold leading-[1.18] tracking-tight sm:tracking-wide text-[#991b1b] dark:text-rose-400'
                                      : 'text-[13px] sm:text-[20px] font-bold leading-[1.2] tracking-normal sm:tracking-wider text-slate-950 dark:text-slate-50'
                                  : tier.key === 'tier8'
                                    ? 'text-[26px] sm:text-[34px] font-extrabold leading-[1.1] tracking-tight text-[#991b1b] dark:text-rose-400'
                                    : tier.key === 'primary'
                                      ? 'text-[21px] sm:text-[26px] font-extrabold leading-[1.15] tracking-wide text-[#991b1b] dark:text-rose-400'
                                      : 'text-[16px] sm:text-[20px] font-bold leading-[1.2] tracking-wider text-slate-950 dark:text-slate-50';

                              const isRollingNow =
                                !val &&
                                !isUnscheduledEmptyS4 &&
                                activeRollingSlotByRegion.get(rid) === `${tier.key}:${slotIdx}`;

                              return (
                                <div
                                  key={slotIdx}
                                  className={`lottery-digits w-full rounded-[5px] px-0.5 sm:px-1.5 py-[1px] sm:py-0.5 tabular-nums ${numberClass} ${
                                    isRollingNow
                                      ? 'bg-amber-50/90 dark:bg-amber-950/35 text-amber-600 dark:text-amber-400'
                                      : !val
                                        ? isLiveWatching && !isUnscheduledEmptyS4
                                          ? 'opacity-45 motion-sync-pulse'
                                          : 'opacity-45'
                                        : ''
                                  } ${revealed ? 'live-slot-reveal' : ''}`}
                                >
                                  {val ? (
                                    val
                                  ) : isRollingNow ? (
                                    <RollingNumberReel
                                      digits={tier.digits}
                                      seed={tierIdx * 31 + slotIdx * 17 + rid.charCodeAt(1)}
                                      speed={liveReelSpeed === 'slow' ? 'slow' : 'normal'}
                                    />
                                  ) : (
                                    placeholder
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          /* 6:30 PM XSMB Official Table (Fit-to-screen responsive width & height) */
          <table className="w-full table-fixed border-collapse text-center">
            <tbody>
              {schema.map((tier, tierIdx) => {
                const isCrimsonTier = tier.key === 'primary' || tier.key === 'tier7';
                const labelMeta = EV_TIER_LABELS[tier.key];
                const values = regionsForm.S1?.tiers?.[tier.key] ?? [];
                const zebraBg = isCrimsonTier
                  ? 'bg-[#fff7f7] dark:bg-[#23141a]'
                  : tierIdx % 2 === 1
                    ? 'bg-[#f8fafc] dark:bg-[#141a26]'
                    : 'bg-white dark:bg-[#111622]';
                const gridCols =
                  tier.count === 1
                    ? 'grid-cols-1'
                    : tier.count === 2
                      ? 'grid-cols-2'
                      : tier.count === 3
                        ? 'grid-cols-3'
                        : tier.count === 4
                          ? 'grid-cols-2 sm:grid-cols-4'
                          : 'grid-cols-3';

                return (
                  <tr
                    key={tier.key}
                    className={`border-b last:border-b-0 border-[#cbd5e1] dark:border-[#334155] ${zebraBg}`}
                  >
                    <th
                      scope="row"
                      className="w-[78px] sm:w-[118px] border-r border-[#cbd5e1] dark:border-[#334155] px-2 sm:px-3 py-1.5 sm:py-2 text-left align-middle"
                    >
                      <div
                        className={`text-[11px] sm:text-[13px] font-bold leading-tight truncate ${
                          isCrimsonTier
                            ? 'text-[#991b1b] dark:text-rose-400'
                            : 'text-slate-800 dark:text-slate-200'
                        }`}
                      >
                        {labelMeta.vi}
                      </div>
                      <div className="km-label text-[9.5px] sm:text-[10px] font-medium text-slate-600 dark:text-slate-400 truncate">
                        {labelMeta.km}
                      </div>
                    </th>
                    <td className="px-1.5 sm:px-3 py-1.5 sm:py-2 align-middle">
                      <div className={`grid ${gridCols} gap-x-1.5 sm:gap-x-4 gap-y-1 items-center`}>
                        {Array.from({ length: tier.count }, (_, slotIdx) => {
                          const val = values[slotIdx] ?? '';
                          const revealed = isCellRevealed('S1', tier.key, slotIdx);
                          const placeholder = '•'.repeat(tier.digits);

                          if (editMode) {
                            return (
                              <input
                                key={slotIdx}
                                type="text"
                                inputMode="numeric"
                                maxLength={tier.digits}
                                aria-label={`XSMB ${labelMeta.vi} slot ${slotIdx + 1}`}
                                value={val}
                                placeholder={placeholder}
                                onChange={(e) =>
                                  onRegionCellChange(
                                    'S1',
                                    tier.key,
                                    slotIdx,
                                    tier.digits,
                                    e.target.value
                                  )
                                }
                                className="lottery-digits w-full rounded-[6px] border border-[var(--border-strong)] bg-white dark:bg-[#0f172a] px-2 py-1 text-center text-base font-bold text-slate-950 dark:text-slate-50 focus:border-[var(--focus-ring)] focus:outline-none"
                              />
                            );
                          }

                          const numberClass =
                            tier.key === 'primary'
                              ? 'text-[23px] sm:text-[32px] font-extrabold leading-tight tracking-wider text-[#991b1b] dark:text-rose-400'
                              : tier.key === 'tier7'
                                ? 'text-[21px] sm:text-[28px] font-extrabold leading-tight tracking-wide text-[#991b1b] dark:text-rose-400'
                                : 'text-[14.5px] sm:text-[20px] font-bold leading-snug tracking-normal sm:tracking-wider text-slate-950 dark:text-slate-50';

                          const isRollingNow =
                            !val && activeRollingSlotByRegion.get('S1') === `${tier.key}:${slotIdx}`;

                          return (
                            <div
                              key={slotIdx}
                              className={`lottery-digits rounded-[5px] px-1 py-0.5 tabular-nums ${numberClass} ${
                                isRollingNow
                                  ? 'bg-amber-50/90 dark:bg-amber-950/35 text-amber-600 dark:text-amber-400'
                                  : !val
                                    ? isLiveWatching
                                      ? 'opacity-45 motion-sync-pulse'
                                      : 'opacity-45'
                                    : ''
                              } ${revealed ? 'live-slot-reveal' : ''}`}
                            >
                              {val ? (
                                val
                              ) : isRollingNow ? (
                                <RollingNumberReel
                                  digits={tier.digits}
                                  seed={tierIdx * 29 + slotIdx * 13 + 7}
                                  speed={liveReelSpeed === 'slow' ? 'slow' : 'normal'}
                                />
                              ) : (
                                placeholder
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </section>
  );
};
