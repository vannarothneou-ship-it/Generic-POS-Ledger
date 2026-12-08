import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  MoveHorizontal,
  Receipt,
  X,
  XCircle,
} from 'lucide-react';
import {
  AppSettings,
  BuyerProfile,
  OrderLine,
  POST_LABELS,
  PostId,
} from '../../types/pos';
import {
  bi,
  formatKHR,
  formatUSD,
} from '../../utils/formatters';

interface PosBreakdownPanelProps {
  settings: AppSettings;
  selectedBuyer?: BuyerProfile;
  sessionPosts: PostId[];
  activeLines: OrderLine[];
  expandedLineIds: Record<string, boolean>;
  onToggleExpandedLine: (lineId: string) => void;
  amountDrafts: Record<string, string>;
  onToggleLinePost: (lineId: string, post: PostId) => void;
  onSetLinePostActive: (lineId: string, post: PostId, active: boolean) => void;
  onToggleLineLoMode: (lineId: string) => void;
  onStepLineRate: (lineId: string, direction: -1 | 1) => void;
  onInlineAmountChange: (line: OrderLine, value: string) => void;
  onInlineAmountBlur: (lineId: string) => void;
  onToggleLineCurrency: (lineId: string) => void;
  onEditLineShorthand: (lineId: string, rawShorthand: string) => string | null;
  onDeleteLine: (lineId: string) => void;
  loSlot2D: number;
  loSlot3D: number;
  totals: {
    totalExpandedEntries: number;
    grossTotalKHR: number;
    discountAmountKHR: number;
    netTotalKHR: number;
  };
  isLocked: boolean;
  isSubmitting: boolean;
  editingOrderId: string | null;
  hasInvalidEmptyPostsLine: boolean;
  hasInvalidBatchInput: boolean;
  onSaveAndIssue: () => void;
}

