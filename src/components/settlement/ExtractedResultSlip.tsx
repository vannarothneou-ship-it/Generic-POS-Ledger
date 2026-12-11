import React from 'react';
import { Camera, Printer, Radio, SlidersHorizontal, Sparkles } from 'lucide-react';
import { copyPngBlobForTelegram } from '../../utils/resultScreenshot';
import { emitAppToast } from '../ToastHost';
import {
  BatchTierKey,
  ChannelMatrixMap,
  ChannelReferenceCodes,
  isDaytimeVnSession,
  isEveningTemplateSession,
  isSession12Lo,
  LanguageMode,
  PM_STATION_REGIONS,
  POST_LABELS,
  PostId,
  RegionCycleColumn,
  RegionId,
  SessionId,
  SESSION_CONFIGS,
  sessionHasKOnlyPost,
  sessionHasPozPosts,
} from '../../types/pos';
import { bi, formatDdMmYyyy, formatTimeShort } from '../../utils/formatters';
import { EV_SEQUENCE_SLOTS, getPostDerivationHint } from '../../utils/settlementEngine';
import {
  isTouchMobileOrTablet,
  renderSingleSlipPngBlob,
  shareOrDownloadA4Pdf,
} from '../../utils/a4PdfGenerator';
import { PrintPortal } from '../PrintPortal';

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
  const isDaytimeVn = isDaytimeVnSession(selectedSession);
  const is12Lo = isSession12Lo(selectedSession);
  const hasPoz = sessionHasPozPosts(selectedSession);
  const hasKOnly = sessionHasKOnlyPost(selectedSession);
  const [showKpoz, setShowKpoz] = React.useState<boolean>(() => hasPoz);
  React.useEffect(() => {
    setShowKpoz(hasPoz);
  }, [selectedSession, hasPoz]);
  const slipBottomPosts: PostId[] = isDaytimeVn
    ? hasPoz
      ? ['B', 'C', 'D', 'F', 'I', 'N', 'K', 'P', 'O', 'Z']
      : hasKOnly
        ? ['B', 'C', 'D', 'F', 'I', 'N', 'K']
        : showKpoz
          ? ['B', 'C', 'D', 'F', 'I', 'N', 'K', 'P', 'O', 'Z']
          : ['B', 'C', 'D', 'F', 'I', 'N']
    : ['B', 'C', 'D'];
  const sessionTimeCompact = SESSION_CONFIGS[selectedSession].windowTimeLabel.replace(/\s+/g, '');

  const isRevealed = (key: string) => Boolean(recentlyRevealedKeys?.has(key));

  const pctComplete =
    liveProgress && liveProgress.total > 0
      ? Math.min(100, Math.round((liveProgress.filled / liveProgress.total) * 100))
      : 0;

  const s4Col = regionsForm.S4;
  const s4G8 = s4Col?.tiers?.tier8?.[0] ?? '';
  const s4G7 = s4Col?.tiers?.tier7?.[0] ?? '';

  const mainTiers = regionsForm[resolvedMainRegionId]?.tiers;
  const allPmNumberedRows = [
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
  const pmNumberedRows = is12Lo ? allPmNumberedRows.slice(0, 12) : allPmNumberedRows;

  const pmGroupedRows = is12Lo
    ? ([
        {
          label: '200N',
          items: [
            { key: 'tier:tier6:0', val: mainTiers?.tier6?.[0] ?? '' },
            { key: 'tier:tier6:1', val: mainTiers?.tier6?.[1] ?? '' },
          ],
          placeholder: '••••',
        },
        {
          label: '500N',
          items: [
            { key: 'tier:tier6:2', val: mainTiers?.tier6?.[2] ?? '' },
            { key: 'tier:tier5:0', val: mainTiers?.tier5?.[0] ?? '' },
          ],
          placeholder: '••••',
        },
        {
          label: '1,5Tr',
          items: Array.from({ length: 7 }, (_, i) => ({
            key: `tier:tier4:${i}`,
            val: mainTiers?.tier4?.[i] ?? '',
          })),
          placeholder: '•••••',
        },
        {
          label: '5Tr',
          items: [{ key: 'tier:tier3:0', val: mainTiers?.tier3?.[0] ?? '' }],
          placeholder: '•••••',
        },
      ] as const)
    : ([
        {
          label: '200N',
          items: [
            { key: 'tier:tier6:0', val: mainTiers?.tier6?.[0] ?? '' },
            { key: 'tier:tier6:1', val: mainTiers?.tier6?.[1] ?? '' },
          ],
          placeholder: '••••',
        },
        {
          label: '500N',
          items: [
            { key: 'tier:tier6:2', val: mainTiers?.tier6?.[2] ?? '' },
            { key: 'tier:tier5:0', val: mainTiers?.tier5?.[0] ?? '' },
          ],
          placeholder: '••••',
        },
        {
          label: '1,5Tr',
          items: Array.from({ length: 7 }, (_, i) => ({
            key: `tier:tier4:${i}`,
            val: mainTiers?.tier4?.[i] ?? '',
          })),
          placeholder: '•••••',
        },
        {
          label: '5Tr',
          items: [
            { key: 'tier:tier3:0', val: mainTiers?.tier3?.[0] ?? '' },
            { key: 'tier:tier3:1', val: mainTiers?.tier3?.[1] ?? '' },
          ],
          placeholder: '•••••',
        },
        {
          label: '8Tr',
          items: [{ key: 'tier:tier2:0', val: mainTiers?.tier2?.[0] ?? '' }],
          placeholder: '•••••',
        },
        {
          label: '12Tr',
          items: [{ key: 'tier:tier1:0', val: mainTiers?.tier1?.[0] ?? '' }],
          placeholder: '•••••',
        },
      ] as const);

  const getSlipPostSourceLabel = (post: PostId): string | null => {
    if (selectedSession !== 'PM_1630') return null;
    const isFin = post === 'F' || post === 'I' || post === 'N';
    if (!isFin) return null;
    const finOrder = post === 'F' ? 1 : post === 'I' ? 2 : 3;
    const otherRegions = PM_STATION_REGIONS.filter((r) => r !== resolvedMainRegionId);
    const sourceRid = otherRegions[finOrder - 1];
    const code = effectivePosts[post];
    const isNFromS2Db =
      post === 'N' &&
      !s4G8 &&
      !s4G7 &&
      (Boolean(code.twoDigit?.trim()) || Boolean(code.threeDigit?.trim()));
    if (isNFromS2Db) {
      return `${getStationDisplayName(otherRegions[0], PM_STATION_REGIONS.indexOf(otherRegions[0]))} · ĐB`;
    }
    return sourceRid
      ? getStationDisplayName(sourceRid, PM_STATION_REGIONS.indexOf(sourceRid))
      : null;
  };

  /**
   * Full-height A4 Landscape 4-Up Print Slip matching the exact clean on-screen slip style,
   * with larger bold centered numerals and explicit CSS Grid row tracks so all 4 slips fit
   * 100% on 1 single A4 Landscape page with zero clipping.
   */
  const renderPrintSlipColumn = () => {
    const loCount = pmGroupedRows.reduce((sum, g) => sum + g.items.length, 0);
    const totalBodyRows = isDaytimeVn ? 2 + loCount + slipBottomPosts.length : 4 + 3 + 19;
    // Exact A4 landscape printable height (~766px at 96dpi inside 204mm box): 150% enlarged bold Arial numerals fitting 100% on 1 page
    const headerHeightPx = totalBodyRows >= 26 ? 26 : totalBodyRows >= 23 ? 28 : 32;
    const rowHeightPx = Math.floor(((764 - headerHeightPx) / totalBodyRows) * 10) / 10;
    const headerFontPx = totalBodyRows >= 26 ? 20 : totalBodyRows >= 23 ? 22 : 24;
    const postAValPx = Math.min(44, Math.max(29, Math.round(rowHeightPx * 1.12)));
    const postALabelPx = Math.min(52, Math.max(36, Math.round(rowHeightPx * 1.48)));
    const prizeFontSize = `${Math.min(42, Math.max(28, Math.round(rowHeightPx * 1.08)))}px`;
    const postFontSize = `${postAValPx}px`;
    const postLabelFontSize = `${Math.min(40, Math.max(26, Math.round(rowHeightPx * 1.02)))}px`;
    const tierLabelFontSize = `${Math.min(18, Math.max(13, Math.round(rowHeightPx * 0.5)))}px`;
    const evValPx = Math.min(36, Math.max(29, Math.round(rowHeightPx * 1.08)));
    const dateParts = selectedDate.split('-');
    const shortDateLabel =
      dateParts.length === 3
        ? `${dateParts[2]}-${dateParts[1]}-${dateParts[0].slice(-2)}`
        : formatDdMmYyyy(selectedDate);

    return isDaytimeVn ? (
      <div className="slip-4up-col bg-white text-[#0f172a]">
        <table className="slip-4up-table">
          <colgroup>
            <col style={{ width: '17%' }} />
            <col style={{ width: '83%' }} />
          </colgroup>
          <tbody>
            {/* Header Row: 11-12-26 2:30PM — exact dynamic height so all 21-27 body rows fit 100% on 1 A4 page */}
            <tr style={{ backgroundColor: '#f8fafc', height: `${headerHeightPx}px` }}>
              <td colSpan={2} style={{ padding: '0 2px', height: `${headerHeightPx}px` }}>
                <div className="flex items-center justify-center gap-2 whitespace-nowrap">
                  <span
                    className="lottery-digits leading-none tracking-wide text-[#0f172a]"
                    style={{ fontSize: `${headerFontPx}px`, fontWeight: 800 }}
                  >
                    {shortDateLabel}
                  </span>
                  <span
                    className="lottery-digits leading-none tracking-wide text-[#0f172a]"
                    style={{ fontSize: `${headerFontPx}px`, fontWeight: 800 }}
                  >
                    {sessionTimeCompact}
                  </span>
                </div>
              </td>
            </tr>

            {/* Post A (2D & 3D with crisp middle divider and centered A label) */}
            <tr style={{ height: `${rowHeightPx}px` }}>
              <td
                rowSpan={2}
                className="lottery-digits text-[#0f172a]"
                style={{ fontSize: `${postALabelPx}px`, fontWeight: 800, lineHeight: 0.92 }}
              >
                A
              </td>
              <td
                className="lottery-digits text-[#0f172a]"
                style={{ fontSize: `${postAValPx}px`, fontWeight: 800, lineHeight: 0.92, height: `${rowHeightPx}px` }}
              >
                {effectivePosts.A.twoDigit || '••'}
              </td>
            </tr>
            <tr style={{ height: `${rowHeightPx}px` }}>
              <td
                className="lottery-digits text-[#0f172a]"
                style={{ fontSize: `${postAValPx}px`, fontWeight: 800, lineHeight: 0.92, height: `${rowHeightPx}px` }}
              >
                {effectivePosts.A.threeDigit || '•••'}
              </td>
            </tr>

            {/* Grouped Prize Rows: 200N, 500N, 1,5Tr, 5Tr, 8Tr, 12Tr — exact row height so bottom posts K/P/O/Z never clip */}
            {pmGroupedRows.map((row) =>
              row.items.map((item, itemIdx) => (
                <tr key={item.key} style={{ height: `${rowHeightPx}px` }}>
                  {itemIdx === 0 && (
                    <td
                      rowSpan={row.items.length}
                      className="lottery-digits text-[#334155]"
                      style={{ fontSize: tierLabelFontSize, fontWeight: 800, lineHeight: 0.95 }}
                    >
                      {row.label}
                    </td>
                  )}
                  <td
                    className="lottery-digits tracking-[0.02em] text-[#0f172a]"
                    style={{ fontSize: prizeFontSize, fontWeight: 800, lineHeight: 0.92, height: `${rowHeightPx}px` }}
                  >
                    {item.val || row.placeholder}
                  </td>
                </tr>
              ))
            )}

            {/* Bottom Derived Slip Rows: B, C, D, F, I, N (+ K, P, O, Z) */}
            {slipBottomPosts.map((post) => {
              const code = effectivePosts[post];
              const isFin = post === 'F' || post === 'I' || post === 'N';
              return (
                <tr
                  key={post}
                  style={{
                    height: `${rowHeightPx}px`,
                    ...(isFin ? { backgroundColor: '#f8fafc' } : {}),
                  }}
                >
                  <td style={{ height: `${rowHeightPx}px` }}>
                    <span
                      className="lottery-digits text-[#0f172a]"
                      style={{ fontSize: postLabelFontSize, fontWeight: 800, lineHeight: 0.92 }}
                    >
                      {POST_LABELS[post].short}
                    </span>
                  </td>
                  <td
                    className="lottery-digits whitespace-nowrap text-[#0f172a]"
                    style={{ fontSize: postFontSize, fontWeight: 800, lineHeight: 0.92, letterSpacing: '0em', height: `${rowHeightPx}px` }}
                  >
                    {code.twoDigit || '••'} - {code.threeDigit || '•••'}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    ) : (
      <div className="slip-4up-col bg-white text-[#0f172a]">
        <table className="slip-4up-table">
          <colgroup>
            <col style={{ width: '21%' }} />
            <col style={{ width: '37%' }} />
            <col style={{ width: '42%' }} />
          </colgroup>
          <tbody>
            {/* Header Row: 11-12-26 6:30PM — exact dynamic height */}
            <tr style={{ backgroundColor: '#f8fafc', height: `${headerHeightPx}px` }}>
              <td colSpan={3} style={{ padding: '0 2px', height: `${headerHeightPx}px` }}>
                <div className="flex items-center justify-center gap-2 whitespace-nowrap">
                  <span
                    className="lottery-digits leading-none tracking-wide text-[#0f172a]"
                    style={{ fontSize: `${headerFontPx}px`, fontWeight: 800 }}
                  >
                    {shortDateLabel}
                  </span>
                  <span
                    className="lottery-digits leading-none tracking-wide text-[#0f172a]"
                    style={{ fontSize: `${headerFontPx}px`, fontWeight: 800 }}
                  >
                    {sessionTimeCompact}
                  </span>
                </div>
              </td>
            </tr>

            {/* Post A (4x 2D G.7 | 3x 3D G.6) */}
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
                <tr key={`ev-a-${rowIdx}`} style={{ height: `${rowHeightPx}px` }}>
                  {rowIdx === 0 && (
                    <td
                      rowSpan={4}
                      className="lottery-digits text-[#0f172a]"
                      style={{ fontSize: '46px', fontWeight: 800, lineHeight: 0.92 }}
                    >
                      A
                    </td>
                  )}
                  <td
                    className="lottery-digits text-[#0f172a]"
                    style={{ fontSize: `${evValPx}px`, fontWeight: 800, lineHeight: 0.92, height: `${rowHeightPx}px` }}
                  >
                    {val2 || '••'}
                  </td>
                  <td
                    className="lottery-digits text-[#0f172a]"
                    style={{ fontSize: `${evValPx}px`, fontWeight: 800, lineHeight: 0.92, height: `${rowHeightPx}px` }}
                  >
                    {rowIdx < 3 ? val3 || '•••' : ''}
                  </td>
                </tr>
              );
            })}

            {/* B, C, D */}
            {slipBottomPosts.map((post) => {
              const code = effectivePosts[post];
              return (
                <tr key={post} style={{ height: `${rowHeightPx}px` }}>
                  <td
                    className="lottery-digits text-[#0f172a]"
                    style={{ fontSize: `${evValPx}px`, fontWeight: 800, lineHeight: 0.92, height: `${rowHeightPx}px` }}
                  >
                    {post}
                  </td>
                  <td
                    className="lottery-digits text-[#0f172a]"
                    style={{ fontSize: `${evValPx}px`, fontWeight: 800, lineHeight: 0.92, height: `${rowHeightPx}px` }}
                  >
                    {code.twoDigit || '••'}
                  </td>
                  <td
                    className="lottery-digits text-[#0f172a]"
                    style={{ fontSize: `${evValPx}px`, fontWeight: 800, lineHeight: 0.92, height: `${rowHeightPx}px` }}
                  >
                    {code.threeDigit || '•••'}
                  </td>
                </tr>
              );
            })}

            {/* 19 -> 1 Sequence Prizes */}
            {EV_SEQUENCE_SLOTS.map((slot) => {
              const val = regionsForm.S1?.tiers?.[slot.tierKey]?.[slot.slotIndex] ?? '';
              return (
                <tr key={slot.sequenceNumber} style={{ height: `${rowHeightPx}px` }}>
                  <td style={{ padding: '0 3px', height: `${rowHeightPx}px` }}>
                    <div className="flex items-center justify-between text-[13px] leading-none text-[#334155]">
                      <span style={{ fontWeight: 700 }}>{slot.tierLabel}</span>
                      <span className="lottery-digits text-[#0f172a]" style={{ fontWeight: 800 }}>
                        {slot.sequenceNumber}
                      </span>
                    </div>
                  </td>
                  <td
                    colSpan={2}
                    className="lottery-digits tracking-[0.02em] text-[#0f172a]"
                    style={{ fontSize: `${evValPx}px`, fontWeight: 800, lineHeight: 0.92, height: `${rowHeightPx}px` }}
                  >
                    {val || '•'.repeat(slot.digits)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  };

  /** Interactive On-Screen Result Slip (previous clean app-themed style) */
  const renderExtractedSlipBody = () => {
    const headerPad = 'px-3 py-2';
    const rowPad = 'py-1 text-base';
    const postBadgeSize = 'text-xl py-1.5';
    const postAValSize = 'text-2xl py-1.5';

    return (
      <div className="overflow-hidden rounded-[10px] border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-primary)]">
        {isDaytimeVn ? (
          <>
            <div
              className={`flex items-center justify-between border-b border-[var(--border-strong)] bg-[var(--bg-subtle)] ${headerPad}`}
            >
              <span className="font-mono-digits font-bold tracking-wider">{sessionTimeCompact}</span>
              <span className="font-mono-digits text-[11px] font-medium text-[var(--text-muted)]">
                {mainStationLabel} · {formatDdMmYyyy(selectedDate)}
              </span>
            </div>

            {/* Post A */}
            <div
              onMouseEnter={() => onHoverPost('A')}
              onMouseLeave={() => onHoverPost(null)}
              onClick={() => onToggleSelectPost('A')}
              className={`grid grid-cols-12 border-b border-[var(--border-strong)] cursor-pointer transition-colors ${
                activePostHighlight === 'A' ? 'bg-[var(--accent-tint)]' : ''
              }`}
            >
              <div className="col-span-4 flex items-center justify-center border-r border-[var(--border-strong)] py-2 font-mono-digits text-2xl font-bold">
                A
              </div>
              <div className="col-span-8 divide-y divide-[var(--border-hairline)] text-center lottery-digits">
                <div
                  className={`font-bold tracking-wider ${postAValSize} ${
                    isRevealed('post:A:2d') ? 'live-slot-reveal' : ''
                  }`}
                >
                  {effectivePosts.A.twoDigit || '••'}
                </div>
                <div
                  className={`font-bold tracking-wider ${postAValSize} ${
                    isRevealed('post:A:3d') ? 'live-slot-reveal' : ''
                  }`}
                >
                  {effectivePosts.A.threeDigit || '•••'}
                </div>
              </div>
            </div>

            {/* Prize Rows: 200N, 500N, 1,5Tr, 5Tr (+ 8Tr, 12Tr for 15-Lo sessions; 12-Lo for 1:15 PM) */}
            {pmGroupedRows.map((row) => (
              <div
                key={row.label}
                className="grid grid-cols-12 border-b border-[var(--border-strong)]"
              >
                <div className="col-span-4 flex items-center justify-center border-r border-[var(--border-strong)] px-2 py-0.5 font-mono-digits text-[11px] font-semibold text-[var(--text-secondary)]">
                  {row.label}
                </div>
                <div className="col-span-8 divide-y divide-[var(--border-hairline)]">
                  {row.items.map((item) => (
                    <div
                      key={item.key}
                      className={`px-2 text-center lottery-digits font-bold tracking-wider ${rowPad} ${
                        isRevealed(item.key) ? 'live-slot-reveal' : ''
                      }`}
                    >
                      {item.val || row.placeholder}
                    </div>
                  ))}
                </div>
              </div>
            ))}

            {/* Bottom Derived Slip Rows: B, C, D, F, I, N */}
            <div className="divide-y divide-[var(--border-strong)]">
              {slipBottomPosts.map((post) => {
                const code = effectivePosts[post];
                const isActive = activePostHighlight === post;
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
                  isRevealed(`post:${post}:2d`) || isRevealed(`post:${post}:3d`);

                return (
                  <div
                    key={post}
                    onMouseEnter={() => onHoverPost(post)}
                    onMouseLeave={() => onHoverPost(null)}
                    onClick={() => onToggleSelectPost(post)}
                    className={`grid grid-cols-12 cursor-pointer transition-colors ${
                      isActive
                        ? 'bg-[var(--accent-tint)]'
                        : isFin
                          ? 'bg-[var(--bg-subtle)]/65'
                          : ''
                    } ${rowRevealed ? 'live-slot-reveal' : ''}`}
                  >
                    <div
                      className={`col-span-4 flex flex-col items-center justify-center border-r border-[var(--border-strong)] font-mono-digits font-bold ${postBadgeSize}`}
                    >
                      <span className="leading-none">{POST_LABELS[post].short}</span>
                      {sourceStationLabel && (
                        <span className="mt-0.5 max-w-full truncate px-1 text-[10px] font-normal text-[var(--text-muted)]">
                          {sourceStationLabel}
                        </span>
                      )}
                    </div>
                    <div
                      className={`col-span-8 flex items-center justify-center lottery-digits font-bold tracking-wider ${postBadgeSize}`}
                    >
                      {code.twoDigit || '••'} - {code.threeDigit || '•••'}
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        ) : (
          /* 6:30 PM On-Screen Slip Layout (Full 19 -> 1 results, zero scroll) */
          <>
            <div
              className={`flex items-center justify-between border-b border-[var(--border-strong)] bg-[var(--bg-subtle)] ${headerPad}`}
            >
              <span className="font-mono-digits font-bold tracking-wider">6:30PM</span>
              <span className="font-mono-digits text-[11px] text-[var(--text-muted)]">
                XSMB · {formatDdMmYyyy(selectedDate)}
              </span>
            </div>

            {/* Top Block A: 4x 2D (G.7) on left, 3x 3D (G.6) on right */}
            <div
              onMouseEnter={() => onHoverPost('A')}
              onMouseLeave={() => onHoverPost(null)}
              onClick={() => onToggleSelectPost('A')}
              className={`grid grid-cols-12 border-b border-[var(--border-strong)] cursor-pointer ${
                activePostHighlight === 'A' ? 'bg-[var(--accent-tint)]' : ''
              }`}
            >
              <div className="col-span-3 flex items-center justify-center border-r border-[var(--border-strong)] font-mono-digits text-2xl font-bold">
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
                      className="grid grid-cols-2 divide-x divide-[var(--border-hairline)] lottery-digits text-lg font-bold"
                    >
                      <div
                        className={`py-0.5 text-center ${
                          isRevealed(`tier:tier7:${rowIdx}`) ? 'live-slot-reveal' : ''
                        }`}
                      >
                        {val2 || '••'}
                      </div>
                      <div
                        className={`py-0.5 text-center ${
                          rowIdx < 3 && isRevealed(`tier:tier6:${rowIdx}`)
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
                const isActive = activePostHighlight === post;
                const rowRevealed =
                  isRevealed(`post:${post}:2d`) || isRevealed(`post:${post}:3d`);
                return (
                  <div
                    key={post}
                    onMouseEnter={() => onHoverPost(post)}
                    onMouseLeave={() => onHoverPost(null)}
                    onClick={() => onToggleSelectPost(post)}
                    className={`grid grid-cols-12 cursor-pointer transition-colors ${
                      isActive ? 'bg-[var(--accent-tint)]' : ''
                    } ${rowRevealed ? 'live-slot-reveal' : ''}`}
                  >
                    <div className="col-span-3 flex items-center justify-center border-r border-[var(--border-strong)] py-1 font-mono-digits text-xl font-bold">
                      {post}
                    </div>
                    <div className="col-span-9 grid grid-cols-2 divide-x divide-[var(--border-hairline)] lottery-digits text-lg font-bold tracking-wider">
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
                    className={`grid grid-cols-12 items-center text-sm ${
                      isRevealed(slotKey) ? 'live-slot-reveal' : ''
                    }`}
                  >
                    <div className="col-span-3 flex items-center justify-between border-r border-[var(--border-strong)] px-1.5 py-[2px] text-[10px] text-[var(--text-muted)]">
                      <span>{slot.tierLabel}</span>
                      <span className="font-mono-digits font-semibold text-[var(--text-primary)]">
                        {slot.sequenceNumber}
                      </span>
                    </div>
                    <div className="col-span-9 px-2 py-0.5 text-center lottery-digits text-base font-bold tracking-wider">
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
            {isDaytimeVn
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
          {isDaytimeVn && (
            <button
              type="button"
              onClick={() => setShowKpoz((v) => !v)}
              aria-pressed={showKpoz}
              title={bi('Show/Hide K, P, O, Z extra posts', 'បង្ហាញ/លាក់ប៉ុស្តិ៍ K, P, O, Z', lang)}
              className={`apple-btn-press inline-flex h-8 items-center gap-1 rounded-[8px] border px-2.5 text-xs font-semibold ${
                showKpoz
                  ? 'border-indigo-300 bg-indigo-50 text-indigo-700 dark:border-indigo-700 dark:bg-indigo-950/40 dark:text-indigo-300'
                  : 'border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <span>KPOZ</span>
            </button>
          )}
          <button
            type="button"
            onClick={async () => {
              try {
                const blob = await renderSingleSlipPngBlob({
                  selectedDate,
                  selectedSession,
                  effectivePosts,
                  regionsForm,
                  resolvedMainRegionId,
                  slipBottomPosts,
                });
                const outcome = await copyPngBlobForTelegram(
                  blob,
                  `result-slip-${selectedDate}-${selectedSession}.png`
                );
                emitAppToast(
                  outcome === 'copied'
                    ? bi('Result slip copied! Paste into Telegram.', 'បានចម្លងរូបភាពក្រដាសលទ្ធផល (4/A4)! អាច Paste ចូល Telegram បានភ្លាម។', lang)
                    : outcome === 'shared'
                      ? bi('Shared result slip image.', 'បានចែករំលែករូបភាពក្រដាសលទ្ធផល។', lang)
                      : bi('Downloaded result slip PNG.', 'បានទាញយករូបភាព PNG ក្រដាសលទ្ធផល។', lang),
                  'success'
                );
              } catch {
                emitAppToast(bi('Screenshot failed.', 'មិនអាចថតរូបភាពបានទេ។', lang), 'error');
              }
            }}
            title={bi('Copy result slip image for Telegram', 'ថត និងចម្លងរូបភាពក្រដាសលទ្ធផលសម្រាប់ផ្ញើចូល Telegram', lang)}
            className="apple-btn-press inline-flex h-8 items-center gap-1.5 rounded-[8px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 text-xs font-medium text-[var(--text-secondary)] hover:border-[var(--accent-primary)] hover:text-[var(--text-primary)]"
          >
            <Camera className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{bi('Copy Image', 'ចម្លងរូប', lang)}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              if (isTouchMobileOrTablet()) {
                void shareOrDownloadA4Pdf({
                  selectedDate,
                  selectedSession,
                  effectivePosts,
                  regionsForm,
                  resolvedMainRegionId,
                  slipBottomPosts,
                });
              } else {
                onPrintSlip3Up();
              }
            }}
            title={bi('Print 4 slips on 1 A4 Landscape page', 'បោះពុម្ពក្រដាសលទ្ធផល ៤ សន្លឹកលើក្រដាស A4 ផ្ដេក', lang)}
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

      {/* Compact Main Station Switcher for Daytime VN (S1..S4) */}
      {isDaytimeVn && (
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

      <div className="mt-3">{renderExtractedSlipBody()}</div>

      <PrintPortal active target="slip-4up" preset="a4">
        <div id="printable-slip-4up">
          {[0, 1, 2, 3].map((copyIdx) => (
            <React.Fragment key={copyIdx}>{renderPrintSlipColumn()}</React.Fragment>
          ))}
        </div>
      </PrintPortal>

      {/* Collapsible Manual Post Overrides + S4 Direct Entry */}
      {(showPostOverrides || Object.keys(postOverrides).length > 0) && (
        <div className="mt-3 space-y-2 border-t border-[var(--border-hairline)] pt-3">
          {isDaytimeVn && (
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
            const isMultiPostA = isEveningTemplateSession(selectedSession) && post === 'A';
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
