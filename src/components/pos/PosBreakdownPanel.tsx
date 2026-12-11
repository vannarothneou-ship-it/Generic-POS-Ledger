import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  HelpCircle,
  MoveHorizontal,
  Printer,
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
  onSaveAndPrint?: () => void;
  onSaveAndClose?: () => void;
  onCancelEdit?: () => void;
  saveError?: string;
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
  onSaveAndPrint,
  onSaveAndClose,
  onCancelEdit,
  saveError,
}) => {
  const lang = settings.languageMode;
  const rate = settings.exchangeRateKHRPerUSD;

  // Progressive disclosure popover for touch/drag gesture hints
  const [gestureHelpOpen, setGestureHelpOpen] = useState(false);
  const gestureHelpRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!gestureHelpOpen) return;
    const onDocClick = (ev: MouseEvent) => {
      if (gestureHelpRef.current && !gestureHelpRef.current.contains(ev.target as Node)) {
        setGestureHelpOpen(false);
      }
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setGestureHelpOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [gestureHelpOpen]);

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
    setEditLineDraft(line.normalizedCode);
    setEditLineError(null);
  };

  const commitInlineEdit = (line: OrderLine) => {
    const trimmed = editLineDraft.trim();
    if (!trimmed || trimmed === line.normalizedCode) {
      setEditingLineId(null);
      setEditLineError(null);
      return;
    }
    // Preserve the line's existing unit rate & currency when editing only the number code
    const hasExplicitRate = /[-\s]\d/.test(trimmed);
    const rateSuffix = `${line.originalAmount}${line.currency === 'USD' ? '$' : ''}`;
    const nextShorthand = hasExplicitRate ? trimmed : `${trimmed}-${rateSuffix}`;
    const err = onEditLineShorthand(line.id, nextShorthand);
    if (err) {
      // On invalid number input, cleanly revert without spawning a bulky drawer
      setEditLineError(null);
    }
    setEditingLineId(null);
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

    if (finalOffset <= -68) {
      onDeleteLine(line.id);
    } else if (finalOffset >= 56) {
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
      try {
        if (!e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.setPointerCapture(e.pointerId);
        }
      } catch {
        // jsdom or unsupported pointer capture
      }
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
  const showGrossAndDiscount =
    totals.grossTotalKHR !== totals.netTotalKHR && (buyerDiscountPct > 0 || totals.discountAmountKHR > 0);

  return (
    <div className="ledger-card flex-1 rounded-2xl border border-slate-200 dark:border-[var(--border-hairline)] bg-white dark:bg-[var(--bg-surface)] shadow-xs flex flex-col">
      {/* Header & Progressive Disclosure */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-200 dark:border-[var(--border-hairline)] px-4 sm:px-5 py-3.5">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="apple-display km-label text-lg font-bold text-slate-900 dark:text-[var(--text-primary)]">
            {bi('Ticket Summary', 'សង្ខេបលម្អិតសំបុត្រ', lang)}
          </h2>
          {editingOrderId && (
            <span className="lottery-digits inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-xs font-bold text-amber-800 dark:border-amber-700/60 dark:bg-amber-950/50 dark:text-amber-300">
              {bi('Editing', 'កំពុងកែ', lang)} #{editingOrderId}
            </span>
          )}

          <div className="inline-flex items-center gap-1.5 lottery-digits text-xs tabular-nums">
            <span className="km-label rounded-md bg-slate-100 dark:bg-[var(--bg-subtle)] px-2 py-0.5 font-semibold text-slate-700 dark:text-slate-200">
              {activeLines.length} {bi('lines', 'ជួរ', lang)}
            </span>
            <span className="km-label rounded-md bg-slate-100 dark:bg-[var(--bg-subtle)] px-2 py-0.5 font-semibold text-slate-700 dark:text-slate-200">
              {totals.totalExpandedEntries} {bi('bets', 'ក្បាល', lang)}
            </span>
          </div>

          <div ref={gestureHelpRef} className="relative">
            <button
              type="button"
              onClick={() => setGestureHelpOpen((o) => !o)}
              aria-expanded={gestureHelpOpen}
              aria-label={bi('Row touch and drag gesture tips', 'គន្លឹះអូសប៉ុស្តិ៍ និងទឹកប្រាក់', lang)}
              title={bi('Drag posts · Drag bet ⇄ · Swipe ← delete', 'អូសលើប៉ុស្តិ៍ · អូសប្រាក់ ⇄ · អូសឆ្វេងលុប', lang)}
              className="apple-btn-press pos-compact-btn h-7 w-7 inline-flex items-center justify-center rounded-lg border border-slate-200 dark:border-[var(--border-hairline)] bg-slate-50 dark:bg-[var(--bg-subtle)] text-slate-500 dark:text-slate-300 hover:border-[#0265DC] hover:text-[#0265DC]"
            >
              <HelpCircle className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            {gestureHelpOpen && (
              <div className="absolute left-0 z-40 mt-1.5 w-64 rounded-xl border border-slate-200 dark:border-[var(--border-hairline)] bg-white dark:bg-[var(--bg-surface)] p-3 text-xs text-slate-700 dark:text-slate-200 shadow-lg">
                <div className="km-label font-semibold text-slate-900 dark:text-white">
                  {bi('Quick Touch & Drag Gestures', 'គន្លឹះប្រើប្រាស់រហ័ស', lang)}
                </div>
                <p className="km-label mt-1.5 leading-relaxed text-slate-600 dark:text-slate-300">
                  {bi(
                    'Drag across posts to toggle · Drag bet ⇄ to adjust · Tap row to edit · Swipe ← to delete.',
                    'អូសលើប៉ុស្តិ៍ដើម្បីបិទ/បើក · អូសប្រាក់ ⇄ ដើម្បីកែ · ចុចជួរដើម្បីកែ · អូសឆ្វេងដើម្បីលុប។',
                    lang
                  )}
                </p>
              </div>
            )}
          </div>
        </div>

        <div className="lottery-digits rounded-md bg-slate-100 dark:bg-[var(--bg-subtle)] px-2.5 py-1 text-xs font-medium text-slate-600 dark:text-slate-300 tabular-nums">
          1 USD = {rate.toLocaleString()} KHR
        </div>
      </div>

      {/* Left-to-Right Calculation Table: Number -> Posts -> Bet -> Subtotal */}
      {activeLines.length === 0 ? (
        <div className="km-label flex-1 px-5 py-14 text-center text-sm text-slate-500 dark:text-slate-400">
          {bi('Enter numbers on the left (e.g.', 'សូមវាយលេខនៅខាងឆ្វេង (ឧ.', lang)}{' '}
          <span className="lottery-digits font-semibold text-slate-800 dark:text-slate-100">213x100B</span>,{' '}
          <span className="lottery-digits font-semibold text-slate-800 dark:text-slate-100">888-500BCD</span>
          {lang === 'KM' ? ' ឬ ' : ', or '}
          <span className="lottery-digits font-semibold text-slate-800 dark:text-slate-100">542</span>
          {bi(') and tap + Add Batch.', ') រួចចុច + បន្ថែម ដើម្បីមើលតារាងសង្ខេប។', lang)}
        </div>
      ) : (
        <div
          className="flex-1 overflow-x-auto px-2.5 sm:px-3 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          role="region"
          aria-label={bi('Live ticket breakdown table', 'តារាងសង្ខេបលម្អិតសំបុត្រ', lang)}
          tabIndex={0}
        >
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="km-label border-b border-slate-200 dark:border-[var(--border-hairline)] text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                <th className="w-[138px] min-w-[138px] py-2.5 pr-2">{bi('Number', 'លេខ', lang)}</th>
                <th className="w-full py-2.5 px-1.5">{bi('Posts', 'ប៉ុស្តិ៍', lang)}</th>
                <th className="w-[136px] min-w-[136px] py-2.5 px-1.5 text-right">{bi('Bet', 'ទឹកប្រាក់', lang)}</th>
                <th className="w-[104px] min-w-[104px] py-2.5 pl-2 text-right">{bi('Subtotal', 'សរុប', lang)}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-[var(--border-hairline)]">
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
                      className={`min-h-[56px] cursor-pointer transition-colors ${
                        swipeDelta <= -48
                          ? 'bg-[var(--status-danger-bg)]'
                          : swipeDelta >= 48 || isInlineEditing
                            ? 'bg-[#0265DC]/8 dark:bg-[rgba(212,177,112,0.14)]'
                            : 'hover:bg-slate-50/90 dark:hover:bg-[var(--bg-subtle)]'
                      }`}
                    >
                      {/* Col 1: Fixed-Width Direct In-Place Number Edit (Zero Layout Shift on Edit) */}
                      <td className="w-[138px] min-w-[138px] py-2.5 pr-2 whitespace-nowrap align-middle">
                        <div className="flex items-center gap-1.5">
                          {isInlineEditing ? (
                            <input
                              type="text"
                              autoFocus
                              value={editLineDraft}
                              onFocus={(e) => e.currentTarget.select()}
                              onChange={(e) => {
                                setEditLineDraft(e.target.value);
                                setEditLineError(null);
                              }}
                              onBlur={() => commitInlineEdit(line)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  commitInlineEdit(line);
                                } else if (e.key === 'Escape') {
                                  e.preventDefault();
                                  setEditingLineId(null);
                                  setEditLineError(null);
                                }
                              }}
                              aria-label={bi(`Edit number for ${line.normalizedCode}`, `កែលេខសម្រាប់ ${line.normalizedCode}`, lang)}
                              className="lottery-digits h-9 w-[82px] shrink-0 rounded-lg border border-[#0265DC] bg-white dark:bg-[var(--bg-surface)] px-1.5 text-[17px] font-bold tracking-wide text-slate-900 dark:text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[#0265DC]/25"
                            />
                          ) : (
                            <button
                              type="button"
                              onClick={() => openInlineEdit(line)}
                              onFocus={() => openInlineEdit(line)}
                              aria-label={bi(`Edit number ${line.normalizedCode}`, `កែលេខ ${line.normalizedCode}`, lang)}
                              title={bi('Click or Tab to edit number directly', 'ចុច ឬ Tab ដើម្បីកែលេខដោយផ្ទាល់', lang)}
                              className="apple-btn-press pos-compact-btn lottery-digits h-9 min-w-[64px] text-left text-[17px] font-bold tracking-wide text-slate-900 dark:text-[var(--text-primary)] hover:text-[#0265DC] dark:hover:text-[#d4b170] hover:bg-blue-50/70 dark:hover:bg-[var(--bg-subtle)] rounded-lg px-1.5 -mx-1 tabular-nums"
                            >
                              {line.normalizedCode}
                            </button>
                          )}

                          {line.expandedNumbers.length > 1 && (
                            <button
                              type="button"
                              onClick={() => onToggleExpandedLine(line.id)}
                              aria-expanded={isExpandedOpen}
                              title={bi('Expand or collapse permutations', 'ពង្រីក ឬបង្រួមលេខត្រឡប់', lang)}
                              className="apple-btn-press pos-compact-btn inline-flex items-center gap-0.5 rounded-md bg-slate-100 dark:bg-[var(--bg-subtle)] px-1.5 py-0.5 lottery-digits text-xs font-semibold text-[#0265DC] dark:text-[#d4b170]"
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
                                  line.channelOrigin === 'PINNED' ? bi('Pinned posts', 'ប៉ុស្តិ៍ជាប់លំនាំដើម', lang) : '',
                                  line.rateOrigin === 'INHERITED' ? bi('Inherited previous bet', 'ប្រើទឹកប្រាក់មុន', lang) : '',
                                ]
                                  .filter(Boolean)
                                  .join(' · ')
                              }
                              className="km-label rounded bg-[#0265DC]/10 dark:bg-[rgba(212,177,112,0.14)] px-1 py-0.5 text-[10px] font-semibold text-[#0265DC] dark:text-[#d4b170]"
                            >
                              {bi('Pin', 'ជាប់', lang)}
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Col 2: Mathematically Flush Auto-Layout Post Grid (4-post, 8-post, and 11-post sessions) */}
                      <td className="w-full py-2.5 px-1.5 align-middle">
                        {(() => {
                          const postCount = sessionPosts.length;
                          const showLo = loSlot2D > 0 || loSlot3D > 0;
                          const gridClass =
                            postCount >= 10
                              ? 'grid-cols-7'
                              : postCount >= 7
                                ? 'grid-cols-5'
                                : showLo
                                  ? 'grid-cols-6'
                                  : 'grid-cols-4';
                          const loSpanClass =
                            postCount >= 10 ? 'col-span-3' : 'col-span-2';
                          return (
                            <div className={`grid w-full gap-1.5 touch-none select-none ${gridClass}`}>
                              {sessionPosts.map((p) => {
                                const isActive = !isLo && line.posts.includes(p);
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
                                    title={`${bi(POST_LABELS[p].en, POST_LABELS[p].km, lang)} (${bi('Drag across posts to toggle', 'អូសកាត់ប៉ុស្តិ៍ដើម្បីបិទ/បើក', lang)})`}
                                    className={`apple-btn-press pos-compact-btn km-label h-[36px] w-full inline-flex items-center justify-center rounded-lg text-[15px] font-bold transition-colors ${
                                      isActive
                                        ? 'bg-[#0265DC] text-white shadow-xs dark:bg-[rgba(212,177,112,0.2)] dark:text-[#d4b170] dark:border dark:border-[#d4b170]/50'
                                        : 'bg-slate-50 border border-slate-200 text-slate-700 hover:border-slate-300 hover:text-slate-900 dark:bg-[var(--bg-subtle)] dark:border-[var(--border-hairline)] dark:text-slate-300'
                                    }`}
                                  >
                                    {POST_LABELS[p].short}
                                  </button>
                                );
                              })}

                              {showLo && (
                                <button
                                  type="button"
                                  onClick={() => onToggleLineLoMode(line.id)}
                                  aria-pressed={isLo}
                                  title={bi(
                                    `Auto Lo (${loTierTag} ×${loSlots}) · 2D: ×${loSlot2D} / 3D: ×${loSlot3D}`,
                                    `ឡូស្វ័យប្រវត្តិ (${loTierTag} ×${loSlots}) · ២លេខ: ×${loSlot2D} / ៣លេខ: ×${loSlot3D}`,
                                    lang
                                  )}
                                  className={`apple-btn-press pos-compact-btn ${loSpanClass} h-[36px] w-full px-2 inline-flex items-center justify-center gap-1 rounded-lg text-[13px] font-bold whitespace-nowrap transition-colors ${
                                    isLo
                                      ? 'bg-[#0F766E] text-white shadow-xs dark:bg-[rgba(212,177,112,0.2)] dark:text-[#d4b170] dark:border dark:border-[#d4b170]/50'
                                      : 'bg-slate-50 border border-slate-200 text-slate-700 hover:border-slate-300 hover:text-slate-900 dark:bg-[var(--bg-subtle)] dark:border-[var(--border-hairline)] dark:text-slate-300'
                                  }`}
                                >
                                  <span>Lo</span>
                                  <span className="lottery-digits text-[11px]">
                                    {isLo ? `${loTierTag}×${loSlots}` : loTierTag}
                                  </span>
                                </button>
                              )}

                              {!isLo && line.posts.length === 0 && (
                                <span className="km-label col-span-full text-[11px] font-semibold text-[var(--status-danger-fg)]">
                                  {bi('Pick post', 'រើសប៉ុស្តិ៍', lang)}
                                </span>
                              )}
                            </div>
                          );
                        })()}
                      </td>

                      {/* Col 3: Unit Bet Amount (focused pill with left drag handle + right-aligned value + currency toggle) */}
                      <td className="py-2.5 px-1 whitespace-nowrap text-right align-middle">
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
                          className={`inline-flex h-9 items-center gap-1 overflow-hidden rounded-lg border bg-white dark:bg-[var(--bg-subtle)] px-1.5 touch-pan-y select-none cursor-ew-resize transition-colors focus-within:border-[#0265DC] focus-within:ring-2 focus-within:ring-blue-500/15 ${
                            isScrubbing
                              ? 'border-[#0265DC] bg-[#0265DC]/5 ring-2 ring-[#0265DC]/20'
                              : 'border-slate-200 dark:border-[var(--border-hairline)] hover:border-slate-300'
                          }`}
                        >
                          <MoveHorizontal
                            className={`h-3 w-3 shrink-0 ${
                              isScrubbing ? 'text-[#0265DC]' : 'text-slate-400'
                            }`}
                            aria-hidden="true"
                          />
                          <input
                            type="text"
                            inputMode="decimal"
                            aria-label={bi(`Unit bet for ${line.normalizedCode}`, `ទឹកប្រាក់សម្រាប់ ${line.normalizedCode}`, lang)}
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
                            className="lottery-digits h-7 w-14 sm:w-16 bg-transparent px-0.5 text-right text-[15px] font-bold tabular-nums text-slate-900 dark:text-[var(--text-primary)] focus:outline-none cursor-ew-resize focus:cursor-text"
                          />

                          <button
                            type="button"
                            onClick={() => onToggleLineCurrency(line.id)}
                            aria-label={bi(`Switch currency for ${line.normalizedCode}`, `ប្តូររូបិយប័ណ្ណសម្រាប់ ${line.normalizedCode}`, lang)}
                            title={bi('Switch currency KHR / USD', 'ប្តូររូបិយប័ណ្ណ រៀល / ដុល្លារ', lang)}
                            className={`apple-btn-press pos-compact-btn h-6 w-6 shrink-0 inline-flex items-center justify-center rounded-md border font-mono text-xs font-bold leading-none transition-colors ${
                              line.currency === 'USD'
                                ? 'border-emerald-600/30 bg-emerald-50 text-emerald-700 dark:border-emerald-400/40 dark:bg-emerald-500/20 dark:text-emerald-300'
                                : 'border-[#0265DC]/30 bg-[#0265DC]/10 text-[#0265DC] dark:border-[#d4b170]/45 dark:bg-[rgba(212,177,112,0.18)] dark:text-[#f6d58e]'
                            }`}
                          >
                            {line.currency === 'USD' ? '$' : '៛'}
                          </button>
                        </div>
                      </td>

                      {/* Col 4: Far Right-Aligned Row Subtotal (Combos × Unit Amount) */}
                      <td className="w-[104px] min-w-[104px] py-2.5 pl-2 whitespace-nowrap text-right align-middle">
                        <span className="lottery-digits text-[15px] sm:text-base font-bold tabular-nums text-slate-900 dark:text-[var(--text-primary)]">
                          {formatKHR(line.lineGrossKHR)}
                        </span>
                      </td>
                    </tr>

                    {isExpandedOpen && line.expandedNumbers.length > 1 && (
                      <tr className="bg-slate-50/80 dark:bg-[var(--surface-inset)]">
                        <td colSpan={4} className="px-3 py-2">
                          <div className="flex flex-wrap gap-1.5">
                            {line.expandedNumbers.map((num) => (
                              <span
                                key={num}
                                className="lottery-digits rounded-md border border-slate-200 dark:border-[var(--border-hairline)] bg-white dark:bg-[var(--bg-surface)] px-2 py-0.5 text-xs font-semibold text-slate-800 dark:text-[var(--text-primary)]"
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

      {/* Streamlined Summary Footer & Final CTA */}
      <div className="sticky bottom-0 z-10 mt-auto rounded-b-2xl border-t border-slate-200 dark:border-[var(--border-hairline)] bg-slate-50/80 dark:bg-[var(--bg-subtle)] p-4 sm:p-5 space-y-3">
        <div className="space-y-1.5">
          {showGrossAndDiscount && (
            <>
              <div className="flex justify-between text-xs text-slate-600 dark:text-slate-300">
                <span className="km-label">{bi('Gross Total', 'សរុបដើម', lang)}</span>
                <span className="lottery-digits font-semibold tabular-nums text-slate-800 dark:text-slate-100">
                  {formatKHR(totals.grossTotalKHR)} · {formatUSD(totals.grossTotalKHR, rate)}
                </span>
              </div>
              <div className="flex justify-between text-xs text-slate-600 dark:text-slate-300">
                <span className="km-label">
                  {bi('Discount', 'កាត់ទឹក', lang)} ({buyerDiscountPct}%)
                </span>
                <span className="lottery-digits font-semibold tabular-nums text-[#0D9488] dark:text-emerald-400">
                  -{formatKHR(totals.discountAmountKHR)}
                </span>
              </div>
            </>
          )}

          <div
            className={`flex flex-wrap items-center justify-between gap-2 ${
              showGrossAndDiscount ? 'border-t border-slate-200 dark:border-[var(--border-hairline)] pt-2.5' : ''
            }`}
          >
            <span className="km-label text-sm font-bold text-slate-800 dark:text-slate-100">
              {bi('Net Payable', 'សរុបត្រូវបង់', lang)}
            </span>

            <div className="flex flex-wrap items-center justify-end gap-2">
              <span className="apple-display lottery-digits text-2xl font-bold tracking-tight tabular-nums text-slate-900 dark:text-white leading-none">
                {settings.currencyDisplay === 'USD'
                  ? formatUSD(totals.netTotalKHR, rate)
                  : formatKHR(totals.netTotalKHR)}
              </span>
              {settings.currencyDisplay !== 'KHR' && (
                <span className="lottery-digits rounded-md bg-slate-200/75 dark:bg-slate-700/80 px-2 py-0.5 text-sm font-semibold tabular-nums text-slate-700 dark:text-slate-200">
                  ≈{' '}
                  {settings.currencyDisplay === 'USD'
                    ? formatKHR(totals.netTotalKHR)
                    : formatUSD(totals.netTotalKHR, rate)}
                </span>
              )}
            </div>
          </div>
        </div>

        {saveError && (
          <div
            role="alert"
            className="km-label flex items-start gap-2 rounded-xl border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-3 py-2 text-xs font-semibold text-[var(--status-danger-fg)]"
          >
            <XCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{saveError}</span>
          </div>
        )}

        {isLocked && (
          <div className="km-label flex items-center gap-2 rounded-xl border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-3 py-2 text-xs font-semibold text-[var(--status-danger-fg)]">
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

        {editingOrderId ? (
          <div className="flex flex-wrap items-center gap-2">
            {onCancelEdit && (
              <button
                type="button"
                onClick={onCancelEdit}
                className="apple-btn-press km-label h-12 rounded-xl border border-slate-300 dark:border-[var(--border-strong)] bg-white dark:bg-[var(--bg-surface)] px-4 text-sm font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100"
              >
                {bi('Cancel', 'បោះបង់', lang)}
              </button>
            )}
            {onSaveAndClose && (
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
                onClick={onSaveAndClose}
                className="km-label h-12 flex-1 rounded-xl bg-[#0D9488] hover:bg-[#0F766E] text-white font-semibold text-sm shadow-sm active:scale-[0.99] transition-all inline-flex items-center justify-center gap-2 px-4 disabled:cursor-not-allowed disabled:bg-slate-300 dark:disabled:bg-[#262B36] disabled:text-slate-600"
              >
                <Check className="h-4 w-4" aria-hidden="true" />
                <span>{bi('Save & Close', 'រក្សាទុក និងបិទ', lang)}</span>
              </button>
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
              className="km-label h-12 flex-1 rounded-xl bg-[#0265DC] hover:bg-[#0052B4] text-white font-semibold text-sm shadow-sm active:scale-[0.99] transition-all inline-flex items-center justify-center gap-2 px-4 disabled:cursor-not-allowed disabled:bg-slate-300 dark:disabled:bg-[#262B36] disabled:text-slate-600"
            >
              <Receipt className="h-4 w-4" aria-hidden="true" />
              <span>{bi('Save & Print', 'រក្សាទុក & វិក្កយបត្រ', lang)}</span>
            </button>
          </div>
        ) : (
          <div className="flex items-stretch gap-2">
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
              className="km-label h-12 flex-1 rounded-xl bg-[#0265DC] hover:bg-[#0052B4] text-white font-semibold text-sm sm:text-base shadow-sm active:scale-[0.99] transition-all inline-flex items-center justify-center gap-2 px-4 disabled:cursor-not-allowed disabled:bg-slate-300 dark:disabled:bg-[#262B36] disabled:text-slate-600 dark:disabled:text-[var(--text-muted)]"
            >
              <Receipt className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="truncate">
                {isSubmitting
                  ? bi('Ticket saved', 'បានរក្សាទុកសំបុត្រ', lang)
                  : bi('Save & Issue Invoice', 'រក្សាទុក និងចេញវិក្កយបត្រ', lang)}
              </span>
            </button>
            {onSaveAndPrint && (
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
                onClick={onSaveAndPrint}
                title={bi('Save & Print immediately', 'រក្សាទុក និងបោះពុម្ពភ្លាមៗ', lang)}
                className="apple-btn-press km-label h-12 shrink-0 rounded-xl border border-[#0265DC] bg-blue-50 hover:bg-blue-100 dark:bg-blue-950/40 dark:hover:bg-blue-950/70 text-[#0265DC] dark:text-blue-300 font-bold text-sm inline-flex items-center justify-center gap-1.5 px-4 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <Printer className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{bi('Print', 'ព្រីនភ្លាម', lang)}</span>
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