export const PosBreakdownPanel: React.FC<PosBreakdownPanelProps> = ({
  settings,
  selectedBuyer,
  sessionPosts,
  activeLines,
  expandedLineIds,
  onToggleExpandedLine,
  amountDrafts,
  onToggleLinePost,
  onSetLinePostActive,
  onToggleLineLoMode,
  onStepLineRate,
  onInlineAmountChange,
  onInlineAmountBlur,
  onToggleLineCurrency,
  onEditLineShorthand,
  onDeleteLine,
  loSlot2D,
  loSlot3D,
  totals,
  isLocked,
  isSubmitting,
  editingOrderId,
  hasInvalidEmptyPostsLine,
  hasInvalidBatchInput,
  onSaveAndIssue,
}) => {
  const lang = settings.languageMode;
  const rate = settings.exchangeRateKHRPerUSD;

  // Drag-hold state for fast sweeping activation/deactivation across row post chips
  const dragPostRef = useRef<{
    lineId: string;
    targetActive: boolean;
    pointerId: number;
    lastPost: PostId | null;
  } | null>(null);
  const skipNextPostClickRef = useRef<boolean>(false);

  // Horizontal drag-scrub state for the Bet amount cell
  const betScrubRef = useRef<{
    lineId: string;
    pointerId: number;
    lastStepX: number;
    totalMovedX: number;
    inputEl: HTMLInputElement | null;
  } | null>(null);
  const [scrubbingLineId, setScrubbingLineId] = useState<string | null>(null);

  // Horizontal swipe-left (Delete) / swipe-right (Edit) state per row
  const swipeTrackRef = useRef<{
    lineId: string;
    pointerId: number;
    startX: number;
    startY: number;
    lockedAxis: 'x' | 'y' | null;
  } | null>(null);
  const suppressRowClickRef = useRef<boolean>(false);
  const [swipeOffsets, setSwipeOffsets] = useState<Record<string, number>>({});

  // Inline row shorthand edit state
  const [editingLineId, setEditingLineId] = useState<string | null>(null);
  const [editLineDraft, setEditLineDraft] = useState<string>('');
  const [editLineError, setEditLineError] = useState<string | null>(null);

  useEffect(() => {
    const clearDrag = () => {
      dragPostRef.current = null;
      betScrubRef.current = null;
      setScrubbingLineId(null);
    };
    window.addEventListener('pointerup', clearDrag);
    window.addEventListener('pointercancel', clearDrag);
    return () => {
      window.removeEventListener('pointerup', clearDrag);
      window.removeEventListener('pointercancel', clearDrag);
    };
  }, []);

  const openInlineEdit = (line: OrderLine) => {
    setEditingLineId(line.id);
    setEditLineDraft(line.rawInput || line.normalizedCode);
    setEditLineError(null);
  };

  const commitInlineEdit = (lineId: string) => {
    const err = onEditLineShorthand(lineId, editLineDraft);
    if (err) {
      setEditLineError(err);
      return;
    }
    setEditingLineId(null);
    setEditLineError(null);
  };

  const handleRowPointerDown = (e: React.PointerEvent<HTMLTableRowElement>, lineId: string) => {
    const target = e.target as HTMLElement | null;
    if (
      target?.closest('button, input, textarea, select, [data-post-chip="true"], [data-bet-scrub="true"]') ||
      (e.pointerType === 'mouse' && e.button !== 0)
    ) {
      return;
    }
    swipeTrackRef.current = {
      lineId,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      lockedAxis: null,
    };
  };

  const handleRowPointerMove = (e: React.PointerEvent<HTMLTableRowElement>, lineId: string) => {
    const track = swipeTrackRef.current;
    if (!track || track.lineId !== lineId || track.pointerId !== e.pointerId) return;
    const dx = e.clientX - track.startX;
    const dy = e.clientY - track.startY;
    if (!track.lockedAxis) {
      if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy) * 1.2) {
        track.lockedAxis = 'x';
      } else if (Math.abs(dy) > 10) {
        track.lockedAxis = 'y';
        return;
      } else {
        return;
      }
    }
    if (track.lockedAxis === 'x') {
      suppressRowClickRef.current = true;
      const clamped = Math.max(-84, Math.min(84, dx));
      setSwipeOffsets((prev) => ({ ...prev, [lineId]: clamped }));
    }
  };

  const handleRowPointerEnd = (line: OrderLine) => {
    const track = swipeTrackRef.current;
    if (!track || track.lineId !== line.id) return;
    const finalOffset = swipeOffsets[line.id] ?? 0;
    swipeTrackRef.current = null;
    setSwipeOffsets((prev) => {
      if (!(line.id in prev)) return prev;
      const next = { ...prev };
      delete next[line.id];
      return next;
    });

    if (finalOffset <= -48) {
      onDeleteLine(line.id);
    } else if (finalOffset >= 48) {
      openInlineEdit(line);
    }
    window.setTimeout(() => {
      suppressRowClickRef.current = false;
    }, 0);
  };

  const handleRowClick = (e: React.MouseEvent<HTMLTableRowElement>, line: OrderLine) => {
    if (suppressRowClickRef.current) return;
    const target = e.target as HTMLElement | null;
    if (
      target?.closest(
        'button, input, textarea, select, [data-post-chip="true"], [data-bet-scrub="true"]'
      )
    ) {
      return;
    }
    if (editingLineId === line.id) {
      setEditingLineId(null);
      setEditLineError(null);
    } else {
      openInlineEdit(line);
    }
  };

  const handleBetScrubPointerDown = (e: React.PointerEvent<HTMLDivElement>, lineId: string) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest('button') || (e.pointerType === 'mouse' && e.button !== 0)) {
      return;
    }
    const inputEl = e.currentTarget.querySelector('input');
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // jsdom or unsupported pointer capture
    }
    betScrubRef.current = {
      lineId,
      pointerId: e.pointerId,
      lastStepX: e.clientX,
      totalMovedX: 0,
      inputEl,
    };
  };

  const handleBetScrubPointerMove = (e: React.PointerEvent<HTMLDivElement>, lineId: string) => {
    const scrub = betScrubRef.current;
    if (!scrub || scrub.lineId !== lineId || scrub.pointerId !== e.pointerId) return;
    const STEP_PX = 14;
    const deltaFromStart = Math.abs(e.clientX - scrub.lastStepX);
    if (deltaFromStart >= 6 && scrubbingLineId !== lineId) {
      setScrubbingLineId(lineId);
      scrub.inputEl?.blur();
    }
    while (e.clientX - scrub.lastStepX >= STEP_PX) {
      onStepLineRate(lineId, 1);
      scrub.lastStepX += STEP_PX;
      scrub.totalMovedX += STEP_PX;
    }
    while (e.clientX - scrub.lastStepX <= -STEP_PX) {
      onStepLineRate(lineId, -1);
      scrub.lastStepX -= STEP_PX;
      scrub.totalMovedX += STEP_PX;
    }
  };

  const handleBetScrubPointerEnd = (e: React.PointerEvent<HTMLDivElement>, lineId: string) => {
    const scrub = betScrubRef.current;
    if (!scrub || scrub.lineId !== lineId) return;
    const moved = scrub.totalMovedX;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }
    betScrubRef.current = null;
    setScrubbingLineId((prev) => (prev === lineId ? null : prev));
    if (moved >= 14) {
      scrub.inputEl?.blur();
    }
  };

  const buyerDiscountPct = selectedBuyer?.discountPercent ?? 0;
  const showDiscountRow = buyerDiscountPct > 0 || totals.discountAmountKHR > 0;

  return (
    <div className="ledger-card flex-1 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] flex flex-col">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] px-4 py-3">
        <div>
          <h2 className="apple-display km-label text-[15px] font-semibold text-[var(--text-primary)]">
            {bi('Live Ticket Breakdown', 'សង្ខេបលម្អិតសំបុត្រ', lang)}
          </h2>
          <p className="km-label text-[11px] text-[var(--text-muted)] tabular-nums">
            {activeLines.length} {bi('lines', 'ជួរ', lang)} · {totals.totalExpandedEntries}{' '}
            {bi('bets', 'ក្បាល', lang)} ·{' '}
            <span className="hidden sm:inline">
              {bi('Drag posts · Drag bet ⇄ · Swipe ← Del', 'អូសលើប៉ុស្តិ៍ · អូសប្រាក់ ⇄ · អូសឆ្វេងលុប', lang)}
            </span>
          </p>
        </div>
        <div className="font-mono-digits text-xs text-[var(--text-muted)]">
          1 USD = {rate.toLocaleString()} KHR
        </div>
      </div>

      {activeLines.length === 0 ? (
        <div className="km-label flex-1 px-5 py-12 text-center text-sm text-[var(--text-muted)]">
          {bi('Enter numbers on the left (e.g.', 'សូមវាយលេខនៅខាងឆ្វេង (ឧ.', lang)}{' '}
          <span className="font-mono-digits font-medium text-[var(--text-primary)]">213x100B</span>,{' '}
          <span className="font-mono-digits font-medium text-[var(--text-primary)]">888-500BCD</span>
          {lang === 'KM' ? ' ឬ ' : ', or '}
          <span className="font-mono-digits font-medium text-[var(--text-primary)]">542</span>
          {bi(') to preview rows and totals.', ') ដើម្បីមើលតារាងសង្ខេប។', lang)}
        </div>
      ) : (
        <div className="flex-1 overflow-x-auto px-2.5 sm:px-3.5">
          <table className="w-full min-w-[480px] border-collapse text-left">
            <thead>
              <tr className="km-label border-b border-[var(--border-hairline)] text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                <th className="py-2 pr-1.5">{bi('Number', 'លេខ', lang)}</th>
                <th className="py-2 px-1.5 w-full">{bi('Posts', 'ប៉ុស្តិ៍', lang)}</th>
                <th className="py-2 px-1.5 text-right">{bi('Subtotal', 'សរុប', lang)}</th>
                <th className="py-2 pl-1.5 text-right">{bi('Bet', 'ទឹកប្រាក់', lang)}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-hairline)]">
              {activeLines.map((line) => {
                const isExpandedOpen = Boolean(expandedLineIds[line.id]);
                const isLo = line.allocationMode === 'LO';
                const loSlots = line.loSlotCount ?? (line.skuTier === 'TIER_3' ? loSlot3D : loSlot2D);
                const loTierTag = line.skuTier === 'TIER_3' ? '3D' : '2D';
                const swipeDelta = swipeOffsets[line.id] ?? 0;
                const isInlineEditing = editingLineId === line.id;
                const isScrubbing = scrubbingLineId === line.id;
                const displayAmountValue =
                  amountDrafts[line.id] ??
                  (line.currency === 'USD'
                    ? `${line.originalAmount}$`
                    : line.originalAmount.toLocaleString('en-US'));

                return (
                  <React.Fragment key={line.id}>
                    <tr
                      onPointerDown={(e) => handleRowPointerDown(e, line.id)}
                      onPointerMove={(e) => handleRowPointerMove(e, line.id)}
                      onPointerUp={() => handleRowPointerEnd(line)}
                      onPointerCancel={() => handleRowPointerEnd(line)}
                      onClick={(e) => handleRowClick(e, line)}
                      style={
                        swipeDelta !== 0
                          ? { transform: `translateX(${swipeDelta}px)` }
                          : undefined
                      }
                      title={bi('Click row to edit shorthand · Swipe ← to delete', 'ចុចលើជួរដើម្បីកែ · អូសឆ្វេងដើម្បីលុប', lang)}
                      className={`min-h-[58px] cursor-pointer transition-colors ${
                        swipeDelta <= -48
                          ? 'bg-[var(--status-danger-bg)]'
                          : swipeDelta >= 48 || isInlineEditing
                          ? 'bg-[#0066cc]/10 dark:bg-[rgba(201,168,106,0.14)]'
                          : 'hover:bg-[var(--bg-subtle)]'
                      }`}
                    >
                      <td className="py-2 pr-1.5 whitespace-nowrap align-middle">
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => (isInlineEditing ? setEditingLineId(null) : openInlineEdit(line))}
                            aria-label={`Edit line ${line.normalizedCode}`}
                            title={bi('Tap to edit row (or swipe right)', 'ចុចដើម្បីកែជួរ (ឬអូសទៅស្តាំ)', lang)}
                            className="apple-btn-press pos-compact-btn font-mono-digits text-lg sm:text-xl font-bold tracking-wide text-[var(--text-primary)] hover:text-[#0066cc] dark:hover:text-[#C9A86A] rounded-[4px] px-1 -mx-1"
                          >
                            {line.normalizedCode}
                          </button>
                          {line.expandedNumbers.length > 1 && (
                            <button
                              type="button"
                              onClick={() => onToggleExpandedLine(line.id)}
                              aria-expanded={isExpandedOpen}
                              title={bi('Expand or collapse permutations', 'ពង្រីក ឬបង្រួមលេខត្រឡប់', lang)}
                              className="apple-btn-press pos-compact-btn inline-flex items-center gap-0.5 rounded-[5px] bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono-digits text-xs font-semibold text-[#005bb5] dark:text-[#C9A86A]"
                            >
                              {isExpandedOpen ? (
                                <ChevronUp className="h-3 w-3" aria-hidden="true" />
                              ) : (
                                <ChevronDown className="h-3 w-3" aria-hidden="true" />
                              )}
                              <span>{line.expandedNumbers.length}</span>
                            </button>
                          )}
                          {(line.channelOrigin === 'PINNED' || line.rateOrigin === 'INHERITED') && (
                            <span
                              title={
                                [
                                  line.channelOrigin === 'PINNED' ? 'Pinned posts' : '',
                                  line.rateOrigin === 'INHERITED' ? 'Inherited previous bet' : '',
                                ]
                                  .filter(Boolean)
                                  .join(' · ')
                              }
                              className="rounded-[4px] bg-[#0066cc]/10 dark:bg-[rgba(201,168,106,0.12)] px-1.5 py-0.5 text-[10px] font-medium text-[#005bb5] dark:text-[#C9A86A]"
                            >
                              Pin
                            </span>
                          )}
                        </div>
                      </td>

                      <td className="py-2 px-1.5 whitespace-nowrap align-middle">
                        <div className="inline-flex items-center gap-1 touch-none select-none">
                          {sessionPosts.map((p) => {
                            const isActive = !isLo && line.posts.includes(p);
                            const isFirstFin = p === 'F';
                            return (
                              <button
                                key={p}
                                type="button"
                                data-post-chip="true"
                                data-line-id={line.id}
                                data-post-id={p}
                                onPointerDown={(e) => {
                                  if (e.pointerType === 'mouse' && e.button !== 0) return;
                                  const nextActive = !isActive;
                                  dragPostRef.current = {
                                    lineId: line.id,
                                    targetActive: nextActive,
                                    pointerId: e.pointerId,
                                    lastPost: p,
                                  };
                                  skipNextPostClickRef.current = true;
                                  onSetLinePostActive(line.id, p, nextActive);
                                }}
                                onPointerEnter={() => {
                                  const drag = dragPostRef.current;
                                  if (!drag || drag.lineId !== line.id || drag.lastPost === p) return;
                                  drag.lastPost = p;
                                  onSetLinePostActive(line.id, p, drag.targetActive);
                                }}
                                onPointerMove={(e) => {
                                  const drag = dragPostRef.current;
                                  if (!drag || drag.pointerId !== e.pointerId || e.pointerType === 'mouse') {
                                    return;
                                  }
                                  const el = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
                                  const chip = el?.closest('[data-post-chip="true"]') as HTMLElement | null;
                                  if (!chip) return;
                                  const targetLine = chip.getAttribute('data-line-id');
                                  const targetPost = chip.getAttribute('data-post-id') as PostId | null;
                                  if (
                                    targetLine === drag.lineId &&
                                    targetPost &&
                                    targetPost !== drag.lastPost
                                  ) {
                                    drag.lastPost = targetPost;
                                    onSetLinePostActive(drag.lineId, targetPost, drag.targetActive);
                                  }
                                }}
                                onClick={() => {
                                  if (skipNextPostClickRef.current) {
                                    skipNextPostClickRef.current = false;
                                    return;
                                  }
                                  onToggleLinePost(line.id, p);
                                }}
                                aria-pressed={isActive}
                                title={`${POST_LABELS[p].en} (${bi('Drag across posts to toggle', 'អូសកាត់ប៉ុស្តិ៍ដើម្បីបិទ/បើក', lang)})`}
                                className={`apple-btn-press pos-compact-btn km-label min-h-[42px] min-w-[34px] sm:min-w-[38px] px-2 inline-flex items-center justify-center rounded-[7px] text-base font-bold transition-colors ${
                                  isFirstFin ? 'ml-1.5' : ''
                                } ${
                                  isActive
                                    ? 'bg-[#0066cc] text-white dark:bg-[rgba(201,168,106,0.18)] dark:text-[#C9A86A] dark:border dark:border-[#C9A86A]/45'
                                    : 'bg-[var(--bg-subtle)] border border-[var(--border-hairline)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                                }`}
                              >
                                {POST_LABELS[p].short}
                              </button>
                            );
                          })}

                          <button
                            type="button"
                            onClick={() => onToggleLineLoMode(line.id)}
                            aria-pressed={isLo}
                            title={bi(
                              `Auto Lo (${loTierTag} ×${loSlots}) · 2D: ×${loSlot2D} / 3D: ×${loSlot3D}`,
                              `ឡូស្វ័យប្រវត្តិ (${loTierTag} ×${loSlots}) · ២លេខ: ×${loSlot2D} / ៣លេខ: ×${loSlot3D}`,
                              lang
                            )}
                            className={`apple-btn-press pos-compact-btn ml-1 min-h-[42px] px-2.5 inline-flex items-center justify-center gap-1 rounded-[7px] text-sm font-bold transition-colors ${
                              isLo
                                ? 'bg-[#0F766E] text-white dark:bg-[rgba(201,168,106,0.18)] dark:text-[#C9A86A] dark:border dark:border-[#C9A86A]/45'
                                : 'bg-[var(--bg-subtle)] border border-[var(--border-hairline)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                            }`}
                          >
                            <span>Lo</span>
                            <span className="font-mono-digits text-[10px] opacity-90">
                              {isLo ? `${loTierTag}×${loSlots}` : `${loTierTag}`}
                            </span>
                          </button>

                          {!isLo && line.posts.length === 0 && (
                            <span className="km-label ml-1 text-[11px] font-medium text-[var(--status-danger-fg)]">
                              {bi('Pick post', 'រើសប៉ុស្តិ៍', lang)}
                            </span>
                          )}
                        </div>
                      </td>

                      <td className="py-2 px-1.5 whitespace-nowrap text-right align-middle">
                        <span className="font-mono-digits text-base font-semibold text-[var(--text-primary)]">
                          {formatKHR(line.lineGrossKHR)}
                        </span>
                      </td>

                      <td className="py-2 pl-1.5 whitespace-nowrap text-right align-middle">
                        <div
                          data-bet-scrub="true"
                          onPointerDown={(e) => handleBetScrubPointerDown(e, line.id)}
                          onPointerMove={(e) => handleBetScrubPointerMove(e, line.id)}
                          onPointerUp={(e) => handleBetScrubPointerEnd(e, line.id)}
                          onPointerCancel={(e) => handleBetScrubPointerEnd(e, line.id)}
                          title={bi(
                            'Hold & drag left/right to decrease/increase · Tap to type',
                            'ចុចអូសឆ្វេង/ស្តាំ ដើម្បីបន្ថយ ឬបន្ថែមទឹកប្រាក់ · ចុចដើម្បីវាយលេខ',
                            lang
                          )}
                          className={`inline-flex h-[42px] items-center gap-1 rounded-[8px] px-1.5 border touch-pan-y select-none cursor-ew-resize transition-colors ${
                            isScrubbing
                              ? 'border-[var(--accent-primary)] bg-[var(--accent-tint)] ring-2 ring-[var(--accent-primary)]/30'
                              : 'border-[var(--border-hairline)] bg-[var(--bg-subtle)] hover:border-[var(--border-strong)]'
                          }`}
                        >
                          <MoveHorizontal
                            className={`h-3.5 w-3.5 shrink-0 ${
                              isScrubbing ? 'text-[var(--accent-primary)]' : 'text-[var(--text-muted)]'
                            }`}
                            aria-hidden="true"
                          />
                          <input
                            type="text"
                            aria-label={`Unit bet for ${line.normalizedCode}`}
                            value={displayAmountValue}
                            onChange={(e) => onInlineAmountChange(line, e.target.value)}
                            onBlur={() => onInlineAmountBlur(line.id)}
                            onKeyDown={(e) => {
                              if (e.key === 'ArrowUp') {
                                e.preventDefault();
                                onStepLineRate(line.id, 1);
                              } else if (e.key === 'ArrowDown') {
                                e.preventDefault();
                                onStepLineRate(line.id, -1);
                              }
                            }}
                            className="font-mono-digits h-8 w-14 bg-transparent px-0.5 text-center text-sm font-bold text-[var(--text-primary)] focus:outline-none cursor-ew-resize focus:cursor-text"
                          />

                          <button
                            type="button"
                            onClick={() => onToggleLineCurrency(line.id)}
                            aria-label={`Switch currency for ${line.normalizedCode}`}
                            title={bi('Switch currency KHR / USD', 'ប្តូររូបិយប័ណ្ណ រៀល / ដុល្លារ', lang)}
                            className={`apple-btn-press pos-compact-btn h-8 min-w-[28px] rounded-[6px] border px-1.5 font-mono text-sm font-bold transition-colors ${
                              line.currency === 'USD'
                                ? 'border-[#15803d] bg-[#15803d] text-white'
                                : 'border-[#0066cc]/45 bg-[#0066cc]/12 text-[#0052a3] dark:border-[#C9A86A]/55 dark:bg-[rgba(201,168,106,0.2)] dark:text-[#F6D58E]'
                            }`}
                          >
                            {line.currency === 'USD' ? '$' : '៛'}
                          </button>
                        </div>
                      </td>
                    </tr>

                    {isInlineEditing && (
                      <tr className="bg-[var(--surface-inset)]">
                        <td colSpan={4} className="px-3 py-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <input
                              type="text"
                              autoFocus
                              value={editLineDraft}
                              onChange={(e) => {
                                setEditLineDraft(e.target.value);
                                setEditLineError(null);
                              }}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  commitInlineEdit(line.id);
                                } else if (e.key === 'Escape') {
                                  e.preventDefault();
                                  setEditingLineId(null);
                                  setEditLineError(null);
                                }
                              }}
                              aria-label={`Edit shorthand for ${line.normalizedCode}`}
                              className="font-mono-digits h-9 flex-1 min-w-[180px] rounded-[5px] border border-[var(--focus-ring)] bg-[var(--bg-surface)] px-2.5 text-sm font-medium text-[var(--text-primary)] focus:outline-none"
                            />
                            <button
                              type="button"
                              onClick={() => commitInlineEdit(line.id)}
                              className="apple-btn-primary pos-compact-btn km-label h-9 inline-flex items-center gap-1 px-3 text-xs font-semibold"
                            >
                              <Check className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>{bi('Apply', 'អនុវត្ត', lang)}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingLineId(null);
                                setEditLineError(null);
                              }}
                              className="apple-btn-press pos-compact-btn km-label h-9 inline-flex items-center gap-1 rounded-[5px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-xs font-medium text-[var(--text-secondary)]"
                            >
                              <X className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>{bi('Cancel', 'បោះបង់', lang)}</span>
                            </button>
                          </div>
                          {editLineError && (
                            <p role="alert" className="km-label mt-1 text-xs font-medium text-[var(--status-danger-fg)]">
                              {editLineError}
                            </p>
                          )}
                        </td>
                      </tr>
                    )}

                    {isExpandedOpen && line.expandedNumbers.length > 1 && (
                      <tr className="bg-[var(--surface-inset)]">
                        <td colSpan={4} className="px-2 py-1.5">
                          <div className="flex flex-wrap gap-1">
                            {line.expandedNumbers.map((num) => (
                              <span
                                key={num}
                                className="font-mono-digits rounded-[5px] bg-[var(--bg-surface)] px-2 py-0.5 text-xs font-medium text-[var(--text-primary)] border border-[var(--border-hairline)]"
                              >
                                {num}
                              </span>
                            ))}
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Financial Totals & Primary CTA Footer */}
      <div className="sticky bottom-0 z-10 mt-auto border-t border-[var(--border-hairline)] bg-[var(--bg-subtle)] rounded-b-[6px] p-4 space-y-2.5">
        <div className="space-y-1">
          <div className="flex justify-between text-[13px] text-[var(--text-secondary)]">
            <span className="km-label">{bi('Gross Total', 'សរុបដើម', lang)}</span>
            <span className="font-mono-digits font-medium text-[var(--text-primary)]">
              {formatKHR(totals.grossTotalKHR)} · {formatUSD(totals.grossTotalKHR, rate)}
            </span>
          </div>
          {showDiscountRow && (
            <div className="flex justify-between text-[13px] text-[var(--text-secondary)]">
              <span className="km-label">
                {bi('Discount', 'កាត់ទឹក', lang)} ({buyerDiscountPct}%)
              </span>
              <span className="font-mono-digits font-medium text-[var(--status-success-fg)]">
                -{formatKHR(totals.discountAmountKHR)}
              </span>
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-hairline)] pt-2">
            <span className="km-label text-sm font-semibold text-[var(--text-primary)]">
              {bi('Net Payable', 'សរុបត្រូវបង់', lang)}
            </span>
            <div className="text-right">
              <div className="apple-display font-mono-digits text-2xl font-semibold text-[var(--text-primary)] leading-tight">
                {settings.currencyDisplay === 'USD'
                  ? formatUSD(totals.netTotalKHR, rate)
                  : formatKHR(totals.netTotalKHR)}
              </div>
              {settings.currencyDisplay !== 'KHR' && (
                <div className="mt-0.5 font-mono-digits text-xs text-[var(--text-muted)]">
                  (
                  {settings.currencyDisplay === 'USD'
                    ? formatKHR(totals.netTotalKHR)
                    : formatUSD(totals.netTotalKHR, rate)}
                  )
                </div>
              )}
            </div>
          </div>
        </div>

        {isLocked && (
          <div className="km-label flex items-center gap-2 rounded-[6px] border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-3 py-2 text-xs font-semibold text-[var(--status-danger-fg)]">
            <XCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              {bi(
                'Session is LOCKED past cutoff. Enable Override in the session bar to save or edit tickets.',
                'វគ្គនេះត្រូវបានបិទហួសម៉ោងហើយ។ សូមបើក "បើកពិសេស" នៅរបារខាងលើដើម្បីកែ ឬរក្សាទុក។',
                lang
              )}
            </span>
          </div>
        )}

        <button
          type="button"
          disabled={
            isLocked ||
            isSubmitting ||
            activeLines.length === 0 ||
            hasInvalidEmptyPostsLine ||
            hasInvalidBatchInput ||
            !selectedBuyer
          }
          onClick={onSaveAndIssue}
          aria-keyshortcuts="Control+Enter Meta+Enter"
          className="apple-btn-primary km-label pos-primary-action w-full inline-flex items-center justify-center gap-2 px-5 text-sm font-semibold disabled:cursor-not-allowed disabled:bg-[#cbd5e1] dark:disabled:bg-[#262B36] disabled:text-[var(--text-muted)]"
        >
          <Receipt className="h-4 w-4" aria-hidden="true" />
          <span>
            {isSubmitting
              ? bi('Ticket saved', 'បានរក្សាទុកសំបុត្រ', lang)
              : editingOrderId
              ? bi('Save Revision & Issue Invoice', 'រក្សាទុកការកែ និងចេញវិក្កយបត្រ', lang)
              : bi('Save & Issue Invoice', 'រក្សាទុក និងចេញវិក្កយបត្រ', lang)}
          </span>
        </button>
      </div>
    </div>
  );
};
