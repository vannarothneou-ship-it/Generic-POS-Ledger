import React, { useEffect, useMemo, useState } from 'react';
import { Edit3, Eye, Plus, X } from 'lucide-react';
import {
  BatchTierKey,
  LanguageMode,
  PM_STATION_REGIONS,
  RegionCycleColumn,
  RegionId,
  SessionId,
} from '../../types/pos';
import { bi, formatDdMmYyyy } from '../../utils/formatters';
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
}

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
}) => {
  const [editMode, setEditMode] = useState(false);
  const [forceShowS4, setForceShowS4] = useState(false);

  // Reset manual S4 override whenever date or session changes so 3-province
  // weekdays (Sun-Fri) never stay stuck showing an empty 4th column.
  useEffect(() => {
    setForceShowS4(false);
  }, [selectedDate, selectedSession]);

  const schema = useMemo(() => getCycleTierSchema(selectedSession), [selectedSession]);
  const s4HasData = useMemo(() => hasAnyStationDigits(regionsForm.S4), [regionsForm.S4]);
  const showS4Column =
    selectedSession === 'PM_1630' &&
    (weekdayStationCount >= 4 || s4HasData || forceShowS4 || resolvedMainRegionId === 'S4');

  const visiblePmStations: RegionId[] = useMemo(() => {
    if (selectedSession !== 'PM_1630') return ['S1'];
    return showS4Column ? [...PM_STATION_REGIONS] : ['S1', 'S2', 'S3'];
  }, [selectedSession, showS4Column]);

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

  return (
    <section className="ledger-card rounded-[16px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5">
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
              : bi(
                  'Official XSMB Draw Board (6:30 PM)',
                  'តារាងលទ្ធផលផ្លូវការ XSMB (ម៉ោង ៦:៣០)',
                  lang
                )}
          </h3>
          <p className="mt-0.5 km-label text-xs text-[var(--text-muted)]">
            {selectedSession === 'PM_1630'
              ? `${bi('Posts', 'ប៉ុស្តិ៍', lang)} A, B, C, D, F, I, N · ${bi('Lo', 'ឡូ', lang)} (${loSlot2D}× 2D / ${loSlot3D}× 3D) · ${bi('Main', 'ប៉ុស្តិ៍មេ', lang)}: ${mainStationLabel}`
              : `${bi('Posts', 'ប៉ុស្តិ៍', lang)} A, B, C, D · ${bi('Lo', 'ឡូ', lang)} (${loSlot2D}× 2D / ${loSlot3D}× 3D)`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {selectedSession === 'PM_1630' && weekdayStationCount < 4 && !s4HasData && (
            <button
              type="button"
              onClick={() => setForceShowS4((v) => !v)}
              aria-pressed={forceShowS4}
              className="apple-btn-press km-label h-8 inline-flex items-center gap-1 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 text-xs font-semibold text-[var(--text-secondary)] hover:border-[var(--accent-primary)] hover:text-[var(--text-primary)]"
            >
              {forceShowS4 ? (
                <>
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{bi('Hide S4', 'លាក់ S4', lang)}</span>
                </>
              ) : (
                <>
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{bi('Add S4 (Post N)', 'បើក S4 (ប៉ុស្តិ៍ N)', lang)}</span>
                </>
              )}
            </button>
          )}

          <button
            type="button"
            onClick={() => setEditMode((v) => !v)}
            aria-pressed={editMode}
            className={`apple-btn-press km-label h-8 inline-flex items-center gap-1.5 rounded-[8px] border px-2.5 text-xs font-semibold transition-colors ${
              editMode
                ? 'border-[var(--accent-primary)] bg-[var(--accent-tint)] text-[var(--accent-primary)]'
                : 'border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            {editMode ? (
              <>
                <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{bi('Done Editing', 'បញ្ចប់ការកែ', lang)}</span>
              </>
            ) : (
              <>
                <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{bi('Edit Board', 'កែលេខតារាង', lang)}</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Broadcast Table Frame (Image 2 style: bold crimson header, crisp borders, oversized bold numbers) */}
      <div className="overflow-x-auto rounded-[12px] border border-[#cbd5e1] dark:border-[#334155] bg-white dark:bg-[#111622] shadow-xs">
        {/* Top Crimson Banner */}
        <div className="flex flex-wrap items-center justify-between gap-2 bg-[#b91c1c] dark:bg-[#8f181f] px-4 py-2.5 text-white">
          <div className="font-mono-digits text-sm sm:text-base font-extrabold tracking-wide">
            {selectedSession === 'PM_1630'
              ? `KẾT QUẢ XỔ SỐ MIỀN NAM — ${ddMmYyyy}`
              : `KẾT QUẢ XỔ SỐ MIỀN BẮC — ${ddMmYyyy}`}
          </div>
          <div className="km-label text-xs font-semibold text-white/95">
            {selectedSession === 'PM_1630'
              ? `${viWeekday} · ${weekdayStationCount} ${bi('Provinces', 'ប៉ុស្តិ៍ខេត្ត', lang)}${
                  showS4Column && weekdayStationCount < 4
                    ? ` (+ ${bi('Manual S4', 'S4 បញ្ចូលដៃ', lang)})`
                    : ''
                }`
              : `${viWeekday} · XSMB · 27 ${bi('Draws', 'លេខ', lang)}`}
          </div>
        </div>

        {selectedSession === 'PM_1630' ? (
          <table className="w-full min-w-[540px] border-collapse text-center">
            <thead>
              <tr className="border-b border-[#cbd5e1] dark:border-[#334155] bg-[#f8fafc] dark:bg-[#171e2c]">
                <th className="w-[104px] sm:w-[122px] border-r border-[#cbd5e1] dark:border-[#334155] px-2 py-2.5 text-center align-middle">
                  <div className="text-xs font-bold text-[#991b1b] dark:text-rose-400">
                    {viWeekday}
                  </div>
                  <div className="font-mono-digits text-[11px] font-medium text-slate-600 dark:text-slate-400">
                    {ddMmYyyy}
                  </div>
                </th>

                {visiblePmStations.map((rid, idx) => {
                  const isMain = resolvedMainRegionId === rid;
                  const postRole = getPostRoleForStation(rid);
                  const stationName = getStationDisplayName(rid, idx);
                  const isUnscheduledEmptyS4 =
                    rid === 'S4' && weekdayStationCount < 4 && !s4HasData;
                  return (
                    <th
                      key={rid}
                      className="border-r last:border-r-0 border-[#cbd5e1] dark:border-[#334155] px-2 py-2.5 align-middle"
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
                        <div className="text-[15px] sm:text-[17px] font-extrabold tracking-tight text-[#0265dc] dark:text-[#60a5fa]">
                          {isUnscheduledEmptyS4
                            ? bi('No 4th Draw (Sat Only)', 'គ្មានខេត្តទី ៤ (ថ្ងៃសៅរ៍)', lang)
                            : stationName}
                        </div>
                      )}
                      <div className="mt-1 flex items-center justify-center">
                        <button
                          type="button"
                          onClick={() => onSetActiveMainRegion(rid)}
                          aria-pressed={isMain}
                          className={`apple-btn-press km-label inline-flex items-center gap-1 rounded-[6px] border px-2 py-0.5 text-[11px] font-bold transition-colors ${
                            isMain
                              ? 'border-[#991b1b] bg-[#991b1b] text-white dark:border-rose-500 dark:bg-rose-600'
                              : 'border-[#cbd5e1] bg-white text-slate-700 hover:border-[#0265dc] hover:text-[#0265dc] dark:border-slate-600 dark:bg-[#1e2636] dark:text-slate-200'
                          }`}
                        >
                          <span className="font-mono-digits">{rid}</span>
                          <span aria-hidden="true">·</span>
                          <span>
                            {isMain
                              ? bi('Main (A–D)', 'មេ (A–D)', lang)
                              : `${bi('Post', 'ប៉ុស្តិ៍', lang)} ${postRole}`}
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

                return (
                  <tr
                    key={tier.key}
                    className={`border-b last:border-b-0 border-[#cbd5e1] dark:border-[#334155] ${zebraBg}`}
                  >
                    <th
                      scope="row"
                      className="border-r border-[#cbd5e1] dark:border-[#334155] px-2.5 py-2 text-left align-middle"
                    >
                      <div
                        className={`text-xs sm:text-[13px] font-bold ${
                          isCrimsonTier
                            ? 'text-[#991b1b] dark:text-rose-400'
                            : 'text-slate-800 dark:text-slate-200'
                        }`}
                      >
                        {labelMeta.vi}
                      </div>
                      <div className="km-label text-[10px] font-medium text-slate-600 dark:text-slate-400">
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
                          className="border-r last:border-r-0 border-[#cbd5e1] dark:border-[#334155] px-2 py-2 align-middle"
                        >
                          <div className="flex flex-col items-center justify-center gap-0.5">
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
                                    className={`font-mono-digits w-full max-w-[140px] rounded-[6px] border border-[var(--border-strong)] bg-white dark:bg-[#0f172a] px-2 py-1 text-center font-bold focus:border-[var(--focus-ring)] focus:outline-none ${
                                      tier.key === 'tier8'
                                        ? 'text-xl text-[#991b1b] dark:text-rose-400'
                                        : tier.key === 'primary'
                                          ? 'text-lg text-[#991b1b] dark:text-rose-400'
                                          : 'text-base text-slate-950 dark:text-slate-50'
                                    }`}
                                  />
                                );
                              }

                              const numberClass =
                                tier.key === 'tier8'
                                  ? 'text-[32px] sm:text-[38px] font-extrabold leading-[1.12] tracking-tight text-[#991b1b] dark:text-rose-400'
                                  : tier.key === 'primary'
                                    ? 'text-[22px] sm:text-[28px] font-extrabold leading-[1.15] tracking-wide text-[#991b1b] dark:text-rose-400'
                                    : 'text-[18px] sm:text-[22px] font-bold leading-[1.28] tracking-wider text-slate-950 dark:text-slate-50';

                              return (
                                <div
                                  key={slotIdx}
                                  className={`font-mono-digits w-full rounded-[6px] px-1.5 py-0.5 tabular-nums ${numberClass} ${
                                    !val ? 'opacity-45' : ''
                                  } ${revealed ? 'live-slot-reveal' : ''}`}
                                >
                                  {val || placeholder}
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
          /* 6:30 PM XSMB Official Table */
          <table className="w-full min-w-[420px] border-collapse text-center">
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
                      className="w-[118px] border-r border-[#cbd5e1] dark:border-[#334155] px-3 py-2.5 text-left align-middle"
                    >
                      <div
                        className={`text-xs sm:text-[13px] font-bold ${
                          isCrimsonTier
                            ? 'text-[#991b1b] dark:text-rose-400'
                            : 'text-slate-800 dark:text-slate-200'
                        }`}
                      >
                        {labelMeta.vi}
                      </div>
                      <div className="km-label text-[10px] font-medium text-slate-600 dark:text-slate-400">
                        {labelMeta.km}
                      </div>
                    </th>
                    <td className="px-3 py-2 align-middle">
                      <div className={`grid ${gridCols} gap-x-4 gap-y-1.5 items-center`}>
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
                                className="font-mono-digits w-full rounded-[6px] border border-[var(--border-strong)] bg-white dark:bg-[#0f172a] px-2 py-1 text-center text-base font-bold text-slate-950 dark:text-slate-50 focus:border-[var(--focus-ring)] focus:outline-none"
                              />
                            );
                          }

                          const numberClass =
                            tier.key === 'primary'
                              ? 'text-[28px] sm:text-[34px] font-extrabold leading-tight tracking-wider text-[#991b1b] dark:text-rose-400'
                              : tier.key === 'tier7'
                                ? 'text-[26px] sm:text-[32px] font-extrabold leading-tight tracking-wide text-[#991b1b] dark:text-rose-400'
                                : 'text-[19px] sm:text-[23px] font-bold leading-snug tracking-wider text-slate-950 dark:text-slate-50';

                          return (
                            <div
                              key={slotIdx}
                              className={`font-mono-digits rounded-[6px] px-1.5 py-0.5 tabular-nums ${numberClass} ${
                                !val ? 'opacity-45' : ''
                              } ${revealed ? 'live-slot-reveal' : ''}`}
                            >
                              {val || placeholder}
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
