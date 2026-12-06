import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Edit3,
  FileText,
  History,
  Minus,
  Plus,
  Receipt,
  RotateCcw,
  Search,
  Trash2,
  UserPlus,
  XCircle,
} from 'lucide-react';
import { BuyerEditorModal } from './BuyerEditorModal';
import {
  ABCD_POSTS,
  AllocationMode,
  AppSettings,
  BatchOrder,
  BuyerProfile,
  FIN_POSTS,
  getSessionPosts,
  isPostAllowedInSession,
  OrderCurrency,
  OrderLine,
  PaymentMode,
  POST_LABELS,
  PostId,
  SessionId,
} from '../types/pos';
import {
  bi,
  formatKHR,
  formatMoney,
  formatPostBadge,
  formatTimeShort,
  formatUSD,
} from '../utils/formatters';
import {
  computeBatchBreakdownTotals,
  formatLinesToShorthand,
  parseInlineAmount,
  parseShorthandBatch,
  QuickRateOption,
  recalcLineSubtotal,
} from '../utils/parser';
import { checkoutDraftKey, clearCheckoutDraft, loadCheckoutDraft, saveCheckoutDraft } from '../services/checkoutDraft';
import { CheckoutSubmissionGate } from '../services/checkoutSubmissionGate';
import { filterBuyers, getBuyerSessionStats } from '../utils/posSelectors';
import {
  toggleLineCurrency,
  toggleLineLoMode,
  toggleLinePost,
  stepLineRate,
} from '../utils/posLineEdits';
import { getLoDrawSlotCount } from '../utils/settlementEngine';

interface PosDraftPrefill {
  buyerId?: string;
  rawText?: string;
  posts?: PostId[];
  rolloverFromOrderId?: string;
  paymentMode?: PaymentMode;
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
  const submissionGateRef = useRef(new CheckoutSubmissionGate());
  const unlockSubmission = () => {
    submissionGateRef.current.release();
    setIsSubmitting(false);
  };
  const lastRestoredScope = useRef<string | null>(null);
  const pendingSubmissionRef = useRef<{
    scopeKey: string;
    submittedOrderId: string;
    submittedOrderCreatedAt: string;
  } | null>(null);
  const checkoutScopeKey = checkoutDraftKey(selectedDate, selectedSession);

