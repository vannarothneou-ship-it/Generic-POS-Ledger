import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { AccessibleModal } from './AccessibleModal';
import { BuyerEditorModal } from './BuyerEditorModal';
import { PosBreakdownPanel } from './pos/PosBreakdownPanel';
import { PosEntryPanel } from './pos/PosEntryPanel';
import { PosOrdersLedger } from './pos/PosOrdersLedger';
import { CheckoutSubmissionGate } from '../services/checkoutSubmissionGate';
import {
  checkoutDraftKey,
  clearCheckoutDraft,
  loadCheckoutDraft,
  saveCheckoutDraft,
} from '../services/checkoutDraft';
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
} from '../types/pos';
import { bi, formatKHR, formatTimeShort } from '../utils/formatters';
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
  onViewInvoice: (order: BatchOrder) => void;
  onSaveBuyer: (buyer: BuyerProfile) => void;
}

const DEFAULT_SAMPLE_INPUT = `213x100B
11-500A
888-500BCD
988x200CD
542`;

const MAX_UNDO_STACK = 30;

function snapshotsEqual(a: PosSnapshot, b: PosSnapshot): boolean {
  if (
    a.rawText !== b.rawText ||
    a.targetMode !== b.targetMode ||
    a.selectedPosts.join(',') !== b.selectedPosts.join(',')
  ) {
    return false;
  }
  if (a.manualLinesOverride === b.manualLinesOverride) return true;
  if (!a.manualLinesOverride || !b.manualLinesOverride) return false;
  if (a.manualLinesOverride.length !== b.manualLinesOverride.length) return false;
  return JSON.stringify(a.manualLinesOverride) === JSON.stringify(b.manualLinesOverride);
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
  onViewInvoice,
  onSaveBuyer,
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
  const [manualLinesOverride, setManualLinesOverride] = useState<OrderLine[] | null>(null);
  const [expandedLineIds, setExpandedLineIds] = useState<Record<string, boolean>>({});
  const [amountDrafts, setAmountDrafts] = useState<Record<string, string>>({});
  const [mobilePane, setMobilePane] = useState<'ENTRY' | 'BREAKDOWN'>('ENTRY');
  const [restoredDraftScope, setRestoredDraftScope] = useState<string | null>(null);
  const [draftNotice, setDraftNotice] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState(false);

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

  const lastRestoredScope = useRef<string | null>(null);
  const pendingSubmissionRef = useRef<{
    scopeKey: string;
    submittedOrderId: string;
    submittedOrderCreatedAt: string;
  } | null>(null);
  const checkoutScopeKey = checkoutDraftKey(selectedDate, selectedSession);

  const pushUndoSnapshot = useCallback(
    (override?: PosSnapshot) => {
      const snap: PosSnapshot = override ?? {
        rawText,
        selectedPosts: [...selectedPosts],
        targetMode,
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
    [rawText, selectedPosts, targetMode, manualLinesOverride]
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
      setManualLinesOverride(latest.manualLinesOverride);
      setAmountDrafts({});
      focusEntryTextarea();
      return prev.slice(0, -1);
    });
  }, [unlockSubmission, selectedSession, focusEntryTextarea]);

  // Restore only an unfinished new-order draft. Existing-order edits are
  // deliberately excluded because their source order may have changed.
  useEffect(() => {
    if (lastRestoredScope.current === checkoutScopeKey) return;
    lastRestoredScope.current = checkoutScopeKey;
    let draft = loadCheckoutDraft(checkoutScopeKey);
    pendingSubmissionRef.current = null;
    if (draft?.submittedOrderId && draft.submittedOrderCreatedAt) {
      const recoveredOrderExists = sessionOrders.some(
        (order) =>
          order.id === draft?.submittedOrderId &&
          order.createdAt === draft?.submittedOrderCreatedAt
      );
      if (recoveredOrderExists) {
        clearCheckoutDraft(checkoutScopeKey);
        draft = null;
      } else {
        pendingSubmissionRef.current = {
          scopeKey: checkoutScopeKey,
          submittedOrderId: draft.submittedOrderId,
          submittedOrderCreatedAt: draft.submittedOrderCreatedAt,
        };
      }
    }
    if (draft) {
      const allowedDraftPosts = draft.selectedPosts.filter((p) =>
        isPostAllowedInSession(p, selectedSession)
      );
      setSelectedBuyerId(
        buyers.some((buyer) => buyer.id === draft.selectedBuyerId)
          ? draft.selectedBuyerId
          : (buyers[0]?.id ?? '')
      );
      setSelectedPosts(allowedDraftPosts.length > 0 ? allowedDraftPosts : [...ABCD_POSTS]);
      setTargetMode(draft.targetMode);
      setInputCurrency(draft.inputCurrency);
      setRawText(draft.rawText);
      setPaymentMode(draft.paymentMode);
      setRolloverSourceId(draft.rolloverFromOrderId);
      setDraftNotice(
        draft.submittedOrderId
          ? bi(
              'Recovered a checkout whose previous save could not be confirmed. Verify the order ledger before submitting again.',
              'បានស្តារសំបុត្រដែលមិនទាន់បញ្ជាក់ការរក្សាទុក។ សូមពិនិត្យបញ្ជីមុននឹងបញ្ជូនម្តងទៀត។',
              lang
            )
          : bi(
              'Recovered an unfinished checkout draft. Review it before saving the order.',
              'បានស្តារព្រាងសំបុត្រមិនទាន់រក្សាទុក។ សូមពិនិត្យមុននឹងរក្សាទុក។',
              lang
            )
      );
    } else {
      setSelectedBuyerId(buyers[0]?.id ?? '');
      setSelectedPosts([...ABCD_POSTS]);
      setTargetMode('CHANNEL');
      setInputCurrency('KHR');
      setRawText(DEFAULT_SAMPLE_INPUT);
      setPaymentMode(buyers[0]?.defaultPaymentMode ?? 'CASH');
      setDraftNotice('');
    }
    setUndoStack([]);
    setRestoredDraftScope(checkoutScopeKey);
  }, [checkoutScopeKey, buyers, sessionOrders, selectedSession, lang]);

  // Keep selectedPosts strictly scoped to the active session (strip 'ហូ', F, I, N in EV_1830)
  useEffect(() => {
    setSelectedPosts((prev) => {
      const filtered = prev.filter((p) => isPostAllowedInSession(p, selectedSession));
      if (filtered.length === prev.length && filtered.length > 0) return prev;
      return filtered.length > 0 ? filtered : [...ABCD_POSTS];
    });
  }, [selectedSession]);

  useEffect(() => {
    if (restoredDraftScope !== checkoutScopeKey || editingOrderId !== null) return;
    if (!rawText.trim()) return;
    const saved = saveCheckoutDraft(checkoutScopeKey, {
      version: 1,
      selectedBuyerId,
      selectedPosts,
      targetMode,
      inputCurrency,
      rawText,
      paymentMode,
      rolloverFromOrderId: rolloverSourceId,
      savedAt: new Date().toISOString(),
      ...(pendingSubmissionRef.current?.scopeKey === checkoutScopeKey
        ? {
            submittedOrderId: pendingSubmissionRef.current.submittedOrderId,
            submittedOrderCreatedAt: pendingSubmissionRef.current.submittedOrderCreatedAt,
          }
        : {}),
    });
    if (!saved) {
      setDraftNotice(
        bi(
          'Checkout draft could not be saved. Do not refresh until your work is saved.',
          'មិនអាចរក្សាទុកព្រាងសំបុត្របានទេ។ សូមកុំផ្ទុកទំព័រឡើងវិញមុនពេលរក្សាទុករួច។',
          lang
        )
      );
    }
  }, [
    restoredDraftScope,
    checkoutScopeKey,
    editingOrderId,
    selectedBuyerId,
    selectedPosts,
    targetMode,
    inputCurrency,
    rawText,
    paymentMode,
    rolloverSourceId,
    lang,
  ]);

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

  const filteredBuyers = useMemo(
    () => filterBuyers(buyers, buyerQuery),
    [buyers, buyerQuery]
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
    setManualLinesOverride(null);
    setAmountDrafts({});
    setUndoStack([]);
    onClearPrefill();
    focusEntryTextarea();
  }, [prefillDraft, onClearPrefill, selectedSession, focusEntryTextarea]);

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

  const activeLines = manualLinesOverride ?? parsedBatch.lines;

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
    setManualLinesOverride(updatedLines);
    setRawText(formatLinesToShorthand(updatedLines, selectedPosts));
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
      handleSaveAndIssue();
      return;
    }
    // External numpad mapping: / and * insert 'x' for fast variant expansion
    if (e.key === '/' || e.key === '*') {
      e.preventDefault();
      insertTokenAtCursor('x');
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

  const handleSaveAndIssue = () => {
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
    let saved: BatchOrder;
    try {
      saved = onSaveOrder({
        editingOrderId,
        buyer: selectedBuyer,
        paymentMode,
        lines: activeLines,
        editReason: editingOrderId ? editReason || 'Adjusted lines/rates before cutoff' : undefined,
        rolloverFromOrderId: rolloverSourceId,
      });
    } catch (error) {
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
    if (!editingOrderId) {
      const recoveryMarkerSaved = saveCheckoutDraft(checkoutScopeKey, {
        version: 1,
        selectedBuyerId,
        selectedPosts,
        targetMode,
        inputCurrency,
        rawText,
        paymentMode,
        rolloverFromOrderId: rolloverSourceId,
        savedAt: new Date().toISOString(),
        submittedOrderId: saved.id,
        submittedOrderCreatedAt: saved.createdAt,
      });
      pendingSubmissionRef.current = {
        scopeKey: checkoutScopeKey,
        submittedOrderId: saved.id,
        submittedOrderCreatedAt: saved.createdAt,
      };
      setDraftNotice(
        recoveryMarkerSaved
          ? ''
          : bi(
              'Order submitted, but its recovery marker could not be saved. Verify the order ledger before retrying.',
              'បានបញ្ជូនសំបុត្រ ប៉ុន្តែមិនអាចរក្សាទុកសញ្ញាស្តារឡើងវិញបានទេ។ សូមពិនិត្យបញ្ជីមុននឹងព្យាយាមម្តងទៀត។',
              lang
            )
      );
    }
    setEditingOrderId(null);
    setEditReason('');
    setRolloverSourceId(undefined);
    setManualLinesOverride(null);
    setAmountDrafts({});
    setRawText('');
    setUndoStack([]);
    onViewInvoice(saved);
  };

  const handleStartEditOrder = (order: BatchOrder) => {
    pushUndoSnapshot();
    unlockSubmission();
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
    setManualLinesOverride(clonedLines);
    setAmountDrafts({});
    setRawText(formatLinesToShorthand(clonedLines, firstChannelLine?.posts ?? selectedPosts));
    window.scrollTo({ top: 0, behavior: 'smooth' });
    focusEntryTextarea();
  };

  const handleCancelEdit = () => {
    pushUndoSnapshot();
    unlockSubmission();
    setEditingOrderId(null);
    setEditReason('');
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

  const filteredOrders = useMemo(() => {
    const q = orderSearch.trim().toLowerCase();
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
  }, [sessionOrders, orderFilter, orderSearch]);

  const budgetPct =
    buyerSessionStats.limitKHR && buyerSessionStats.limitKHR > 0
      ? Math.min(
          100,
          Math.round((buyerSessionStats.projectedTotalKHR / buyerSessionStats.limitKHR) * 100)
        )
      : 0;

  return (
    <div className="pos-workspace space-y-4" onKeyDown={handleWorkspaceKeyDown}>
      {draftNotice && (
        <div
          role="status"
          className="km-label rounded-[6px] border border-[var(--status-warning-border)] bg-[var(--status-warning-bg)] px-3 py-2 text-sm text-[var(--status-warning-fg)]"
        >
          {draftNotice}
        </div>
      )}

      {/* Mobile Entry / Breakdown Tab Switcher (< md) */}
      <div className="grid grid-cols-2 gap-1 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-1 md:hidden">
        <button
          type="button"
          onClick={() => setMobilePane('ENTRY')}
          className={`km-label min-h-[42px] rounded-[5px] px-3 text-xs font-semibold ${
            mobilePane === 'ENTRY'
              ? 'bg-[#0066cc] text-white dark:bg-[#1E232D] dark:text-[#C9A86A]'
              : 'text-[var(--text-secondary)]'
          }`}
        >
          {bi('Ticket Entry', 'បញ្ចូលសំបុត្រ', lang)}
        </button>
        <button
          type="button"
          onClick={() => setMobilePane('BREAKDOWN')}
          className={`km-label min-h-[42px] rounded-[5px] px-3 text-xs font-semibold tabular-nums ${
            mobilePane === 'BREAKDOWN'
              ? 'bg-[#0066cc] text-white dark:bg-[#1E232D] dark:text-[#C9A86A]'
              : 'text-[var(--text-secondary)]'
          }`}
        >
          {bi('Live Breakdown', 'សង្ខេបលម្អិត', lang)} ({activeLines.length})
        </button>
      </div>

      {/* Main POS Entry & Live Breakdown Grid */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-12">
        <div className={`md:col-span-5 space-y-4 ${mobilePane === 'ENTRY' ? 'block' : 'hidden md:block'}`}>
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
            activeLines={activeLines}
            parsedResults={parsedBatch.results}
            parsedErrors={parsedBatch.errors}
            pinnedMode={parsedBatch.pinnedMode}
            pinnedPosts={parsedBatch.pinnedPosts}
            manualLinesOverride={manualLinesOverride !== null}
            totalExpandedEntries={totals.totalExpandedEntries}
          />
        </div>

        <div className={`md:col-span-7 flex flex-col ${mobilePane === 'BREAKDOWN' ? 'block' : 'hidden md:flex'}`}>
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
        onViewInvoice={onViewInvoice}
        onViewHistory={setHistoryModalOrder}
        onStartEditOrder={handleStartEditOrder}
        voidPromptId={voidPromptId}
        voidReasonInput={voidReasonInput}
        onOpenVoidPrompt={(orderId) => {
          setVoidPromptId(orderId);
          setVoidReasonInput('');
        }}
        onCancelVoidPrompt={() => setVoidPromptId(null)}
        onChangeVoidReason={setVoidReasonInput}
        onConfirmVoidOrder={handleConfirmVoidOrder}
      />

      {/* Revision History Modal */}
      <AccessibleModal
        isOpen={Boolean(historyModalOrder)}
        onClose={() => setHistoryModalOrder(null)}
        labelledBy="revision-history-title"
        maxWidthClass="max-w-md"
      >
        {historyModalOrder && (
          <div className="p-4">
            <div className="flex items-center justify-between border-b border-[var(--border-hairline)] pb-3">
              <h3
                id="revision-history-title"
                className="apple-display km-label text-sm font-semibold text-[var(--text-primary)]"
              >
                {bi('Revision Audit', 'ប្រវត្តិកែប្រែ', lang)} · #{historyModalOrder.id}
              </h3>
              <button
                type="button"
                data-autofocus="true"
                onClick={() => setHistoryModalOrder(null)}
                aria-label={bi('Close revision history', 'បិទប្រវត្តិកែប្រែ', lang)}
                className="apple-btn-press min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-primary)]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <div className="mt-3 space-y-2.5">
              {historyModalOrder.revisions.map((rev) => (
                <div
                  key={rev.version}
                  className="rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3 text-xs"
                >
                  <div className="flex justify-between font-semibold text-[var(--text-primary)]">
                    <span className="km-label">
                      {bi(`Edited from v${rev.version}`, `បានកែពីជំនាន់ v${rev.version}`, lang)}
                    </span>
                    <span className="font-mono-digits text-[var(--text-muted)]">
                      {formatTimeShort(rev.editedAt, lang)}
                    </span>
                  </div>
                  <div className="km-label mt-1 text-[var(--text-secondary)]">{rev.reason}</div>
                  <div className="mt-1 font-mono-digits text-[var(--text-muted)]">
                    {bi('Net', 'សុទ្ធ', lang)}: {formatKHR(rev.previousNetKHR)} →{' '}
                    {formatKHR(rev.newNetKHR)}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </AccessibleModal>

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
    </div>
  );
};
