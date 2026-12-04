import React, { useEffect, useMemo, useState } from 'react';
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
  XCircle,
} from 'lucide-react';
import {
  ABCD_POSTS,
  ALL_POSTS,
  AppSettings,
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
  formatKHR,
  formatMoney,
  formatPostBadge,
  formatTimeShort,
  formatUSD,
} from '../utils/formatters';
import {
  formatLinesToShorthand,
  parseShorthandBatch,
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
}

const DEFAULT_SAMPLE_INPUT = `123x 200
333 1000
12x 500
34 1000`;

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
}) => {
  const lang = settings.languageMode;
  const rate = settings.exchangeRateKHRPerUSD;

  const [selectedBuyerId, setSelectedBuyerId] = useState<string>(buyers[0]?.id ?? '');
  const [selectedPosts, setSelectedPosts] = useState<PostId[]>([...ABCD_POSTS]);
  const [inputCurrency, setInputCurrency] = useState<'KHR' | 'USD'>('KHR');
  const [rawText, setRawText] = useState<string>(DEFAULT_SAMPLE_INPUT);
  const [paymentMode, setPaymentMode] = useState<PaymentMode>(
    buyers[0]?.defaultPaymentMode ?? 'CASH'
  );
  const [editingTicketId, setEditingTicketId] = useState<string | null>(null);
  const [editReason, setEditReason] = useState<string>('');
  const [rolloverSourceId, setRolloverSourceId] = useState<string | undefined>(undefined);
  const [manualLinesOverride, setManualLinesOverride] = useState<TicketLine[] | null>(null);
  const [expandedLineIds, setExpandedLineIds] = useState<Record<string, boolean>>({});

  // Ticket ledger filters & void state
  const [ticketFilter, setTicketFilter] = useState<'ALL' | 'ACTIVE' | 'CREDIT' | 'VOIDED'>('ALL');
  const [ticketSearch, setTicketSearch] = useState<string>('');
  const [voidPromptId, setVoidPromptId] = useState<string | null>(null);
  const [voidReasonInput, setVoidReasonInput] = useState<string>('');
  const [historyModalTicket, setHistoryModalTicket] = useState<Ticket | null>(null);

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
    onClearPrefill();
  }, [prefillDraft, onClearPrefill]);

  const parsedBatch = useMemo(() => {
    return parseShorthandBatch(rawText, selectedPosts, inputCurrency, rate);
  }, [rawText, selectedPosts, inputCurrency, rate]);

  const activeLines = manualLinesOverride ?? parsedBatch.lines;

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
      return { alreadySpentKHR: 0, limitKHR: null, remainingBeforeDraftKHR: Infinity, projectedTotalKHR: 0, overByKHR: 0 };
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

  const handleSelectBuyer = (buyerId: string) => {
    setSelectedBuyerId(buyerId);
    const found = buyers.find((b) => b.id === buyerId);
    if (found && !editingTicketId) {
      setPaymentMode(found.defaultPaymentMode);
    }
  };

  const togglePost = (post: PostId) => {
    setManualLinesOverride(null);
    setSelectedPosts((prev) =>
      prev.includes(post) ? prev.filter((p) => p !== post) : [...prev, post]
    );
  };

  const handleStepLineStake = (lineId: string, deltaKHR: number) => {
    const updated = activeLines.map((l) => {
      if (l.id !== lineId) return l;
      const nextUnit = Math.max(100, l.unitBetKHR + deltaKHR);
      return recalcLineSubtotal({ ...l, unitBetKHR: nextUnit });
    });
    setManualLinesOverride(updated);
    setRawText(formatLinesToShorthand(updated));
  };

  const handleDeleteLine = (lineId: string) => {
    const updated = activeLines.filter((l) => l.id !== lineId);
    setManualLinesOverride(updated);
    setRawText(formatLinesToShorthand(updated));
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
        const scaledUnit = Math.floor((l.unitBetKHR * ratio) / 100) * 100;
        if (scaledUnit < 100) return null;
        return recalcLineSubtotal({ ...l, unitBetKHR: scaledUnit });
      })
      .filter((l): l is TicketLine => l !== null);

    setManualLinesOverride(scaled);
    setRawText(formatLinesToShorthand(scaled));
  };

  const handleMoveOverflowToCredit = () => {
    setPaymentMode('CREDIT');
  };

  const handleSaveAndIssue = () => {
    if (!selectedBuyer || activeLines.length === 0 || isLocked) return;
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
    setManualLinesOverride(ticket.lines.map((l) => ({ ...l })));
    setRawText(formatLinesToShorthand(ticket.lines));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleCancelEdit = () => {
    setEditingTicketId(null);
    setEditReason('');
    setManualLinesOverride(null);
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
        <div className="xl:col-span-6 space-y-5">
          <div className="ledger-card rounded-xl border border-slate-200 bg-white p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3.5">
              <div>
                <h2 className="text-lg font-bold text-slate-900">
                  {editingTicketId
                    ? `${bi('Editing Ticket', 'កែប្រែសន្លឹកឆ្នោត', lang)} #${editingTicketId}`
                    : bi('New Batch Ticket', 'បញ្ចូលសន្លឹកឆ្នោតថ្មី', lang)}
                </h2>
                <p className="text-xs text-slate-500">
                  {selectedDate} · {selectedSession === 'PM_1630' ? '4:30 PM Afternoon' : '6:30 PM Evening'}
                </p>
              </div>
              {editingTicketId && (
                <button
                  type="button"
                  onClick={handleCancelEdit}
                  className="min-h-[44px] inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <RotateCcw className="h-4 w-4" />
                  <span>{bi('Cancel Edit', 'បោះបង់ការកែ', lang)}</span>
                </button>
              )}
            </div>

            {rolloverSourceId && (
              <div className="mt-4 flex items-center justify-between rounded-lg border border-emerald-300 bg-emerald-50 px-3.5 py-2.5 text-sm font-medium text-emerald-900">
                <span>
                  {bi('Rolling over winnings from', 'បង្វិលប្រាក់ឈ្នះពីសន្លឹក', lang)} #{rolloverSourceId}
                </span>
                <button
                  type="button"
                  onClick={() => setRolloverSourceId(undefined)}
                  className="text-xs font-bold underline"
                >
                  Clear
                </button>
              </div>
            )}

            {/* Buyer & Payment Mode */}
            <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="pos-buyer-select"
                  className="mb-1.5 block text-sm font-semibold text-slate-700"
                >
                  {bi('Buyer / Agent', 'អតិថិជន / ភ្នាក់ងារ', lang)}
                </label>
                <select
                  id="pos-buyer-select"
                  value={selectedBuyer?.id ?? ''}
                  onChange={(e) => handleSelectBuyer(e.target.value)}
                  className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-900 focus:border-slate-900 focus:outline-none"
                >
                  {buyers.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name} ({b.discountPercent}% off)
                    </option>
                  ))}
                </select>
                {selectedBuyer && (
                  <div className="mt-1.5 text-xs text-slate-600 tabular-nums">
                    {bi('Disc', 'កាត់ទឹក', lang)}: {selectedBuyer.discountPercent}% · 2D:{' '}
                    {selectedBuyer.multiplier2D}x · 3D: {selectedBuyer.multiplier3D}x
                  </div>
                )}
              </div>

              <div>
                <span className="mb-1.5 block text-sm font-semibold text-slate-700">
                  {bi('Payment Mode', 'ការទូទាត់', lang)}
                </span>
                <div className="grid grid-cols-2 gap-1.5 rounded-lg border border-slate-200 bg-slate-100 p-1">
                  <button
                    type="button"
                    onClick={() => setPaymentMode('CASH')}
                    className={`min-h-[44px] rounded-md px-3 py-2 text-sm font-semibold transition-colors whitespace-nowrap ${
                      paymentMode === 'CASH'
                        ? 'bg-emerald-700 text-white'
                        : 'text-slate-700 hover:bg-white'
                    }`}
                  >
                    {bi('Cash Paid', 'បង់លុយ', lang)}
                  </button>
                  <button
                    type="button"
                    onClick={() => setPaymentMode('CREDIT')}
                    className={`min-h-[44px] rounded-md px-3 py-2 text-sm font-semibold transition-colors whitespace-nowrap ${
                      paymentMode === 'CREDIT'
                        ? 'bg-amber-700 text-white'
                        : 'text-slate-700 hover:bg-white'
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
                className={`mt-4 rounded-lg border p-3.5 ${
                  buyerSessionStats.overByKHR > 0
                    ? 'border-red-300 bg-red-50'
                    : 'border-slate-200 bg-slate-50'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                  <span className="font-semibold text-slate-900">
                    {bi('Session Budget Cap', 'កម្រិតថវិកាវគ្គ', lang)}
                  </span>
                  <span className="font-mono font-bold tabular-nums text-slate-900">
                    {formatKHR(buyerSessionStats.projectedTotalKHR)} /{' '}
                    {formatKHR(selectedBuyer.sessionBudgetLimitKHR)}
                  </span>
                </div>
                <div className="mt-2 h-2.5 w-full overflow-hidden rounded-full bg-slate-200">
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
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-700 tabular-nums">
                  <span>
                    Prior Spent: {formatKHR(buyerSessionStats.alreadySpentKHR)} · Remaining Before Ticket:{' '}
                    {formatKHR(buyerSessionStats.remainingBeforeDraftKHR)}
                  </span>
                </div>

                {buyerSessionStats.overByKHR > 0 && (
                  <div className="mt-3 space-y-2 border-t border-red-200 pt-2.5">
                    <div className="flex items-center gap-2 text-xs font-bold text-red-800">
                      <AlertTriangle className="h-4 w-4 shrink-0" />
                      <span>
                        Exceeds budget cap by {formatKHR(buyerSessionStats.overByKHR)}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={handleCapToRemainingBudget}
                        className="min-h-[44px] rounded-lg bg-red-700 px-3 py-2 text-xs font-semibold text-white hover:bg-red-800"
                      >
                        Cap to Remaining Budget ({formatKHR(buyerSessionStats.remainingBeforeDraftKHR)})
                      </button>
                      {selectedBuyer.allowCreditOverflow && paymentMode !== 'CREDIT' && (
                        <button
                          type="button"
                          onClick={handleMoveOverflowToCredit}
                          className="min-h-[44px] rounded-lg border border-amber-400 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900 hover:bg-amber-100"
                        >
                          Move Overflow to Credit · ជំពាក់
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Post Selector */}
            <div className="mt-5">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-semibold text-slate-700">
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
                    className="min-h-[40px] rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    ABCD (4)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setManualLinesOverride(null);
                      setSelectedPosts([...ALL_POSTS]);
                    }}
                    className="min-h-[40px] rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    All 5 (ហូ+ABCD)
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
                      className={`min-h-[48px] rounded-lg border text-base font-bold transition-colors ${
                        active
                          ? 'border-slate-900 bg-slate-900 text-white'
                          : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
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
                  className="text-sm font-semibold text-slate-700"
                >
                  {bi('Multi-Line Shorthand Entry', 'បញ្ចូលលេខឆ្នោតជាបណ្តុំ', lang)}
                </label>
                <div className="flex items-center gap-2">
                  <div className="inline-flex rounded-md border border-slate-200 bg-slate-100 p-0.5 text-xs font-semibold">
                    <button
                      type="button"
                      onClick={() => {
                        setManualLinesOverride(null);
                        setInputCurrency('KHR');
                      }}
                      className={`min-h-[36px] rounded px-2.5 py-1 ${
                        inputCurrency === 'KHR'
                          ? 'bg-white text-slate-900 shadow-sm'
                          : 'text-slate-600'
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
                      className={`min-h-[36px] rounded px-2.5 py-1 ${
                        inputCurrency === 'USD'
                          ? 'bg-white text-slate-900 shadow-sm'
                          : 'text-slate-600'
                      }`}
                    >
                      USD ($)
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setManualLinesOverride(null);
                      setRawText(DEFAULT_SAMPLE_INPUT);
                    }}
                    className="min-h-[36px] rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Sample
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setManualLinesOverride(null);
                      setRawText('');
                    }}
                    className="min-h-[36px] rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Clear
                  </button>
                </div>
              </div>

              <textarea
                id="shorthand-batch-input"
                rows={6}
                value={rawText}
                onChange={(e) => {
                  setManualLinesOverride(null);
                  setRawText(e.target.value);
                }}
                placeholder={`123x 200\n333 1000\n12x 500\n20~29 500`}
                className="font-mono-digits w-full rounded-lg border border-slate-300 bg-slate-50 p-3.5 text-base font-medium leading-relaxed text-slate-900 focus:border-slate-900 focus:bg-white focus:outline-none"
              />
              <div className="mt-1.5 text-xs text-slate-500">
                Supports <span className="font-mono font-semibold">123x 200</span> (permutations),{' '}
                <span className="font-mono font-semibold">34 1000</span> (straight),{' '}
                <span className="font-mono font-semibold">20~29 500</span> (range), and{' '}
                <span className="font-mono font-semibold">ABCD:</span> /{' '}
                <span className="font-mono font-semibold">HO:</span> post headers.
              </div>

              {parsedBatch.errors.length > 0 && !manualLinesOverride && (
                <div className="mt-3 rounded-lg border border-red-300 bg-red-50 p-3 text-xs text-red-800 space-y-1">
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
                    className="mb-1 block text-xs font-semibold text-slate-700"
                  >
                    {bi('Revision Note (Audit Trail)', 'មូលហេតុនៃការកែប្រែ', lang)}
                  </label>
                  <input
                    id="edit-revision-reason"
                    type="text"
                    value={editReason}
                    onChange={(e) => setEditReason(e.target.value)}
                    placeholder="e.g. Buyer adjusted stake or added post"
                    className="min-h-[44px] w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
                  />
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Right Column: Live Parsed Breakdown & Checkout */}
        <div className="xl:col-span-6 space-y-5">
          <div className="ledger-card rounded-xl border border-slate-200 bg-white p-5">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3.5">
              <div>
                <h2 className="text-lg font-bold text-slate-900">
                  {bi('Live Ticket Breakdown', 'សង្ខេបលម្អិតសន្លឹកឆ្នោត', lang)}
                </h2>
                <p className="text-xs text-slate-500 tabular-nums">
                  {activeLines.length} lines · {totals.totalExpandedEntries} total post entries
                </p>
              </div>
              <div className="text-right font-mono text-xs text-slate-600 tabular-nums">
                1 USD = {rate.toLocaleString()} KHR
              </div>
            </div>

            {activeLines.length === 0 ? (
              <div className="py-12 text-center text-sm text-slate-500">
                Enter numbers on the left (for example: <span className="font-mono font-semibold">123x 200</span>) to preview expanded combinations and totals.
              </div>
            ) : (
              <div className="mt-4 divide-y divide-slate-100">
                {activeLines.map((line) => {
                  const isExpandedOpen = Boolean(expandedLineIds[line.id]);
                  return (
                    <div key={line.id} className="py-3.5 first:pt-0">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono-digits inline-block rounded-md border border-slate-300 bg-slate-50 px-2.5 py-1 text-base font-bold text-slate-900">
                              {line.normalizedCode}
                            </span>
                            <span className="text-xs font-semibold text-slate-600">
                              {line.betType} · {line.expandedNumbers.length} combo
                              {line.expandedNumbers.length > 1 ? 's' : ''} × {line.posts.length}{' '}
                              post{line.posts.length > 1 ? 's' : ''} (
                              {line.posts.map(formatPostBadge).join(', ')})
                            </span>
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
                              className="mt-1 text-xs font-semibold text-slate-600 underline hover:text-slate-900"
                            >
                              {isExpandedOpen ? 'Hide numbers' : `Show ${line.expandedNumbers.length} expanded numbers`}
                            </button>
                          )}
                          {isExpandedOpen && (
                            <div className="mt-2 flex flex-wrap gap-1.5">
                              {line.expandedNumbers.map((num) => (
                                <span
                                  key={num}
                                  className="font-mono-digits rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs font-semibold text-slate-800"
                                >
                                  {num}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>

                        {/* Inline Stake Steppers & Line Subtotal */}
                        <div className="flex items-center gap-2">
                          <div className="inline-flex items-center rounded-lg border border-slate-300 bg-white">
                            <button
                              type="button"
                              onClick={() => handleStepLineStake(line.id, -100)}
                              aria-label={`Decrease stake for ${line.normalizedCode}`}
                              className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center text-slate-700 hover:bg-slate-100 rounded-l-lg"
                            >
                              <Minus className="h-4 w-4" />
                            </button>
                            <span className="font-mono-digits min-w-[82px] px-2 text-center text-sm font-bold text-slate-900">
                              {line.unitBetKHR.toLocaleString()}
                            </span>
                            <button
                              type="button"
                              onClick={() => handleStepLineStake(line.id, 100)}
                              aria-label={`Increase stake for ${line.normalizedCode}`}
                              className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center text-slate-700 hover:bg-slate-100 rounded-r-lg"
                            >
                              <Plus className="h-4 w-4" />
                            </button>
                          </div>

                          <div className="min-w-[100px] text-right font-mono-digits text-sm font-bold text-slate-900">
                            {formatKHR(line.lineGrossKHR)}
                          </div>

                          <button
                            type="button"
                            onClick={() => handleDeleteLine(line.id)}
                            aria-label={`Remove line ${line.normalizedCode}`}
                            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg text-slate-500 hover:bg-red-50 hover:text-red-700"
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
            <div className="mt-5 rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2">
              <div className="flex justify-between text-sm text-slate-700">
                <span>{bi('Gross Total', 'សរុបដើម', lang)}</span>
                <span className="font-mono-digits font-semibold">
                  {formatKHR(totals.grossTotalKHR)}
                </span>
              </div>
              <div className="flex justify-between text-sm text-slate-700">
                <span>
                  {bi('Agent Discount', 'កាត់ទឹក', lang)} ({selectedBuyer?.discountPercent ?? 0}%)
                </span>
                <span className="font-mono-digits font-semibold text-emerald-700">
                  -{formatKHR(totals.discountAmountKHR)}
                </span>
              </div>
              <div className="flex flex-wrap items-baseline justify-between gap-2 border-t border-slate-200 pt-2.5">
                <span className="text-base font-bold text-slate-900">
                  {bi('Net Payable Grand Total', 'សរុបត្រូវបង់ចុងក្រោយ', lang)}
                </span>
                <div className="text-right">
                  <div className="font-mono-digits text-xl font-bold text-slate-900">
                    {formatMoney(totals.netTotalKHR, rate, settings.currencyDisplay)}
                  </div>
                  {settings.currencyDisplay !== 'BOTH' && (
                    <div className="font-mono-digits text-xs text-slate-500">
                      {formatUSD(totals.netTotalKHR, rate)} · {formatKHR(totals.netTotalKHR)}
                    </div>
                  )}
                </div>
              </div>
            </div>

            {isLocked && (
              <div className="mt-4 flex items-center gap-2 rounded-lg border border-red-300 bg-red-50 px-3.5 py-2.5 text-sm font-semibold text-red-800">
                <XCircle className="h-4 w-4 shrink-0" />
                <span>
                  Session is LOCKED past cutoff. Enable Host Override in the session bar to save or edit tickets.
                </span>
              </div>
            )}

            <button
              type="button"
              disabled={isLocked || activeLines.length === 0 || !selectedBuyer}
              onClick={handleSaveAndIssue}
              className="mt-4 min-h-[52px] w-full inline-flex items-center justify-center gap-2.5 rounded-xl bg-slate-900 px-5 py-3 text-base font-bold text-white transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:bg-slate-300 disabled:text-slate-600"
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
      <section className="ledger-card rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-4">
          <div>
            <h3 className="text-lg font-bold text-slate-900">
              {bi('Session Tickets & Audit Trail', 'បញ្ជីសន្លឹកឆ្នោត និងប្រវត្តិកែប្រែ', lang)}
            </h3>
            <p className="text-xs text-slate-500 tabular-nums">
              {sessionTickets.length} total records in {selectedDate} ·{' '}
              {selectedSession === 'PM_1630' ? '4:30 PM Afternoon' : '6:30 PM Evening'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={ticketSearch}
                onChange={(e) => setTicketSearch(e.target.value)}
                placeholder={bi('Search #ID, buyer, number...', 'ស្វែងរកលេខសន្លឹក ឬឈ្មោះ...', lang)}
                className="min-h-[44px] rounded-lg border border-slate-300 bg-white pl-9 pr-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
              />
            </div>

            <div className="flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-100 p-1">
              {(['ALL', 'ACTIVE', 'CREDIT', 'VOIDED'] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setTicketFilter(tab)}
                  className={`min-h-[38px] rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                    ticketFilter === tab
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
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
              <tr className="border-b border-slate-200 text-xs font-semibold text-slate-600">
                <th className="py-3 pr-3">Ticket #</th>
                <th className="py-3 pr-3">Buyer</th>
                <th className="py-3 pr-3">Lines Summary</th>
                <th className="py-3 pr-3">Payment</th>
                <th className="py-3 pr-3 text-right">Net Payable</th>
                <th className="py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredTickets.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-slate-500">
                    No tickets match this filter in the active session.
                  </td>
                </tr>
              ) : (
                filteredTickets.map((t) => (
                  <tr
                    key={t.id}
                    className={
                      t.status === 'VOIDED' ? 'bg-red-50/40 text-slate-500' : 'hover:bg-slate-50'
                    }
                  >
                    <td className="py-3 pr-3 align-top">
                      <div className="font-mono-digits font-bold text-slate-900">
                        #{t.id}
                        {t.version > 1 && (
                          <span className="ml-1.5 text-xs font-semibold text-amber-700">
                            v{t.version}
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-slate-500 tabular-nums">
                        {formatTimeShort(t.createdAt)}
                        {t.status === 'VOIDED' ? ' · VOIDED' : ''}
                      </div>
                    </td>
                    <td className="py-3 pr-3 align-top">
                      <div className="font-semibold text-slate-900">{t.buyerName}</div>
                      <div className="text-xs text-slate-500 tabular-nums">
                        Disc {t.discountPercent}% · {t.totalExpandedEntries} entries
                      </div>
                    </td>
                    <td className="py-3 pr-3 align-top">
                      <div className="font-mono-digits text-xs font-medium text-slate-800 space-y-0.5">
                        {t.lines.slice(0, 3).map((l) => (
                          <div key={l.id}>
                            {l.normalizedCode} ({l.posts.map(formatPostBadge).join('')}) ·{' '}
                            {l.unitBetKHR.toLocaleString()}
                          </div>
                        ))}
                        {t.lines.length > 3 && (
                          <div className="text-slate-500">+{t.lines.length - 3} more lines</div>
                        )}
                      </div>
                      {t.status === 'VOIDED' && t.voidReason && (
                        <div className="mt-1 text-xs font-medium text-red-700">
                          Void reason: {t.voidReason}
                        </div>
                      )}
                    </td>
                    <td className="py-3 pr-3 align-top">
                      {t.status === 'VOIDED' ? (
                        <span className="text-xs font-bold text-red-700">VOIDED</span>
                      ) : t.paymentMode === 'CASH' ? (
                        <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-700">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          PAID (CASH)
                        </span>
                      ) : (
                        <span className="text-xs font-bold text-amber-700">
                          CREDIT · ជំពាក់
                        </span>
                      )}
                    </td>
                    <td className="py-3 pr-3 text-right align-top font-mono-digits">
                      <div
                        className={`font-bold ${
                          t.status === 'VOIDED' ? 'line-through text-slate-400' : 'text-slate-900'
                        }`}
                      >
                        {formatKHR(t.netTotalKHR)}
                      </div>
                      <div className="text-xs text-slate-500">
                        {formatUSD(t.netTotalKHR, rate)}
                      </div>
                    </td>
                    <td className="py-3 text-right align-top">
                      <div className="inline-flex flex-wrap justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => onViewInvoice(t)}
                          className="min-h-[40px] inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          <FileText className="h-3.5 w-3.5" />
                          <span>Invoice</span>
                        </button>
                        {t.revisions.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setHistoryModalTicket(t)}
                            className="min-h-[40px] inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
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
                              className="min-h-[40px] inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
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
                              className="min-h-[40px] inline-flex items-center gap-1 rounded-lg border border-red-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50"
                            >
                              <XCircle className="h-3.5 w-3.5" />
                              <span>Void</span>
                            </button>
                          </>
                        )}
                      </div>

                      {/* Inline Void Reason Confirmation */}
                      {voidPromptId === t.id && (
                        <div className="mt-2 rounded-lg border border-red-300 bg-red-50 p-2.5 text-left">
                          <div className="text-xs font-bold text-red-900">
                            Confirm Void #{t.id}
                          </div>
                          <input
                            type="text"
                            value={voidReasonInput}
                            onChange={(e) => setVoidReasonInput(e.target.value)}
                            placeholder="Reason for voiding..."
                            className="mt-1.5 min-h-[38px] w-full rounded border border-red-300 bg-white px-2.5 py-1 text-xs text-slate-900"
                          />
                          <div className="mt-2 flex justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setVoidPromptId(null)}
                              className="min-h-[36px] rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700"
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
                              className="min-h-[36px] rounded bg-red-700 px-2.5 py-1 text-xs font-semibold text-white hover:bg-red-800"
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
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-300 bg-white p-5 shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="text-base font-bold text-slate-900">
                Revision Audit · #{historyModalTicket.id}
              </h3>
              <button
                type="button"
                onClick={() => setHistoryModalTicket(null)}
                className="min-h-[40px] min-w-[40px] rounded-lg text-slate-600 hover:bg-slate-100"
              >
                ✕
              </button>
            </div>
            <div className="mt-4 space-y-3">
              {historyModalTicket.revisions.map((rev) => (
                <div
                  key={rev.version}
                  className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm"
                >
                  <div className="flex justify-between font-bold text-slate-900">
                    <span>Edited from v{rev.version}</span>
                    <span className="font-mono text-xs text-slate-500">
                      {formatTimeShort(rev.editedAt)}
                    </span>
                  </div>
                  <div className="mt-1 text-xs text-slate-700">{rev.reason}</div>
                  <div className="mt-1.5 font-mono-digits text-xs text-slate-600">
                    Net: {formatKHR(rev.previousNetKHR)} → {formatKHR(rev.newNetKHR)}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