  // Restore only an unfinished new-order draft. Existing-order edits are
  // deliberately excluded because their source order may have changed.
  useEffect(() => {
    if (lastRestoredScope.current === checkoutScopeKey) return;
    lastRestoredScope.current = checkoutScopeKey;
    let draft = loadCheckoutDraft(checkoutScopeKey);
    pendingSubmissionRef.current = null;
    if (draft?.submittedOrderId && draft.submittedOrderCreatedAt) {
      const recoveredOrderExists = sessionOrders.some(
        (order) => order.id === draft?.submittedOrderId && order.createdAt === draft?.submittedOrderCreatedAt
      );
      if (recoveredOrderExists) {
        clearCheckoutDraft(checkoutScopeKey);
        draft = null;
      } else {
        // Preserve the uncertain submission marker while the recovered draft
        // is autosaved. Removing it could make an ambiguous checkout look new.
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
      setSelectedBuyerId(buyers.some((buyer) => buyer.id === draft.selectedBuyerId)
        ? draft.selectedBuyerId
        : (buyers[0]?.id ?? ''));
      setSelectedPosts(allowedDraftPosts.length > 0 ? allowedDraftPosts : [...ABCD_POSTS]);
      setTargetMode(draft.targetMode);
      setInputCurrency(draft.inputCurrency);
      setRawText(draft.rawText);
      setPaymentMode(draft.paymentMode);
      setRolloverSourceId(draft.rolloverFromOrderId);
      setDraftNotice(draft.submittedOrderId
        ? bi(
            'Recovered a checkout whose previous save could not be confirmed. Verify the order ledger before submitting again.',
            'បានស្តារសំបុត្រដែលមិនទាន់បញ្ជាក់ការរក្សាទុក។ សូមពិនិត្យបញ្ជីមុននឹងបញ្ជូនម្តងទៀត។',
            lang
          )
        : bi(
            'Recovered an unfinished checkout draft. Review it before saving the order.',
            'បានស្តារព្រាងសំបុត្រមិនទាន់រក្សាទុក។ សូមពិនិត្យមុននឹងរក្សាទុក។',
            lang
          ));
    } else {
      setSelectedBuyerId(buyers[0]?.id ?? '');
      setSelectedPosts([...ABCD_POSTS]);
      setTargetMode('CHANNEL');
      setInputCurrency('KHR');
      setRawText(DEFAULT_SAMPLE_INPUT);
      setPaymentMode(buyers[0]?.defaultPaymentMode ?? 'CASH');
      setDraftNotice('');
    }
    setRestoredDraftScope(checkoutScopeKey);
  }, [checkoutScopeKey, buyers, sessionOrders, selectedSession, lang]);

  // Keep selectedPosts strictly scoped to the active session (strip 'ហូ' in EV_1830)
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
      setDraftNotice('Checkout draft could not be saved. Do not refresh until your work is saved.');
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
    onClearPrefill();
  }, [prefillDraft, onClearPrefill, selectedSession]);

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
  }, [rawText, selectedPosts, inputCurrency, rate, quickDefaultRate, targetMode, selectedSession, loRuleInput]);

  const activeLines = manualLinesOverride ?? parsedBatch.lines;
  const [selectedLineIds, setSelectedLineIds] = useState<Set<string>>(() => new Set());
  const [confirmBulkRemove, setConfirmBulkRemove] = useState(false);
  const selectedLineCount = activeLines.filter((line) => selectedLineIds.has(line.id)).length;
  const allActiveLinesSelected = activeLines.length > 0 && selectedLineCount === activeLines.length;

  useEffect(() => {
    const activeIds = new Set(activeLines.map((line) => line.id));
    setSelectedLineIds((previous) => {
      const next = new Set([...previous].filter((id) => activeIds.has(id)));
      return next.size === previous.size ? previous : next;
    });
  }, [activeLines]);

  const totals = useMemo(() => {
    return computeBatchBreakdownTotals(activeLines, selectedBuyer?.discountPercent ?? 0);
  }, [activeLines, selectedBuyer]);

  // Customer session budget tracking
  const buyerSessionStats = useMemo(
    () => getBuyerSessionStats(selectedBuyer, sessionOrders, editingOrderId, totals.netTotalKHR),
    [selectedBuyer, sessionOrders, editingOrderId, totals.netTotalKHR]
  );

  const syncLinesAndShorthand = (updatedLines: OrderLine[]) => {
    unlockSubmission();
    setManualLinesOverride(updatedLines);
    setRawText(formatLinesToShorthand(updatedLines, selectedPosts));
    setSelectedLineIds(new Set());
    setConfirmBulkRemove(false);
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
  };

  const togglePost = (post: PostId) => {
    if (!isPostAllowedInSession(post, selectedSession)) return;
    setManualLinesOverride(null);
    setAmountDrafts({});
    setTargetMode('CHANNEL');
    setSelectedPosts((prev) =>
      prev.includes(post)
        ? prev.filter((p) => p !== post)
        : sessionPosts.filter((p) => prev.includes(p) || p === post)
    );
  };

  const insertTokenAtCursor = (snippet: string) => {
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
    syncLinesAndShorthand(toggleLinePost(activeLines, lineId, post, rate, selectedSession, loRuleInput));
  };

  const handleToggleLineLoMode = (lineId: string) => {
    syncLinesAndShorthand(toggleLineLoMode(activeLines, lineId, selectedPosts, rate, selectedSession, loRuleInput));
  };

  const handleShorthandInputChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    unlockSubmission();
    setManualLinesOverride(null);
    setAmountDrafts({});
    setRawText(e.target.value);
  };

  const handleStepLineRate = (lineId: string, direction: -1 | 1) => {
    const updated = stepLineRate(activeLines, lineId, direction, rate, selectedSession, loRuleInput);
    setAmountDrafts((prev) => {
      const next = { ...prev };
      delete next[lineId];
      return next;
    });
    syncLinesAndShorthand(updated);
  };

  const handleToggleLineCurrency = (lineId: string) => {
    const updated = toggleLineCurrency(activeLines, lineId, rate, selectedSession, loRuleInput);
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

  const handleToggleLineSelection = (lineId: string, checked: boolean) => {
    setSelectedLineIds((previous) => {
      const next = new Set(previous);
      if (checked) next.add(lineId);
      else next.delete(lineId);
      return next;
    });
    setConfirmBulkRemove(false);
  };

  const handleSelectAllLines = (checked: boolean) => {
    setSelectedLineIds(checked ? new Set(activeLines.map((line) => line.id)) : new Set());
    setConfirmBulkRemove(false);
  };

  const handleBulkRemoveLines = () => {
    if (selectedLineCount === 0) return;
    syncLinesAndShorthand(activeLines.filter((line) => !selectedLineIds.has(line.id)));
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
      setManualLinesOverride([]);
      setRawText('');
      return;
    }

    const ratio = remaining / totals.netTotalKHR;
    const scaled = activeLines
      .map((l) => {
        if (l.currency === 'USD') {
          const scaledUsd = Math.floor(l.originalAmount * ratio * 100) / 100;
          if (scaledUsd < 0.25) return null;
          return recalcLineSubtotal({ ...l, originalAmount: scaledUsd }, rate, selectedSession, loRuleInput);
        }
        const scaledUnit = Math.floor((l.originalAmount * ratio) / 100) * 100;
        if (scaledUnit < 100) return null;
        return recalcLineSubtotal({ ...l, originalAmount: scaledUnit }, rate, selectedSession, loRuleInput);
      })
      .filter((l): l is OrderLine => l !== null);

    syncLinesAndShorthand(scaled);
  };

  const handleMoveOverflowToCredit = () => {
    setPaymentMode('CREDIT');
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
      setDraftNotice(error instanceof Error ? `Order was not saved: ${error.message}` : 'Order was not saved. Please review the checkout and try again.');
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
      setDraftNotice(recoveryMarkerSaved
        ? ''
        : 'Order submitted, but its recovery marker could not be saved. Verify the order ledger before retrying.');
    }
    setEditingOrderId(null);
    setEditReason('');
    setRolloverSourceId(undefined);
    setManualLinesOverride(null);
    setAmountDrafts({});
    setRawText('');
    onViewInvoice(saved);
  };

  const handleStartEditOrder = (order: BatchOrder) => {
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
  };

  const handleCancelEdit = () => {
    unlockSubmission();
    setEditingOrderId(null);
    setEditReason('');
    setManualLinesOverride(null);
    setAmountDrafts({});
    setRawText(DEFAULT_SAMPLE_INPUT);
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
        <div role="status" className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
          {draftNotice}
        </div>
      )}

      {/* Mobile Entry / Breakdown Tab Switcher (< md) */}
      <div className="grid grid-cols-2 gap-1 rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#f4f6f9] dark:bg-[#161920] p-1 md:hidden">
        <button
          type="button"
          onClick={() => setMobilePane('ENTRY')}
          className={`km-label h-9 rounded-[5px] px-3 text-xs font-semibold ${
            mobilePane === 'ENTRY'
              ? 'bg-[#0066cc] text-white dark:bg-[#1E232D] dark:text-[#C9A86A]'
              : 'text-[#374151] dark:text-[#8B93A1]'
          }`}
        >
          {bi('Ticket Entry', 'បញ្ចូលសំបុត្រ', lang)}
        </button>
        <button
          type="button"
          onClick={() => setMobilePane('BREAKDOWN')}
          className={`km-label h-9 rounded-[5px] px-3 text-xs font-semibold tabular-nums ${
            mobilePane === 'BREAKDOWN'
              ? 'bg-[#0066cc] text-white dark:bg-[#1E232D] dark:text-[#C9A86A]'
              : 'text-[#374151] dark:text-[#8B93A1]'
          }`}
        >
          {bi('Live Breakdown', 'សង្ខេបលម្អិត', lang)} ({activeLines.length})
        </button>
      </div>

      {/* Main POS Entry & Live Breakdown Grid */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-12">
        {/* Left Pane: New Batch Ticket */}
        <div className={`md:col-span-5 space-y-4 ${mobilePane === 'ENTRY' ? 'block' : 'hidden md:block'}`}>
          <div className="ledger-card rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#edf0f5] dark:border-[#262B36] pb-3">
              <h2 className="apple-display km-label text-[15px] font-semibold text-[#111827] dark:text-[#F3F4F6]">
                {editingOrderId
                  ? `${bi('Editing Ticket', 'កែប្រែសំបុត្រ', lang)} #${editingOrderId}`
                  : lang === 'KM'
                  ? 'បញ្ចូលកន្ទុយលេខជាបណ្តុំ'
                  : 'New Batch Ticket'}
              </h2>
              <div className="flex items-center gap-2">
                <span className="font-mono-digits text-[11px] text-[#6b7280] dark:text-[#8B93A1]">
                  {selectedDate} · {selectedSession === 'PM_1630' ? '4:30 PM' : '6:30 PM'}
                </span>
                {editingOrderId && (
                  <button
                    type="button"
                    onClick={handleCancelEdit}
                    className="apple-btn-press h-8 inline-flex items-center gap-1 rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] px-2.5 text-xs font-medium text-[#374151] dark:text-[#D1D5DB]"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    <span>Cancel</span>
                  </button>
                )}
              </div>
            </div>

            {rolloverSourceId && (
              <div className="mt-3 flex items-center justify-between rounded-[6px] border border-[#1F8F7A]/40 bg-[#1F8F7A]/12 px-3 py-2 text-xs font-medium text-[#1F8F7A] dark:text-[#34D399]">
                <span className="km-label">
                  {bi('Rolling over balance from', 'បង្វិលសមតុល្យពីវិក្កយបត្រ', lang)} #{rolloverSourceId}
                </span>
                <button
                  type="button"
                  onClick={() => setRolloverSourceId(undefined)}
                  className="text-xs font-semibold underline"
                >
                  Clear
                </button>
              </div>
            )}

            {/* Buyer / Agent & Payment Mode */}
            <div className="mt-3.5 space-y-3">
              <div>
                <div className="mb-1 flex items-center justify-between gap-2">
                  <label
                    htmlFor="pos-buyer-combobox"
                    className="text-[13px] font-medium text-[#374151] dark:text-[#D1D5DB] km-label"
                  >
                    {lang === 'KM' ? 'អតិថិជន / ភ្នាក់ងារ' : 'Buyer / Agent'}
                  </label>
                  {lang === 'BILINGUAL' && (
                    <span className="km-label text-[11px] text-[#6b7280] dark:text-[#8B93A1]">
                      អតិថិជន / ភ្នាក់ងារ
                    </span>
                  )}
                </div>

                <div className="flex items-stretch gap-1.5">
                  <div ref={buyerComboRef} className="relative min-w-0 flex-1">
                    <button
                      id="pos-buyer-combobox"
                      type="button"
                      aria-expanded={buyerComboOpen}
                      aria-haspopup="listbox"
                      onClick={() => setBuyerComboOpen((o) => !o)}
                      className="h-9 w-full flex items-center justify-between gap-2 rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] px-3 text-left text-[13px] font-medium text-[#111827] dark:text-[#F3F4F6] hover:border-[#0071e3] dark:hover:border-[#C9A86A] focus:border-[#0071e3] dark:focus:border-[#C9A86A] focus:outline-none"
                    >
                      <span className="min-w-0 flex-1 truncate">
                        {selectedBuyer ? selectedBuyer.name : 'Select Buyer / Agent'}
                      </span>
                      <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#6b7280] dark:text-[#8B93A1]" />
                    </button>

                    {buyerComboOpen && (
                      <div className="absolute left-0 right-0 z-40 mt-1 rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] shadow-lg overflow-hidden">
                        <div className="border-b border-[#edf0f5] dark:border-[#262B36] p-2">
                          <div className="relative">
                            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#6b7280] dark:text-[#8B93A1]" />
                            <input
                              type="text"
                              autoFocus
                              value={buyerQuery}
                              onChange={(e) => setBuyerQuery(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Escape') {
                                  setBuyerComboOpen(false);
                                } else if (e.key === 'Enter' && filteredBuyers.length > 0) {
                                  e.preventDefault();
                                  handleSelectBuyer(filteredBuyers[0].id);
                                }
                              }}
                              placeholder="Search name, phone, or code..."
                              className="h-8 w-full rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#f4f6f9] dark:bg-[#1E232D] pl-8 pr-3 text-xs text-[#111827] dark:text-[#F3F4F6] focus:border-[#0071e3] dark:focus:border-[#C9A86A] focus:outline-none"
                            />
                          </div>
                        </div>

                        <ul
                          role="listbox"
                          className="max-h-60 overflow-y-auto divide-y divide-[#edf0f5] dark:divide-[#262B36] p-1"
                        >
                          {filteredBuyers.length === 0 ? (
                            <li className="px-3 py-3 text-center text-xs text-[#6b7280] dark:text-[#8B93A1]">
                              No matching buyer found
                            </li>
                          ) : (
                            filteredBuyers.map((b) => {
                              const isSelected = b.id === selectedBuyer?.id;
                              return (
                                <li key={b.id}>
                                  <button
                                    type="button"
                                    role="option"
                                    aria-selected={isSelected}
                                    onClick={() => handleSelectBuyer(b.id)}
                                    className={`w-full rounded-[5px] px-2.5 py-2 text-left transition-colors flex items-start justify-between gap-2 ${
                                      isSelected
                                        ? 'bg-[#0066cc]/12 text-[#0066cc] dark:bg-[rgba(201,168,106,0.14)] dark:text-[#C9A86A]'
                                        : 'hover:bg-[#f4f6f9] dark:hover:bg-[#1E232D] text-[#111827] dark:text-[#F3F4F6]'
                                    }`}
                                  >
                                    <div className="min-w-0 flex-1">
                                      <div className="text-[13px] font-medium leading-snug break-words">
                                        {b.name}
                                      </div>
                                      <div className="mt-0.5 font-mono-digits text-[11px] text-[#6b7280] dark:text-[#8B93A1]">
                                        {b.role === 'AGENT'
                                          ? 'Agent'
                                          : b.role === 'VIP'
                                          ? 'VIP'
                                          : 'Walk-in'}
                                        {b.phone ? ` · ${b.phone}` : ''} · Disc {b.discountPercent}%
                                      </div>
                                    </div>
                                    {isSelected && (
                                      <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#0066cc] dark:text-[#C9A86A]" />
                                    )}
                                  </button>
                                </li>
                              );
                            })
                          )}
                        </ul>
                      </div>
                    )}
                  </div>

                  {/* Flush-right Edit & + New buttons */}
                  <button
                    type="button"
                    onClick={() => {
                      setEditingBuyerProfile(selectedBuyer ?? null);
                      setBuyerModalOpen(true);
                    }}
                    disabled={!selectedBuyer}
                    aria-label="Edit selected customer"
                    title="Edit selected customer"
                    className="apple-btn-press h-9 w-9 shrink-0 inline-flex items-center justify-center rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] text-[#374151] dark:text-[#D1D5DB] hover:border-[#0066cc] dark:hover:border-[#C9A86A] disabled:opacity-50"
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingBuyerProfile(null);
                      setBuyerModalOpen(true);
                    }}
                    aria-label="Add new customer"
                    title="Add new buyer or agent"
                    className="apple-btn-primary km-label h-9 shrink-0 inline-flex items-center justify-center gap-1 px-2.5 text-xs font-semibold whitespace-nowrap"
                  >
                    <UserPlus className="h-3.5 w-3.5" />
                    <span>{bi('New', 'ថ្មី', lang)}</span>
                  </button>
                </div>

                {/* Single compact terms badge row */}
                {selectedBuyer && (
                  <div className="mt-1.5 inline-flex flex-wrap items-center gap-x-2 gap-y-0.5 rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#f4f6f9] dark:bg-[#1E232D] px-2.5 py-0.5 font-mono-digits text-[11px] font-medium text-[#374151] dark:text-[#D1D5DB]">
                    <span>{bi('Disc', 'កាត់ទឹក', lang)}: {selectedBuyer.discountPercent}%</span>
                    <span aria-hidden="true" className="opacity-40">•</span>
                    <span>2D: {selectedBuyer.rateFactorT2}x</span>
                    <span aria-hidden="true" className="opacity-40">•</span>
                    <span>3D: {selectedBuyer.rateFactorT3}x</span>
                  </div>
                )}
              </div>

              {/* Segmented Payment Mode */}
              <div>
                <div className="mb-1 flex items-center justify-between">
                  <span className="text-[13px] font-medium text-[#374151] dark:text-[#D1D5DB] km-label">
                    {lang === 'KM' ? 'ការទូទាត់' : 'Payment Mode'}
                  </span>
                  {selectedBuyer && (
                    <span className="km-label text-[11px] font-medium text-[#6b7280] dark:text-[#8B93A1]">
                      {bi('Default', 'លំនាំដើម', lang)}:{' '}
                      {selectedBuyer.role === 'WALK_IN'
                        ? bi('Cash', 'លុយសុទ្ធ', lang)
                        : selectedBuyer.role === 'AGENT'
                        ? bi('Credit', 'ជំពាក់', lang)
                        : selectedBuyer.defaultPaymentMode === 'CASH'
                        ? bi('Cash', 'លុយសុទ្ធ', lang)
                        : bi('Credit', 'ជំពាក់', lang)}
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-1 rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#f4f6f9] dark:bg-[#1E232D] p-0.5">
                  <button
                    type="button"
                    onClick={() => setPaymentMode('CASH')}
                    aria-pressed={paymentMode === 'CASH'}
                    className={`apple-btn-press h-8 rounded-[5px] px-3 text-xs font-semibold whitespace-nowrap ${
                      paymentMode === 'CASH'
                        ? 'bg-[#1F8F7A] text-white'
                        : 'text-[#374151] dark:text-[#8B93A1] hover:text-[#111827] dark:hover:text-[#F3F4F6]'
                    }`}
                  >
                    {bi('Cash Paid', 'បង់លុយ', lang)}
                  </button>
                  <button
                    type="button"
                    onClick={() => setPaymentMode('CREDIT')}
                    aria-pressed={paymentMode === 'CREDIT'}
                    className={`apple-btn-press h-8 rounded-[5px] px-3 text-xs font-semibold whitespace-nowrap ${
                      paymentMode === 'CREDIT'
                        ? 'bg-[#D97706] text-white'
                        : 'text-[#374151] dark:text-[#8B93A1] hover:text-[#111827] dark:hover:text-[#F3F4F6]'
                    }`}
                  >
                    {bi('Credit', 'ជំពាក់', lang)}
                  </button>
                </div>
              </div>
            </div>

            {/* Budget Cap Progress Meter */}
            {selectedBuyer && selectedBuyer.sessionBudgetLimitKHR !== null && (
              <div
                className={`mt-3.5 rounded-[6px] border p-3 ${
                  buyerSessionStats.overByKHR > 0
                    ? 'border-[#DC2626]/50 bg-[#DC2626]/10'
                    : 'border-[#dce1e8] dark:border-[#262B36] bg-[#f4f6f9] dark:bg-[#1E232D]'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-medium text-[#111827] dark:text-[#F3F4F6]">
                    {bi('Session Budget Cap', 'កម្រិតថវិកាវគ្គ', lang)}
                  </span>
                  <span className="font-mono-digits font-semibold text-[#111827] dark:text-[#F3F4F6]">
                    {formatKHR(buyerSessionStats.projectedTotalKHR)} /{' '}
                    {formatKHR(selectedBuyer.sessionBudgetLimitKHR)}
                  </span>
                </div>
                <div className="mt-1.5 h-2 w-full overflow-hidden rounded-[3px] bg-[#dce1e8] dark:bg-[#0F1115]">
                  <div
                    className={`h-full transition-all ${
                      buyerSessionStats.overByKHR > 0
                        ? 'bg-[#DC2626]'
                        : budgetPct >= 80
                        ? 'bg-[#D97706]'
                        : 'bg-[#1F8F7A]'
                    }`}
                    style={{ width: `${budgetPct}%` }}
                  />
                </div>
                <div className="mt-1.5 text-[11px] text-[#6b7280] dark:text-[#8B93A1] tabular-nums">
                  Prior: {formatKHR(buyerSessionStats.alreadySpentKHR)} · Remaining:{' '}
                  {formatKHR(buyerSessionStats.remainingBeforeDraftKHR)}
                </div>

                {buyerSessionStats.overByKHR > 0 && (
                  <div className="mt-2.5 space-y-2 border-t border-[#DC2626]/30 pt-2">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-[#DC2626] dark:text-[#F87171]">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                      <span>Exceeds cap by {formatKHR(buyerSessionStats.overByKHR)}</span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={handleCapToRemainingBudget}
                        className="apple-btn-press h-8 rounded-[6px] bg-[#DC2626] px-2.5 text-xs font-semibold text-white hover:bg-[#b91c1c]"
                      >
                        Cap to Remaining ({formatKHR(buyerSessionStats.remainingBeforeDraftKHR)})
                      </button>
                      {selectedBuyer.allowCreditOverflow && paymentMode !== 'CREDIT' && (
                        <button
                          type="button"
                          onClick={handleMoveOverflowToCredit}
                          className="apple-btn-press h-8 rounded-[6px] border border-[#D97706]/60 bg-[#D97706]/14 px-2.5 text-xs font-semibold text-[#b45309] dark:text-[#F59E0B]"
                        >
                          Move to Credit
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Target Posts Selector (PM: ហូ, A, B, C, D, F, I, N, Lo | EV: A, B, C, D, Lo) */}
            <div className="mt-4">
              <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                <span className="text-[13px] font-medium text-[#374151] dark:text-[#D1D5DB] km-label">
                  {lang === 'KM' ? 'ជ្រើសរើសប៉ុស្តិ៍' : 'Target Posts'}{' '}
                  <span className="font-mono-digits text-[11px] text-[#6b7280] dark:text-[#8B93A1]">
                    ({targetMode === 'LO'
                      ? `Lo · ${loSlot2D}×2D / ${loSlot3D}×3D`
                      : `${selectedPosts.length} ${bi('active', 'សកម្ម', lang)}`})
                  </span>
                </span>
                <div className="flex flex-wrap items-center gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      setManualLinesOverride(null);
                      setTargetMode('CHANNEL');
                      setSelectedPosts([...ABCD_POSTS]);
                    }}
                    className="apple-btn-press h-7 rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] px-2 text-[11px] font-semibold text-[#374151] dark:text-[#D1D5DB] hover:border-[#0066cc] dark:hover:border-[#C9A86A]"
                  >
                    {selectedSession === 'EV_1830' ? 'ABCD (4)' : 'ABCD'}
                  </button>
                  {selectedSession === 'PM_1630' && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setManualLinesOverride(null);
                          setTargetMode('CHANNEL');
                          setSelectedPosts([...FIN_POSTS]);
                        }}
                        className="apple-btn-press h-7 rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] px-2 text-[11px] font-semibold text-[#374151] dark:text-[#D1D5DB] hover:border-[#0066cc] dark:hover:border-[#C9A86A]"
                      >
                        FIN
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setManualLinesOverride(null);
                          setTargetMode('CHANNEL');
                          setSelectedPosts([...sessionPosts]);
                        }}
                        className="apple-btn-press km-label h-7 rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] px-2 text-[11px] font-semibold text-[#374151] dark:text-[#D1D5DB] hover:border-[#0066cc] dark:hover:border-[#C9A86A]"
                      >
                        {bi('All (8)', 'ទាំង ៨', lang)}
                      </button>
                    </>
                  )}
                </div>
              </div>

              <div
                className={`grid gap-1 ${
                  selectedSession === 'PM_1630' ? 'grid-cols-5 sm:grid-cols-9' : 'grid-cols-5'
                }`}
              >
                {sessionPosts.map((post) => {
                  const active = targetMode === 'CHANNEL' && selectedPosts.includes(post);
                  return (
                    <button
                      key={post}
                      type="button"
                      onClick={() => togglePost(post)}
                      aria-pressed={active}
                      title={POST_LABELS[post].en}
                      className={`apple-btn-press km-label h-9 rounded-[6px] border text-sm font-medium whitespace-nowrap ${
                        active
                          ? 'border-[#0066cc] bg-[#0066cc] text-white dark:border-[#C9A86A] dark:bg-[rgba(201,168,106,0.14)] dark:text-[#C9A86A]'
                          : 'border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] text-[#374151] dark:text-[#8B93A1] hover:text-[#111827] dark:hover:text-[#F3F4F6]'
                      }`}
                    >
                      {POST_LABELS[post].short}
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={() => {
                    setManualLinesOverride(null);
                    setAmountDrafts({});
                    setTargetMode((m) => (m === 'LO' ? 'CHANNEL' : 'LO'));
                  }}
                  aria-pressed={targetMode === 'LO'}
                  title={`Lo (ឡូ) · ${loSlot2D}× 2D / ${loSlot3D}× 3D`}
                  className={`apple-btn-press h-9 rounded-[6px] border text-sm font-medium whitespace-nowrap ${
                    targetMode === 'LO'
                      ? 'border-[#1F8F7A] bg-[#1F8F7A] text-white dark:border-[#C9A86A] dark:bg-[rgba(201,168,106,0.14)] dark:text-[#C9A86A]'
                      : 'border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] text-[#374151] dark:text-[#8B93A1] hover:text-[#111827] dark:hover:text-[#F3F4F6]'
                  }`}
                >
                  Lo
                </button>
              </div>
            </div>

            {/* Shorthand Multi-Line Textarea + Docked Helper Bar */}
            <div className="mt-4">
              <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor="shorthand-batch-input"
                  className="text-[13px] font-medium text-[#374151] dark:text-[#D1D5DB] km-label"
                >
                  {lang === 'KM' ? 'បញ្ចូលលេខជាបណ្តុំ' : 'Batch Shorthand Entry'}
                </label>
                <div className="flex items-center gap-1.5">
                  <div
                    title="Default currency for plain numbers without $"
                    className="inline-flex rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#f4f6f9] dark:bg-[#1E232D] p-0.5 text-[11px] font-semibold"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setManualLinesOverride(null);
                        setInputCurrency('KHR');
                        setQuickDefaultRate((prev) =>
                          prev.currency === 'KHR' ? prev : { currency: 'KHR', originalAmount: 500 }
                        );
                      }}
                      className={`apple-btn-press h-6 rounded-[4px] px-2 ${
                        inputCurrency === 'KHR'
                          ? 'bg-[#0066cc] text-white dark:bg-[rgba(201,168,106,0.14)] dark:text-[#C9A86A]'
                          : 'text-[#374151] dark:text-[#8B93A1]'
                      }`}
                    >
                      KHR ៛
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setManualLinesOverride(null);
                        setInputCurrency('USD');
                        setQuickDefaultRate((prev) =>
                          prev.currency === 'USD' ? prev : { currency: 'USD', originalAmount: 1 }
                        );
                      }}
                      className={`apple-btn-press h-6 rounded-[4px] px-2 ${
                        inputCurrency === 'USD'
                          ? 'bg-[#0066cc] text-white dark:bg-[rgba(201,168,106,0.14)] dark:text-[#C9A86A]'
                          : 'text-[#374151] dark:text-[#8B93A1]'
                      }`}
                    >
                      USD $
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      unlockSubmission();
                      setManualLinesOverride(null);
                      setAmountDrafts({});
                      setRawText(DEFAULT_SAMPLE_INPUT);
                    }}
                    className="apple-btn-press h-7 rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] px-2 text-[11px] font-semibold text-[#0066cc] dark:text-[#C9A86A]"
                  >
                    Sample
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      unlockSubmission();
                      setManualLinesOverride(null);
                      setAmountDrafts({});
                      setRawText('');
                    }}
                    className="apple-btn-press h-7 rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] px-2 text-[11px] font-semibold text-[#374151] dark:text-[#D1D5DB]"
                  >
                    Clear
                  </button>
                </div>
              </div>

              <textarea
                ref={textareaRef}
                id="shorthand-batch-input"
                aria-label="Batch ticket shorthand entry"
                rows={6}
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                value={rawText}
                onChange={handleShorthandInputChange}
                onKeyDown={handleShorthandKeyDown}
                aria-keyshortcuts="F2 Escape Control+Enter Meta+Enter"
                aria-describedby="pos-shortcut-hint"
                placeholder={`213x100B\n11-500A\n888-500BCD\n988x200CD\n542`}
                className="font-mono-digits block w-full rounded-t-[6px] rounded-b-none border border-[#dce1e8] dark:border-[#262B36] bg-[#f4f6f9] dark:bg-[#1E232D] p-3 text-base font-medium leading-relaxed text-[#111827] dark:text-[#F3F4F6] focus:border-[#0071e3] dark:focus:border-[#C9A86A] focus:bg-white dark:focus:bg-[#1E232D] focus:outline-none"
              />

              {/* Seamlessly Docked Quick-Symbol & Quick-Bet Helper Bar */}
              <div className="space-y-1.5 rounded-b-[6px] border border-t-0 border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#161920] px-2.5 py-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1">
                    {[
                      { label: '000', insert: '000', hint: 'Fast 000' },
                      { label: 'x (Perm)', insert: 'x', hint: 'Expand permutations (/ or *)' },
                      { label: '- (Bet)', insert: '-', hint: 'Number-Bet separator' },
                      { label: '~ (Seq)', insert: '~', hint: 'Sequence e.g. 20~29-500' },
                      { label: '$', insert: '$', hint: 'USD unit bet' },
                    ].map((btn) => (
                      <button
                        key={btn.label}
                        type="button"
                        title={btn.hint}
                        onClick={() => insertTokenAtCursor(btn.insert)}
                        className="apple-btn-press h-7 rounded-[5px] border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#1E232D] px-2 font-mono-digits text-[11px] font-medium text-[#111827] dark:text-[#D1D5DB] hover:border-[#0066cc] dark:hover:border-[#C9A86A]"
                      >
                        {btn.label}
                      </button>
                    ))}
                  </div>
                  <span id="pos-shortcut-hint" className="text-[11px] font-mono-digits text-[#6b7280] dark:text-[#8B93A1]">
                    F2 focus · Esc leave · / or * → x · Ctrl/⌘ + Enter issue
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-1 border-t border-[#edf0f5] dark:border-[#262B36] pt-1.5">
                  <span className="km-label mr-1 text-[11px] font-medium text-[#6b7280] dark:text-[#8B93A1]">
                    {bi('Quick Bet', 'ចាក់រហ័ស', lang)}:
                  </span>
                  {(
                    [
                      { label: '100', currency: 'KHR', originalAmount: 100 },
                      { label: '500', currency: 'KHR', originalAmount: 500 },
                      { label: '1,000', currency: 'KHR', originalAmount: 1000 },
                      { label: '2,000', currency: 'KHR', originalAmount: 2000 },
                      { label: '10k', currency: 'KHR', originalAmount: 10000 },
                      { label: '1$', currency: 'USD', originalAmount: 1 },
                      { label: '5$', currency: 'USD', originalAmount: 5 },
                    ] as const
                  ).map((opt) => {
                    const active =
                      quickDefaultRate.currency === opt.currency &&
                      quickDefaultRate.originalAmount === opt.originalAmount;
                    return (
                      <button
                        key={opt.label}
                        type="button"
                        aria-pressed={active}
                        title={`Set default quick bet to ${opt.label} for unpriced lines`}
                        onClick={() => {
                          setManualLinesOverride(null);
                          setQuickDefaultRate({
                            currency: opt.currency,
                            originalAmount: opt.originalAmount,
                          });
                        }}
                        className={`apple-btn-press h-6 rounded-[4px] border px-1.5 font-mono-digits text-[11px] font-normal ${
                          active
                            ? 'border-[#0066cc] bg-[#0066cc] text-white dark:border-[#C9A86A] dark:bg-[rgba(201,168,106,0.16)] dark:text-[#C9A86A]'
                            : 'border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#1E232D] text-[#374151] dark:text-[#9CA3AF] hover:text-[#111827] dark:hover:text-[#F3F4F6]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Live Validation & Pinned Posts Status Bar */}
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#f4f6f9] dark:bg-[#1E232D] px-3 py-1.5 text-xs font-mono-digits">
                <div className="flex flex-wrap items-center gap-2.5">
                  <span className="km-label font-semibold text-[#1F8F7A] dark:text-[#34D399]">
                    {activeLines.length} {bi(activeLines.length === 1 ? 'valid line' : 'valid lines', 'ជួរត្រឹមត្រូវ', lang)}
                  </span>
                  {parsedBatch.errors.length > 0 && !manualLinesOverride && (
                    <span className="km-label font-semibold text-[#DC2626] dark:text-[#F87171]">
                      {parsedBatch.errors.length} {bi('invalid', 'ខុសទម្រង់', lang)}
                    </span>
                  )}
                  <span className="km-label text-[#6b7280] dark:text-[#8B93A1]">
                    {totals.totalExpandedEntries} {bi('bets', 'ក្បាល', lang)}
                  </span>
                </div>
                <span className="km-label rounded-[4px] border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] px-1.5 py-0.5 text-[11px] font-medium text-[#374151] dark:text-[#D1D5DB]">
                  {bi('Pin Posts', 'ប៉ុស្តិ៍ជាប់', lang)}:{' '}
                  {parsedBatch.pinnedMode === 'LO'
                    ? 'Lo'
                    : parsedBatch.pinnedPosts.map(formatPostBadge).join('') || '—'}
                </span>
              </div>

              {parsedBatch.errors.length > 0 && !manualLinesOverride && (
                <div role="alert" aria-live="assertive" className="mt-2 rounded-[6px] border border-[#DC2626]/45 bg-[#DC2626]/10 p-2.5 text-xs text-[#DC2626] dark:text-[#FCA5A5] space-y-1">
                  {parsedBatch.errors.map((err) => (
                    <div key={err.lineNumber} className="font-medium">
                      Line {err.lineNumber} (“{err.rawLine}”): {err.error}
                    </div>
                  ))}
                </div>
              )}

              {editingOrderId && (
                <div className="mt-3">
                  <label
                    htmlFor="edit-revision-reason"
                    className="mb-1 block text-xs font-medium text-[#374151] dark:text-[#D1D5DB]"
                  >
                    {bi('Revision Note (Audit Trail)', 'មូលហេតុនៃការកែប្រែ', lang)}
                  </label>
                  <input
                    id="edit-revision-reason"
                    type="text"
                    value={editReason}
                    onChange={(e) => setEditReason(e.target.value)}
                    placeholder="e.g. Buyer adjusted bet or post"
                    className="h-9 w-full rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] px-3 text-[13px] text-[#111827] dark:text-[#F3F4F6] focus:border-[#0071e3] dark:focus:border-[#C9A86A] focus:outline-none"
                  />
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Right Pane: Live Ticket Breakdown & Checkout */}
        <div className={`md:col-span-7 flex flex-col ${mobilePane === 'BREAKDOWN' ? 'block' : 'hidden md:flex'}`}>
          <div className="ledger-card flex-1 rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] flex flex-col">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#edf0f5] dark:border-[#262B36] px-4 py-3">
              <div>
                <h2 className="apple-display km-label text-[15px] font-semibold text-[#111827] dark:text-[#F3F4F6]">
                  {lang === 'KM' ? 'សង្ខេបលម្អិតសំបុត្រ' : 'Live Ticket Breakdown'}
                </h2>
                <p className="km-label text-[11px] text-[#6b7280] dark:text-[#8B93A1] tabular-nums">
                  {activeLines.length} {bi('lines', 'ជួរ', lang)} · {totals.totalExpandedEntries} {bi('bets', 'ក្បាល', lang)}
                </p>
              </div>
              <div className="font-mono-digits text-xs text-[#6b7280] dark:text-[#8B93A1]">
                1 USD = {rate.toLocaleString()} KHR
              </div>
            </div>

            {activeLines.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#edf0f5] dark:border-[#262B36] px-4 py-1.5">
                <label className="km-label inline-flex min-h-7 items-center gap-2 text-xs font-medium text-[#374151] dark:text-[#D1D5DB]">
                  <input
                    type="checkbox"
                    checked={allActiveLinesSelected}
                    onChange={(event) => handleSelectAllLines(event.target.checked)}
                    aria-label="Select all ticket lines"
                    className="h-3.5 w-3.5 accent-[#0066cc] dark:accent-[#C9A86A]"
                  />
                  {bi('Select all', 'ជ្រើសទាំងអស់', lang)}
                  <span className="font-mono-digits text-[#6b7280] dark:text-[#8B93A1]">
                    {selectedLineCount > 0 ? `${selectedLineCount} ${bi('selected', 'បានជ្រើស', lang)}` : ''}
                  </span>
                </label>
                {selectedLineCount > 0 && (
                  <div className="flex flex-wrap items-center gap-2">
                    {confirmBulkRemove ? (
                      <>
                        <span role="status" className="text-xs text-[#991B1B] dark:text-[#FCA5A5]">
                          Remove {selectedLineCount} selected line{selectedLineCount === 1 ? '' : 's'}?
                        </span>
                        <button type="button" onClick={() => setConfirmBulkRemove(false)} className="apple-btn-press h-7 rounded-[5px] border border-[#dce1e8] dark:border-[#262B36] px-2 text-xs font-medium text-[#374151] dark:text-[#D1D5DB]">{bi('Cancel', 'បោះបង់', lang)}</button>
                        <button type="button" onClick={handleBulkRemoveLines} className="apple-btn-press h-7 rounded-[5px] bg-[#DC2626] px-2.5 text-xs font-semibold text-white">{bi('Confirm remove', 'បញ្ជាក់លុប', lang)}</button>
                      </>
                    ) : (
                      <button type="button" onClick={() => setConfirmBulkRemove(true)} className="apple-btn-press h-7 inline-flex items-center gap-1 rounded-[5px] border border-[#DC2626]/40 px-2.5 text-xs font-medium text-[#DC2626] dark:text-[#F87171]">
                        <Trash2 className="h-3 w-3" /> {bi('Remove selected', 'លុបជួរបានជ្រើស', lang)}
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}

            {activeLines.length === 0 ? (
              <div className="km-label flex-1 px-5 py-12 text-center text-sm text-[#6b7280] dark:text-[#8B93A1]">
                {bi('Enter numbers on the left (e.g.', 'សូមវាយលេខនៅខាងឆ្វេង (ឧ.', lang)}{' '}
                <span className="font-mono-digits font-medium text-[#111827] dark:text-[#F3F4F6]">
                  213x100B
                </span>
                ,{' '}
                <span className="font-mono-digits font-medium text-[#111827] dark:text-[#F3F4F6]">
                  888-500BCD
                </span>
                {lang === 'KM' ? ' ឬ ' : ', or '}
                <span className="font-mono-digits font-medium text-[#111827] dark:text-[#F3F4F6]">
                  542
                </span>
                {bi(') to preview rows and totals.', ') ដើម្បីមើលតារាងសង្ខេប។', lang)}
              </div>
            ) : (
              <div className="flex-1 overflow-x-auto px-3 sm:px-4">
                <table className="w-full min-w-[460px] border-collapse text-left">
                  <thead>
                    <tr className="km-label border-b border-[#dce1e8] dark:border-[#262B36] text-[11px] font-semibold uppercase tracking-wider text-[#6b7280] dark:text-[#8B93A1]">
                      <th className="w-7 py-2 pr-1"><span className="sr-only">Select</span></th>
                      <th className="py-2 pr-2">{bi('Number', 'លេខ', lang)}</th>
                      <th className="py-2 px-2">{bi('Posts', 'ប៉ុស្តិ៍', lang)}</th>
                      <th className="py-2 px-2">{bi('Bet', 'ទឹកប្រាក់', lang)}</th>
                      <th className="py-2 pl-2 text-right">{bi('Subtotal', 'សរុប', lang)}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#edf0f5] dark:divide-[#262B36]">
                    {activeLines.map((line) => {
                      const isExpandedOpen = Boolean(expandedLineIds[line.id]);
                      const isLo = line.allocationMode === 'LO';
                      const displayAmountValue =
                        amountDrafts[line.id] ??
                        (line.currency === 'USD'
                          ? `${line.originalAmount}$`
                          : line.originalAmount.toLocaleString('en-US'));

                      return (
                        <React.Fragment key={line.id}>
                          <tr className="h-[40px] hover:bg-[#f4f6f9]/70 dark:hover:bg-[#1E232D]/50 transition-colors">
                            <td className="py-1 pr-1 align-middle">
                              <input type="checkbox" checked={selectedLineIds.has(line.id)} onChange={(event) => handleToggleLineSelection(line.id, event.target.checked)} aria-label={`Select line ${line.normalizedCode}`} className="h-3.5 w-3.5 accent-[#0066cc] dark:accent-[#C9A86A]" />
                            </td>
                            {/* 1. 500-weight monospace number + [▾ N] perm expander pill */}
                            <td className="py-1 pr-2 whitespace-nowrap align-middle">
                              <div className="flex items-center gap-1.5">
                                <span className="font-mono-digits text-[15px] font-medium text-[#111827] dark:text-[#F3F4F6]">
                                  {line.normalizedCode}
                                </span>
                                {line.expandedNumbers.length > 1 && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setExpandedLineIds((prev) => ({
                                        ...prev,
                                        [line.id]: !prev[line.id],
                                      }))
                                    }
                                    aria-expanded={isExpandedOpen}
                                    title="Expand or collapse permutations"
                                    className="apple-btn-press inline-flex items-center gap-0.5 rounded-[5px] bg-[#f4f6f9] dark:bg-[#1E232D] px-1.5 py-0.5 font-mono-digits text-xs font-medium text-[#0066cc] dark:text-[#C9A86A]"
                                  >
                                    {isExpandedOpen ? (
                                      <ChevronUp className="h-3 w-3" />
                                    ) : (
                                      <ChevronDown className="h-3 w-3" />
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
                                    className="rounded-[4px] bg-[#0066cc]/10 dark:bg-[rgba(201,168,106,0.12)] px-1 py-0.5 text-[10px] font-medium text-[#0066cc] dark:text-[#C9A86A]"
                                  >
                                    Pin
                                  </span>
                                )}
                              </div>
                            </td>

                            {/* 2. Compact inline chips (session-aware) + [Lo] pill */}
                            <td className="py-1 px-2 whitespace-nowrap align-middle">
                              <div className="inline-flex items-center gap-0.5">
                                {sessionPosts.map((p) => {
                                  const isActive = !isLo && line.posts.includes(p);
                                  return (
                                    <button
                                      key={p}
                                      type="button"
                                      onClick={() => handleToggleLinePost(line.id, p)}
                                      aria-pressed={isActive}
                                      title={POST_LABELS[p].en}
                                      className={`apple-btn-press km-label h-6 min-w-[22px] px-1 inline-flex items-center justify-center rounded-[5px] text-xs font-medium transition-colors ${
                                        isActive
                                          ? 'bg-[#0066cc] text-white dark:bg-[rgba(201,168,106,0.16)] dark:text-[#C9A86A]'
                                          : 'text-[#9ca3af] dark:text-[#5B6475] hover:text-[#111827] dark:hover:text-[#D1D5DB]'
                                      }`}
                                    >
                                      {POST_LABELS[p].short}
                                    </button>
                                  );
                                })}

                                <button
                                  type="button"
                                  onClick={() => handleToggleLineLoMode(line.id)}
                                  aria-pressed={isLo}
                                  title="Toggle Lo (ឡូ) multi-hit S1 pool"
                                  className={`apple-btn-press ml-1 h-6 px-1.5 inline-flex items-center justify-center gap-1 rounded-[5px] text-xs font-medium transition-colors ${
                                    isLo
                                      ? 'bg-[#1F8F7A] text-white dark:bg-[rgba(201,168,106,0.16)] dark:text-[#C9A86A]'
                                      : 'text-[#9ca3af] dark:text-[#5B6475] hover:text-[#111827] dark:hover:text-[#D1D5DB]'
                                  }`}
                                >
                                  <span>Lo</span>
                                  {isLo && (
                                    <span className="font-mono-digits text-[10px] opacity-90">
                                      ×{line.loSlotCount ?? (line.skuTier === 'TIER_3' ? loSlot3D : loSlot2D)}
                                    </span>
                                  )}
                                </button>

                                {!isLo && line.posts.length === 0 && (
                                  <span className="ml-1 text-[11px] font-medium text-[#DC2626] dark:text-[#F87171]">
                                    Pick post
                                  </span>
                                )}
                              </div>
                            </td>

                            {/* 3. Inline 400-weight bet input + compact step & currency toggle */}
                            <td className="py-1 px-2 whitespace-nowrap align-middle">
                              <div className="inline-flex h-7 items-center gap-0.5 rounded-[5px] bg-[#f4f6f9] dark:bg-[#1E232D] px-0.5">
                                <button
                                  type="button"
                                  onClick={() => handleStepLineRate(line.id, -1)}
                                  aria-label={`Decrease bet for ${line.normalizedCode}`}
                                  className="apple-btn-press h-6 w-5 inline-flex items-center justify-center text-[#6b7280] dark:text-[#8B93A1] hover:text-[#111827] dark:hover:text-[#F3F4F6] rounded-[4px]"
                                >
                                  <Minus className="h-3 w-3" />
                                </button>

                                <input
                                  type="text"
                                  aria-label={`Unit bet for ${line.normalizedCode}`}
                                  value={displayAmountValue}
                                  onChange={(e) => handleInlineAmountChange(line, e.target.value)}
                                  onBlur={() => handleInlineAmountBlur(line.id)}
                                  className="font-mono-digits h-6 w-14 bg-transparent px-1 text-center text-xs font-normal text-[#111827] dark:text-[#F3F4F6] focus:outline-none"
                                />

                                <button
                                  type="button"
                                  onClick={() => handleToggleLineCurrency(line.id)}
                                  title="Switch currency KHR / USD"
                                  className={`apple-btn-press h-5 rounded-[4px] px-1 font-mono text-[10px] font-medium ${
                                    line.currency === 'USD'
                                      ? 'bg-[#1F8F7A]/20 text-[#1F8F7A] dark:text-[#34D399]'
                                      : 'bg-[#e5e7eb] dark:bg-[#262B36] text-[#374151] dark:text-[#D1D5DB]'
                                  }`}
                                >
                                  {line.currency === 'USD' ? '$' : '៛'}
                                </button>

                                <button
                                  type="button"
                                  onClick={() => handleStepLineRate(line.id, 1)}
                                  aria-label={`Increase bet for ${line.normalizedCode}`}
                                  className="apple-btn-press h-6 w-5 inline-flex items-center justify-center text-[#6b7280] dark:text-[#8B93A1] hover:text-[#111827] dark:hover:text-[#F3F4F6] rounded-[4px]"
                                >
                                  <Plus className="h-3 w-3" />
                                </button>
                              </div>
                            </td>

                            {/* 4. Right-aligned 500-weight subtotal + subtle delete */}
                            <td className="py-1 pl-2 whitespace-nowrap text-right align-middle">
                              <div className="inline-flex items-center justify-end gap-1.5">
                                <span className="font-mono-digits text-[13px] font-medium text-[#111827] dark:text-[#F3F4F6]">
                                  {formatKHR(line.lineGrossKHR)}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteLine(line.id)}
                                  aria-label={`Remove line ${line.normalizedCode}`}
                                  className="apple-btn-press h-6 w-6 inline-flex items-center justify-center rounded-[5px] text-[#6b7280] dark:text-[#8B93A1] hover:bg-[#DC2626]/12 hover:text-[#DC2626] dark:hover:text-[#F87171]"
                                >
                                  ×
                                </button>
                              </div>
                            </td>
                          </tr>

                          {/* Inline Expanded Permutations Sub-row */}
                          {isExpandedOpen && line.expandedNumbers.length > 1 && (
                            <tr className="bg-[#f4f6f9]/60 dark:bg-[#0F1115]">
                              <td colSpan={5} className="px-2 py-1.5">
                                <div className="flex flex-wrap gap-1">
                                  {line.expandedNumbers.map((num) => (
                                    <span
                                      key={num}
                                      className="font-mono-digits rounded-[5px] bg-white dark:bg-[#1E232D] px-2 py-0.5 text-xs font-medium text-[#111827] dark:text-[#F3F4F6]"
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
            <div className="sticky bottom-0 z-10 mt-auto border-t border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#161920] rounded-b-[6px] p-4 space-y-2.5">
              <div className="space-y-1">
                <div className="flex justify-between text-[13px] text-[#374151] dark:text-[#D1D5DB]">
                  <span>{bi('Gross Total', 'សរុបដើម', lang)}</span>
                  <span className="font-mono-digits font-medium text-[#111827] dark:text-[#F3F4F6]">
                    {formatKHR(totals.grossTotalKHR)} · {formatUSD(totals.grossTotalKHR, rate)}
                  </span>
                </div>
                <div className="flex justify-between text-[13px] text-[#374151] dark:text-[#D1D5DB]">
                  <span className="km-label">
                    {bi('Discount', 'កាត់ទឹក', lang)} ({selectedBuyer?.discountPercent ?? 0}%)
                  </span>
                  <span className="font-mono-digits font-medium text-[#1F8F7A] dark:text-[#34D399]">
                    -{formatKHR(totals.discountAmountKHR)}
                  </span>
                </div>
                <div className="flex flex-wrap items-baseline justify-between gap-2 border-t border-[#dce1e8] dark:border-[#262B36] pt-2">
                  <span className="text-sm font-semibold text-[#111827] dark:text-[#F3F4F6] km-label">
                    {bi('Net Payable', 'សរុបត្រូវបង់', lang)}
                  </span>
                  <div className="text-right">
                    <div className="apple-display font-mono-digits text-2xl font-semibold text-[#111827] dark:text-[#F3F4F6]">
                      {formatMoney(totals.netTotalKHR, rate, settings.currencyDisplay)}
                    </div>
                    {settings.currencyDisplay !== 'BOTH' && (
                      <div className="font-mono-digits text-[11px] text-[#6b7280] dark:text-[#8B93A1]">
                        {formatUSD(totals.netTotalKHR, rate)} · {formatKHR(totals.netTotalKHR)}
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {isLocked && (
                <div className="flex items-center gap-2 rounded-[6px] border border-[#DC2626]/45 bg-[#DC2626]/10 px-3 py-2 text-xs font-semibold text-[#DC2626] dark:text-[#F87171]">
                  <XCircle className="h-4 w-4 shrink-0" />
                  <span>
                    Session is LOCKED past cutoff. Enable Override in the session bar to save or edit tickets.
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
                onClick={handleSaveAndIssue}
                aria-keyshortcuts="Control+Enter Meta+Enter"
                className="apple-btn-primary pos-primary-action w-full inline-flex items-center justify-center gap-2 px-5 text-sm font-semibold disabled:cursor-not-allowed disabled:bg-[#d2d2d7] dark:disabled:bg-[#262B36] disabled:text-[#6b7280] dark:disabled:text-[#8B93A1]"
              >
                <Receipt className="h-4 w-4" />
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
        </div>
      </div>

      {/* Session Tickets & Audit Trail */}
      <section className="ledger-card rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] p-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#edf0f5] dark:border-[#262B36] pb-3">
          <div>
            <h3 className="apple-display text-[15px] font-semibold text-[#111827] dark:text-[#F3F4F6]">
              {lang === 'KM' ? 'បញ្ជីសំបុត្រ និងប្រវត្តិកែប្រែ' : 'Session Tickets & Audit Trail'}
            </h3>
            <p className="text-[11px] text-[#6b7280] dark:text-[#8B93A1] tabular-nums">
              {sessionOrders.length} total records in {selectedDate} ·{' '}
              {selectedSession === 'PM_1630' ? '4:30 PM Afternoon' : '6:30 PM Evening'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#6b7280] dark:text-[#8B93A1]" />
              <input
                type="text"
                value={orderSearch}
                onChange={(e) => setOrderSearch(e.target.value)}
                placeholder={bi('Search #ID, buyer, number...', 'ស្វែងរកលេខវិក្កយបត្រ ឬឈ្មោះ...', lang)}
                className="h-8 rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] pl-8 pr-3 text-xs text-[#111827] dark:text-[#F3F4F6] focus:border-[#0071e3] dark:focus:border-[#C9A86A] focus:outline-none"
              />
            </div>

            <div className="flex items-center gap-0.5 rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#f4f6f9] dark:bg-[#1E232D] p-0.5">
              {(['ALL', 'ACTIVE', 'CREDIT', 'VOIDED'] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setOrderFilter(tab)}
                  className={`apple-btn-press km-label h-7 rounded-[5px] px-2.5 text-[11px] font-semibold ${
                    orderFilter === tab
                      ? 'bg-[#0066cc] text-white dark:bg-[rgba(201,168,106,0.14)] dark:text-[#C9A86A] dark:border dark:border-[#C9A86A]/45'
                      : 'text-[#374151] dark:text-[#8B93A1] hover:text-[#111827] dark:hover:text-[#F3F4F6]'
                  }`}
                >
                  {tab === 'ALL'
                    ? bi('All', 'ទាំងអស់', lang)
                    : tab === 'ACTIVE'
                    ? bi('Active', 'សកម្ម', lang)
                    : tab === 'CREDIT'
                    ? bi('Credit', 'ជំពាក់', lang)
                    : bi('Voided', 'បានលុប', lang)}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="mt-2 overflow-x-auto">
          <table className="w-full min-w-[760px] text-left text-[13px]">
            <thead>
              <tr className="km-label border-b border-[#dce1e8] dark:border-[#262B36] text-[11px] font-semibold uppercase tracking-wider text-[#6b7280] dark:text-[#8B93A1]">
                <th className="py-2 pr-3">{bi('Ticket #', 'លេខសំបុត្រ', lang)}</th>
                <th className="py-2 pr-3">{bi('Buyer', 'អតិថិជន', lang)}</th>
                <th className="py-2 pr-3">{bi('Lines Summary', 'សង្ខេបលេខ', lang)}</th>
                <th className="py-2 pr-3">{bi('Payment', 'ការទូទាត់', lang)}</th>
                <th className="py-2 pr-3 text-right">{bi('Net Payable', 'សរុបត្រូវបង់', lang)}</th>
                <th className="py-2 text-right">{bi('Actions', 'សកម្មភាព', lang)}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#edf0f5] dark:divide-[#262B36]">
              {filteredOrders.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-6 text-center text-xs text-[#6b7280] dark:text-[#8B93A1]">
                    No tickets match this filter in the active session.
                  </td>
                </tr>
              ) : (
                filteredOrders.map((o) => (
                  <tr
                    key={o.id}
                    className={`min-h-[36px] ${
                      o.status === 'VOIDED'
                        ? 'bg-[#DC2626]/5 text-[#8B93A1]'
                        : 'hover:bg-[#f4f6f9] dark:hover:bg-[#1E232D]/70'
                    }`}
                  >
                    <td className="py-1.5 pr-3 align-middle whitespace-nowrap">
                      <span className="font-mono-digits font-semibold text-[#111827] dark:text-[#F3F4F6]">
                        #{o.id}
                      </span>
                      {o.version > 1 && (
                        <span className="ml-1.5 text-[11px] font-semibold text-[#D97706]">
                          v{o.version}
                        </span>
                      )}
                      <span className="ml-2 text-[11px] text-[#6b7280] dark:text-[#8B93A1] tabular-nums">
                        {formatTimeShort(o.createdAt)}
                      </span>
                    </td>
                    <td className="py-1.5 pr-3 align-middle whitespace-nowrap">
                      <span className="font-medium text-[#111827] dark:text-[#F3F4F6]">
                        {o.buyerName}
                      </span>
                      <span className="ml-2 text-[11px] text-[#6b7280] dark:text-[#8B93A1] tabular-nums">
                        {o.discountPercent}% · {o.totalExpandedEntries}b
                      </span>
                    </td>
                    <td className="py-1.5 pr-3 align-middle">
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-[#374151] dark:text-[#D1D5DB]">
                        {o.lines.slice(0, 3).map((l) => (
                          <span key={l.id} className="inline-flex items-baseline gap-1">
                            <span className="font-mono-digits text-[13px] font-medium text-[#111827] dark:text-[#F3F4F6]">
                              {l.normalizedCode}
                            </span>
                            <span className="font-mono-digits text-[11px] text-[#6b7280] dark:text-[#8B93A1]">
                              ({l.allocationMode === 'LO'
                                ? `Lo×${l.loSlotCount ?? (l.skuTier === 'TIER_3' ? loSlot3D : loSlot2D)}`
                                : l.posts.map(formatPostBadge).join('')}
                              ) {l.currency === 'USD' ? `${l.originalAmount}$` : l.unitRateKHR.toLocaleString()}
                            </span>
                          </span>
                        ))}
                        {o.lines.length > 3 && (
                          <span className="text-[11px] text-[#6b7280] dark:text-[#8B93A1]">
                            +{o.lines.length - 3} more
                          </span>
                        )}
                      </div>
                      {o.status === 'VOIDED' && o.voidReason && (
                        <div className="text-[11px] font-medium text-[#DC2626] dark:text-[#F87171]">
                          Void: {o.voidReason}
                        </div>
                      )}
                    </td>
                    <td className="py-1.5 pr-3 align-middle whitespace-nowrap">
                      {o.status === 'VOIDED' ? (
                        <span className="text-[11px] font-semibold text-[#DC2626] dark:text-[#F87171]">
                          VOIDED
                        </span>
                      ) : (
                        <div className="flex flex-col items-start gap-0.5">
                          <span
                            className={`inline-flex items-center gap-1 text-[11px] font-semibold ${
                              o.paidAmountKHR >= o.netTotalKHR
                                ? 'text-[#1F8F7A] dark:text-[#34D399]'
                                : 'text-[#D97706] dark:text-[#F59E0B]'
                            }`}
                          >
                            {o.paidAmountKHR >= o.netTotalKHR ? (
                              <CheckCircle2 className="h-3 w-3" />
                            ) : null}
                            {o.paidAmountKHR >= o.netTotalKHR
                              ? `PAID · ${o.paymentMode}`
                              : o.paidAmountKHR > 0
                              ? 'PARTIAL · CREDIT'
                              : 'UNPAID · CREDIT'}
                          </span>
                          {o.paymentMode === 'CREDIT' && (
                            <span className="font-mono-digits text-[10px] text-[#6b7280] dark:text-[#8B93A1]">
                              {formatKHR(o.paidAmountKHR)} / {formatKHR(o.netTotalKHR)}
                            </span>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="py-1.5 pr-3 text-right align-middle font-mono-digits whitespace-nowrap">
                      <span
                        className={`font-semibold ${
                          o.status === 'VOIDED'
                            ? 'line-through text-[#8B93A1]'
                            : 'text-[#111827] dark:text-[#F3F4F6]'
                        }`}
                      >
                        {formatKHR(o.netTotalKHR)}
                      </span>
                      <span className="ml-1.5 text-[11px] text-[#6b7280] dark:text-[#8B93A1]">
                        {formatUSD(o.netTotalKHR, rate)}
                      </span>
                    </td>
                    <td className="py-1.5 text-right align-middle whitespace-nowrap">
                      <div className="inline-flex items-center justify-end gap-1">
                        <button
                          type="button"
                          onClick={() => onViewInvoice(o)}
                          className="apple-btn-press km-label h-7 inline-flex items-center gap-1 rounded-[5px] border border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] px-2 text-[11px] font-semibold text-[#111827] dark:text-[#D1D5DB] hover:border-[#0066cc] dark:hover:border-[#C9A86A]"
                        >
                          <FileText className="h-3 w-3" />
                          <span>{bi('Invoice', 'វិក្កយបត្រ', lang)}</span>
                        </button>
                        {o.revisions.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setHistoryModalOrder(o)}
                            className="apple-btn-press h-7 inline-flex items-center gap-1 rounded-[5px] border border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] px-2 text-[11px] font-semibold text-[#111827] dark:text-[#D1D5DB]"
                          >
                            <History className="h-3 w-3" />
                            <span>v{o.version}</span>
                          </button>
                        )}
                        {o.status === 'ACTIVE' && !isLocked && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleStartEditOrder(o)}
                              className="apple-btn-press km-label h-7 inline-flex items-center gap-1 rounded-[5px] border border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] px-2 text-[11px] font-semibold text-[#0066cc] dark:text-[#C9A86A]"
                            >
                              <Edit3 className="h-3 w-3" />
                              <span>{bi('Edit', 'កែប្រែ', lang)}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setVoidPromptId(o.id);
                                setVoidReasonInput('');
                              }}
                              className="apple-btn-press km-label h-7 inline-flex items-center gap-1 rounded-[5px] border border-[#DC2626]/40 bg-[#fafbfc] dark:bg-[#1E232D] px-2 text-[11px] font-semibold text-[#DC2626] dark:text-[#F87171] hover:bg-[#DC2626]/10"
                            >
                              <XCircle className="h-3 w-3" />
                              <span>{bi('Void', 'លុប', lang)}</span>
                            </button>
                          </>
                        )}
                      </div>

                      {/* Inline Void Confirmation */}
                      {voidPromptId === o.id && (
                        <div className="mt-2 rounded-[6px] border border-[#DC2626]/50 bg-[#DC2626]/10 p-2.5 text-left">
                          <div className="text-xs font-semibold text-[#DC2626] dark:text-[#FCA5A5]">
                            Confirm Void #{o.id}
                          </div>
                          <input
                            type="text"
                            value={voidReasonInput}
                            onChange={(e) => setVoidReasonInput(e.target.value)}
                            maxLength={240}
                            aria-label={`Reason for voiding ticket ${o.id}`}
                            placeholder="Reason for voiding..."
                            className="mt-1.5 h-8 w-full rounded-[6px] border border-[#DC2626]/40 bg-white dark:bg-[#1E232D] px-2.5 text-xs text-[#111827] dark:text-[#F3F4F6] focus:outline-none"
                          />
                          <div className="mt-2 flex justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => setVoidPromptId(null)}
                              className="apple-btn-press h-7 rounded-[5px] border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] px-2.5 text-xs font-semibold text-[#374151] dark:text-[#D1D5DB]"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setDraftNotice('');
                                try {
                                  onVoidOrder(
                                    o.id,
                                    voidReasonInput.trim()
                                  );
                                  setVoidPromptId(null);
                                  setVoidReasonInput('');
                                } catch (error) {
                                  setDraftNotice(
                                    error instanceof Error
                                      ? error.message
                                      : 'Unable to void this ticket safely.'
                                  );
                                }
                              }}
                              disabled={!voidReasonInput.trim()}
                              className="apple-btn-press h-7 rounded-[5px] bg-[#DC2626] px-2.5 text-xs font-semibold text-white hover:bg-[#b91c1c] disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              Confirm Void
                            </button>
                          </div>
                        </div>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Revision History Modal */}
      {historyModalOrder && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4"
        >
          <div className="w-full max-w-md rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] p-4">
            <div className="flex items-center justify-between border-b border-[#edf0f5] dark:border-[#262B36] pb-3">
              <h3 className="apple-display text-sm font-semibold text-[#111827] dark:text-[#F3F4F6]">
                Revision Audit · #{historyModalOrder.id}
              </h3>
              <button
                type="button"
                onClick={() => setHistoryModalOrder(null)}
                className="apple-btn-press h-8 w-8 rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#f4f6f9] dark:bg-[#1E232D] text-[#111827] dark:text-[#F3F4F6]"
              >
                ✕
              </button>
            </div>
            <div className="mt-3 space-y-2.5">
              {historyModalOrder.revisions.map((rev) => (
                <div
                  key={rev.version}
                  className="rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#f4f6f9] dark:bg-[#1E232D] p-3 text-xs"
                >
                  <div className="flex justify-between font-semibold text-[#111827] dark:text-[#F3F4F6]">
                    <span>Edited from v{rev.version}</span>
                    <span className="font-mono-digits text-[#6b7280] dark:text-[#8B93A1]">
                      {formatTimeShort(rev.editedAt)}
                    </span>
                  </div>
                  <div className="mt-1 text-[#374151] dark:text-[#D1D5DB]">{rev.reason}</div>
                  <div className="mt-1 font-mono-digits text-[#6b7280] dark:text-[#8B93A1]">
                    Net: {formatKHR(rev.previousNetKHR)} → {formatKHR(rev.newNetKHR)}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      <BuyerEditorModal
        isOpen={buyerModalOpen}
        initialBuyer={editingBuyerProfile}
        defaultRateFactorT2={settings.defaultRateFactorT2}
        defaultRateFactorT3={settings.defaultRateFactorT3}
        onSave={(savedBuyer) => {
          onSaveBuyer(savedBuyer);
          setSelectedBuyerId(savedBuyer.id);
          if (!editingOrderId) {
            setPaymentMode(savedBuyer.defaultPaymentMode);
          }
        }}
        onClose={() => setBuyerModalOpen(false)}
      />
    </div>
  );
};
