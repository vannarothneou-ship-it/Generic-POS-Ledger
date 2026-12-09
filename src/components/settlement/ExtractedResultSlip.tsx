import React from 'react';
import { Printer, Radio, SlidersHorizontal, Sparkles } from 'lucide-react';
import {
  BatchTierKey,
  ChannelMatrixMap,
  ChannelReferenceCodes,
  LanguageMode,
  PM_STATION_REGIONS,
  POST_LABELS,
  PostId,
  RegionCycleColumn,
  RegionId,
  SessionId,
} from '../../types/pos';
import { bi, formatDdMmYyyy, formatTimeShort } from '../../utils/formatters';
import { EV_SEQUENCE_SLOTS, getPostDerivationHint } from '../../utils/settlementEngine';

export interface LiveProgressMeta {
  phase: 'idle' | 'waiting' | 'live' | 'complete';
  filled: number;
  total: number;
  updatedAt: string | null;
  latestLabel?: string | null;
}

interface ExtractedResultSlipProps {
  lang: LanguageMode;
  selectedDate: string;
  selectedSession: SessionId;
  sessionPosts: PostId[];
  weekdayStationCount: number;
  resolvedMainRegionId: RegionId;
  mainStationLabel: string;
  getStationDisplayName: (rid: RegionId, idx: number) => string;
  onSetActiveMainRegion: (rid: RegionId) => void;
  onRegionCellChange: (
    regionId: RegionId,
    tierKey: BatchTierKey,
    slotIndex: number,
    expectedDigits: number,
    rawVal: string
  ) => void;
  onRegionNameChange: (regionId: RegionId, name: string) => void;
  regionsForm: Partial<Record<RegionId, RegionCycleColumn>>;
  effectivePosts: ChannelMatrixMap;
  postOverrides: Partial<Record<PostId, ChannelReferenceCodes>>;
  showPostOverrides: boolean;
  onTogglePostOverrides: () => void;
  activePostHighlight: PostId | null;
  selectedPost: PostId | null;
  onHoverPost: (post: PostId | null) => void;
  onToggleSelectPost: (post: PostId) => void;
  onPrintSlip3Up: () => void;
  onPostOverrideChange: (post: PostId, field: 'twoDigit' | 'threeDigit', value: string) => void;
  onClearPostOverride: (post: PostId) => void;
  liveProgress?: LiveProgressMeta;
  recentlyRevealedKeys?: Set<string>;
}

