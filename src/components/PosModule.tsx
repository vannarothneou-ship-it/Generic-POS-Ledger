import React, { lazy, Suspense, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { BuyerEditorModal } from './BuyerEditorModal';
import { PosBreakdownPanel } from './pos/PosBreakdownPanel';
import { PosEntryPanel } from './pos/PosEntryPanel';
import { PosOrdersLedger } from './pos/PosOrdersLedger';
import { RevisionHistoryModal } from './pos/RevisionHistoryModal';

const SlipOcrModal = lazy(() =>
  import('./pos/SlipOcrModal').then((m) => ({ default: m.SlipOcrModal }))
);
import { usePosCheckoutDraft } from '../hooks/usePosCheckoutDraft';
import { CheckoutSubmissionGate } from '../services/checkoutSubmissionGate';
import type { PosDraftPrefill } from '../services/ledgerDataApi';
import {
  ABCD_POSTS,
  AllocationMode,
  AppSettings,
  BatchOrder,
  BuyerProfile,
  getSessionPosts,
  isPostAllowedInSession,
  OrderCurrency,
  OrderLine,
  PaymentMode,
  PostId,
  SessionId,
  WindowReferenceRecord,
} from '../types/pos';
import { bi, formatKHR } from '../utils/formatters';
import { playConfirmChime, playErrorBuzz } from '../utils/soundFeedback';
import { detectDraftAnomalies } from '../utils/entryAnomalyGuard';
import {
  computeBatchBreakdownTotals,
  filterBuyers,
  getBuyerSessionStats,
} from '../utils/ledgerSelectors';
import {
  formatLinesToShorthand,
  parseInlineAmount,
  parseShorthandBatch,
  QuickRateOption,
  recalcLineSubtotal,
} from '../utils/parser';
import {
  replaceLineFromShorthand,
  setLinePostActive,
  stepLineRate,
  toggleLineCurrency,
  toggleLineLoMode,
  toggleLinePost,
} from '../utils/posLineEdits';
import { getLoDrawSlotCount } from '../utils/settlementEngine';

interface PosSnapshot {
  rawText: string;
  selectedPosts: PostId[];
  targetMode: AllocationMode;
  stagedLines: OrderLine[];
  manualLinesOverride: OrderLine[] | null;
}

interface PosModuleProps {
  selectedDate: string;
  selectedSession: SessionId;
  isLocked: boolean;
  buyers: BuyerProfile[];
  sessionOrders: BatchOrder[];
  settings: AppSettings;
  prefillDraft: PosDraftPrefill | null;
  onClearPrefill: () => void;
  onSaveOrder: (params: {
    editingOrderId: string | null;
    buyer: BuyerProfile;
    paymentMode: PaymentMode;
    lines: OrderLine[];
    editReason?: string;
    rolloverFromOrderId?: string;
  }) => BatchOrder;
  onVoidOrder: (orderId: string, reason: string) => void;
  onRestoreVoidedOrder?: (orderId: string) => void;
  onUnmarkInvoiceClaimed?: (orderId: string) => void;
  onQuickMarkPaid?: (order: BatchOrder) => string | null | void;
  onViewInvoice: (order: BatchOrder) => void;
  onSaveAndPrint?: (order: BatchOrder) => void;
  onSaveBuyer: (buyer: BuyerProfile) => void;
  rapidCounterMode?: boolean;
  windowResult?: WindowReferenceRecord;
}

const DEFAULT_SAMPLE_INPUT = `213x100B
11-500A
888-500BCD
988x200CD
542`;

const MAX_UNDO_STACK = 30;

function linesShallowEqual(a: OrderLine[], b: OrderLine[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const la = a[i];
    const lb = b[i];
    if (
      la.id !== lb.id ||
      la.rawInput !== lb.rawInput ||
      la.normalizedCode !== lb.normalizedCode ||
      la.allocationMode !== lb.allocationMode ||
      la.currency !== lb.currency ||
      la.originalAmount !== lb.originalAmount ||
      la.lineGrossKHR !== lb.lineGrossKHR ||
      la.posts.length !== lb.posts.length ||
      la.posts.some((p, idx) => p !== lb.posts[idx])
    ) {
      return false;
    }
  }
  return true;
}

function snapshotsEqual(a: PosSnapshot, b: PosSnapshot): boolean {
  if (
    a.rawText !== b.rawText ||
    a.targetMode !== b.targetMode ||
    a.selectedPosts.join(',') !== b.selectedPosts.join(',') ||
    !linesShallowEqual(a.stagedLines, b.stagedLines)
  ) {
    return false;
  }
  if (a.manualLinesOverride === b.manualLinesOverride) return true;
  if (!a.manualLinesOverride || !b.manualLinesOverride) return false;
  return linesShallowEqual(a.manualLinesOverride, b.manualLinesOverride);
}

export const PosModule: React.FC<PosModuleProps> = ({
  selectedDate,
  selectedSession,
  isLocked,
  buyers,
  sessionOrders,
  settings,
  prefillDraft,
  onClearPrefill,
  onSaveOrder,
  onVoidOrder,
  onRestoreVoidedOrder,
  onUnmarkInvoiceClaimed,
  onQuickMarkPaid,
  onViewInvoice,
  onSaveAndPrint,
  onSaveBuyer,
  rapidCounterMode: rapidCounterModeProp,
  windowResult,
}) => {
  const lang = settings.languageMode;
  const rate = settings.exchangeRateKHRPerUSD;
  const sessionPosts = useMemo(() => getSessionPosts(selectedSession), [selectedSession]);
  const loRuleInput = useMemo(
    () => settings.loRuleBySession ?? settings.loRuleConfig,
    [settings.loRuleBySession, settings.loRuleConfig]
  );
  const loSlot2D = useMemo(
    () => getLoDrawSlotCount(selectedSession, 'TIER_2', loRuleInput),
    [selectedSession, loRuleInput]
  );
  const loSlot3D = useMemo(
    () => getLoDrawSlotCount(selectedSession, 'TIER_3', loRuleInput),
    [selectedSession, loRuleInput]
  );

  const [selectedBuyerId, setSelectedBuyerId] = useState<string>(buyers[0]?.id ?? '');
  const [selectedPosts, setSelectedPosts] = useState<PostId[]>([...ABCD_POSTS]);
  const [targetMode, setTargetMode] = useState<AllocationMode>('CHANNEL');
  const [inputCurrency, setInputCurrency] = useState<OrderCurrency>('KHR');
  const [quickDefaultRate, setQuickDefaultRate] = useState<QuickRateOption>({
    currency: 'KHR',
    originalAmount: 500,
  });
  const [rawText, setRawText] = useState<string>(DEFAULT_SAMPLE_INPUT);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [paymentMode, setPaymentMode] = useState<PaymentMode>(
    buyers[0]?.defaultPaymentMode ?? 'CASH'
  );
  const [editingOrderId, setEditingOrderId] = useState<string | null>(null);
  const [editReason, setEditReason] = useState<string>('');
  const [rolloverSourceId, setRolloverSourceId] = useState<string | undefined>(undefined);
  const [stagedLines, setStagedLines] = useState<OrderLine[]>([]);
  const batchSeqRef = useRef<number>(1);
  const [manualLinesOverride, setManualLinesOverride] = useState<OrderLine[] | null>(null);
  const [expandedLineIds, setExpandedLineIds] = useState<Record<string, boolean>>({});
  const [amountDrafts, setAmountDrafts] = useState<Record<string, string>>({});
  const [mobilePane, setMobilePane] = useState<'ENTRY' | 'BREAKDOWN'>('ENTRY');
  const [draftNotice, setDraftNotice] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [ocrModalOpen, setOcrModalOpen] = useState(false);
  const [ocrInitialBlob, setOcrInitialBlob] = useState<Blob | null>(null);
  const [rapidCounterModeLocal] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('pos_rapid_counter_mode_v1') === '1';
    } catch {
      return false;
    }
  });
  const rapidCounterMode = rapidCounterModeProp ?? rapidCounterModeLocal;
  const [lastSavedToastOrder, setLastSavedToastOrder] = useState<BatchOrder | null>(null);
  const savedToastTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (savedToastTimerRef.current !== null) {
        window.clearTimeout(savedToastTimerRef.current);
      }
    };
  }, []);

  // Undo history stack for non-destructive batch edits/clear/toggles
  const [undoStack, setUndoStack] = useState<PosSnapshot[]>([]);
  const lastTypingSnapshotAtRef = useRef<number>(0);

  const submissionGateRef = useRef(new CheckoutSubmissionGate());
  const unlockSubmission = useCallback(() => {
    submissionGateRef.current.release();
    setIsSubmitting(false);
  }, []);

  const focusEntryTextarea = useCallback(() => {
    window.requestAnimationFrame(() => {
      textareaRef.current?.focus();
    });
  }, []);

  const handleRestoreDraftState = useCallback(
    (state: {
      selectedBuyerId: string;
      selectedPosts: PostId[];
      targetMode: AllocationMode;
      inputCurrency: OrderCurrency;
      rawText: string;
      stagedLines: OrderLine[];
      paymentMode: PaymentMode;
      rolloverSourceId: string | undefined;
    }) => {
      setSelectedBuyerId(state.selectedBuyerId);
      setSelectedPosts(state.selectedPosts);
      setTargetMode(state.targetMode);
      setInputCurrency(state.inputCurrency);
      setRawText(state.rawText);
      setStagedLines(state.stagedLines);
      setPaymentMode(state.paymentMode);
      setRolloverSourceId(state.rolloverSourceId);
      setUndoStack([]);
    },
    []
  );

  const { recordSubmittedRecoveryMarker } = usePosCheckoutDraft({
    selectedDate,
    selectedSession,
    buyers,
    sessionOrders,
    lang,
    defaultSampleInput: DEFAULT_SAMPLE_INPUT,
    editingOrderId,
    selectedBuyerId,
    selectedPosts,
    targetMode,
    inputCurrency,
    rawText,
    stagedLines,
    paymentMode,
    rolloverSourceId,
    onRestoreState: handleRestoreDraftState,
    setDraftNotice,
  });

  const pushUndoSnapshot = useCallback(
    (override?: PosSnapshot) => {
      const snap: PosSnapshot = override ?? {
        rawText,
        selectedPosts: [...selectedPosts],
        targetMode,
        stagedLines: stagedLines.map((line) => ({ ...line, posts: [...line.posts] })),
        manualLinesOverride: manualLinesOverride
          ? manualLinesOverride.map((line) => ({ ...line, posts: [...line.posts] }))
          : null,
      };
      setUndoStack((prev) => {
        if (prev.length > 0 && snapshotsEqual(prev[prev.length - 1], snap)) {
          return prev;
        }
        const next = [...prev, snap];
        return next.length > MAX_UNDO_STACK ? next.slice(next.length - MAX_UNDO_STACK) : next;
      });
    },
    [rawText, selectedPosts, targetMode, stagedLines, manualLinesOverride]
  );

  const handleUndo = useCallback(() => {
    setUndoStack((prev) => {
      if (prev.length === 0) return prev;
      const latest = prev[prev.length - 1];
      unlockSubmission();
      setRawText(latest.rawText);
      setSelectedPosts(
        latest.selectedPosts.filter((p) => isPostAllowedInSession(p, selectedSession))
      );
      setTargetMode(latest.targetMode);
      setStagedLines(latest.stagedLines);
      setManualLinesOverride(latest.manualLinesOverride);
      setAmountDrafts({});
      focusEntryTextarea();
      return prev.slice(0, -1);
    });
  }, [unlockSubmission, selectedSession, focusEntryTextarea]);

  // Keep selectedPosts strictly scoped to the active session (strip 'ហូ', F, I, N in EV_1830)
  useEffect(() => {
    setSelectedPosts((prev) => {
      const filtered = prev.filter((p) => isPostAllowedInSession(p, selectedSession));
      if (filtered.length === prev.length && filtered.length > 0) return prev;
      return filtered.length > 0 ? filtered : [...ABCD_POSTS];
    });
  }, [selectedSession]);

  // Searchable Customer / Partner Combobox state
  const [buyerComboOpen, setBuyerComboOpen] = useState<boolean>(false);
  const [buyerQuery, setBuyerQuery] = useState<string>('');
  const buyerComboRef = useRef<HTMLDivElement | null>(null);

  // Order ledger filters & void state
  const [orderFilter, setOrderFilter] = useState<'ALL' | 'ACTIVE' | 'CREDIT' | 'VOIDED'>('ALL');
  const [orderSearch, setOrderSearch] = useState<string>('');
  const [voidPromptId, setVoidPromptId] = useState<string | null>(null);
  const [voidReasonInput, setVoidReasonInput] = useState<string>('');
  const [historyModalOrder, setHistoryModalOrder] = useState<BatchOrder | null>(null);
  const [buyerModalOpen, setBuyerModalOpen] = useState<boolean>(false);
  const [editingBuyerProfile, setEditingBuyerProfile] = useState<BuyerProfile | null>(null);

  const selectedBuyer = useMemo(
    () => buyers.find((b) => b.id === selectedBuyerId) ?? buyers[0],
    [buyers, selectedBuyerId]
  );

  const deferredBuyerQuery = useDeferredValue(buyerQuery);
  const filteredBuyers = useMemo(
    () => filterBuyers(buyers, deferredBuyerQuery),
    [buyers, deferredBuyerQuery]
  );

  useEffect(() => {
    if (!buyerComboOpen) return;
    const handleOutside = (ev: MouseEvent) => {
      if (buyerComboRef.current && !buyerComboRef.current.contains(ev.target as Node)) {
        setBuyerComboOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [buyerComboOpen]);

  // Apply external prefill (e.g. Roll Over Balance from 4:30 PM to 6:30 PM)
  useEffect(() => {
    if (!prefillDraft) return;
    if (prefillDraft.buyerId) setSelectedBuyerId(prefillDraft.buyerId);
    if (prefillDraft.posts) {
      setTargetMode('CHANNEL');
      const allowedPrefill = prefillDraft.posts.filter((p) =>
        isPostAllowedInSession(p, selectedSession)
      );
      setSelectedPosts(allowedPrefill.length > 0 ? allowedPrefill : [...ABCD_POSTS]);
    }
    if (prefillDraft.rawText) setRawText(prefillDraft.rawText);
    if (prefillDraft.paymentMode) setPaymentMode(prefillDraft.paymentMode);
    setRolloverSourceId(prefillDraft.rolloverFromOrderId);
    setEditingOrderId(null);
    setStagedLines([]);
    setManualLinesOverride(null);
    setAmountDrafts({});
    setUndoStack([]);
    unlockSubmission();
    onClearPrefill();
    focusEntryTextarea();
  }, [prefillDraft, onClearPrefill, selectedSession, focusEntryTextarea, unlockSubmission]);

  const parsedBatch = useMemo(() => {
    return parseShorthandBatch(
      rawText,
      selectedPosts,
      inputCurrency,
      rate,
      quickDefaultRate,
      targetMode,
      selectedSession,
      loRuleInput
    );
  }, [
    rawText,
    selectedPosts,
    inputCurrency,
    rate,
    quickDefaultRate,
    targetMode,
    selectedSession,
    loRuleInput,
  ]);

  const activeLines = useMemo(() => {
    if (manualLinesOverride !== null) return manualLinesOverride;
    if (stagedLines.length === 0) return parsedBatch.lines;
    if (parsedBatch.lines.length === 0) return stagedLines;
    return [
      ...stagedLines,
      ...parsedBatch.lines.map((line) => ({ ...line, id: `draft_${line.id}` })),
    ];
  }, [manualLinesOverride, stagedLines, parsedBatch.lines]);

  const totals = useMemo(() => {
    return computeBatchBreakdownTotals(activeLines, selectedBuyer?.discountPercent ?? 0);
  }, [activeLines, selectedBuyer]);

  // Customer session budget tracking
  const buyerSessionStats = useMemo(
    () => getBuyerSessionStats(selectedBuyer, sessionOrders, editingOrderId, totals.netTotalKHR),
    [selectedBuyer, sessionOrders, editingOrderId, totals.netTotalKHR]
  );

  const syncLinesAndShorthand = (updatedLines: OrderLine[]) => {
    pushUndoSnapshot();
    unlockSubmission();
    if (stagedLines.length > 0) {
      setStagedLines(updatedLines);
      setManualLinesOverride(null);
      if (parsedBatch.errors.length === 0) {
        setRawText('');
      }
    } else {
      setManualLinesOverride(updatedLines);
      setRawText(formatLinesToShorthand(updatedLines, selectedPosts));
    }
  };

  const canAddBatch =
    rawText.trim().length > 0 && parsedBatch.lines.length > 0 && parsedBatch.errors.length === 0;

  const handleAddBatch = () => {
    if (!canAddBatch) return;
    pushUndoSnapshot();
    unlockSubmission();
    const baseLines = manualLinesOverride ?? stagedLines;
    const seq = batchSeqRef.current++;
    const nextBatch = parsedBatch.lines.map((line, idx) => ({
      ...line,
      id: `b${seq}_l${idx}_${line.normalizedCode}`,
    }));
    setStagedLines([...baseLines, ...nextBatch]);
    setManualLinesOverride(null);
    setAmountDrafts({});
    setRawText('');
    focusEntryTextarea();
  };

  const handleSelectBuyer = (buyerId: string) => {
    setSelectedBuyerId(buyerId);
    setBuyerComboOpen(false);
    setBuyerQuery('');
    const found = buyers.find((b) => b.id === buyerId);
    if (found && !editingOrderId) {
      const autoMode: PaymentMode =
        found.role === 'WALK_IN'
          ? 'CASH'
          : found.role === 'AGENT'
          ? 'CREDIT'
          : found.defaultPaymentMode;
      setPaymentMode(autoMode);
    }
    focusEntryTextarea();
  };

  const togglePost = (post: PostId) => {
    if (!isPostAllowedInSession(post, selectedSession)) return;
    pushUndoSnapshot();
    setManualLinesOverride(null);
    setAmountDrafts({});
    setTargetMode('CHANNEL');
    setSelectedPosts((prev) =>
      prev.includes(post)
        ? prev.filter((p) => p !== post)
        : sessionPosts.filter((p) => prev.includes(p) || p === post)
    );
  };

  const handleSelectPresetPosts = (posts: PostId[]) => {
    pushUndoSnapshot();
    setManualLinesOverride(null);
    setAmountDrafts({});
    setTargetMode('CHANNEL');
    setSelectedPosts(posts.filter((p) => isPostAllowedInSession(p, selectedSession)));
  };

  const handleToggleTargetLo = () => {
    pushUndoSnapshot();
    setManualLinesOverride(null);
    setAmountDrafts({});
    setTargetMode((m) => (m === 'LO' ? 'CHANNEL' : 'LO'));
  };

  const insertTokenAtCursor = (snippet: string) => {
    pushUndoSnapshot();
    unlockSubmission();
    const el = textareaRef.current;
    if (!el) {
      setManualLinesOverride(null);
      setAmountDrafts({});
      setRawText((prev) => `${prev}${snippet}`);
      return;
    }
    const start = el.selectionStart ?? rawText.length;
    const end = el.selectionEnd ?? rawText.length;
    const nextVal = rawText.slice(0, start) + snippet + rawText.slice(end);
    setManualLinesOverride(null);
    setAmountDrafts({});
    setRawText(nextVal);
    window.requestAnimationFrame(() => {
      el.focus();
      const pos = start + snippet.length;
      el.setSelectionRange(pos, pos);
    });
  };

  const handleWorkspaceKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
      const target = e.target as HTMLElement;
      const inOtherInput =
        (target.tagName === 'INPUT' || target.tagName === 'SELECT') &&
        target !== textareaRef.current;
      if (!inOtherInput && undoStack.length > 0) {
        if (
          target !== textareaRef.current ||
          manualLinesOverride !== null ||
          rawText.trim() === ''
        ) {
          e.preventDefault();
          handleUndo();
          return;
        }
      }
    }

    if (e.key === 'F2' && !e.altKey && !e.ctrlKey && !e.metaKey) {
      const target = e.target as HTMLElement;
      if (
        target.isContentEditable ||
        target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT'
      ) {
        return;
      }
      e.preventDefault();
      textareaRef.current?.focus();
      return;
    }

    // Escape exits the batch editor without discarding its contents.
    if (e.key === 'Escape' && e.target === textareaRef.current) {
      e.preventDefault();
      textareaRef.current?.blur();
    }
  };

  const handleShorthandKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      if (canAddBatch) {
        handleAddBatch();
      } else {
        handleSaveAndIssue();
      }
      return;
    }
    // External numpad mapping: / and * insert 'x' for fast variant expansion
    if (e.key === '/' || e.key === '*') {
      e.preventDefault();
      insertTokenAtCursor('x');
      return;
    }
    // External numpad + key inserts '000' for instant thousands entry (e.g. 68-5+ -> 68-5000)
    if (e.key === '+' || e.code === 'NumpadAdd') {
      e.preventDefault();
      insertTokenAtCursor('000');
      return;
    }
    // Press Enter on an empty trailing line (Double-Enter) to instantly issue/print ticket without touching mouse
    if (
      e.key === 'Enter' &&
      !e.shiftKey &&
      !e.ctrlKey &&
      !e.metaKey &&
      rawText.endsWith('\n') &&
      rawText.trim().length > 0 &&
      activeLines.length > 0 &&
      !hasInvalidBatchInput &&
      !hasInvalidEmptyPostsLine
    ) {
      e.preventDefault();
      handleSaveAndIssue();
    }
  };

  const handleToggleLinePost = (lineId: string, post: PostId) => {
    syncLinesAndShorthand(
      toggleLinePost(activeLines, lineId, post, rate, selectedSession, loRuleInput)
    );
  };

  const handleSetLinePostActive = (lineId: string, post: PostId, active: boolean) => {
    syncLinesAndShorthand(
      setLinePostActive(activeLines, lineId, post, active, rate, selectedSession, loRuleInput)
    );
  };

  const handleToggleLineLoMode = (lineId: string) => {
    syncLinesAndShorthand(
      toggleLineLoMode(activeLines, lineId, selectedPosts, rate, selectedSession, loRuleInput)
    );
  };

  const handleEditLineShorthand = (lineId: string, rawShorthand: string): string | null => {
    const res = replaceLineFromShorthand(
      activeLines,
      lineId,
      rawShorthand,
      selectedPosts,
      inputCurrency,
      rate,
      quickDefaultRate,
      selectedSession,
      loRuleInput
    );
    if (res.error) return res.error;
    syncLinesAndShorthand(res.lines);
    return null;
  };

  const handleShorthandInputChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const nextVal = e.target.value;
    const now = Date.now();
    const isMajorChange =
      nextVal.trim() === '' ||
      Math.abs(nextVal.length - rawText.length) > 2 ||
      nextVal.split('\n').length !== rawText.split('\n').length ||
      now - lastTypingSnapshotAtRef.current > 450;
    if (isMajorChange) {
      pushUndoSnapshot();
      lastTypingSnapshotAtRef.current = now;
    }
    unlockSubmission();
    setManualLinesOverride(null);
    setAmountDrafts({});
    setRawText(nextVal);
  };

  const handleStepLineRate = (lineId: string, direction: -1 | 1) => {
    const updated = stepLineRate(
      activeLines,
      lineId,
      direction,
      rate,
      selectedSession,
      loRuleInput
    );
    setAmountDrafts((prev) => {
      const next = { ...prev };
      delete next[lineId];
      return next;
    });
    syncLinesAndShorthand(updated);
  };

  const handleToggleLineCurrency = (lineId: string) => {
    const updated = toggleLineCurrency(
      activeLines,
      lineId,
      rate,
      selectedSession,
      loRuleInput
    );
    setAmountDrafts((prev) => {
      const next = { ...prev };
      delete next[lineId];
      return next;
    });
    syncLinesAndShorthand(updated);
  };

  const handleInlineAmountChange = (line: OrderLine, value: string) => {
    setAmountDrafts((prev) => ({ ...prev, [line.id]: value }));

    const parsed = parseInlineAmount(value, line.currency, rate);
    if (parsed) {
      const updated = activeLines.map((l) =>
        l.id === line.id
          ? recalcLineSubtotal(
              {
                ...l,
                currency: parsed.currency,
                originalAmount: parsed.originalAmount,
                hasExplicitAmount: true,
              },
              rate,
              selectedSession,
              loRuleInput
            )
          : l
      );
      syncLinesAndShorthand(updated);
    }
  };

  const handleInlineAmountBlur = (lineId: string) => {
    setAmountDrafts((prev) => {
      const next = { ...prev };
      delete next[lineId];
      return next;
    });
  };

  const handleDeleteLine = (lineId: string) => {
    const updated = activeLines.filter((l) => l.id !== lineId);
    syncLinesAndShorthand(updated);
  };

  const handleCapToRemainingBudget = () => {
    if (
      !selectedBuyer ||
      selectedBuyer.sessionBudgetLimitKHR === null ||
      totals.netTotalKHR <= 0
    ) {
      return;
    }
    const remaining = buyerSessionStats.remainingBeforeDraftKHR;
    if (remaining <= 0) {
      pushUndoSnapshot();
      setStagedLines([]);
      setManualLinesOverride([]);
      setRawText('');
      focusEntryTextarea();
      return;
    }

    const ratio = remaining / totals.netTotalKHR;
    const scaled = activeLines
      .map((l) => {
        if (l.currency === 'USD') {
          const scaledUsd = Math.floor(l.originalAmount * ratio * 100) / 100;
          if (scaledUsd < 0.25) return null;
          return recalcLineSubtotal(
            { ...l, originalAmount: scaledUsd },
            rate,
            selectedSession,
            loRuleInput
          );
        }
        const scaledUnit = Math.floor((l.originalAmount * ratio) / 100) * 100;
        if (scaledUnit < 100) return null;
        return recalcLineSubtotal(
          { ...l, originalAmount: scaledUnit },
          rate,
          selectedSession,
          loRuleInput
        );
      })
      .filter((l): l is OrderLine => l !== null);

    syncLinesAndShorthand(scaled);
  };

  const hasInvalidEmptyPostsLine = activeLines.some(
    (l) => l.allocationMode !== 'LO' && l.posts.length === 0
  );
  // Do not issue a partial order when one or more raw input lines failed parsing.
  const hasInvalidBatchInput = !manualLinesOverride && parsedBatch.errors.length > 0;

  const saveOrderWithMode = (mode: 'issue' | 'print' | 'close') => {
    if (!submissionGateRef.current.tryAcquire()) return;
    if (
      !selectedBuyer ||
      activeLines.length === 0 ||
      hasInvalidEmptyPostsLine ||
      hasInvalidBatchInput ||
      isLocked
    ) {
      submissionGateRef.current.release();
      return;
    }
    setIsSubmitting(true);
    setDraftNotice('');
    let saved: BatchOrder;
    try {
      saved = onSaveOrder({
        editingOrderId,
        buyer: selectedBuyer,
        paymentMode,
        lines: activeLines,
        editReason: editingOrderId
          ? editReason ||
            bi('Adjusted lines/rates before cutoff', 'បានកែលេខ/ទឹកប្រាក់មុនម៉ោងបិទ', lang)
          : undefined,
        rolloverFromOrderId: rolloverSourceId,
      });
    } catch (error) {
      if (settings.soundFeedbackEnabled) playErrorBuzz();
      submissionGateRef.current.release();
      setIsSubmitting(false);
      setDraftNotice(
        error instanceof Error
          ? `${bi('Order was not saved', 'មិនអាចរក្សាទុកសំបុត្របានទេ', lang)}: ${error.message}`
          : bi(
              'Order was not saved. Please review the checkout and try again.',
              'មិនអាចរក្សាទុកសំបុត្របានទេ។ សូមពិនិត្យហើយព្យាយាមម្តងទៀត។',
              lang
            )
      );
      return;
    }
    if (settings.soundFeedbackEnabled) playConfirmChime();
    if (!editingOrderId) {
      recordSubmittedRecoveryMarker(saved);
    }
    setEditingOrderId(null);
    setEditReason('');
    setRolloverSourceId(undefined);
    setStagedLines([]);
    setManualLinesOverride(null);
    setAmountDrafts({});
    setRawText('');
    setUndoStack([]);
    unlockSubmission();
    if (mode === 'close') {
      setLastSavedToastOrder(saved);
      if (savedToastTimerRef.current !== null) {
        window.clearTimeout(savedToastTimerRef.current);
      }
      savedToastTimerRef.current = window.setTimeout(() => {
        setLastSavedToastOrder(null);
      }, 5000);
      focusEntryTextarea();
    } else if (mode === 'print' && onSaveAndPrint) {
      onSaveAndPrint(saved);
    } else {
      onViewInvoice(saved);
    }
  };

  const handleSaveAndIssue = () => saveOrderWithMode('issue');
  const handleSaveAndPrintNow = () => saveOrderWithMode('print');
  const handleSaveAndClose = () => saveOrderWithMode('close');

  const handleStartEditOrder = (order: BatchOrder) => {
    pushUndoSnapshot();
    unlockSubmission();
    setDraftNotice('');
    setEditingOrderId(order.id);
    setSelectedBuyerId(order.buyerId);
    setPaymentMode(order.paymentMode);
    setEditReason('');
    setRolloverSourceId(order.rolloverFromOrderId);
    const firstChannelLine = order.lines.find(
      (l) => l.allocationMode !== 'LO' && l.posts.length > 0
    );
    if (firstChannelLine) {
      const allowedLinePosts = firstChannelLine.posts.filter((p) =>
        isPostAllowedInSession(p, selectedSession)
      );
      if (allowedLinePosts.length > 0) {
        setSelectedPosts(allowedLinePosts);
      }
    }
    const clonedLines = order.lines.map((l) => ({ ...l, hasExplicitAmount: true }));
    setStagedLines([]);
    setManualLinesOverride(clonedLines);
    setAmountDrafts({});
    setRawText(formatLinesToShorthand(clonedLines, firstChannelLine?.posts ?? selectedPosts));
    window.scrollTo({ top: 0, behavior: 'smooth' });
    focusEntryTextarea();
  };

  const handleCancelEdit = () => {
    pushUndoSnapshot();
    unlockSubmission();
    setDraftNotice('');
    setEditingOrderId(null);
    setEditReason('');
    setStagedLines([]);
    setManualLinesOverride(null);
    setAmountDrafts({});
    setRawText(DEFAULT_SAMPLE_INPUT);
    focusEntryTextarea();
  };

  const handleConfirmVoidOrder = (orderId: string, reason: string) => {
    setDraftNotice('');
    try {
      onVoidOrder(orderId, reason);
      setVoidPromptId(null);
      setVoidReasonInput('');
    } catch (error) {
      setDraftNotice(
        error instanceof Error
          ? error.message
          : bi('Unable to void this ticket safely.', 'មិនអាចលុបសំបុត្រនេះបានទេ។', lang)
      );
    }
  };

  const deferredOrderSearch = useDeferredValue(orderSearch);
  const filteredOrders = useMemo(() => {
    const q = deferredOrderSearch.trim().toLowerCase();
    return sessionOrders.filter((o) => {
      if (orderFilter === 'ACTIVE' && o.status !== 'ACTIVE') return false;
      if (orderFilter === 'VOIDED' && o.status !== 'VOIDED') return false;
      if (orderFilter === 'CREDIT' && (o.status !== 'ACTIVE' || o.paymentMode !== 'CREDIT'))
        return false;
      if (q) {
        const matchId = o.id.toLowerCase().includes(q);
        const matchBuyer = o.buyerName.toLowerCase().includes(q);
        const matchLines = o.lines.some((l) => l.rawInput.toLowerCase().includes(q));
        return matchId || matchBuyer || matchLines;
      }
      return true;
    });
  }, [sessionOrders, orderFilter, deferredOrderSearch]);

  const draftAnomalies = useMemo(
    () => detectDraftAnomalies(activeLines, selectedBuyer?.id, sessionOrders),
    [activeLines, selectedBuyer?.id, sessionOrders]
  );

  const budgetPct =
    buyerSessionStats.limitKHR && buyerSessionStats.limitKHR > 0
      ? Math.min(
          100,
          Math.round((buyerSessionStats.projectedTotalKHR / buyerSessionStats.limitKHR) * 100)
        )
      : 0;

  return (
    <div className="pos-workspace space-y-4" onKeyDown={handleWorkspaceKeyDown}>
      {/* Saved Ticket Non-Blocking Toast (Rapid Counter Mode lives in Top Nav) */}
      {lastSavedToastOrder && (
        <div
          role="status"
          aria-live="polite"
          className="popover-in inline-flex flex-wrap items-center gap-2 rounded-xl border border-[var(--status-success-border)] bg-[var(--status-success-bg)] px-3 py-1.5 text-xs font-semibold text-[var(--status-success-fg)]"
        >
          <span className="km-label lottery-digits">
            {bi('Saved', 'បានរក្សាទុក', lang)} #{lastSavedToastOrder.id} ·{' '}
            {formatKHR(lastSavedToastOrder.netTotalKHR)}
          </span>
          <button
            type="button"
            onClick={() => {
              onViewInvoice(lastSavedToastOrder);
              setLastSavedToastOrder(null);
            }}
            className="underline font-bold"
          >
            {bi('View / Print', 'មើល / បោះពុម្ព', lang)}
          </button>
        </div>
      )}

      {draftNotice && (
        <div
          role="status"
          className="km-label flex items-center justify-between gap-2 rounded-xl border border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] px-3 py-1.5 text-xs text-[var(--status-warning-fg)]"
        >
          <span className="min-w-0 flex-1">{draftNotice}</span>
          <button
            type="button"
            onClick={() => setDraftNotice('')}
            aria-label={bi('Dismiss notice', 'បិទការជូនដំណឹង', lang)}
            className="shrink-0 rounded-md px-1.5 py-0.5 text-xs font-bold opacity-75 hover:opacity-100"
          >
            ✕
          </button>
        </div>
      )}

      {draftAnomalies.length > 0 && (
        <div
          role="status"
          aria-live="polite"
          className="space-y-0.5 rounded-xl border border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] px-3 py-1.5 text-[11.5px] text-[var(--status-warning-fg)]"
        >
          {draftAnomalies.map((warn) => (
            <div key={warn.code} className="km-label font-medium">
              ⚠ {bi(warn.messageEn, warn.messageKm, lang)}
            </div>
          ))}
        </div>
      )}

      {/* Mobile Entry / Breakdown Tab Switcher (< md) */}
      <div className="grid grid-cols-2 gap-1 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-1 md:hidden">
        <button
          type="button"
          onClick={() => setMobilePane('ENTRY')}
          className={`apple-btn-press km-label min-h-[38px] rounded-lg px-3 text-xs font-semibold transition-all ${
            mobilePane === 'ENTRY'
              ? 'bg-[#0265DC] text-white shadow-xs dark:bg-[#1E232D] dark:text-[#C9A86A]'
              : 'text-[var(--text-secondary)]'
          }`}
        >
          {bi('Ticket Entry', 'បញ្ចូលសំបុត្រ', lang)}
        </button>
        <button
          type="button"
          onClick={() => setMobilePane('BREAKDOWN')}
          className={`apple-btn-press km-label min-h-[38px] rounded-lg px-3 text-xs font-semibold tabular-nums transition-all ${
            mobilePane === 'BREAKDOWN'
              ? 'bg-[#0265DC] text-white shadow-xs dark:bg-[#1E232D] dark:text-[#C9A86A]'
              : 'text-[var(--text-secondary)]'
          }`}
        >
          {bi('Live Breakdown', 'សង្ខេបលម្អិត', lang)} ({activeLines.length})
        </button>
      </div>

      {/* Main POS Entry & Live Breakdown Grid (stacks cleanly on Portrait Tablet < lg, 2-col on Landscape Tablet / Desktop >= lg) */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className={`lg:col-span-5 space-y-4 ${mobilePane === 'ENTRY' ? 'block' : 'hidden md:block'}`}>
          <PosEntryPanel
            lang={lang}
            selectedDate={selectedDate}
            selectedSession={selectedSession}
            editingOrderId={editingOrderId}
            editReason={editReason}
            onChangeEditReason={setEditReason}
            onCancelEdit={handleCancelEdit}
            rolloverSourceId={rolloverSourceId}
            onClearRollover={() => setRolloverSourceId(undefined)}
            buyers={buyers}
            filteredBuyers={filteredBuyers}
            selectedBuyer={selectedBuyer}
            buyerComboOpen={buyerComboOpen}
            onToggleBuyerCombo={() => setBuyerComboOpen((o) => !o)}
            buyerComboRef={buyerComboRef}
            buyerQuery={buyerQuery}
            onChangeBuyerQuery={setBuyerQuery}
            onSelectBuyer={handleSelectBuyer}
            onEditSelectedBuyer={() => {
              setEditingBuyerProfile(selectedBuyer ?? null);
              setBuyerModalOpen(true);
            }}
            onAddNewBuyer={() => {
              setEditingBuyerProfile(null);
              setBuyerModalOpen(true);
            }}
            paymentMode={paymentMode}
            onChangePaymentMode={setPaymentMode}
            buyerSessionStats={buyerSessionStats}
            budgetPct={budgetPct}
            onCapToRemainingBudget={handleCapToRemainingBudget}
            onMoveOverflowToCredit={() => setPaymentMode('CREDIT')}
            sessionPosts={sessionPosts}
            selectedPosts={selectedPosts}
            targetMode={targetMode}
            onSelectPresetPosts={handleSelectPresetPosts}
            onTogglePost={togglePost}
            onToggleTargetLo={handleToggleTargetLo}
            loSlot2D={loSlot2D}
            loSlot3D={loSlot3D}
            inputCurrency={inputCurrency}
            onChangeInputCurrency={(currency) => {
              pushUndoSnapshot();
              setManualLinesOverride(null);
              setInputCurrency(currency);
              setQuickDefaultRate((prev) =>
                prev.currency === currency
                  ? prev
                  : { currency, originalAmount: currency === 'KHR' ? 500 : 1 }
              );
            }}
            rawText={rawText}
            textareaRef={textareaRef}
            onShorthandInputChange={handleShorthandInputChange}
            onShorthandKeyDown={handleShorthandKeyDown}
            onInsertTokenAtCursor={insertTokenAtCursor}
            onAddBatch={handleAddBatch}
            canAddBatch={canAddBatch}
            draftValidCount={parsedBatch.lines.length}
            onLoadSample={() => {
              pushUndoSnapshot();
              unlockSubmission();
              setManualLinesOverride(null);
              setAmountDrafts({});
              setRawText(DEFAULT_SAMPLE_INPUT);
              focusEntryTextarea();
            }}
            onClearInput={() => {
              pushUndoSnapshot();
              unlockSubmission();
              setManualLinesOverride(null);
              setAmountDrafts({});
              setRawText('');
              focusEntryTextarea();
            }}
            canUndo={undoStack.length > 0}
            onUndo={handleUndo}
            parsedErrors={parsedBatch.errors}
            onOpenSlipOcr={(blob) => {
              setOcrInitialBlob(blob ?? null);
              setOcrModalOpen(true);
            }}
          />

          {/* Mobile Quick-Submit Bar on Entry Pane (avoids extra tab switch) */}
          {activeLines.length > 0 && (
            <div className="md:hidden flex items-center justify-between gap-2 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3.5 py-2.5 shadow-xs">
              <div className="min-w-0">
                <div className="km-label text-[11px] text-[var(--text-muted)]">
                  {activeLines.length} {bi('lines', 'ជួរ', lang)} · {totals.totalExpandedEntries}{' '}
                  {bi('bets', 'ក្បាល', lang)}
                </div>
                <div className="font-mono-digits text-base font-bold text-[var(--text-primary)] tabular-nums">
                  {formatKHR(totals.netTotalKHR)}
                </div>
              </div>
              <button
                type="button"
                disabled={
                  isLocked ||
                  isSubmitting ||
                  hasInvalidEmptyPostsLine ||
                  hasInvalidBatchInput ||
                  !selectedBuyer
                }
                onClick={handleSaveAndIssue}
                className="apple-btn-primary km-label min-h-[44px] px-4 text-xs font-semibold whitespace-nowrap disabled:opacity-45"
              >
                {editingOrderId
                  ? bi('Update Ticket', 'រក្សាទុកការកែ', lang)
                  : bi('Save & Issue', 'រក្សាទុក & ចេញវិក្កយបត្រ', lang)}
              </button>
            </div>
          )}
        </div>

        <div className={`lg:col-span-7 flex flex-col ${mobilePane === 'BREAKDOWN' ? 'block' : 'hidden md:flex'}`}>
          <PosBreakdownPanel
            settings={settings}
            selectedBuyer={selectedBuyer}
            sessionPosts={sessionPosts}
            activeLines={activeLines}
            expandedLineIds={expandedLineIds}
            onToggleExpandedLine={(lineId) =>
              setExpandedLineIds((prev) => ({ ...prev, [lineId]: !prev[lineId] }))
            }
            amountDrafts={amountDrafts}
            onToggleLinePost={handleToggleLinePost}
            onSetLinePostActive={handleSetLinePostActive}
            onToggleLineLoMode={handleToggleLineLoMode}
            onStepLineRate={handleStepLineRate}
            onInlineAmountChange={handleInlineAmountChange}
            onInlineAmountBlur={handleInlineAmountBlur}
            onToggleLineCurrency={handleToggleLineCurrency}
            onEditLineShorthand={handleEditLineShorthand}
            onDeleteLine={handleDeleteLine}
            loSlot2D={loSlot2D}
            loSlot3D={loSlot3D}
            totals={totals}
            isLocked={isLocked}
            isSubmitting={isSubmitting}
            editingOrderId={editingOrderId}
            hasInvalidEmptyPostsLine={hasInvalidEmptyPostsLine}
            hasInvalidBatchInput={hasInvalidBatchInput}
            onSaveAndIssue={handleSaveAndIssue}
            onSaveAndPrint={onSaveAndPrint ? handleSaveAndPrintNow : undefined}
            onSaveAndClose={handleSaveAndClose}
            onCancelEdit={handleCancelEdit}
            saveError={draftNotice}
          />
        </div>
      </div>

      <PosOrdersLedger
        settings={settings}
        selectedDate={selectedDate}
        selectedSession={selectedSession}
        isLocked={isLocked}
        sessionOrders={sessionOrders}
        filteredOrders={filteredOrders}
        orderFilter={orderFilter}
        onChangeOrderFilter={setOrderFilter}
        orderSearch={orderSearch}
        onChangeOrderSearch={setOrderSearch}
        loSlot2D={loSlot2D}
        loSlot3D={loSlot3D}
        windowResult={windowResult}
        onViewInvoice={onViewInvoice}
        onViewHistory={setHistoryModalOrder}
        onStartEditOrder={handleStartEditOrder}
        editingOrderId={editingOrderId}
        voidPromptId={voidPromptId}
        voidReasonInput={voidReasonInput}
        onOpenVoidPrompt={(orderId) => {
          setVoidPromptId(orderId);
          setVoidReasonInput('');
        }}
        onCancelVoidPrompt={() => setVoidPromptId(null)}
        onChangeVoidReason={setVoidReasonInput}
        onConfirmVoidOrder={handleConfirmVoidOrder}
        onRestoreVoidedOrder={onRestoreVoidedOrder}
        onUnmarkInvoiceClaimed={onUnmarkInvoiceClaimed}
        onQuickMarkPaid={
          onQuickMarkPaid
            ? (order) => {
                const err = onQuickMarkPaid(order);
                if (typeof err === 'string' && err) {
                  setDraftNotice(err);
                }
              }
            : undefined
        }
        onTogglePaymentMode={(order) => {
          if (isLocked || order.status !== 'ACTIVE') return;
          setDraftNotice('');
          const unpaid = Math.max(0, order.netTotalKHR - order.paidAmountKHR);
          // If CREDIT order already has partial payment, collect remaining balance via FIFO payment
          if (order.paymentMode === 'CREDIT' && order.paidAmountKHR > 0 && unpaid > 0) {
            if (onQuickMarkPaid) {
              const err = onQuickMarkPaid(order);
              if (typeof err === 'string' && err) setDraftNotice(err);
            }
            return;
          }
          const buyer = buyers.find((b) => b.id === order.buyerId);
          if (!buyer) return;
          const nextMode: PaymentMode = order.paymentMode === 'CASH' ? 'CREDIT' : 'CASH';
          try {
            onSaveOrder({
              editingOrderId: order.id,
              buyer,
              paymentMode: nextMode,
              lines: order.lines,
              editReason:
                nextMode === 'CASH'
                  ? bi('Marked as Paid (Cash)', 'ប្តូរទៅ បង់រួច (សាច់ប្រាក់)', lang)
                  : bi('Switched to Credit', 'ប្តូរទៅ ជំពាក់', lang),
              rolloverFromOrderId: order.rolloverFromOrderId,
            });
          } catch (error) {
            setDraftNotice(
              error instanceof Error
                ? error.message
                : bi('Cannot toggle payment status on this ticket.', 'មិនអាចប្តូរស្ថានភាពទូទាត់សំបុត្រនេះបានទេ។', lang)
            );
          }
        }}
      />

      <RevisionHistoryModal
        order={historyModalOrder}
        lang={lang}
        onClose={() => setHistoryModalOrder(null)}
      />

      <BuyerEditorModal
        isOpen={buyerModalOpen}
        initialBuyer={editingBuyerProfile}
        defaultRateFactorT2={settings.defaultRateFactorT2}
        defaultRateFactorT3={settings.defaultRateFactorT3}
        languageMode={lang}
        onSave={(savedBuyer) => {
          onSaveBuyer(savedBuyer);
          setSelectedBuyerId(savedBuyer.id);
          if (!editingOrderId) {
            setPaymentMode(savedBuyer.defaultPaymentMode);
          }
          focusEntryTextarea();
        }}
        onClose={() => {
          setBuyerModalOpen(false);
          focusEntryTextarea();
        }}
      />

      {ocrModalOpen && (
        <Suspense fallback={null}>
          <SlipOcrModal
            isOpen={ocrModalOpen}
            onClose={() => {
              setOcrModalOpen(false);
              setOcrInitialBlob(null);
              focusEntryTextarea();
            }}
            lang={lang}
            selectedPosts={selectedPosts}
            inputCurrency={inputCurrency}
            exchangeRate={rate}
            selectedSession={selectedSession}
            initialImageBlob={ocrInitialBlob}
            onInsertShorthand={(scannedText, mode) => {
              pushUndoSnapshot();
              unlockSubmission();
              setManualLinesOverride(null);
              setAmountDrafts({});
              setRawText((prev) =>
                mode === 'replace' || !prev.trim()
                  ? scannedText
                  : `${prev.trimEnd()}\n${scannedText}`
              );
            }}
          />
        </Suspense>
      )}
    </div>
  );
};
