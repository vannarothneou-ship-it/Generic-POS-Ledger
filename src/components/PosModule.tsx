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
  ALL_POSTS,
  ALL_STATIONS,
  AppSettings,
  BetCurrency,
  BuyerProfile,
  PaymentMode,
  POST_LABELS,
  PostId,
  SessionId,
  StationId,
  Ticket,
  TicketLine,
} from '../types/lottery';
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
  recalcLineSubtotal,
} from '../utils/parser';
import { getDefaultStationIds } from '../utils/settlementEngine';

interface PosDraftPrefill {
  buyerId?: string;
  rawText?: string;
  posts?: PostId[];
  rolloverFromTicketId?: string;
  paymentMode?: PaymentMode;
}

interface PosModuleProps {
  selectedDate: string;
  selectedSession: SessionId;
  isLocked: boolean;
  buyers: BuyerProfile[];
  sessionTickets: Ticket[];
  settings: AppSettings;
  prefillDraft: PosDraftPrefill | null;
  onClearPrefill: () => void;
  onSaveTicket: (params: {
    editingTicketId: string | null;
    buyer: BuyerProfile;
    paymentMode: PaymentMode;
    lines: TicketLine[];
    editReason?: string;
    rolloverFromTicketId?: string;
  }) => Ticket;
  onVoidTicket: (ticketId: string, reason: string) => void;
  onViewInvoice: (ticket: Ticket) => void;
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
  sessionTickets,
  settings,
  prefillDraft,
  onClearPrefill,
  onSaveTicket,
  onVoidTicket,
  onViewInvoice,
  onSaveBuyer,
}) => {
  const lang = settings.languageMode;
  const rate = settings.exchangeRateKHRPerUSD;

  const [selectedBuyerId, setSelectedBuyerId] = useState<string>(buyers[0]?.id ?? '');
  const [selectedPosts, setSelectedPosts] = useState<PostId[]>([...ABCD_POSTS]);
  const [targetMode, setTargetMode] = useState<'POST' | 'LO'>('POST');
  const [inputCurrency, setInputCurrency] = useState<BetCurrency>('KHR');
  const [rawText, setRawText] = useState<string>(DEFAULT_SAMPLE_INPUT);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [paymentMode, setPaymentMode] = useState<PaymentMode>(
    buyers[0]?.defaultPaymentMode ?? 'CASH'
  );
  const [editingTicketId, setEditingTicketId] = useState<string | null>(null);
  const [editReason, setEditReason] = useState<string>('');
  const [rolloverSourceId, setRolloverSourceId] = useState<string | undefined>(undefined);
  const [manualLinesOverride, setManualLinesOverride] = useState<TicketLine[] | null>(null);
  const [expandedLineIds, setExpandedLineIds] = useState<Record<string, boolean>>({});
  const [amountDrafts, setAmountDrafts] = useState<Record<string, string>>({});

  // Searchable Buyer / Agent Combobox state
  const [buyerComboOpen, setBuyerComboOpen] = useState<boolean>(false);
  const [buyerQuery, setBuyerQuery] = useState<string>('');
  const buyerComboRef = useRef<HTMLDivElement | null>(null);

  // Ticket ledger filters & void state
  const [ticketFilter, setTicketFilter] = useState<'ALL' | 'ACTIVE' | 'CREDIT' | 'VOIDED'>('ALL');
  const [ticketSearch, setTicketSearch] = useState<string>('');
  const [voidPromptId, setVoidPromptId] = useState<string | null>(null);
  const [voidReasonInput, setVoidReasonInput] = useState<string>('');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [historyModalTicket, setHistoryModalTicket] = useState<Ticket | null>(null);
  const [buyerModalOpen, setBuyerModalOpen] = useState<boolean>(false);
  const [editingBuyerProfile, setEditingBuyerProfile] = useState<BuyerProfile | null>(null);

  const selectedBuyer = useMemo(
    () => buyers.find((b) => b.id === selectedBuyerId) ?? buyers[0],
    [buyers, selectedBuyerId]
  );

  const filteredBuyers = useMemo(() => {
    const q = buyerQuery.trim().toLowerCase();
    if (!q) return buyers;
    return buyers.filter((b) => {
      const matchName = b.name.toLowerCase().includes(q);
      const matchPhone = (b.phone ?? '').toLowerCase().includes(q);
      const matchCode = b.id.toLowerCase().includes(q) || b.role.toLowerCase().includes(q);
      return matchName || matchPhone || matchCode;
    });
  }, [buyers, buyerQuery]);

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
      setTargetMode('POST');
      setSelectedPosts(prefillDraft.posts);
    }
    if (prefillDraft.rawText) setRawText(prefillDraft.rawText);
    if (prefillDraft.paymentMode) setPaymentMode(prefillDraft.paymentMode);
    setRolloverSourceId(prefillDraft.rolloverFromTicketId);
    setEditingTicketId(null);
    setManualLinesOverride(null);
    setAmountDrafts({});
    onClearPrefill();
  }, [prefillDraft, onClearPrefill]);

  const parsedBatch = useMemo(() => {
    const defaultFallbackStake = {
      currency: inputCurrency,
      originalAmount: inputCurrency === 'USD' ? 1 : 500,
    };
    return parseShorthandBatch(
      rawText,
      selectedPosts,
      inputCurrency,
      rate,
      defaultFallbackStake,
      targetMode
    );
  }, [rawText, selectedPosts, inputCurrency, rate, targetMode]);

  const activeLines = manualLinesOverride ?? parsedBatch.lines;

  const totals = useMemo(() => {
    return computeBatchBreakdownTotals(activeLines, selectedBuyer?.discountPercent ?? 0);
  }, [activeLines, selectedBuyer]);

  // Buyer session budget tracking
  const buyerSessionStats = useMemo(() => {
    if (!selectedBuyer) {
      return {
        alreadySpentKHR: 0,
        limitKHR: null,
        remainingBeforeDraftKHR: Infinity,
        projectedTotalKHR: 0,
        overByKHR: 0,
      };
    }
    const alreadySpentKHR = sessionTickets
      .filter(
        (t) =>
          t.status === 'ACTIVE' &&
          t.buyerId === selectedBuyer.id &&
          t.id !== editingTicketId
      )
      .reduce((s, t) => s + t.netTotalKHR, 0);

    const limitKHR = selectedBuyer.sessionBudgetLimitKHR;
    const projectedTotalKHR = alreadySpentKHR + totals.netTotalKHR;
    const remainingBeforeDraftKHR =
      limitKHR !== null ? Math.max(0, limitKHR - alreadySpentKHR) : Infinity;
    const overByKHR = limitKHR !== null ? Math.max(0, projectedTotalKHR - limitKHR) : 0;

    return {
      alreadySpentKHR,
      limitKHR,
      remainingBeforeDraftKHR,
      projectedTotalKHR,
      overByKHR,
    };
  }, [selectedBuyer, sessionTickets, editingTicketId, totals.netTotalKHR]);

  const syncLinesAndShorthand = (updatedLines: TicketLine[]) => {
    setManualLinesOverride(updatedLines);
    setRawText(formatLinesToShorthand(updatedLines, selectedPosts));
  };

  const handleSelectBuyer = (buyerId: string) => {
    setSelectedBuyerId(buyerId);
    setBuyerComboOpen(false);
    setBuyerQuery('');
    const found = buyers.find((b) => b.id === buyerId);
    if (found && !editingTicketId) {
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
    setManualLinesOverride(null);
    setAmountDrafts({});
    setTargetMode('POST');
    setSelectedPosts((prev) =>
      prev.includes(post) ? prev.filter((p) => p !== post) : ALL_POSTS.filter((p) => prev.includes(p) || p === post)
    );
  };

  const insertTokenAtCursor = (snippet: string) => {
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

  const handleShorthandKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // External numpad mapping: / and * both insert 'x' for fast permutation entry
    if (e.key === '/' || e.key === '*') {
      e.preventDefault();
      insertTokenAtCursor('x');
    }
  };

  const handleToggleLinePost = (lineId: string, post: PostId) => {
    const updated = activeLines.map((l) => {
      if (l.id !== lineId) return l;
      const basePosts = l.betMode === 'LO' ? [] : l.posts;
      const exists = basePosts.includes(post);
      const nextPosts = exists
        ? basePosts.filter((p) => p !== post)
        : ALL_POSTS.filter((p) => basePosts.includes(p) || p === post);
      return recalcLineSubtotal(
        { ...l, betMode: 'POST', posts: nextPosts, loStations: undefined },
        rate
      );
    });
    syncLinesAndShorthand(updated);
  };

  const handleToggleLineLoMode = (lineId: string) => {
    const updated = activeLines.map((l) => {
      if (l.id !== lineId) return l;
      if (l.betMode === 'LO') {
        const restoredPosts = l.posts.length > 0 ? l.posts : selectedPosts.length > 0 ? [...selectedPosts] : [...ABCD_POSTS];
        return recalcLineSubtotal(
          { ...l, betMode: 'POST', posts: restoredPosts, loStations: undefined },
          rate
        );
      }
      return recalcLineSubtotal(
        { ...l, betMode: 'LO', posts: [], loStations: ['S1'] },
        rate
      );
    });
    syncLinesAndShorthand(updated);
  };

  const handleToggleLineLoStation = (lineId: string, stationId: StationId) => {
    const updated = activeLines.map((l) => {
      if (l.id !== lineId) return l;
      const current: StationId[] =
        l.loStations && l.loStations.length > 0 ? l.loStations : ['S1'];
      const exists = current.includes(stationId);
      const next = exists
        ? current.filter((s) => s !== stationId)
        : ALL_STATIONS.filter((s) => current.includes(s) || s === stationId);
      if (next.length === 0) return l;
      return recalcLineSubtotal(
        { ...l, betMode: 'LO', posts: [], loStations: next },
        rate
      );
    });
    syncLinesAndShorthand(updated);
  };

  const handleShorthandInputChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setManualLinesOverride(null);
    setAmountDrafts({});
    setRawText(e.target.value);
  };

  const handleStepLineStake = (lineId: string, direction: -1 | 1) => {
    const updated = activeLines.map((l) => {
      if (l.id !== lineId) return l;
      if (l.currency === 'USD') {
        const nextAmt = Math.max(1, Math.round((l.originalAmount + direction * 1) * 100) / 100);
        return recalcLineSubtotal({ ...l, originalAmount: nextAmt, hasExplicitAmount: true }, rate);
      }
      const step =
        l.originalAmount > 10000 || (l.originalAmount === 10000 && direction > 0)
          ? 1000
          : l.originalAmount > 1000 || (l.originalAmount === 1000 && direction > 0)
          ? 500
          : 100;
      const nextAmt = Math.max(100, l.originalAmount + direction * step);
      return recalcLineSubtotal({ ...l, originalAmount: nextAmt, hasExplicitAmount: true }, rate);
    });
    setAmountDrafts((prev) => {
      const next = { ...prev };
      delete next[lineId];
      return next;
    });
    syncLinesAndShorthand(updated);
  };

  const handleToggleLineCurrency = (lineId: string) => {
    const updated = activeLines.map((l) => {
      if (l.id !== lineId) return l;
      if (l.currency === 'KHR') {
        const usdAmt = Math.max(1, Math.round((l.originalAmount / rate) * 100) / 100);
        return recalcLineSubtotal(
          { ...l, currency: 'USD', originalAmount: usdAmt, hasExplicitAmount: true },
          rate
        );
      }
      const khrAmt = Math.max(100, Math.round((l.originalAmount * rate) / 100) * 100);
      return recalcLineSubtotal(
        { ...l, currency: 'KHR', originalAmount: khrAmt, hasExplicitAmount: true },
        rate
      );
    });
    setAmountDrafts((prev) => {
      const next = { ...prev };
      delete next[lineId];
      return next;
    });
    syncLinesAndShorthand(updated);
  };

  const handleInlineAmountChange = (line: TicketLine, value: string) => {
    setAmountDrafts((prev) => ({ ...prev, [line.id]: value }));

    // Supports "1,000", "10k", "2$" directly inside card amount field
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
              rate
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
          return recalcLineSubtotal({ ...l, originalAmount: scaledUsd }, rate);
        }
        const scaledUnit = Math.floor((l.originalAmount * ratio) / 100) * 100;
        if (scaledUnit < 100) return null;
        return recalcLineSubtotal({ ...l, originalAmount: scaledUnit }, rate);
      })
      .filter((l): l is TicketLine => l !== null);

    syncLinesAndShorthand(scaled);
  };

  const handleMoveOverflowToCredit = () => {
    setPaymentMode('CREDIT');
  };

  const hasInvalidEmptyPostsLine = activeLines.some(
    (l) => l.betMode !== 'LO' && l.posts.length === 0
  );

  const sessionStations = useMemo(
    () => getDefaultStationIds(selectedSession),
    [selectedSession]
  );

  const handleSaveAndIssue = () => {
    setSaveError(null);
    if (isLocked) return;
    if (!selectedBuyer) {
      setSaveError('Select a customer before issuing this ticket.');
      return;
    }
    if (parsedBatch.errors.length > 0 && !manualLinesOverride) {
      setSaveError(`Fix the ${parsedBatch.errors.length} invalid input line(s) before issuing this ticket.`);
      return;
    }
    if (activeLines.length === 0) {
      setSaveError('Add at least one valid ticket line before issuing.');
      return;
    }
    if (hasInvalidEmptyPostsLine) {
      setSaveError('Each POST line needs at least one channel selected.');
      return;
    }

    try {
      const saved = onSaveTicket({
        editingTicketId,
        buyer: selectedBuyer,
        paymentMode,
        lines: activeLines,
        editReason: editingTicketId ? editReason || 'Adjusted lines/stakes before draw' : undefined,
        rolloverFromTicketId: rolloverSourceId,
      });
      setEditingTicketId(null);
      setEditReason('');
      setRolloverSourceId(undefined);
      setManualLinesOverride(null);
      setAmountDrafts({});
      setRawText('');
      onViewInvoice(saved);
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'Ticket could not be saved. Check the entries and try again.');
    }
  };

  const handleStartEditTicket = (ticket: Ticket) => {
    setEditingTicketId(ticket.id);
    setSelectedBuyerId(ticket.buyerId);
    setPaymentMode(ticket.paymentMode);
    setEditReason('');
    setRolloverSourceId(ticket.rolloverFromTicketId);
    const firstPostLine = ticket.lines.find((l) => l.betMode !== 'LO' && l.posts.length > 0);
    if (firstPostLine) {
      setSelectedPosts([...firstPostLine.posts]);
    }
    const clonedLines = ticket.lines.map((l) => ({ ...l, hasExplicitAmount: true }));
    setManualLinesOverride(clonedLines);
    setAmountDrafts({});
    setRawText(formatLinesToShorthand(clonedLines, firstPostLine?.posts ?? selectedPosts));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleCancelEdit = () => {
    setEditingTicketId(null);
    setEditReason('');
    setManualLinesOverride(null);
    setAmountDrafts({});
    setRawText(DEFAULT_SAMPLE_INPUT);
  };

  const filteredTickets = useMemo(() => {
    const q = ticketSearch.trim().toLowerCase();
    return sessionTickets.filter((t) => {
      if (ticketFilter === 'ACTIVE' && t.status !== 'ACTIVE') return false;
      if (ticketFilter === 'VOIDED' && t.status !== 'VOIDED') return false;
      if (ticketFilter === 'CREDIT' && (t.status !== 'ACTIVE' || t.paymentMode !== 'CREDIT'))
        return false;
      if (q) {
        const matchId = t.id.toLowerCase().includes(q);
        const matchBuyer = t.buyerName.toLowerCase().includes(q);
        const matchLines = t.lines.some((l) => l.rawInput.toLowerCase().includes(q));
        return matchId || matchBuyer || matchLines;
      }
      return true;
    });
  }, [sessionTickets, ticketFilter, ticketSearch]);

  const budgetPct =
    buyerSessionStats.limitKHR && buyerSessionStats.limitKHR > 0
      ? Math.min(100, Math.round((buyerSessionStats.projectedTotalKHR / buyerSessionStats.limitKHR) * 100))
      : 0;

  return (
    <div className="space-y-6">
      {saveError && (
        <div role="alert" className="rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-900 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200">
          {saveError}
        </div>
      )}
      {/* Main POS Entry & Live Breakdown Grid (Tablet & Desktop parity at md+) */}
      <div className="grid grid-cols-1 gap-5 md:grid-cols-12">
        {/* Left Column: Customer, Channels & Fast Batch Input */}
        <div className="md:col-span-5 space-y-5">
          <div className="ledger-card rounded-[18px] border border-[#dce1e8] dark:border-[#2A303C] bg-white dark:bg-[#181e29] p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#edf0f5] dark:border-[#2A303C] pb-3.5">
              <div>
                <h2 className="apple-display text-lg font-semibold text-[#111827] dark:text-[#f8fafc]">
                  {editingTicketId
                    ? `${bi('Editing Order', 'កែប្រែវិក្កយបត្រ', lang)} #${editingTicketId}`
                    : bi('New Batch Order', 'បញ្ចូលលេខឆ្នោតថ្មី', lang)}
                </h2>
                <p className="text-xs text-[#6b7280] dark:text-[#94a3b8]">
                  {selectedDate} · {selectedSession === 'PM_1630' ? '4:30 PM Afternoon' : '6:30 PM Evening'}
                </p>
              </div>
              {editingTicketId && (
                <button
                  type="button"
                  onClick={handleCancelEdit}
                  className="apple-btn-press min-h-[44px] inline-flex items-center gap-1.5 rounded-[8px] border border-[#dce1e8] dark:border-[#374151] bg-[#fafbfc] dark:bg-[#1f2634] px-3 py-2 text-xs font-semibold text-[#374151] dark:text-[#e2e8f0]"
                >
                  <RotateCcw className="h-4 w-4" />
                  <span>{bi('Cancel Edit', 'បោះបង់ការកែ', lang)}</span>
                </button>
              )}
            </div>

            {rolloverSourceId && (
              <div className="mt-4 flex items-center justify-between rounded-[11px] border border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/60 px-3.5 py-2.5 text-sm font-medium text-emerald-900 dark:text-emerald-200">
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

            {/* Customer / Partner & Payment Mode */}
            <div className="mt-4 space-y-3.5">
              <div>
                <label
                  htmlFor="pos-buyer-combobox"
                  className="mb-1.5 block text-sm font-semibold text-[#374151] dark:text-[#e2e8f0] km-label"
                >
                  {bi('Customer / Partner', 'អតិថិជន / ភ្នាក់ងារ', lang)}
                </label>

                <div className="flex items-stretch gap-2">
                  {/* Searchable Buyer / Agent Combobox */}
                  <div ref={buyerComboRef} className="relative min-w-0 flex-1">
                    <button
                      id="pos-buyer-combobox"
                      type="button"
                      aria-expanded={buyerComboOpen}
                      aria-haspopup="listbox"
                      onClick={() => setBuyerComboOpen((o) => !o)}
                      className="min-h-[44px] w-full flex items-center justify-between gap-2 rounded-[11px] border border-[#e0e0e0] dark:border-[#3a3a3d] bg-[#fafafc] dark:bg-[#2a2a2c] px-3 py-2 text-left text-sm font-semibold text-[#1d1d1f] dark:text-white hover:border-[#0071e3] focus:border-[#0071e3] focus:outline-none"
                    >
                      <span className="min-w-0 flex-1 break-words leading-snug">
                        {selectedBuyer ? selectedBuyer.name : 'Select Buyer / Agent'}
                      </span>
                      <ChevronDown className="h-4 w-4 shrink-0 text-[#7a7a7a] dark:text-[#cccccc]" />
                    </button>

                    {buyerComboOpen && (
                      <div className="absolute left-0 right-0 z-40 mt-1.5 rounded-[14px] border border-[#e0e0e0] dark:border-[#3a3a3d] bg-white dark:bg-[#1d1d1f] shadow-xl overflow-hidden">
                        <div className="border-b border-[#f0f0f0] dark:border-[#3a3a3d] p-2">
                          <div className="relative">
                            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#7a7a7a]" />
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
                              className="min-h-[38px] w-full rounded-[9px] border border-[#e0e0e0] dark:border-[#3a3a3d] bg-[#f5f5f7] dark:bg-[#2a2a2c] pl-9 pr-3 py-1.5 text-sm text-[#1d1d1f] dark:text-white focus:border-[#0071e3] focus:outline-none"
                            />
                          </div>
                        </div>

                        <ul
                          role="listbox"
                          className="max-h-64 overflow-y-auto divide-y divide-[#f0f0f0] dark:divide-[#2d2d30] p-1"
                        >
                          {filteredBuyers.length === 0 ? (
                            <li className="px-3 py-4 text-center text-xs text-[#7a7a7a] dark:text-[#cccccc]">
                              No matching buyer or agent found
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
                                    className={`w-full rounded-[9px] px-3 py-2 text-left transition-colors flex items-start justify-between gap-2 ${
                                      isSelected
                                        ? 'bg-[#0066cc]/12 dark:bg-[#0066cc]/25 text-[#0066cc] dark:text-[#2997ff]'
                                        : 'hover:bg-[#f5f5f7] dark:hover:bg-[#2a2a2c] text-[#1d1d1f] dark:text-white'
                                    }`}
                                  >
                                    <div className="min-w-0 flex-1">
                                      <div className="text-sm font-semibold leading-snug break-words">
                                        {b.name}
                                      </div>
                                      <div className="mt-0.5 font-mono-digits text-[11px] text-[#7a7a7a] dark:text-[#aaaaaa]">
                                        {b.role === 'AGENT'
                                          ? 'Agent'
                                          : b.role === 'VIP'
                                          ? 'VIP'
                                          : 'Walk-in'}
                                        {b.phone ? ` · ${b.phone}` : ''} · Disc {b.discountPercent}%
                                      </div>
                                    </div>
                                    {isSelected && (
                                      <Check className="mt-0.5 h-4 w-4 shrink-0 text-[#0066cc] dark:text-[#2997ff]" />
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

                  {/* Flush-right compact Edit & + New icon buttons */}
                  <button
                    type="button"
                    onClick={() => {
                      setEditingBuyerProfile(selectedBuyer ?? null);
                      setBuyerModalOpen(true);
                    }}
                    disabled={!selectedBuyer}
                    aria-label="Edit selected buyer"
                    title="Edit selected buyer"
                    className="apple-btn-press min-h-[44px] min-w-[44px] shrink-0 inline-flex items-center justify-center rounded-[11px] border border-[#e0e0e0] dark:border-[#3a3a3d] bg-[#fafafc] dark:bg-[#2a2a2c] text-[#0066cc] dark:text-[#2997ff] hover:bg-[#f5f5f7] dark:hover:bg-[#3a3a3d] disabled:opacity-50"
                  >
                    <Edit3 className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingBuyerProfile(null);
                      setBuyerModalOpen(true);
                    }}
                    aria-label="Add new buyer"
                    title="Add new buyer or agent"
                    className="apple-btn-press min-h-[44px] shrink-0 inline-flex items-center justify-center gap-1 rounded-[11px] bg-[#0066cc] px-3 text-xs font-semibold text-white hover:bg-[#0055b3] whitespace-nowrap"
                  >
                    <UserPlus className="h-4 w-4" />
                    <span>New</span>
                  </button>
                </div>

                {/* Single compact buyer terms badge row */}
                {selectedBuyer && (
                  <div className="mt-2 inline-flex flex-wrap items-center gap-x-2.5 gap-y-1 rounded-[8px] border border-[#e0e0e0] dark:border-[#3a3a3d] bg-[#f5f5f7] dark:bg-[#2a2a2c] px-2.5 py-1 font-mono-digits text-xs font-semibold text-[#333333] dark:text-[#cccccc]">
                    <span>Disc: {selectedBuyer.discountPercent}%</span>
                    <span aria-hidden="true" className="opacity-40">•</span>
                    <span>2D: {selectedBuyer.multiplier2D}x</span>
                    <span aria-hidden="true" className="opacity-40">•</span>
                    <span>3D: {selectedBuyer.multiplier3D}x</span>
                  </div>
                )}
              </div>

              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="text-sm font-semibold text-[#333333] dark:text-[#cccccc]">
                    {bi('Payment Mode', 'ការទូទាត់', lang)}
                  </span>
                  {selectedBuyer && (
                    <span className="text-[11px] font-medium text-[#7a7a7a] dark:text-[#aaaaaa]">
                      Auto: {selectedBuyer.role === 'WALK_IN' ? 'Cash' : selectedBuyer.role === 'AGENT' ? 'Credit' : selectedBuyer.defaultPaymentMode === 'CASH' ? 'Cash' : 'Credit'}
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-1 rounded-full border border-[#e0e0e0] dark:border-[#3a3a3d] bg-[#f5f5f7] dark:bg-[#2a2a2c] p-1">
                  <button
                    type="button"
                    onClick={() => setPaymentMode('CASH')}
                    className={`apple-btn-press min-h-[42px] rounded-full px-3 py-2 text-sm font-semibold whitespace-nowrap ${
                      paymentMode === 'CASH'
                        ? 'bg-emerald-700 text-white'
                        : 'text-[#333333] dark:text-[#cccccc] hover:bg-white dark:hover:bg-[#272729]'
                    }`}
                  >
                    {bi('Cash Paid', 'បង់លុយ', lang)}
                  </button>
                  <button
                    type="button"
                    onClick={() => setPaymentMode('CREDIT')}
                    className={`apple-btn-press min-h-[42px] rounded-full px-3 py-2 text-sm font-semibold whitespace-nowrap ${
                      paymentMode === 'CREDIT'
                        ? 'bg-amber-700 text-white'
                        : 'text-[#333333] dark:text-[#cccccc] hover:bg-white dark:hover:bg-[#272729]'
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
                className={`mt-4 rounded-[12px] border p-3.5 ${
                  buyerSessionStats.overByKHR > 0
                    ? 'border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40'
                    : 'border-[#e0e0e0] dark:border-[#3a3a3d] bg-[#f5f5f7] dark:bg-[#2a2a2c]'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                  <span className="font-semibold text-[#1d1d1f] dark:text-white">
                    {bi('Session Budget Cap', 'កម្រិតថវិកាវគ្គ', lang)}
                  </span>
                  <span className="font-mono font-semibold tabular-nums text-[#1d1d1f] dark:text-white">
                    {formatKHR(buyerSessionStats.projectedTotalKHR)} /{' '}
                    {formatKHR(selectedBuyer.sessionBudgetLimitKHR)}
                  </span>
                </div>
                <div className="mt-2 h-2.5 w-full overflow-hidden rounded-full bg-[#e0e0e0] dark:bg-[#1d1d1f]">
                  <div
                    className={`h-full transition-all ${
                      buyerSessionStats.overByKHR > 0
                        ? 'bg-red-600'
                        : budgetPct >= 80
                        ? 'bg-amber-500'
                        : 'bg-emerald-600'
                    }`}
                    style={{ width: `${budgetPct}%` }}
                  />
                </div>
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-[#7a7a7a] dark:text-[#cccccc] tabular-nums">
                  <span>
                    Prior Spent: {formatKHR(buyerSessionStats.alreadySpentKHR)} · Remaining Before Ticket:{' '}
                    {formatKHR(buyerSessionStats.remainingBeforeDraftKHR)}
                  </span>
                </div>

                {buyerSessionStats.overByKHR > 0 && (
                  <div className="mt-3 space-y-2 border-t border-red-200 dark:border-red-800 pt-2.5">
                    <div className="flex items-center gap-2 text-xs font-semibold text-red-800 dark:text-red-300">
                      <AlertTriangle className="h-4 w-4 shrink-0" />
                      <span>
                        Exceeds budget cap by {formatKHR(buyerSessionStats.overByKHR)}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={handleCapToRemainingBudget}
                        className="apple-btn-press min-h-[44px] rounded-full bg-red-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-red-800"
                      >
                        Cap to Remaining Budget ({formatKHR(buyerSessionStats.remainingBeforeDraftKHR)})
                      </button>
                      {selectedBuyer.allowCreditOverflow && paymentMode !== 'CREDIT' && (
                        <button
                          type="button"
                          onClick={handleMoveOverflowToCredit}
                          className="apple-btn-press min-h-[44px] rounded-full border border-amber-400 bg-amber-50 dark:bg-amber-950/60 px-3.5 py-2 text-xs font-semibold text-amber-900 dark:text-amber-200 hover:bg-amber-100"
                        >
                          Move Overflow to Credit · ជំពាក់
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Target Channels Selector (ហូ, A, B, C, D, F, Lo) */}
            <div className="mt-5">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-semibold text-[#374151] dark:text-[#e2e8f0] km-label">
                  {bi('Target Channels', 'ជ្រើសរើសប៉ុស្តិ៍', lang)}{' '}
                  <span className="font-mono-digits text-xs text-[#6b7280] dark:text-[#94a3b8]">
                    ({targetMode === 'LO' ? 'ឡូ / Lo' : `${selectedPosts.length} active`})
                  </span>
                </span>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setManualLinesOverride(null);
                      setTargetMode('POST');
                      setSelectedPosts([...ABCD_POSTS]);
                    }}
                    className="apple-btn-press min-h-[38px] rounded-[8px] border border-[#dce1e8] dark:border-[#374151] bg-[#fafbfc] dark:bg-[#1f2634] px-3 py-1.5 text-xs font-semibold text-[#374151] dark:text-[#e2e8f0] hover:bg-[#f4f6f9] dark:hover:bg-[#2A303C]"
                  >
                    ABCD
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setManualLinesOverride(null);
                      setTargetMode('POST');
                      setSelectedPosts([...ALL_POSTS]);
                    }}
                    className="apple-btn-press min-h-[38px] rounded-[8px] border border-[#dce1e8] dark:border-[#374151] bg-[#fafbfc] dark:bg-[#1f2634] px-3 py-1.5 text-xs font-semibold text-[#374151] dark:text-[#e2e8f0] hover:bg-[#f4f6f9] dark:hover:bg-[#2A303C]"
                  >
                    All (6)
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-7 gap-1.5">
                {ALL_POSTS.map((post) => {
                  const active = targetMode === 'POST' && selectedPosts.includes(post);
                  return (
                    <button
                      key={post}
                      type="button"
                      onClick={() => togglePost(post)}
                      aria-pressed={active}
                      className={`apple-btn-press min-h-[48px] rounded-[11px] border text-base font-semibold whitespace-nowrap ${
                        active
                          ? 'border-[#0066cc] bg-[#0066cc] text-white'
                          : 'border-[#dce1e8] dark:border-[#374151] bg-[#fafbfc] dark:bg-[#1f2634] text-[#374151] dark:text-[#e2e8f0] hover:bg-[#f4f6f9] dark:hover:bg-[#2A303C]'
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
                    setTargetMode((m) => (m === 'LO' ? 'POST' : 'LO'));
                  }}
                  aria-pressed={targetMode === 'LO'}
                  className={`apple-btn-press min-h-[48px] rounded-[11px] border text-sm font-semibold whitespace-nowrap ${
                    targetMode === 'LO'
                      ? 'border-emerald-600 bg-emerald-700 text-white'
                      : 'border-[#dce1e8] dark:border-[#374151] bg-[#fafbfc] dark:bg-[#1f2634] text-[#374151] dark:text-[#e2e8f0] hover:bg-[#f4f6f9] dark:hover:bg-[#2A303C]'
                  }`}
                >
                  Lo
                </button>
              </div>
            </div>

            {/* Shorthand Multi-Line Textarea (iPad & External Numpad Optimized) */}
            <div className="mt-5">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor="shorthand-batch-input"
                  className="text-sm font-semibold text-[#374151] dark:text-[#e2e8f0] km-label"
                >
                  {bi('Batch Shorthand Entry', 'បញ្ចូលលេខជាបណ្តុំ', lang)}
                </label>
                <div className="flex items-center gap-2">
                  <div
                    title="Default currency for plain numbers without $"
                    className="inline-flex rounded-full border border-[#dce1e8] dark:border-[#374151] bg-[#f4f6f9] dark:bg-[#1f2634] p-0.5 text-xs font-semibold"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setManualLinesOverride(null);
                        setInputCurrency('KHR');
                      }}
                      className={`apple-btn-press min-h-[36px] rounded-full px-3 py-1 ${
                        inputCurrency === 'KHR'
                          ? 'bg-[#0066cc] text-white'
                          : 'text-[#374151] dark:text-[#e2e8f0]'
                      }`}
                    >
                      KHR (៛)
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setManualLinesOverride(null);
                        setInputCurrency('USD');
                      }}
                      className={`apple-btn-press min-h-[36px] rounded-full px-3 py-1 ${
                        inputCurrency === 'USD'
                          ? 'bg-[#0066cc] text-white'
                          : 'text-[#374151] dark:text-[#e2e8f0]'
                      }`}
                    >
                      USD ($)
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setManualLinesOverride(null);
                      setAmountDrafts({});
                      setRawText(DEFAULT_SAMPLE_INPUT);
                    }}
                    className="apple-btn-press min-h-[36px] rounded-[8px] border border-[#dce1e8] dark:border-[#374151] bg-[#fafbfc] dark:bg-[#1f2634] px-2.5 py-1 text-xs font-semibold text-[#0066cc] dark:text-[#60a5fa]"
                  >
                    Sample
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setManualLinesOverride(null);
                      setAmountDrafts({});
                      setRawText('');
                    }}
                    className="apple-btn-press min-h-[36px] rounded-[8px] border border-[#dce1e8] dark:border-[#374151] bg-[#fafbfc] dark:bg-[#1f2634] px-2.5 py-1 text-xs font-semibold text-[#374151] dark:text-[#e2e8f0]"
                  >
                    Clear
                  </button>
                </div>
              </div>

              <textarea
                ref={textareaRef}
                id="shorthand-batch-input"
                rows={6}
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                value={rawText}
                onChange={handleShorthandInputChange}
                onKeyDown={handleShorthandKeyDown}
                placeholder={`213x100B\n11-500A\n888-500BCD\n988x200CD\n542`}
                className="font-mono-digits w-full rounded-[12px] border border-[#dce1e8] dark:border-[#374151] bg-[#f4f6f9] dark:bg-[#1f2634] p-3.5 text-lg font-medium leading-relaxed text-[#111827] dark:text-white focus:border-[#0071e3] focus:bg-white dark:focus:bg-[#161c28] focus:outline-none"
              />

              {/* iPad / External Numpad Quick Helpers */}
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {[
                    { label: '000', insert: '000', hint: 'Fast 000' },
                    { label: 'x (Perm)', insert: 'x', hint: 'Permute (/ or *)' },
                    { label: '- (Straight)', insert: '-', hint: 'Code-Amount separator' },
                    { label: '~ (Range)', insert: '~', hint: 'Range e.g. 20~29-500' },
                    { label: '$', insert: '$', hint: 'USD stake' },
                  ].map((btn) => (
                    <button
                      key={btn.label}
                      type="button"
                      title={btn.hint}
                      onClick={() => insertTokenAtCursor(btn.insert)}
                      className="apple-btn-press min-h-[38px] rounded-[8px] border border-[#dce1e8] dark:border-[#374151] bg-[#fafbfc] dark:bg-[#1f2634] px-2.5 py-1 font-mono-digits text-xs font-semibold text-[#111827] dark:text-[#e2e8f0] hover:border-[#0066cc]"
                    >
                      {btn.label}
                    </button>
                  ))}
                </div>
                <span className="text-[11px] font-mono-digits text-[#6b7280] dark:text-[#94a3b8]">
                  Numpad: / or * → x · - straight · Enter commit
                </span>
              </div>

              {/* Live Validation & Sticky Defaults Status Bar */}
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-[#dce1e8] dark:border-[#2A303C] bg-[#f4f6f9] dark:bg-[#1f2634] px-3 py-2 text-xs font-mono-digits">
                <div className="flex flex-wrap items-center gap-2.5">
                  <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                    {activeLines.length} valid line{activeLines.length !== 1 ? 's' : ''}
                  </span>
                  {parsedBatch.errors.length > 0 && !manualLinesOverride && (
                    <span className="font-semibold text-red-700 dark:text-red-400">
                      {parsedBatch.errors.length} invalid
                    </span>
                  )}
                  <span className="text-[#6b7280] dark:text-[#94a3b8]">
                    {totals.totalExpandedEntries} entries
                  </span>
                </div>
                <div className="flex items-center gap-2 text-[11px]">
                  <span className="rounded bg-[#e5e7eb] dark:bg-[#2A303C] px-1.5 py-0.5 font-semibold text-[#374151] dark:text-[#e2e8f0]">
                    Sticky Ch:{' '}
                    {parsedBatch.stickyMode === 'LO'
                      ? 'ឡូ'
                      : parsedBatch.stickyPosts.map(formatPostBadge).join('') || '—'}
                  </span>
                </div>
              </div>

              {parsedBatch.errors.length > 0 && !manualLinesOverride && (
                <div className="mt-2.5 rounded-[11px] border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/50 p-3 text-xs text-red-800 dark:text-red-200 space-y-1">
                  {parsedBatch.errors.map((err) => (
                    <div key={err.lineNumber} className="font-medium">
                      Line {err.lineNumber} (“{err.rawLine}”): {err.error}
                    </div>
                  ))}
                </div>
              )}

              {editingTicketId && (
                <div className="mt-4">
                  <label
                    htmlFor="edit-revision-reason"
                    className="mb-1 block text-xs font-semibold text-[#333333] dark:text-[#cccccc]"
                  >
                    {bi('Revision Note (Audit Trail)', 'មូលហេតុនៃការកែប្រែ', lang)}
                  </label>
                  <input
                    id="edit-revision-reason"
                    type="text"
                    value={editReason}
                    onChange={(e) => setEditReason(e.target.value)}
                    placeholder="e.g. Buyer adjusted stake or added post"
                    className="min-h-[44px] w-full rounded-[11px] border border-[#e0e0e0] dark:border-[#3a3a3d] bg-[#fafafc] dark:bg-[#2a2a2c] px-3 py-2 text-sm text-[#1d1d1f] dark:text-white focus:border-[#0071e3] focus:outline-none"
                  />
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Right Column: Interactive Live Ticket Breakdown & Checkout */}
        <div className="md:col-span-7 space-y-5">
          <div className="ledger-card rounded-[18px] border border-[#dce1e8] dark:border-[#2A303C] bg-white dark:bg-[#181e29] flex flex-col">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#edf0f5] dark:border-[#2A303C] px-5 py-3.5">
              <div>
                <h2 className="apple-display text-lg font-semibold text-[#111827] dark:text-[#f8fafc]">
                  {bi('Live Order Breakdown', 'សង្ខេបលម្អិតបញ្ជីលេខ', lang)}
                </h2>
                <p className="text-xs text-[#6b7280] dark:text-[#94a3b8] tabular-nums">
                  {activeLines.length} lines · {totals.totalExpandedEntries} total entries
                </p>
              </div>
              <div className="text-right font-mono text-xs text-[#6b7280] dark:text-[#94a3b8] tabular-nums">
                1 USD = {rate.toLocaleString()} KHR
              </div>
            </div>

            {activeLines.length === 0 ? (
              <div className="px-5 py-12 text-center text-sm text-[#6b7280] dark:text-[#94a3b8]">
                Enter codes on the left (e.g.{' '}
                <span className="font-code-condensed text-base font-bold text-[#111827] dark:text-white">213x100B</span>,{' '}
                <span className="font-code-condensed text-base font-bold text-[#111827] dark:text-white">888-500BCD</span>, or{' '}
                <span className="font-code-condensed text-base font-bold text-[#111827] dark:text-white">542</span>) to preview rows and totals.
              </div>
            ) : (
              <div className="overflow-x-auto px-3 sm:px-4">
                <table className="w-full min-w-[460px] border-collapse text-left">
                  <thead>
                    <tr className="border-b border-[#dce1e8] dark:border-[#2A303C] text-[11px] font-semibold uppercase tracking-wide text-[#6b7280] dark:text-[#94a3b8]">
                      <th className="py-2.5 pr-2">Code</th>
                      <th className="py-2.5 px-2">Channels</th>
                      <th className="py-2.5 px-2">Amount</th>
                      <th className="py-2.5 pl-2 text-right">Subtotal</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#edf0f5] dark:divide-[#2A303C]">
                    {activeLines.map((line) => {
                      const isExpandedOpen = Boolean(expandedLineIds[line.id]);
                      const isLo = line.betMode === 'LO';
                      const displayAmountValue =
                        amountDrafts[line.id] ??
                        (line.currency === 'USD'
                          ? `${line.originalAmount}$`
                          : line.originalAmount.toLocaleString('en-US'));

                      return (
                        <React.Fragment key={line.id}>
                          <tr className="h-[52px] hover:bg-[#f4f6f9] dark:hover:bg-[#1f2634] transition-colors">
                            {/* Column 1: Code + [▾ N] Perm Expand + Sticky badges */}
                            <td className="py-2 pr-2 whitespace-nowrap align-middle">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-code-condensed text-xl sm:text-[1.375rem] font-extrabold text-[#111827] dark:text-white">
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
                                    title="Expand or collapse combinations"
                                    className="apple-btn-press inline-flex items-center gap-0.5 rounded-[6px] border border-[#c5cdd8] dark:border-[#374151] bg-[#f4f6f9] dark:bg-[#111620] px-1.5 py-0.5 font-code-condensed text-sm font-bold text-[#0066cc] dark:text-[#60a5fa]"
                                  >
                                    {isExpandedOpen ? (
                                      <ChevronUp className="h-3 w-3" />
                                    ) : (
                                      <ChevronDown className="h-3 w-3" />
                                    )}
                                    <span>{line.expandedNumbers.length}</span>
                                  </button>
                                )}
                                {(line.channelOrigin === 'STICKY' || line.betOrigin === 'INHERITED') && (
                                  <span
                                    title={
                                      [
                                        line.channelOrigin === 'STICKY' ? 'Inherited sticky channel' : '',
                                        line.betOrigin === 'INHERITED' ? 'Inherited previous amount' : '',
                                      ]
                                        .filter(Boolean)
                                        .join(' · ')
                                    }
                                    className="rounded bg-[#0066cc]/10 dark:bg-[#3b82f6]/20 px-1.5 py-0.5 text-[10px] font-semibold text-[#0066cc] dark:text-[#60a5fa]"
                                  >
                                    Sticky
                                  </span>
                                )}
                              </div>
                            </td>

                            {/* Column 2: 7 Channel Chips [ហូ][A][B][C][D][F] + [Lo] */}
                            <td className="py-2 px-2 whitespace-nowrap align-middle">
                              <div className="inline-flex items-center gap-1">
                                {ALL_POSTS.map((p) => {
                                  const isActive = !isLo && line.posts.includes(p);
                                  return (
                                    <button
                                      key={p}
                                      type="button"
                                      onClick={() => handleToggleLinePost(line.id, p)}
                                      aria-pressed={isActive}
                                      title={POST_LABELS[p].en}
                                      className={`apple-btn-press h-7 min-w-[26px] px-1 inline-flex items-center justify-center rounded-[6px] border text-[11px] font-bold transition-colors ${
                                        isActive
                                          ? 'border-[#0066cc] bg-[#0066cc] text-white'
                                          : 'border-[#c5cdd8] dark:border-[#374151] bg-[#fafbfc] dark:bg-[#111620] text-[#4b5563] dark:text-[#94a3b8] hover:border-[#0066cc]'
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
                                  title="Toggle ឡូ (Lo) all-prize channel"
                                  className={`apple-btn-press ml-0.5 h-7 px-1.5 inline-flex items-center justify-center rounded-[6px] border text-[11px] font-bold transition-colors ${
                                    isLo
                                      ? 'border-emerald-600 bg-emerald-700 text-white'
                                      : 'border-[#c5cdd8] dark:border-[#374151] bg-[#fafbfc] dark:bg-[#111620] text-[#4b5563] dark:text-[#94a3b8] hover:border-emerald-600'
                                  }`}
                                >
                                  Lo
                                </button>

                                {isLo && sessionStations.length > 1 && (
                                  <div className="ml-1 inline-flex items-center gap-0.5">
                                    {sessionStations.map((sid) => {
                                      const sActive = (line.loStations ?? ['S1']).includes(sid);
                                      return (
                                        <button
                                          key={sid}
                                          type="button"
                                          onClick={() => handleToggleLineLoStation(line.id, sid)}
                                          className={`h-7 px-1 rounded-[5px] border font-mono text-[10px] font-bold ${
                                            sActive
                                              ? 'border-emerald-500 bg-emerald-900/50 text-emerald-200'
                                              : 'border-[#374151] text-[#94a3b8]'
                                          }`}
                                        >
                                          {sid}
                                        </button>
                                      );
                                    })}
                                  </div>
                                )}

                                {!isLo && line.posts.length === 0 && (
                                  <span className="ml-1 text-[11px] font-semibold text-red-600 dark:text-red-400">
                                    Pick ch
                                  </span>
                                )}
                              </div>
                            </td>

                            {/* Column 3: Compact - / input / + Stepper + Currency */}
                            <td className="py-1.5 px-2 whitespace-nowrap align-middle">
                              <div className="inline-flex h-8 items-center rounded-[8px] border border-[#e0e0e0] dark:border-[#3a3a3d] bg-[#fafafc] dark:bg-[#1d1d1f]">
                                <button
                                  type="button"
                                  onClick={() => handleStepLineStake(line.id, -1)}
                                  aria-label={`Decrease stake for ${line.normalizedCode}`}
                                  className="apple-btn-press h-full w-7 inline-flex items-center justify-center text-[#1d1d1f] dark:text-white hover:bg-[#f0f0f2] dark:hover:bg-[#3a3a3d] rounded-l-[8px]"
                                >
                                  <Minus className="h-3.5 w-3.5" />
                                </button>

                                <div className="flex h-full items-center border-x border-[#e0e0e0] dark:border-[#3a3a3d] px-1">
                                  <input
                                    type="text"
                                    aria-label={`Stake amount for ${line.normalizedCode}`}
                                    value={displayAmountValue}
                                    onChange={(e) => handleInlineAmountChange(line, e.target.value)}
                                    onBlur={() => handleInlineAmountBlur(line.id)}
                                    className="font-mono-digits h-full w-16 bg-transparent px-1 text-center text-xs font-semibold text-[#1d1d1f] dark:text-white focus:outline-none"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => handleToggleLineCurrency(line.id)}
                                    title="Switch currency KHR / USD"
                                    className={`apple-btn-press h-5 rounded-[4px] px-1 font-mono text-[11px] font-bold ${
                                      line.currency === 'USD'
                                        ? 'bg-emerald-100 dark:bg-emerald-900/60 text-emerald-800 dark:text-emerald-200'
                                        : 'bg-[#e8e8ed] dark:bg-[#3a3a3d] text-[#1d1d1f] dark:text-white'
                                    }`}
                                  >
                                    {line.currency === 'USD' ? '$' : '៛'}
                                  </button>
                                </div>

                                <button
                                  type="button"
                                  onClick={() => handleStepLineStake(line.id, 1)}
                                  aria-label={`Increase stake for ${line.normalizedCode}`}
                                  className="apple-btn-press h-full w-7 inline-flex items-center justify-center text-[#1d1d1f] dark:text-white hover:bg-[#f0f0f2] dark:hover:bg-[#3a3a3d] rounded-r-[8px]"
                                >
                                  <Plus className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </td>

                            {/* Column 4: Subtotal + Remove */}
                            <td className="py-2 pl-2 whitespace-nowrap text-right align-middle">
                              <div className="inline-flex items-center justify-end gap-2">
                                <div className="font-mono-digits text-right leading-tight">
                                  <div className="text-sm sm:text-base font-bold text-[#111827] dark:text-white">
                                    {formatKHR(line.lineGrossKHR)}
                                  </div>
                                  <div className="text-[11px] text-[#6b7280] dark:text-[#94a3b8]">
                                    {formatUSD(line.lineGrossKHR, rate)}
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteLine(line.id)}
                                  aria-label={`Remove line ${line.normalizedCode}`}
                                  className="apple-btn-press h-9 w-9 inline-flex items-center justify-center rounded-[8px] text-[#6b7280] dark:text-[#94a3b8] hover:bg-red-50 dark:hover:bg-red-950/60 hover:text-red-700 dark:hover:text-red-300"
                                >
                                  <Trash2 className="h-4 w-4" />
                                </button>
                              </div>
                            </td>
                          </tr>

                          {/* Inline Expanded Combinations Sub-row */}
                          {isExpandedOpen && line.expandedNumbers.length > 1 && (
                            <tr className="bg-[#f4f6f9] dark:bg-[#111620]">
                              <td colSpan={4} className="px-2 py-2.5">
                                <div className="flex flex-wrap gap-1.5">
                                  {line.expandedNumbers.map((num) => (
                                    <span
                                      key={num}
                                      className="font-code-condensed rounded-[6px] border border-[#dce1e8] dark:border-[#374151] bg-white dark:bg-[#1f2634] px-2.5 py-0.5 text-base font-bold text-[#111827] dark:text-white"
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

            {/* Sticky Financial Totals & Primary CTA Footer */}
            <div className="sticky bottom-0 z-10 mt-auto border-t border-[#dce1e8] dark:border-[#2A303C] bg-[#f4f6f9]/95 dark:bg-[#141923]/95 backdrop-blur-md rounded-b-[18px] p-4 space-y-3">
              <div className="space-y-1.5">
                <div className="flex justify-between text-sm text-[#374151] dark:text-[#e2e8f0]">
                  <span>{bi('Gross Total', 'សរុបដើម', lang)}</span>
                  <span className="font-mono-digits font-semibold text-[#111827] dark:text-white">
                    {formatKHR(totals.grossTotalKHR)} · {formatUSD(totals.grossTotalKHR, rate)}
                  </span>
                </div>
                <div className="flex justify-between text-sm text-[#374151] dark:text-[#e2e8f0]">
                  <span className="km-label">
                    {bi('Partner Discount', 'កាត់ទឹក', lang)} ({selectedBuyer?.discountPercent ?? 0}%)
                  </span>
                  <span className="font-mono-digits font-semibold text-emerald-700 dark:text-emerald-400">
                    -{formatKHR(totals.discountAmountKHR)}
                  </span>
                </div>
                <div className="flex flex-wrap items-baseline justify-between gap-2 border-t border-[#dce1e8] dark:border-[#2A303C] pt-2.5">
                  <span className="text-base font-semibold text-[#111827] dark:text-white km-label">
                    {bi('Net Payable Grand Total', 'សរុបត្រូវបង់ចុងក្រោយ', lang)}
                  </span>
                  <div className="text-right">
                    <div className="apple-display font-mono-digits text-2xl sm:text-[1.75rem] font-bold text-[#111827] dark:text-white">
                      {formatMoney(totals.netTotalKHR, rate, settings.currencyDisplay)}
                    </div>
                    {settings.currencyDisplay !== 'BOTH' && (
                      <div className="font-mono-digits text-xs text-[#6b7280] dark:text-[#94a3b8]">
                        {formatUSD(totals.netTotalKHR, rate)} · {formatKHR(totals.netTotalKHR)}
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {isLocked && (
                <div className="flex items-center gap-2 rounded-[11px] border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/60 px-3.5 py-2 text-xs font-semibold text-red-800 dark:text-red-200">
                  <XCircle className="h-4 w-4 shrink-0" />
                  <span>
                    Session is LOCKED past cutoff. Enable Operator Override in the session bar to save or edit orders.
                  </span>
                </div>
              )}

              <button
                type="button"
                disabled={isLocked || activeLines.length === 0 || hasInvalidEmptyPostsLine || !selectedBuyer}
                onClick={handleSaveAndIssue}
                className="apple-btn-primary min-h-[52px] w-full inline-flex items-center justify-center gap-2.5 px-6 py-3 text-base font-semibold disabled:cursor-not-allowed disabled:bg-[#d2d2d7] dark:disabled:bg-[#2A303C] disabled:text-[#6b7280] dark:disabled:text-[#94a3b8]"
              >
                <Receipt className="h-5 w-5" />
                <span>
                  {editingTicketId
                    ? bi('Save Revision & Issue Invoice', 'រក្សាទុកការកែ និងចេញវិក្កយបត្រ', lang)
                    : bi('Save & Issue Invoice', 'រក្សាទុក និងចេញវិក្កយបត្រ', lang)}
                </span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Session Saved Tickets & Revisions Table */}
      <section className="ledger-card rounded-[18px] border border-[#dce1e8] dark:border-[#2A303C] bg-white dark:bg-[#181e29] p-5">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#edf0f5] dark:border-[#2A303C] pb-4">
          <div>
            <h3 className="apple-display text-lg font-semibold text-[#111827] dark:text-white">
              {bi('Session Orders & Audit Trail', 'បញ្ជីសន្លឹកឆ្នោត និងប្រវត្តិកែប្រែ', lang)}
            </h3>
            <p className="text-xs text-[#6b7280] dark:text-[#94a3b8] tabular-nums">
              {sessionTickets.length} total records in {selectedDate} ·{' '}
              {selectedSession === 'PM_1630' ? '4:30 PM Afternoon' : '6:30 PM Evening'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#7a7a7a]" />
              <input
                type="text"
                value={ticketSearch}
                onChange={(e) => setTicketSearch(e.target.value)}
                placeholder={bi('Search #ID, buyer, number...', 'ស្វែងរកលេខសន្លឹក ឬឈ្មោះ...', lang)}
                className="min-h-[44px] rounded-full border border-[#e0e0e0] dark:border-[#3a3a3d] bg-[#fafafc] dark:bg-[#2a2a2c] pl-10 pr-4 py-2 text-sm text-[#1d1d1f] dark:text-white focus:border-[#0071e3] focus:outline-none"
              />
            </div>

            <div className="flex items-center gap-1 rounded-full border border-[#e0e0e0] dark:border-[#3a3a3d] bg-[#f5f5f7] dark:bg-[#2a2a2c] p-1">
              {(['ALL', 'ACTIVE', 'CREDIT', 'VOIDED'] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setTicketFilter(tab)}
                  className={`apple-btn-press min-h-[38px] rounded-full px-3.5 py-1.5 text-xs font-semibold ${
                    ticketFilter === tab
                      ? 'bg-[#0066cc] text-white'
                      : 'text-[#333333] dark:text-[#cccccc] hover:text-[#1d1d1f] dark:hover:text-white'
                  }`}
                >
                  {tab === 'ALL'
                    ? 'All'
                    : tab === 'ACTIVE'
                    ? 'Active'
                    : tab === 'CREDIT'
                    ? 'Credit · ជំពាក់'
                    : 'Voided'}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead>
              <tr className="border-b border-[#e0e0e0] dark:border-[#3a3a3d] text-xs font-semibold text-[#7a7a7a] dark:text-[#cccccc]">
                <th className="py-3 pr-3">Ticket #</th>
                <th className="py-3 pr-3">Buyer</th>
                <th className="py-3 pr-3">Lines Summary</th>
                <th className="py-3 pr-3">Payment</th>
                <th className="py-3 pr-3 text-right">Net Payable</th>
                <th className="py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#f0f0f0] dark:divide-[#3a3a3d]">
              {filteredTickets.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-[#7a7a7a] dark:text-[#cccccc]">
                    No tickets match this filter in the active session.
                  </td>
                </tr>
              ) : (
                filteredTickets.map((t) => (
                  <tr
                    key={t.id}
                    className={
                      t.status === 'VOIDED'
                        ? 'bg-red-50/40 dark:bg-red-950/20 text-[#7a7a7a] dark:text-[#999999]'
                        : 'hover:bg-[#f5f5f7] dark:hover:bg-[#2a2a2c]'
                    }
                  >
                    <td className="py-3 pr-3 align-top">
                      <div className="font-mono-digits font-semibold text-[#1d1d1f] dark:text-white">
                        #{t.id}
                        {t.version > 1 && (
                          <span className="ml-1.5 text-xs font-semibold text-amber-700 dark:text-amber-400">
                            v{t.version}
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-[#7a7a7a] dark:text-[#cccccc] tabular-nums">
                        {formatTimeShort(t.createdAt)}
                        {t.status === 'VOIDED' ? ' · VOIDED' : ''}
                      </div>
                    </td>
                    <td className="py-3 pr-3 align-top">
                      <div className="font-semibold text-[#1d1d1f] dark:text-white">
                        {t.buyerName}
                      </div>
                      <div className="text-xs text-[#7a7a7a] dark:text-[#cccccc] tabular-nums">
                        Disc {t.discountPercent}% · {t.totalExpandedEntries} entries
                      </div>
                    </td>
                    <td className="py-3 pr-3 align-top">
                      <div className="text-xs font-medium text-[#374151] dark:text-[#e2e8f0] space-y-0.5">
                        {t.lines.slice(0, 3).map((l) => (
                          <div key={l.id}>
                            <span className="font-code-condensed text-base font-bold text-[#111827] dark:text-white">
                              {l.normalizedCode}
                            </span>{' '}
                            <span className="font-mono-digits">
                              ({l.betMode === 'LO'
                                ? `ឡូ ${l.loStations?.join('') ?? 'S1'}`
                                : l.posts.map(formatPostBadge).join('')}
                              ) ·{' '}
                              {l.currency === 'USD'
                                ? `${l.originalAmount}$`
                                : l.unitBetKHR.toLocaleString()}
                            </span>
                          </div>
                        ))}
                        {t.lines.length > 3 && (
                          <div className="text-[#7a7a7a] dark:text-[#cccccc]">
                            +{t.lines.length - 3} more lines
                          </div>
                        )}
                      </div>
                      {t.status === 'VOIDED' && t.voidReason && (
                        <div className="mt-1 text-xs font-medium text-red-700 dark:text-red-400">
                          Void reason: {t.voidReason}
                        </div>
                      )}
                    </td>
                    <td className="py-3 pr-3 align-top">
                      {t.status === 'VOIDED' ? (
                        <span className="text-xs font-semibold text-red-700 dark:text-red-400">
                          VOIDED
                        </span>
                      ) : t.paymentMode === 'CASH' ? (
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          PAID (CASH)
                        </span>
                      ) : (
                        <span className="text-xs font-semibold text-amber-700 dark:text-amber-400">
                          CREDIT · ជំពាក់
                        </span>
                      )}
                    </td>
                    <td className="py-3 pr-3 text-right align-top font-mono-digits">
                      <div
                        className={`font-semibold ${
                          t.status === 'VOIDED'
                            ? 'line-through text-[#7a7a7a]'
                            : 'text-[#1d1d1f] dark:text-white'
                        }`}
                      >
                        {formatKHR(t.netTotalKHR)}
                      </div>
                      <div className="text-xs text-[#7a7a7a] dark:text-[#cccccc]">
                        {formatUSD(t.netTotalKHR, rate)}
                      </div>
                    </td>
                    <td className="py-3 text-right align-top">
                      <div className="inline-flex flex-wrap justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => onViewInvoice(t)}
                          className="apple-btn-press min-h-[40px] inline-flex items-center gap-1 rounded-[8px] border border-[#e0e0e0] dark:border-[#3a3a3d] bg-[#fafafc] dark:bg-[#2a2a2c] px-2.5 py-1.5 text-xs font-semibold text-[#1d1d1f] dark:text-white hover:bg-[#f5f5f7] dark:hover:bg-[#3a3a3d]"
                        >
                          <FileText className="h-3.5 w-3.5" />
                          <span>Invoice</span>
                        </button>
                        {t.revisions.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setHistoryModalTicket(t)}
                            className="apple-btn-press min-h-[40px] inline-flex items-center gap-1 rounded-[8px] border border-[#e0e0e0] dark:border-[#3a3a3d] bg-[#fafafc] dark:bg-[#2a2a2c] px-2.5 py-1.5 text-xs font-semibold text-[#1d1d1f] dark:text-white hover:bg-[#f5f5f7] dark:hover:bg-[#3a3a3d]"
                          >
                            <History className="h-3.5 w-3.5" />
                            <span>v{t.version}</span>
                          </button>
                        )}
                        {t.status === 'ACTIVE' && !isLocked && (
                          <>
                            <button
                              type="button"
                              onClick={() => handleStartEditTicket(t)}
                              className="apple-btn-press min-h-[40px] inline-flex items-center gap-1 rounded-[8px] border border-[#e0e0e0] dark:border-[#3a3a3d] bg-[#fafafc] dark:bg-[#2a2a2c] px-2.5 py-1.5 text-xs font-semibold text-[#0066cc] dark:text-[#2997ff] hover:bg-[#f5f5f7] dark:hover:bg-[#3a3a3d]"
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                              <span>Edit</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setVoidPromptId(t.id);
                                setVoidReasonInput('');
                              }}
                              className="apple-btn-press min-h-[40px] inline-flex items-center gap-1 rounded-[8px] border border-red-200 dark:border-red-800 bg-[#fafafc] dark:bg-[#2a2a2c] px-2.5 py-1.5 text-xs font-semibold text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/50"
                            >
                              <XCircle className="h-3.5 w-3.5" />
                              <span>Void</span>
                            </button>
                          </>
                        )}
                      </div>

                      {/* Inline Void Reason Confirmation */}
                      {voidPromptId === t.id && (
                        <div className="mt-2 rounded-[11px] border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/50 p-2.5 text-left">
                          <div className="text-xs font-semibold text-red-900 dark:text-red-200">
                            Confirm Void #{t.id}
                          </div>
                          <input
                            type="text"
                            value={voidReasonInput}
                            onChange={(e) => setVoidReasonInput(e.target.value)}
                            placeholder="Reason for voiding..."
                            className="mt-1.5 min-h-[38px] w-full rounded-[8px] border border-red-300 dark:border-red-700 bg-white dark:bg-[#1d1d1f] px-2.5 py-1 text-xs text-[#1d1d1f] dark:text-white focus:outline-none"
                          />
                          <div className="mt-2 flex justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setVoidPromptId(null)}
                              className="apple-btn-press min-h-[36px] rounded-[8px] border border-[#e0e0e0] dark:border-[#3a3a3d] bg-white dark:bg-[#2a2a2c] px-2.5 py-1 text-xs font-semibold text-[#333333] dark:text-[#cccccc]"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                onVoidTicket(
                                  t.id,
                                  voidReasonInput.trim() || 'Voided by host before draw'
                                );
                                setVoidPromptId(null);
                              }}
                              className="apple-btn-press min-h-[36px] rounded-[8px] bg-red-700 px-2.5 py-1 text-xs font-semibold text-white hover:bg-red-800"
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
      {historyModalTicket && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4"
        >
          <div className="w-full max-w-md rounded-[18px] border border-[#e0e0e0] dark:border-[#3a3a3d] bg-white dark:bg-[#272729] p-5">
            <div className="flex items-center justify-between border-b border-[#f0f0f0] dark:border-[#3a3a3d] pb-3">
              <h3 className="apple-display text-base font-semibold text-[#1d1d1f] dark:text-white">
                Revision Audit · #{historyModalTicket.id}
              </h3>
              <button
                type="button"
                onClick={() => setHistoryModalTicket(null)}
                className="apple-btn-press min-h-[40px] min-w-[40px] rounded-full bg-[#f5f5f7] dark:bg-[#2a2a2c] text-[#1d1d1f] dark:text-white hover:bg-[#e8e8ed] dark:hover:bg-[#3a3a3d]"
              >
                ✕
              </button>
            </div>
            <div className="mt-4 space-y-3">
              {historyModalTicket.revisions.map((rev) => (
                <div
                  key={rev.version}
                  className="rounded-[12px] border border-[#e0e0e0] dark:border-[#3a3a3d] bg-[#f5f5f7] dark:bg-[#2a2a2c] p-3 text-sm"
                >
                  <div className="flex justify-between font-semibold text-[#1d1d1f] dark:text-white">
                    <span>Edited from v{rev.version}</span>
                    <span className="font-mono text-xs text-[#7a7a7a] dark:text-[#cccccc]">
                      {formatTimeShort(rev.editedAt)}
                    </span>
                  </div>
                  <div className="mt-1 text-xs text-[#333333] dark:text-[#cccccc]">
                    {rev.reason}
                  </div>
                  <div className="mt-1.5 font-mono-digits text-xs text-[#7a7a7a] dark:text-[#cccccc]">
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
        defaultMultiplier2D={settings.defaultMultiplier2D}
        defaultMultiplier3D={settings.defaultMultiplier3D}
        onSave={(savedBuyer) => {
          onSaveBuyer(savedBuyer);
          setSelectedBuyerId(savedBuyer.id);
          if (!editingTicketId) {
            setPaymentMode(savedBuyer.defaultPaymentMode);
          }
        }}
        onClose={() => setBuyerModalOpen(false)}
      />
    </div>
  );
};