export const ExtractedResultSlip: React.FC<ExtractedResultSlipProps> = ({
  lang,
  selectedDate,
  selectedSession,
  sessionPosts,
  weekdayStationCount,
  resolvedMainRegionId,
  mainStationLabel,
  getStationDisplayName,
  onSetActiveMainRegion,
  onRegionCellChange,
  onRegionNameChange,
  regionsForm,
  effectivePosts,
  postOverrides,
  showPostOverrides,
  onTogglePostOverrides,
  activePostHighlight,
  selectedPost,
  onHoverPost,
  onToggleSelectPost,
  onPrintSlip3Up,
  onPostOverrideChange,
  onClearPostOverride,
  liveProgress,
  recentlyRevealedKeys,
}) => {
  const slipBottomPosts: PostId[] =
    selectedSession === 'PM_1630' ? ['B', 'C', 'D', 'F', 'I', 'N'] : ['B', 'C', 'D'];

  const isRevealed = (key: string) => Boolean(recentlyRevealedKeys?.has(key));

  const pctComplete =
    liveProgress && liveProgress.total > 0
      ? Math.min(100, Math.round((liveProgress.filled / liveProgress.total) * 100))
      : 0;

  const s4Col = regionsForm.S4;
  const s4G8 = s4Col?.tiers?.tier8?.[0] ?? '';
  const s4G7 = s4Col?.tiers?.tier7?.[0] ?? '';

  const renderExtractedSlipBody = (compactPrint: boolean = false) => {
    const headerTextSize = compactPrint ? 'py-1 text-[13px]' : 'py-1.5 text-base';
    const dateRowPad = compactPrint ? 'py-0.5 text-[12px]' : 'py-1.5 text-base';
    const rowPad = compactPrint ? 'py-[1.5px] text-[13px] leading-tight' : 'py-1 text-base';
    const postBadgeSize = compactPrint ? 'text-[15px] py-[2px] leading-tight' : 'text-xl py-1.5';
    const postAValSize = compactPrint ? 'text-[16px] py-[2px] leading-tight' : 'text-2xl py-1.5';
    const mainTiers = regionsForm[resolvedMainRegionId]?.tiers;
    const pmNumberedRows = [
      { num: 1, key: 'tier:tier6:0', val: mainTiers?.tier6?.[0] ?? '', placeholder: '••••' },
      { num: 2, key: 'tier:tier6:1', val: mainTiers?.tier6?.[1] ?? '', placeholder: '••••' },
      { num: 3, key: 'tier:tier6:2', val: mainTiers?.tier6?.[2] ?? '', placeholder: '••••' },
      { num: 4, key: 'tier:tier5:0', val: mainTiers?.tier5?.[0] ?? '', placeholder: '••••' },
      { num: 5, key: 'tier:tier4:0', val: mainTiers?.tier4?.[0] ?? '', placeholder: '•••••' },
      { num: 6, key: 'tier:tier4:1', val: mainTiers?.tier4?.[1] ?? '', placeholder: '•••••' },
      { num: 7, key: 'tier:tier4:2', val: mainTiers?.tier4?.[2] ?? '', placeholder: '•••••' },
      { num: 8, key: 'tier:tier4:3', val: mainTiers?.tier4?.[3] ?? '', placeholder: '•••••' },
      { num: 9, key: 'tier:tier4:4', val: mainTiers?.tier4?.[4] ?? '', placeholder: '•••••' },
      { num: 10, key: 'tier:tier4:5', val: mainTiers?.tier4?.[5] ?? '', placeholder: '•••••' },
      { num: 11, key: 'tier:tier4:6', val: mainTiers?.tier4?.[6] ?? '', placeholder: '•••••' },
      { num: 12, key: 'tier:tier3:0', val: mainTiers?.tier3?.[0] ?? '', placeholder: '•••••' },
      { num: 13, key: 'tier:tier3:1', val: mainTiers?.tier3?.[1] ?? '', placeholder: '•••••' },
      { num: 14, key: 'tier:tier2:0', val: mainTiers?.tier2?.[0] ?? '', placeholder: '•••••' },
      { num: 15, key: 'tier:tier1:0', val: mainTiers?.tier1?.[0] ?? '', placeholder: '•••••' },
    ];

    const borderOuter = compactPrint
      ? 'border border-[#111827] bg-white text-black rounded-none'
      : 'rounded-[10px] border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-primary)]';
    const borderLine = compactPrint ? 'border-[#9ca3af]' : 'border-[var(--border-strong)]';
    const borderSoft = compactPrint ? 'border-[#d1d5db]' : 'border-[var(--border-hairline)]';
    const divideSoft = compactPrint ? 'divide-[#d1d5db]' : 'divide-[var(--border-hairline)]';

    return (
      <div className={`overflow-hidden ${borderOuter}`}>
        {selectedSession === 'PM_1630' ? (
          <>
            {/* Green Official Khmer Title Header */}
            <div
              className={`border-b ${borderLine} px-2 text-center font-bold tracking-wide text-[#15803d] dark:text-[#4ade80] ${headerTextSize}`}
              style={compactPrint ? { color: '#15803d' } : undefined}
            >
              <span className="km-label">យួនល្ងាច ម៉ោង៤</span>
            </div>

            {/* Red Date Row: ថ្ងៃ: | 08/12/2026 */}
            <div className={`grid grid-cols-12 border-b ${borderLine}`}>
              <div
                className={`col-span-4 flex items-center justify-center border-r ${borderSoft} font-bold text-[#b91c1c] dark:text-[#f87171] ${dateRowPad}`}
                style={compactPrint ? { color: '#b91c1c' } : undefined}
              >
                <span className="km-label">ថ្ងៃ:</span>
              </div>
              <div
                className={`col-span-8 flex items-center justify-center font-mono-digits font-bold underline decoration-1 underline-offset-2 text-[#b91c1c] dark:text-[#f87171] ${dateRowPad}`}
                style={compactPrint ? { color: '#b91c1c' } : undefined}
              >
                {formatDdMmYyyy(selectedDate)}
              </div>
            </div>

            {/* Post A */}
            <div
              onMouseEnter={() => !compactPrint && onHoverPost('A')}
              onMouseLeave={() => !compactPrint && onHoverPost(null)}
              onClick={() => !compactPrint && onToggleSelectPost('A')}
              className={`grid grid-cols-12 border-b ${borderLine} transition-colors ${
                !compactPrint ? 'cursor-pointer' : ''
              } ${
                !compactPrint && activePostHighlight === 'A'
                  ? 'bg-[var(--accent-tint)]'
                  : ''
              }`}
            >
              <div
                className={`col-span-4 flex items-center justify-center border-r ${borderSoft} font-serif font-bold text-[#0e7490] dark:text-[#38bdf8] ${
                  compactPrint ? 'py-1 text-xl' : 'py-2 text-2xl'
                }`}
                style={compactPrint ? { color: '#0e7490' } : undefined}
              >
                A
              </div>
              <div className={`col-span-8 divide-y ${divideSoft} text-center font-mono-digits`}>
                <div
                  className={`font-bold tracking-wider ${postAValSize} ${
                    !compactPrint && isRevealed('post:A:2d') ? 'live-slot-reveal' : ''
                  }`}
                >
                  {effectivePosts.A.twoDigit || '••'}
                </div>
                <div
                  className={`font-bold tracking-wider ${postAValSize} ${
                    !compactPrint && isRevealed('post:A:3d') ? 'live-slot-reveal' : ''
                  }`}
                >
                  {effectivePosts.A.threeDigit || '•••'}
                </div>
              </div>
            </div>

            {/* Numbered Lo Rows 1 -> 15 */}
            <div className={`divide-y ${divideSoft} border-b ${borderLine}`}>
              {pmNumberedRows.map((row) => (
                <div key={row.num} className="grid grid-cols-12 items-center">
                  <div
                    className={`col-span-4 border-r ${borderSoft} pr-2 text-right font-mono-digits font-medium ${
                      compactPrint
                        ? 'py-[1.5px] text-[10px] text-[#374151]'
                        : 'py-0.5 text-xs text-[var(--text-muted)]'
                    }`}
                  >
                    {row.num}
                  </div>
                  <div
                    className={`col-span-8 pr-2 text-right font-mono-digits font-bold tracking-wider ${rowPad} ${
                      !compactPrint && isRevealed(row.key) ? 'live-slot-reveal' : ''
                    }`}
                  >
                    {row.val || row.placeholder}
                  </div>
                </div>
              ))}
            </div>

            {/* Bottom Derived Slip Rows: B, C, D, F, I, N */}
            <div className={`divide-y ${divideSoft}`}>
              {slipBottomPosts.map((post) => {
                const code = effectivePosts[post];
                const isActive = !compactPrint && activePostHighlight === post;
                const isFin = post === 'F' || post === 'I' || post === 'N';
                const finOrder = post === 'F' ? 1 : post === 'I' ? 2 : post === 'N' ? 3 : 0;
                const otherRegions = PM_STATION_REGIONS.filter((r) => r !== resolvedMainRegionId);
                const sourceRid = isFin ? otherRegions[finOrder - 1] : null;
                const isNFromS2Db =
                  post === 'N' &&
                  !s4G8 &&
                  !s4G7 &&
                  (Boolean(code.twoDigit?.trim()) || Boolean(code.threeDigit?.trim()));
                const sourceStationLabel = isNFromS2Db
                  ? `${getStationDisplayName(otherRegions[0], PM_STATION_REGIONS.indexOf(otherRegions[0]))} · ĐB`
                  : sourceRid
                    ? getStationDisplayName(sourceRid, PM_STATION_REGIONS.indexOf(sourceRid))
                    : null;
                const rowRevealed =
                  !compactPrint && (isRevealed(`post:${post}:2d`) || isRevealed(`post:${post}:3d`));

                return (
                  <div
                    key={post}
                    onMouseEnter={() => !compactPrint && onHoverPost(post)}
                    onMouseLeave={() => !compactPrint && onHoverPost(null)}
                    onClick={() => !compactPrint && onToggleSelectPost(post)}
                    className={`grid grid-cols-12 transition-colors ${!compactPrint ? 'cursor-pointer' : ''} ${
                      isActive ? 'bg-[var(--accent-tint)]' : ''
                    } ${rowRevealed ? 'live-slot-reveal' : ''}`}
                  >
                    <div
                      className={`col-span-4 flex flex-col items-center justify-center border-r ${borderSoft} font-serif font-bold text-[#0e7490] dark:text-[#38bdf8] ${postBadgeSize}`}
                      style={compactPrint ? { color: '#0e7490' } : undefined}
                    >
                      <span className="leading-none">{POST_LABELS[post].short}</span>
                      {!compactPrint && sourceStationLabel && (
                        <span className="mt-0.5 max-w-full truncate px-1 font-sans text-[10px] font-normal text-[var(--text-muted)]">
                          {sourceStationLabel}
                        </span>
                      )}
                    </div>
                    <div
                      className={`col-span-8 flex items-center justify-center font-mono-digits font-bold tracking-wide ${postBadgeSize}`}
                    >
                      {code.twoDigit || '••'} - {code.threeDigit || '•••'}
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        ) : (
          /* 6:30 PM Printed Slip Layout (Full 19 -> 1 results, zero scroll) */
          <>
            <div
              className={`border-b ${borderLine} px-2 text-center font-bold tracking-wide text-[#15803d] dark:text-[#4ade80] ${headerTextSize}`}
              style={compactPrint ? { color: '#15803d' } : undefined}
            >
              <span className="km-label">យួនយប់ ម៉ោង៦</span>
            </div>
            <div className={`grid grid-cols-12 border-b ${borderLine}`}>
              <div
                className={`col-span-3 flex items-center justify-center border-r ${borderSoft} font-bold text-[#b91c1c] dark:text-[#f87171] ${dateRowPad}`}
                style={compactPrint ? { color: '#b91c1c' } : undefined}
              >
                <span className="km-label">ថ្ងៃ:</span>
              </div>
              <div
                className={`col-span-9 flex items-center justify-center font-mono-digits font-bold underline decoration-1 underline-offset-2 text-[#b91c1c] dark:text-[#f87171] ${dateRowPad}`}
                style={compactPrint ? { color: '#b91c1c' } : undefined}
              >
                {formatDdMmYyyy(selectedDate)}
              </div>
            </div>

            {/* Top Block A: 4x 2D (G.7) on left, 3x 3D (G.6) on right */}
            <div
              onMouseEnter={() => !compactPrint && onHoverPost('A')}
              onMouseLeave={() => !compactPrint && onHoverPost(null)}
              onClick={() => !compactPrint && onToggleSelectPost('A')}
              className={`grid grid-cols-12 border-b border-[var(--border-strong)] ${
                !compactPrint ? 'cursor-pointer' : ''
              } ${!compactPrint && activePostHighlight === 'A' ? 'bg-[var(--accent-tint)]' : ''}`}
            >
              <div
                className={`col-span-3 flex items-center justify-center border-r border-[var(--border-strong)] font-mono-digits font-bold ${
                  compactPrint ? 'text-lg' : 'text-2xl'
                }`}
              >
                A
              </div>
              <div className="col-span-9 divide-y divide-[var(--border-hairline)]">
                {[0, 1, 2, 3].map((rowIdx) => {
                  const val2 =
                    effectivePosts.A.twoDigits?.[rowIdx] ??
                    (rowIdx === 0 ? effectivePosts.A.twoDigit : '') ??
                    '';
                  const val3 =
                    rowIdx < 3
                      ? effectivePosts.A.threeDigits?.[rowIdx] ??
                        (rowIdx === 0 ? effectivePosts.A.threeDigit : '') ??
                        ''
                      : '';
                  return (
                    <div
                      key={rowIdx}
                      className={`grid grid-cols-2 divide-x divide-[var(--border-hairline)] font-mono-digits font-bold ${
                        compactPrint ? 'text-sm' : 'text-lg'
                      }`}
                    >
                      <div
                        className={`py-0.5 text-center ${
                          !compactPrint && isRevealed(`tier:tier7:${rowIdx}`)
                            ? 'live-slot-reveal'
                            : ''
                        }`}
                      >
                        {val2 || '••'}
                      </div>
                      <div
                        className={`py-0.5 text-center ${
                          !compactPrint && rowIdx < 3 && isRevealed(`tier:tier6:${rowIdx}`)
                            ? 'live-slot-reveal'
                            : ''
                        }`}
                      >
                        {rowIdx < 3 ? val3 || '•••' : ''}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* B, C, D rows */}
            <div className="divide-y divide-[var(--border-strong)] border-b border-[var(--border-strong)]">
              {slipBottomPosts.map((post) => {
                const code = effectivePosts[post];
                const isActive = !compactPrint && activePostHighlight === post;
                const rowRevealed =
                  !compactPrint && (isRevealed(`post:${post}:2d`) || isRevealed(`post:${post}:3d`));
                return (
                  <div
                    key={post}
                    onMouseEnter={() => !compactPrint && onHoverPost(post)}
                    onMouseLeave={() => !compactPrint && onHoverPost(null)}
                    onClick={() => !compactPrint && onToggleSelectPost(post)}
                    className={`grid grid-cols-12 transition-colors ${!compactPrint ? 'cursor-pointer' : ''} ${
                      isActive ? 'bg-[var(--accent-tint)]' : ''
                    } ${rowRevealed ? 'live-slot-reveal' : ''}`}
                  >
                    <div
                      className={`col-span-3 flex items-center justify-center border-r border-[var(--border-strong)] font-mono-digits font-bold ${
                        compactPrint ? 'py-0.5 text-base' : 'py-1 text-xl'
                      }`}
                    >
                      {post}
                    </div>
                    <div
                      className={`col-span-9 grid grid-cols-2 divide-x divide-[var(--border-hairline)] font-mono-digits font-bold tracking-wider ${
                        compactPrint ? 'text-sm' : 'text-lg'
                      }`}
                    >
                      <span className="py-1 text-center">{code.twoDigit || '••'}</span>
                      <span className="py-1 text-center">{code.threeDigit || '•••'}</span>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Descending 19 -> 1 sequence rows */}
            <div className="divide-y divide-[var(--border-hairline)]">
              {EV_SEQUENCE_SLOTS.map((slot) => {
                const val = regionsForm.S1?.tiers?.[slot.tierKey]?.[slot.slotIndex] ?? '';
                const slotKey = `tier:${slot.tierKey}:${slot.slotIndex}`;
                return (
                  <div
                    key={slot.sequenceNumber}
                    className={`grid grid-cols-12 items-center ${
                      compactPrint ? 'text-[11px]' : 'text-sm'
                    } ${!compactPrint && isRevealed(slotKey) ? 'live-slot-reveal' : ''}`}
                  >
                    <div className="col-span-3 flex items-center justify-between border-r border-[var(--border-strong)] px-1.5 py-[2px] text-[10px] text-[var(--text-muted)]">
                      <span>{slot.tierLabel}</span>
                      <span className="font-mono-digits font-semibold text-[var(--text-primary)]">
                        {slot.sequenceNumber}
                      </span>
                    </div>
                    <div
                      className={`col-span-9 px-2 text-center font-mono-digits font-semibold tracking-wider ${
                        compactPrint ? 'py-[1px] text-xs' : 'py-0.5 text-base'
                      }`}
                    >
                      {val || '•'.repeat(slot.digits)}
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>
    );
  };

  return (
    <section className="ledger-card rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[var(--border-hairline)] pb-3">
        <div className="min-w-0">
          <h3 className="apple-display km-label text-sm font-semibold text-[var(--text-primary)]">
            {bi('Extracted Result Slip', 'ក្រដាសលទ្ធផលដកស្រង់ពីផ្លូវការ', lang)}
          </h3>
          <p className="km-label mt-0.5 text-[11px] text-[var(--text-muted)]">
            {selectedSession === 'PM_1630'
              ? bi(
                  `Posts A–D, F, I, N · Main: ${mainStationLabel}`,
                  `ប៉ុស្តិ៍ A–D, F, I, N · មេ៖ ${mainStationLabel}`,
                  lang
                )
              : bi(
                  '6:30 PM (XSMB): Posts A, B, C, D only (No F/I/N)',
                  'ម៉ោង ៦:៣០ (XSMB)៖ ប៉ុស្តិ៍ A, B, C, D ប៉ុណ្ណោះ (គ្មាន F/I/N)',
                  lang
                )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={onPrintSlip3Up}
            title={bi('Print 4 slips on 1 A4 page', 'បោះពុម្ពក្រដាសលទ្ធផល ៤ សន្លឹកលើក្រដាស A4 មួយ', lang)}
            className="apple-btn-press inline-flex h-8 items-center gap-1.5 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 text-xs font-medium text-[var(--text-secondary)] hover:border-[var(--accent-primary)] hover:text-[var(--text-primary)]"
          >
            <Printer className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{bi('4-Up A4', 'ព្រីន ៤/A4', lang)}</span>
          </button>
          <button
            type="button"
            onClick={onTogglePostOverrides}
            aria-expanded={showPostOverrides}
            className={`apple-btn-press inline-flex h-8 items-center gap-1.5 rounded-[8px] border px-2.5 text-xs font-medium ${
              showPostOverrides || Object.keys(postOverrides).length > 0
                ? 'border-[var(--accent-primary)] bg-[var(--accent-tint)] text-[var(--accent-primary)]'
                : 'border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{bi('Edit / Override', 'កែលេខដោយដៃ', lang)}</span>
          </button>
        </div>
      </div>

      {/* Live One-by-One Reveal Progress Bar */}
      {liveProgress && liveProgress.phase !== 'idle' && (
        <div
          role="status"
          aria-live="polite"
          className="mt-3 rounded-[10px] border border-[var(--status-success-border)] bg-[var(--status-success-bg)] px-3 py-2 text-xs text-[var(--status-success-fg)]"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 font-semibold">
              <Radio
                className={`h-3.5 w-3.5 shrink-0 ${liveProgress.phase === 'complete' ? '' : 'animate-pulse'}`}
                aria-hidden="true"
              />
              <span className="km-label">
                {liveProgress.phase === 'complete'
                  ? bi('Live Draw Complete', 'ការចាប់ឆ្នោតចប់សព្វគ្រប់', lang)
                  : liveProgress.phase === 'waiting'
                    ? bi('Listening live · waiting for first ball…', 'កំពុងរង់ចាំការផ្សាយផ្ទាល់…', lang)
                    : bi(
                        `Live Draw · ${liveProgress.filled}/${liveProgress.total} numbers`,
                        `ផ្សាយផ្ទាល់ · ${liveProgress.filled}/${liveProgress.total} លេខ`,
                        lang
                      )}
              </span>
            </div>
            <div className="flex items-center gap-2 font-mono-digits text-[11px]">
              {liveProgress.latestLabel && (
                <span className="inline-flex items-center gap-1 font-semibold">
                  <Sparkles className="h-3 w-3" aria-hidden="true" />
                  {liveProgress.latestLabel}
                </span>
              )}
              {liveProgress.updatedAt && (
                <span>{formatTimeShort(liveProgress.updatedAt, lang)}</span>
              )}
            </div>
          </div>
          {liveProgress.total > 0 && (
            <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-black/10 dark:bg-white/10">
              <div
                className="h-full rounded-full bg-current transition-all duration-300"
                style={{ width: `${pctComplete}%` }}
              />
            </div>
          )}
        </div>
      )}

      {/* Compact Main Station Switcher for 4:30 PM (S1..S4) */}
      {selectedSession === 'PM_1630' && (
        <div
          role="group"
          aria-label={bi('Select Main Province Station (A–D)', 'ជ្រើសរើសខេត្តមេ (A–D)', lang)}
          className="mt-3 grid grid-cols-2 gap-1.5 sm:grid-cols-4"
        >
          {PM_STATION_REGIONS.map((rid, idx) => {
            const isMain = resolvedMainRegionId === rid;
            const col = regionsForm[rid];
            const hasData = Boolean(
              col &&
                Object.values(col.tiers).some((arr) =>
                  arr?.some((v) => v && v.replace(/\D/g, '').length > 0)
                )
            );
            const isScheduled = idx < weekdayStationCount;
            const stationName = getStationDisplayName(rid, idx);
            const postRole = isMain
              ? 'A–D'
              : (() => {
                  const others = PM_STATION_REGIONS.filter((r) => r !== resolvedMainRegionId);
                  const pos = others.indexOf(rid);
                  return pos === 0 ? 'F' : pos === 1 ? 'I' : 'N';
                })();
            return (
              <button
                key={rid}
                type="button"
                onClick={() => onSetActiveMainRegion(rid)}
                aria-pressed={isMain}
                className={`apple-btn-press flex flex-col items-start rounded-[8px] border px-2.5 py-1.5 text-left transition-colors ${
                  isMain
                    ? 'border-[var(--accent-primary)] bg-[var(--accent-tint)] text-[var(--accent-primary)]'
                    : hasData || isScheduled
                      ? 'border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-primary)] hover:border-[var(--border-strong)]'
                      : 'border-dashed border-[var(--border-hairline)] bg-transparent text-[var(--text-muted)] hover:border-[var(--border-strong)]'
                }`}
              >
                <div className="flex w-full items-center justify-between gap-1 text-[10px] font-mono-digits font-semibold">
                  <span>{rid}</span>
                  <span>{postRole}</span>
                </div>
                <span className="mt-0.5 w-full truncate text-[11px] font-medium">
                  {rid === 'S4' && !isScheduled && !hasData
                    ? bi('S4 (Sat)', 'S4 (សៅរ៍)', lang)
                    : stationName}
                </span>
              </button>
            );
          })}
        </div>
      )}

      <div className="mt-3">{renderExtractedSlipBody(false)}</div>

      <div id="printable-slip-4up" className="hidden" aria-hidden="true">
        {[0, 1, 2, 3].map((copyIdx) => (
          <div key={copyIdx} className="break-inside-avoid">
            {renderExtractedSlipBody(true)}
          </div>
        ))}
      </div>

      {/* Collapsible Manual Post Overrides + S4 Direct Entry */}
      {(showPostOverrides || Object.keys(postOverrides).length > 0) && (
        <div className="mt-3 space-y-2 border-t border-[var(--border-hairline)] pt-3">
          {selectedSession === 'PM_1630' && (
            <div className="rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="km-label text-[11px] font-semibold text-[var(--text-primary)]">
                  {bi('Station 4 (S4 · Post N)', 'ប៉ុស្តិ៍ទី ៤ (S4 · ប៉ុស្តិ៍ N)', lang)}
                </span>
                <span className="km-label text-[10px] text-[var(--text-muted)]">
                  {weekdayStationCount >= 4
                    ? bi('Official Saturday 4th draw', 'ខេត្តទី ៤ ផ្លូវការថ្ងៃសៅរ៍', lang)
                    : bi('Optional manual entry on 3-station days', 'បញ្ចូលបន្ថែមដោយដៃសម្រាប់ថ្ងៃមាន ៣ ខេត្ត', lang)}
                </span>
              </div>
              <div className="mt-2 grid grid-cols-12 gap-2">
                <input
                  type="text"
                  aria-label={bi('Station S4 name', 'ឈ្មោះខេត្ត S4', lang)}
                  value={s4Col?.name ?? (weekdayStationCount >= 4 ? getStationDisplayName('S4', 3) : '')}
                  onChange={(e) => onRegionNameChange('S4', e.target.value)}
                  placeholder={bi('Province name (e.g. Hậu Giang)', 'ឈ្មោះខេត្ត (ឧ. Hậu Giang)', lang)}
                  className="col-span-6 h-8 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-xs text-[var(--text-primary)] focus:border-[var(--focus-ring)] focus:outline-none"
                />
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={2}
                  aria-label={bi('Station S4 G.8 (2D)', 'លេខ S4 ទី៨ (2D)', lang)}
                  value={s4G8}
                  onChange={(e) => onRegionCellChange('S4', 'tier8', 0, 2, e.target.value)}
                  placeholder="G.8 (2D)"
                  className="col-span-3 font-mono-digits h-8 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-center text-xs font-semibold text-[var(--text-primary)] focus:border-[var(--focus-ring)] focus:outline-none"
                />
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={3}
                  aria-label={bi('Station S4 G.7 (3D)', 'លេខ S4 ទី៧ (3D)', lang)}
                  value={s4G7}
                  onChange={(e) => onRegionCellChange('S4', 'tier7', 0, 3, e.target.value)}
                  placeholder="G.7 (3D)"
                  className="col-span-3 font-mono-digits h-8 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-center text-xs font-semibold text-[var(--text-primary)] focus:border-[var(--focus-ring)] focus:outline-none"
                />
              </div>
            </div>
          )}

          {sessionPosts.map((post) => {
            const isOverridden = Boolean(postOverrides[post]);
            const isPostActive = activePostHighlight === post;
            const nums = effectivePosts[post];
            const isMultiPostA = selectedSession === 'EV_1830' && post === 'A';
            const display2D =
              postOverrides[post]?.twoDigit ??
              (isMultiPostA && nums.twoDigits?.length ? nums.twoDigits.join(' ') : nums.twoDigit);
            const display3D =
              postOverrides[post]?.threeDigit ??
              (isMultiPostA && nums.threeDigits?.length
                ? nums.threeDigits.join(' ')
                : nums.threeDigit);

            return (
              <div
                key={post}
                onMouseEnter={() => onHoverPost(post)}
                onMouseLeave={() => onHoverPost(null)}
                className={`flex flex-wrap items-center justify-between gap-2 rounded-[8px] border px-2.5 py-1.5 transition-colors ${
                  isPostActive
                    ? 'border-[var(--accent-primary)] bg-[var(--accent-tint)]'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-subtle)]'
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => onToggleSelectPost(post)}
                      aria-pressed={selectedPost === post}
                      className={`km-label inline-flex h-6 min-w-[1.5rem] px-1.5 items-center justify-center rounded-[5px] text-xs font-semibold ${
                        isPostActive
                          ? 'bg-[var(--accent-primary)] text-white dark:text-[#0F1115]'
                          : 'bg-[var(--accent-tint)] text-[var(--accent-primary)]'
                      }`}
                    >
                      {POST_LABELS[post].short}
                    </button>
                    <span className="text-[11px] text-[var(--text-muted)]">
                      {getPostDerivationHint(selectedSession, post)}
                    </span>
                    {isOverridden && (
                      <button
                        type="button"
                        onClick={() => onClearPostOverride(post)}
                        className="km-label rounded-[5px] border border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--status-warning-fg)]"
                      >
                        {bi('Reset ×', 'កំណត់ឡើងវិញ ×', lang)}
                      </button>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-1.5">
                  <label htmlFor={`res-${post}-2d`} className="text-[11px] font-medium text-[var(--text-muted)]">
                    2D
                  </label>
                  <input
                    id={`res-${post}-2d`}
                    type="text"
                    inputMode={isMultiPostA ? 'text' : 'numeric'}
                    maxLength={isMultiPostA ? 24 : 2}
                    value={display2D}
                    onChange={(e) => onPostOverrideChange(post, 'twoDigit', e.target.value)}
                    placeholder={isMultiPostA ? '41 42 43 44' : '00'}
                    className={`font-mono-digits h-8 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-center font-medium text-[var(--text-primary)] focus:border-[var(--focus-ring)] focus:outline-none ${
                      isMultiPostA ? 'w-24 text-xs px-1.5' : 'w-11 text-sm'
                    }`}
                  />
                  <label htmlFor={`res-${post}-3d`} className="text-[11px] font-medium text-[var(--text-muted)]">
                    3D
                  </label>
                  <input
                    id={`res-${post}-3d`}
                    type="text"
                    inputMode={isMultiPostA ? 'text' : 'numeric'}
                    maxLength={isMultiPostA ? 24 : 3}
                    value={display3D}
                    onChange={(e) => onPostOverrideChange(post, 'threeDigit', e.target.value)}
                    placeholder={isMultiPostA ? '101 202 303' : '000'}
                    className={`font-mono-digits h-8 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-center font-medium text-[var(--text-primary)] focus:border-[var(--focus-ring)] focus:outline-none ${
                      isMultiPostA ? 'w-24 text-xs px-1.5' : 'w-13 text-sm'
                    }`}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};
