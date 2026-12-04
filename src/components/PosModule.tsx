import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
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
  AppSettings,
  BetCurrency,
  BuyerProfile,
  PaymentMode,
  POST_LABELS,
  PostId,
  SessionId,
  Ticket,
  TicketLine,
} from '../types/lottery';
import {
  bi,
  formatBetTypeLabel,
  formatKHR,
  formatMoney,
  formatPostBadge,
  formatTimeShort,
  formatUSD,
} from '../utils/formatters';
import {
  formatLinesToShorthand,
  formatShorthandAmount,
  parseInlineAmount,
  parseShorthandBatch,
  QuickStakeOption,
  recalcLineSubtotal,
} from '../utils/parser';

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

const DEFAULT_SAMPLE_INPUT = `542
456x
12 1,000 CD
55 2$ A
88 10k FABCD`;

const QUICK_KHR_PRESETS: Array<{ label: string; amount: number }> = [
  { label: '100', amount: 100 },
  { label: '200', amount: 200 },
  { label: '300', amount: 300 },
  { label: '500', amount: 500 },
  { label: '1,000', amount: 1000 },
  { label: '2,000', amount: 2000 },
  { label: '10K', amount: 10000 },
  { label: '20K', amount: 20000 },
];

const QUICK_USD_PRESETS: Array<{ label: string; amount: number }> = [
  { label: '1$', amount: 1 },
  { label: '2$', amount: 2 },
  { label: '5$', amount: 5 },
  { label: '10$', amount: 10 },
  { label: '20$', amount: 20 },
];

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
  const [inputCurrency, setInputCurrency] = useState<BetCurrency>('KHR');
  const [quickStake, setQuickStake] = useState<QuickStakeOption>({
    currency: 'KHR',
    originalAmount: 500,
  });
  const [quickPriceScope, setQuickPriceScope] = useState<'UNPRICED' | 'ALL'>('UNPRICED');
  const [customQuickPriceInput, setCustomQuickPriceInput] = useState<string>('');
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

  // Ticket ledger filters & void state
  const [ticketFilter, setTicketFilter] = useState<'ALL' | 'ACTIVE' | 'CREDIT' | 'VOIDED'>('ALL');
  const [ticketSearch, setTicketSearch] = useState<string>('');
  const [voidPromptId, setVoidPromptId] = useState<string | null>(null);
  const [voidReasonInput, setVoidReasonInput] = useState<string>('');
  const [historyModalTicket, setHistoryModalTicket] = useState<Ticket | null>(null);
  const [buyerModalOpen, setBuyerModalOpen] = useState<boolean>(false);
  const [editingBuyerProfile, setEditingBuyerProfile] = useState<BuyerProfile | null>(null);

  const selectedBuyer = useMemo(
    () => buyers.find((b) => b.id === selectedBuyerId) ?? buyers[0],
    [buyers, selectedBuyerId]
  );

  // Apply external prefill (e.g. Roll Over Winnings from 4:30 PM to 6:30 PM)
  useEffect(() => {
    if (!prefillDraft) return;
    if (prefillDraft.buyerId) setSelectedBuyerId(prefillDraft.buyerId);
    if (prefillDraft.posts) setSelectedPosts(prefillDraft.posts);
    if (prefillDraft.rawText) setRawText(prefillDraft.rawText);
    if (prefillDraft.paymentMode) setPaymentMode(prefillDraft.paymentMode);
    setRolloverSourceId(prefillDraft.rolloverFromTicketId);
    setEditingTicketId(null);
    setManualLinesOverride(null);
    setAmountDrafts({});
    onClearPrefill();
  }, [prefillDraft, onClearPrefill]);

  const parsedBatch = useMemo(() => {
    return parseShorthandBatch(rawText, selectedPosts, inputCurrency, rate, quickStake);
  }, [rawText, selectedPosts, inputCurrency, rate, quickStake]);

  const activeLines = manualLinesOverride ?? parsedBatch.lines;
  const unpricedLineCount = useMemo(
    () => activeLines.filter((l) => l.hasExplicitAmount === false).length,
    [activeLines]
  );

  const totals = useMemo(() => {
    const totalExpandedEntries = activeLines.reduce(
      (s, l) => s + l.expandedNumbers.length * l.posts.length,
      0
    );
    const grossTotalKHR = activeLines.reduce((s, l) => s + l.lineGrossKHR, 0);
    const discPct = selectedBuyer?.discountPercent ?? 0;
    const discountAmountKHR = Math.round((grossTotalKHR * discPct) / 100);
    const netTotalKHR = grossTotalKHR - discountAmountKHR;
    return { totalExpandedEntries, grossTotalKHR, discountAmountKHR, netTotalKHR };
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
    const found = buyers.find((b) => b.id === buyerId);
    if (found && !editingTicketId) {
      setPaymentMode(found.defaultPaymentMode);
    }
  };

  const togglePost = (post: PostId) => {
    setManualLinesOverride(null);
    setAmountDrafts({});
    setSelectedPosts((prev) =>
      prev.includes(post) ? prev.filter((p) => p !== post) : ALL_POSTS.filter((p) => prev.includes(p) || p === post)
    );
  };

  const handleToggleLinePost = (lineId: string, post: PostId) => {
    const updated = activeLines.map((l) => {
      if (l.id !== lineId) return l;
      const exists = l.posts.includes(post);
      const nextPosts = exists
        ? l.posts.filter((p) => p !== post)
        : ALL_POSTS.filter((p) => l.posts.includes(p) || p === post);
      return recalcLineSubtotal({ ...l, posts: nextPosts }, rate);
    });
    syncLinesAndShorthand(updated);
  };

  const handleShorthandInputChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const nextVal = e.target.value;
    const selStart = e.target.selectionStart;
    const selEnd = e.target.selectionEnd;
    // Automatically convert "+" right after 2-3 digit numbers or ranges into "x" (e.g. "456+" -> "456x")
    const transformed = nextVal.replace(/(\d{2,3})\+/g, '$1x');

    setManualLinesOverride(null);
    setAmountDrafts({});
    setRawText(transformed);

    if (transformed !== nextVal && selStart !== null && selEnd !== null) {
      window.requestAnimationFrame(() => {
        if (textareaRef.current) {
          textareaRef.current.setSelectionRange(selStart, selEnd);
        }
      });
    }
  };

  const handleApplyQuickStake = (next: QuickStakeOption, forceAll: boolean = false) => {
    setQuickStake(next);
    setAmountDrafts({});
    if (forceAll || quickPriceScope === 'ALL') {
      if (activeLines.length > 0) {
        const updated = activeLines.map((l) =>
          recalcLineSubtotal(
            {
              ...l,
              currency: next.currency,
              originalAmount: next.originalAmount,
              hasExplicitAmount: true,
            },
            rate
          )
        );
        syncLinesAndShorthand(updated);
      }
      return;
    }

    if (manualLinesOverride) {
      const hasAnyUnpriced = manualLinesOverride.some((l) => l.hasExplicitAmount === false);
      if (hasAnyUnpriced) {
        const updated = manualLinesOverride.map((l) =>
          l.hasExplicitAmount === false
            ? recalcLineSubtotal(
                { ...l, currency: next.currency, originalAmount: next.originalAmount },
                rate
              )
            : l
        );
        setManualLinesOverride(updated);
      }
    }
  };

  const handleApplyCustomQuickPrice = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseInlineAmount(customQuickPriceInput, inputCurrency, rate);
    if (!parsed) return;
    handleApplyQuickStake({
      currency: parsed.currency,
      originalAmount: parsed.originalAmount,
    });
    setCustomQuickPriceInput('');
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

  const hasInvalidEmptyPostsLine = activeLines.some((l) => l.posts.length === 0);

  const handleSaveAndIssue = () => {
    if (!selectedBuyer || activeLines.length === 0 || hasInvalidEmptyPostsLine || isLocked) return;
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
  };

  const handleStartEditTicket = (ticket: Ticket) => {
    setEditingTicketId(ticket.id);
    setSelectedBuyerId(ticket.buyerId);
    setPaymentMode(ticket.paymentMode);
    setEditReason('');
    setRolloverSourceId(ticket.rolloverFromTicketId);
    if (ticket.lines.length > 0) {
      setSelectedPosts([...ticket.lines[0].posts]);
    }
    const clonedLines = ticket.lines.map((l) => ({ ...l, hasExplicitAmount: true }));
    setManualLinesOverride(clonedLines);
    setAmountDrafts({});
    setRawText(formatLinesToShorthand(clonedLines, ticket.lines[0]?.posts));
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
      {/* Main POS Entry & Live Breakdown Grid */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        {/* Left Column: Buyer, Posts & Shorthand Batch Input */}
        <div className="xl:col-span-5 space-y-5">
          <div className="ledger-card rounded-[18px] border border-[#e0e0e0] dark:border-[#3a3a3d] bg-white dark:bg-[#272729] p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#f0f0f0] dark:border-[#3a3a3d] pb-3.5">
              <div>
                <h2 className="apple-display text-lg font-semibold text-[#1d1d1f] dark:text-white">
                  {editingTicketId
                    ? `${bi('Editing Ticket', 'កែប្រែសន្លឹកឆ្នោត', lang)} #${editingTicketId}`
                    : bi('New Batch Ticket', 'បញ្ចូលសន្លឹកឆ្នោតថ្មី', lang)}
                </h2>
                <p className="text-xs text-[#7a7a7a] dark:text-[#cccccc]">
                  {selectedDate} · {selectedSession === 'PM_1630' ? '4:30 PM Afternoon' : '6:30 PM Evening'}
                </p>
              </div>
              {editingTicketId && (
                <button
                  type="button"
                  onClick={handleCancelEdit}
                  className="apple-btn-press min-h-[44px] inline-flex items-center gap-1.5 rounded-[8px] border border-[#e0e0e0] dark:border-[#3a3a3d] bg-[#fafafc] dark:bg-[#2a2a2c] px-3 py-2 text-xs font-semibold text-[#333333] dark:text-[#cccccc]"
                >
                  <RotateCcw className="h-4 w-4" />
                  <span>{bi('Cancel Edit', 'បោះបង់ការកែ', lang)}</span>
                </button>
              )}
            </div>

            {rolloverSourceId && (
              <div className="mt-4 flex items-center justify-between rounded-[11px] border border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/60 px-3.5 py-2.5 text-sm font-medium text-emerald-900 dark:text-emerald-200">
                <span>
                  {bi('Rolling over winnings from', 'បង្វិលប្រាក់ឈ្នះពីសន្លឹក', lang)} #{rolloverSourceId}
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

            {/* Buyer & Payment Mode */}
            <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <label
                    htmlFor="pos-buyer-select"
                    className="text-sm font-semibold text-[#333333] dark:text-[#cccccc]"
                  >
                    {bi('Buyer / Agent', 'អតិថិជន / ភ្នាក់ងារ', lang)}
                  </label>
                  <div className="inline-flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingBuyerProfile(selectedBuyer ?? null);
                        setBuyerModalOpen(true);
                      }}
                      disabled={!selectedBuyer}
                      title="Edit selected buyer discount, payout rates & budget cap"
                      className="apple-btn-press min-h-[30px] rounded-[8px] border border-[#e0e0e0] dark:border-[#3a3a3d] bg-[#fafafc] dark:bg-[#2a2a2c] px-2 py-0.5 text-xs font-semibold text-[#0066cc] dark:text-[#2997ff] hover:bg-[#f5f5f7] dark:hover:bg-[#3a3a3d]"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingBuyerProfile(null);
                        setBuyerModalOpen(true);
                      }}
                      title="Add a new Buyer or Agent directly from POS"
                      className="apple-btn-press min-h-[30px] inline-flex items-center gap-1 rounded-full bg-[#0066cc] px-2.5 py-0.5 text-xs font-semibold text-white hover:bg-[#0055b3]"
                    >
                      <UserPlus className="h-3 w-3" />
                      <span>New</span>
                    </button>
                  </div>
                </div>
                <select
                  id="pos-buyer-select"
                  value={selectedBuyer?.id ?? ''}
                  onChange={(e) => handleSelectBuyer(e.target.value)}
                  className="min-h-[44px] w-full rounded-[11px] border border-[#e0e0e0] dark:border-[#3a3a3d] bg-[#fafafc] dark:bg-[#2a2a2c] px-3 py-2 text-sm font-semibold text-[#1d1d1f] dark:text-white focus:border-[#0071e3] focus:outline-none"
                >
                  {buyers.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name} ({b.discountPercent}% off)
                    </option>
                  ))}
                </select>
                {selectedBuyer && (
                  <div className="mt-1.5 text-xs text-[#7a7a7a] dark:text-[#cccccc] tabular-nums">
                    {bi('Disc', 'កាត់ទឹក', lang)}: {selectedBuyer.discountPercent}% · 2 លេខ:{' '}
                    {selectedBuyer.multiplier2D}x · 3 លេខ: {selectedBuyer.multiplier3D}x
                    <span className="block text-[11px] opacity-85">
                      Applies discount, payout rates &amp; credit/budget rules
                    </span>
                  </div>
                )}
              </div>

              <div>
                <span className="mb-1.5 block text-sm font-semibold text-[#333333] dark:text-[#cccccc]">
                  {bi('Payment Mode', 'ការទូទាត់', lang)}
                </span>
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

            {/* Target Post Selector */}
            <div className="mt-5">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-semibold text-[#333333] dark:text-[#cccccc]">
                  {bi('Target Posts', 'ជ្រើសរើសប៉ុស្តិ៍', lang)} ({selectedPosts.length}{' '}
                  {bi('selected', 'ប៉ុស្តិ៍', lang)})
                </span>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setManualLinesOverride(null);
                      setSelectedPosts([...ABCD_POSTS]);
                    }}
                    className="apple-btn-press min-h-[38px] rounded-[8px] border border-[#e0e0e0] dark:border-[#3a3a3d] bg-[#fafafc] dark:bg-[#2a2a2c] px-3 py-1.5 text-xs font-semibold text-[#333333] dark:text-[#cccccc] hover:bg-[#f5f5f7] dark:hover:bg-[#3a3a3d]"
                  >
                    ABCD (4)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setManualLinesOverride(null);
                      setSelectedPosts([...ALL_POSTS]);
                    }}
                    className="apple-btn-press min-h-[38px] rounded-[8px] border border-[#e0e0e0] dark:border-[#3a3a3d] bg-[#fafafc] dark:bg-[#2a2a2c] px-3 py-1.5 text-xs font-semibold text-[#333333] dark:text-[#cccccc] hover:bg-[#f5f5f7] dark:hover:bg-[#3a3a3d]"
                  >
                    All 5 (FABCD)
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-5 gap-2">
                {ALL_POSTS.map((post) => {
                  const active = selectedPosts.includes(post);
                  return (
                    <button
                      key={post}
                      type="button"
                      onClick={() => togglePost(post)}
                      aria-pressed={active}
                      className={`apple-btn-press min-h-[48px] rounded-[11px] border text-base font-semibold ${
                        active
                          ? 'border-[#0066cc] bg-[#0066cc] text-white'
                          : 'border-[#e0e0e0] dark:border-[#3a3a3d] bg-[#fafafc] dark:bg-[#2a2a2c] text-[#333333] dark:text-[#cccccc] hover:bg-[#f5f5f7] dark:hover:bg-[#3a3a3d]'
                      }`}
                    >
                      {POST_LABELS[post].short}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Shorthand Multi-Line Textarea */}
            <div className="mt-5">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor="shorthand-batch-input"
                  className="text-sm font-semibold text-[#333333] dark:text-[#cccccc]"
                >
                  {bi('Multi-Line Shorthand Entry', 'បញ្ចូលលេខឆ្នោតជាបណ្តុំ', lang)}
                </label>
                <div className="flex items-center gap-2">
                  <div
                    title="Default currency for plain numbers without $"
                    className="inline-flex rounded-full border border-[#e0e0e0] dark:border-[#3a3a3d] bg-[#f5f5f7] dark:bg-[#2a2a2c] p-0.5 text-xs font-semibold"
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
                          : 'text-[#333333] dark:text-[#cccccc]'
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
                          : 'text-[#333333] dark:text-[#cccccc]'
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
                    className="apple-btn-press min-h-[36px] rounded-[8px] border border-[#e0e0e0] dark:border-[#3a3a3d] bg-[#fafafc] dark:bg-[#2a2a2c] px-2.5 py-1 text-xs font-semibold text-[#0066cc] dark:text-[#2997ff]"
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
                    className="apple-btn-press min-h-[36px] rounded-[8px] border border-[#e0e0e0] dark:border-[#3a3a3d] bg-[#fafafc] dark:bg-[#2a2a2c] px-2.5 py-1 text-xs font-semibold text-[#333333] dark:text-[#cccccc]"
                  >
                    Clear
                  </button>
                </div>
              </div>

              <textarea
                ref={textareaRef}
                id="shorthand-batch-input"
                rows={6}
                value={rawText}
                onChange={handleShorthandInputChange}
                placeholder={`542\n456+\n12 1,000 CD\n55 2$ A\n88 10k FABCD`}
                className="font-mono-digits w-full rounded-[12px] border border-[#e0e0e0] dark:border-[#3a3a3d] bg-[#f5f5f7] dark:bg-[#2a2a2c] p-3.5 text-base font-medium leading-relaxed text-[#1d1d1f] dark:text-white focus:border-[#0071e3] focus:bg-white dark:focus:bg-[#252527] focus:outline-none"
              />
              <div className="mt-1.5 text-xs text-[#7a7a7a] dark:text-[#cccccc]">
                Type <span className="font-mono font-semibold text-[#1d1d1f] dark:text-white">+</span> for perm (<span className="font-mono font-semibold text-[#1d1d1f] dark:text-white">456+</span> → <span className="font-mono font-semibold text-[#1d1d1f] dark:text-white">456x</span>),{' '}
                <span className="font-mono font-semibold text-[#1d1d1f] dark:text-white">1,000</span> or{' '}
                <span className="font-mono font-semibold text-[#1d1d1f] dark:text-white">10k</span> for KHR,{' '}
                <span className="font-mono font-semibold text-[#1d1d1f] dark:text-white">2$</span> for USD,{' '}
                <span className="font-mono font-semibold text-[#1d1d1f] dark:text-white">34 CD</span> for posts, or enter numbers alone and pick a Quick Price.
              </div>

              {parsedBatch.errors.length > 0 && !manualLinesOverride && (
                <div className="mt-3 rounded-[11px] border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/50 p-3 text-xs text-red-800 dark:text-red-200 space-y-1">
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

        {/* Right Column: Quick Price Entry Card + Interactive Live Ticket Breakdown & Checkout */}
        <div className="xl:col-span-7 space-y-5">
          {/* Quick Price Entry Card */}
          <div className="ledger-card rounded-[18px] border border-[#e0e0e0] dark:border-[#3a3a3d] bg-white dark:bg-[#272729] p-5">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#f0f0f0] dark:border-[#3a3a3d] pb-3.5">
              <div>
                <h2 className="apple-display text-base font-semibold text-[#1d1d1f] dark:text-white">
                  {bi('Quick Price Entry', 'ជ្រើសរើសទឹកប្រាក់ចាក់រហ័ស', lang)}
                </h2>
                <p className="text-xs text-[#7a7a7a] dark:text-[#cccccc] tabular-nums">
                  Active Quick Price:{' '}
                  <span className="font-mono-digits font-semibold text-[#0066cc] dark:text-[#2997ff]">
                    {quickStake.currency === 'USD'
                      ? `${quickStake.originalAmount}$`
                      : `${quickStake.originalAmount.toLocaleString('en-US')} ៛`}
                    {quickStake.currency === 'KHR' &&
                      quickStake.originalAmount >= 10000 &&
                      quickStake.originalAmount % 1000 === 0 &&
                      ` (${quickStake.originalAmount / 1000}k)`}
                  </span>
                  {unpricedLineCount > 0
                    ? ` · Auto-applies to ${unpricedLineCount} number-only line${unpricedLineCount > 1 ? 's' : ''}`
                    : ' · Applies to numbers entered without a price'}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1 rounded-full border border-[#e0e0e0] dark:border-[#3a3a3d] bg-[#f5f5f7] dark:bg-[#2a2a2c] p-1">
                  <button
                    type="button"
                    onClick={() => setQuickPriceScope('UNPRICED')}
                    className={`apple-btn-press min-h-[36px] rounded-full px-3 py-1 text-xs font-semibold whitespace-nowrap ${
                      quickPriceScope === 'UNPRICED'
                        ? 'bg-[#0066cc] text-white'
                        : 'text-[#333333] dark:text-[#cccccc]'
                    }`}
                  >
                    Unpriced Lines
                  </button>
                  <button
                    type="button"
                    onClick={() => setQuickPriceScope('ALL')}
                    className={`apple-btn-press min-h-[36px] rounded-full px-3 py-1 text-xs font-semibold whitespace-nowrap ${
                      quickPriceScope === 'ALL'
                        ? 'bg-[#0066cc] text-white'
                        : 'text-[#333333] dark:text-[#cccccc]'
                    }`}
                  >
                    All Lines
                  </button>
                </div>

                {quickPriceScope === 'UNPRICED' && activeLines.length > 0 && (
                  <button
                    type="button"
                    onClick={() => handleApplyQuickStake(quickStake, true)}
                    className="apple-btn-secondary-pill min-h-[36px] px-3 py-1 text-xs font-semibold whitespace-nowrap"
                  >
                    Apply {formatShorthandAmount(quickStake.currency, quickStake.originalAmount)} to All
                  </button>
                )}
              </div>
            </div>

            <div className="mt-3.5 space-y-2.5">
              {/* KHR Quick Presets */}
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="mr-1 min-w-[42px] text-xs font-semibold text-[#7a7a7a] dark:text-[#cccccc]">
                  KHR (៛)
                </span>
                {QUICK_KHR_PRESETS.map((preset) => {
                  const isActive =
                    quickStake.currency === 'KHR' && quickStake.originalAmount === preset.amount;
                  return (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() =>
                        handleApplyQuickStake({ currency: 'KHR', originalAmount: preset.amount })
                      }
                      aria-pressed={isActive}
                      className={`apple-btn-press min-h-[42px] rounded-[10px] border px-3.5 py-1.5 font-mono-digits text-sm font-semibold whitespace-nowrap ${
                        isActive
                          ? 'border-[#0066cc] bg-[#0066cc] text-white'
                          : 'border-[#e0e0e0] dark:border-[#3a3a3d] bg-[#fafafc] dark:bg-[#2a2a2c] text-[#1d1d1f] dark:text-white hover:bg-[#f5f5f7] dark:hover:bg-[#3a3a3d]'
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>

              {/* USD Quick Presets + Custom Quick Price */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="mr-1 min-w-[42px] text-xs font-semibold text-[#7a7a7a] dark:text-[#cccccc]">
                    USD ($)
                  </span>
                  {QUICK_USD_PRESETS.map((preset) => {
                    const isActive =
                      quickStake.currency === 'USD' && quickStake.originalAmount === preset.amount;
                    return (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() =>
                          handleApplyQuickStake({ currency: 'USD', originalAmount: preset.amount })
                        }
                        aria-pressed={isActive}
                        className={`apple-btn-press min-h-[42px] rounded-[10px] border px-3.5 py-1.5 font-mono-digits text-sm font-semibold whitespace-nowrap ${
                          isActive
                            ? 'border-emerald-700 bg-emerald-700 text-white'
                            : 'border-[#e0e0e0] dark:border-[#3a3a3d] bg-[#fafafc] dark:bg-[#2a2a2c] text-[#1d1d1f] dark:text-white hover:bg-[#f5f5f7] dark:hover:bg-[#3a3a3d]'
                        }`}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                </div>

                <form onSubmit={handleApplyCustomQuickPrice} className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={customQuickPriceInput}
                    onChange={(e) => setCustomQuickPriceInput(e.target.value)}
                    placeholder="Other (e.g. 5,000, 15k, 3$)"
                    aria-label="Custom quick price"
                    className="font-mono-digits min-h-[42px] w-44 rounded-[10px] border border-[#e0e0e0] dark:border-[#3a3a3d] bg-[#fafafc] dark:bg-[#2a2a2c] px-3 py-1.5 text-xs font-semibold text-[#1d1d1f] dark:text-white focus:border-[#0071e3] focus:outline-none"
                  />
                  <button
                    type="submit"
                    className="apple-btn-press min-h-[42px] rounded-[10px] border border-[#e0e0e0] dark:border-[#3a3a3d] bg-[#fafafc] dark:bg-[#2a2a2c] px-3 py-1.5 text-xs font-semibold text-[#0066cc] dark:text-[#2997ff] hover:bg-[#f5f5f7] dark:hover:bg-[#3a3a3d]"
                  >
                    Set
                  </button>
                </form>
              </div>
            </div>
          </div>

          <div className="ledger-card rounded-[18px] border border-[#e0e0e0] dark:border-[#3a3a3d] bg-white dark:bg-[#272729] p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#f0f0f0] dark:border-[#3a3a3d] pb-3.5">
              <div>
                <h2 className="apple-display text-lg font-semibold text-[#1d1d1f] dark:text-white">
                  {bi('Live Ticket Breakdown', 'សង្ខេបលម្អិតសន្លឹកឆ្នោត', lang)}
                </h2>
                <p className="text-xs text-[#7a7a7a] dark:text-[#cccccc] tabular-nums">
                  {activeLines.length} lines · {totals.totalExpandedEntries} total post entries
                </p>
              </div>
              <div className="text-right font-mono text-xs text-[#7a7a7a] dark:text-[#cccccc] tabular-nums">
                1 USD = {rate.toLocaleString()} KHR
              </div>
            </div>

            {activeLines.length === 0 ? (
              <div className="py-12 text-center text-sm text-[#7a7a7a] dark:text-[#cccccc]">
                Enter numbers on the left (for example: <span className="font-mono font-semibold text-[#1d1d1f] dark:text-white">542</span>, <span className="font-mono font-semibold text-[#1d1d1f] dark:text-white">456+</span>, or <span className="font-mono font-semibold text-[#1d1d1f] dark:text-white">55 2$ A</span>) to preview expanded combinations and totals.
              </div>
            ) : (
              <div className="mt-4 divide-y divide-[#f0f0f0] dark:divide-[#3a3a3d]">
                {activeLines.map((line) => {
                  const isExpandedOpen = Boolean(expandedLineIds[line.id]);
                  const betLabel = formatBetTypeLabel(line.betType);
                  const displayAmountValue =
                    amountDrafts[line.id] ??
                    (line.currency === 'USD'
                      ? `${line.originalAmount}$`
                      : line.originalAmount.toLocaleString('en-US'));

                  return (
                    <div key={line.id} className="py-4 first:pt-0 space-y-3">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        {/* Number Badge & Digit Metadata */}
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono-digits inline-block rounded-[8px] border border-[#e0e0e0] dark:border-[#3a3a3d] bg-[#f5f5f7] dark:bg-[#2a2a2c] px-2.5 py-1 text-base font-semibold text-[#1d1d1f] dark:text-white">
                              {line.normalizedCode}
                            </span>
                            <span
                              title={`${betLabel} (${line.betType})`}
                              className="text-xs font-semibold text-[#7a7a7a] dark:text-[#cccccc]"
                            >
                              {betLabel} · {line.expandedNumbers.length} combo
                              {line.expandedNumbers.length > 1 ? 's' : ''} × {line.posts.length}{' '}
                              post{line.posts.length !== 1 ? 's' : ''} (
                              {line.posts.length > 0
                                ? line.posts.map(formatPostBadge).join(', ')
                                : 'None'}
                              )
                              {line.hasExplicitAmount === false ? ' · Quick price' : ''}
                            </span>
                          </div>

                          {/* Inline Clickable Post Toggles per Card */}
                          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                            <span className="mr-1 text-xs font-medium text-[#7a7a7a] dark:text-[#cccccc]">
                              Posts:
                            </span>
                            {ALL_POSTS.map((p) => {
                              const isActive = line.posts.includes(p);
                              return (
                                <button
                                  key={p}
                                  type="button"
                                  onClick={() => handleToggleLinePost(line.id, p)}
                                  aria-pressed={isActive}
                                  title={`Toggle Post ${p} for ${line.normalizedCode}`}
                                  className={`apple-btn-press min-h-[36px] min-w-[38px] rounded-full border px-2 py-1 text-xs font-semibold ${
                                    isActive
                                      ? 'border-[#0066cc] bg-[#0066cc] text-white'
                                      : 'border-[#e0e0e0] dark:border-[#3a3a3d] bg-[#fafafc] dark:bg-[#2a2a2c] text-[#333333] dark:text-[#cccccc] hover:bg-[#f5f5f7] dark:hover:bg-[#3a3a3d]'
                                  }`}
                                >
                                  {p}
                                </button>
                              );
                            })}
                            {line.posts.length === 0 && (
                              <span className="ml-1 text-xs font-semibold text-red-700 dark:text-red-400">
                                Select at least 1 post
                              </span>
                            )}
                          </div>

                          {line.expandedNumbers.length > 1 && (
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedLineIds((prev) => ({
                                  ...prev,
                                  [line.id]: !prev[line.id],
                                }))
                              }
                              className="mt-2 text-xs font-semibold text-[#0066cc] dark:text-[#2997ff] underline"
                            >
                              {isExpandedOpen
                                ? 'Hide numbers'
                                : `Show ${line.expandedNumbers.length} expanded numbers`}
                            </button>
                          )}

                          {isExpandedOpen && (
                            <div className="mt-2 flex flex-wrap gap-1.5">
                              {line.expandedNumbers.map((num) => (
                                <span
                                  key={num}
                                  className="font-mono-digits rounded-[6px] border border-[#e0e0e0] dark:border-[#3a3a3d] bg-[#f5f5f7] dark:bg-[#2a2a2c] px-2 py-0.5 text-xs font-semibold text-[#1d1d1f] dark:text-white"
                                >
                                  {num}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>

                        {/* Currency-Aware Amount Input + Stepper + Line Subtotal */}
                        <div className="flex flex-wrap items-center gap-2">
                          <div className="inline-flex items-center rounded-[10px] border border-[#e0e0e0] dark:border-[#3a3a3d] bg-[#fafafc] dark:bg-[#2a2a2c]">
                            <button
                              type="button"
                              onClick={() => handleStepLineStake(line.id, -1)}
                              aria-label={`Decrease stake for ${line.normalizedCode} by ${
                                line.currency === 'USD' ? '$1' : '100 KHR'
                              }`}
                              title={line.currency === 'USD' ? '-$1' : '-100 ៛'}
                              className="apple-btn-press min-h-[44px] min-w-[40px] inline-flex items-center justify-center text-[#1d1d1f] dark:text-white hover:bg-[#f5f5f7] dark:hover:bg-[#3a3a3d] rounded-l-[10px]"
                            >
                              <Minus className="h-4 w-4" />
                            </button>

                            <div className="flex items-center border-x border-[#e0e0e0] dark:border-[#3a3a3d] px-1.5">
                              <input
                                type="text"
                                aria-label={`Stake amount for ${line.normalizedCode}`}
                                value={displayAmountValue}
                                onChange={(e) => handleInlineAmountChange(line, e.target.value)}
                                onBlur={() => handleInlineAmountBlur(line.id)}
                                placeholder={line.currency === 'USD' ? '2$' : '500'}
                                className="font-mono-digits min-h-[42px] w-20 bg-transparent px-1 text-center text-sm font-semibold text-[#1d1d1f] dark:text-white focus:outline-none"
                              />
                              <button
                                type="button"
                                onClick={() => handleToggleLineCurrency(line.id)}
                                title="Click to switch currency between KHR (៛) and USD ($)"
                                className={`apple-btn-press min-h-[30px] rounded-[6px] px-1.5 py-0.5 font-mono text-xs font-semibold ${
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
                              aria-label={`Increase stake for ${line.normalizedCode} by ${
                                line.currency === 'USD' ? '$1' : '100 KHR'
                              }`}
                              title={line.currency === 'USD' ? '+$1' : '+100 ៛'}
                              className="apple-btn-press min-h-[44px] min-w-[40px] inline-flex items-center justify-center text-[#1d1d1f] dark:text-white hover:bg-[#f5f5f7] dark:hover:bg-[#3a3a3d] rounded-r-[10px]"
                            >
                              <Plus className="h-4 w-4" />
                            </button>
                          </div>

                          <div className="min-w-[110px] text-right font-mono-digits">
                            <div className="text-sm font-semibold text-[#1d1d1f] dark:text-white">
                              {formatKHR(line.lineGrossKHR)}
                            </div>
                            <div className="text-[11px] text-[#7a7a7a] dark:text-[#cccccc]">
                              {formatUSD(line.lineGrossKHR, rate)}
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() => handleDeleteLine(line.id)}
                            aria-label={`Remove line ${line.normalizedCode}`}
                            className="apple-btn-press min-h-[44px] min-w-[40px] inline-flex items-center justify-center rounded-[10px] text-[#7a7a7a] dark:text-[#cccccc] hover:bg-red-50 dark:hover:bg-red-950/60 hover:text-red-700 dark:hover:text-red-300"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Financial Totals & Primary CTA */}
            <div className="mt-5 rounded-[14px] border border-[#e0e0e0] dark:border-[#3a3a3d] bg-[#f5f5f7] dark:bg-[#2a2a2c] p-4 space-y-2">
              <div className="flex justify-between text-sm text-[#333333] dark:text-[#cccccc]">
                <span>{bi('Gross Total', 'សរុបដើម', lang)}</span>
                <span className="font-mono-digits font-semibold text-[#1d1d1f] dark:text-white">
                  {formatKHR(totals.grossTotalKHR)} · {formatUSD(totals.grossTotalKHR, rate)}
                </span>
              </div>
              <div className="flex justify-between text-sm text-[#333333] dark:text-[#cccccc]">
                <span>
                  {bi('Agent Discount', 'កាត់ទឹក', lang)} ({selectedBuyer?.discountPercent ?? 0}%)
                </span>
                <span className="font-mono-digits font-semibold text-emerald-700 dark:text-emerald-400">
                  -{formatKHR(totals.discountAmountKHR)}
                </span>
              </div>
              <div className="flex flex-wrap items-baseline justify-between gap-2 border-t border-[#e0e0e0] dark:border-[#3a3a3d] pt-2.5">
                <span className="text-base font-semibold text-[#1d1d1f] dark:text-white">
                  {bi('Net Payable Grand Total', 'សរុបត្រូវបង់ចុងក្រោយ', lang)}
                </span>
                <div className="text-right">
                  <div className="font-mono-digits text-xl font-semibold text-[#1d1d1f] dark:text-white">
                    {formatMoney(totals.netTotalKHR, rate, settings.currencyDisplay)}
                  </div>
                  {settings.currencyDisplay !== 'BOTH' && (
                    <div className="font-mono-digits text-xs text-[#7a7a7a] dark:text-[#cccccc]">
                      {formatUSD(totals.netTotalKHR, rate)} · {formatKHR(totals.netTotalKHR)}
                    </div>
                  )}
                </div>
              </div>
            </div>

            {isLocked && (
              <div className="mt-4 flex items-center gap-2 rounded-[11px] border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/60 px-3.5 py-2.5 text-sm font-semibold text-red-800 dark:text-red-200">
                <XCircle className="h-4 w-4 shrink-0" />
                <span>
                  Session is LOCKED past cutoff. Enable Host Override in the session bar to save or edit tickets.
                </span>
              </div>
            )}

            <button
              type="button"
              disabled={isLocked || activeLines.length === 0 || hasInvalidEmptyPostsLine || !selectedBuyer}
              onClick={handleSaveAndIssue}
              className="apple-btn-primary mt-4 min-h-[52px] w-full inline-flex items-center justify-center gap-2.5 px-6 py-3 text-base font-semibold disabled:cursor-not-allowed disabled:bg-[#d2d2d7] dark:disabled:bg-[#3a3a3d] disabled:text-[#7a7a7a] dark:disabled:text-[#999999]"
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

      {/* Session Saved Tickets & Revisions Table */}
      <section className="ledger-card rounded-[18px] border border-[#e0e0e0] dark:border-[#3a3a3d] bg-white dark:bg-[#272729] p-5">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#f0f0f0] dark:border-[#3a3a3d] pb-4">
          <div>
            <h3 className="apple-display text-lg font-semibold text-[#1d1d1f] dark:text-white">
              {bi('Session Tickets & Audit Trail', 'បញ្ជីសន្លឹកឆ្នោត និងប្រវត្តិកែប្រែ', lang)}
            </h3>
            <p className="text-xs text-[#7a7a7a] dark:text-[#cccccc] tabular-nums">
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
                      <div className="font-mono-digits text-xs font-medium text-[#333333] dark:text-[#cccccc] space-y-0.5">
                        {t.lines.slice(0, 3).map((l) => (
                          <div key={l.id}>
                            {l.normalizedCode} ({l.posts.map(formatPostBadge).join('')}) ·{' '}
                            {l.currency === 'USD'
                              ? `${l.originalAmount}$`
                              : l.unitBetKHR.toLocaleString()}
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
