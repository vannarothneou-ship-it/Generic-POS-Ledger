import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Download,
  Edit3,
  History,
  MoreHorizontal,
  Receipt,
  Search,
  Trash2,
  XCircle,
} from 'lucide-react';
import { AppSettings, BatchOrder, SessionId } from '../../types/pos';
import { buildOrdersCsv, downloadCsvFile } from '../../utils/csvExport';
import {
  bi,
  formatCompactKHR,
  formatKHR,
  formatTimeShort,
  formatUSD,
} from '../../utils/formatters';

interface PosOrdersLedgerProps {
  settings: AppSettings;
  selectedDate: string;
  selectedSession: SessionId;
  isLocked: boolean;
  sessionOrders: BatchOrder[];
  filteredOrders: BatchOrder[];
  orderFilter: 'ALL' | 'ACTIVE' | 'CREDIT' | 'VOIDED';
  onChangeOrderFilter: (filter: 'ALL' | 'ACTIVE' | 'CREDIT' | 'VOIDED') => void;
  orderSearch: string;
  onChangeOrderSearch: (query: string) => void;
  loSlot2D: number;
  loSlot3D: number;
  onViewInvoice: (order: BatchOrder) => void;
  onViewHistory: (order: BatchOrder) => void;
  onStartEditOrder: (order: BatchOrder) => void;
  voidPromptId: string | null;
  voidReasonInput: string;
  onOpenVoidPrompt: (orderId: string) => void;
  onCancelVoidPrompt: () => void;
  onChangeVoidReason: (reason: string) => void;
  onConfirmVoidOrder: (orderId: string, reason: string) => void;
  onQuickMarkPaid?: (order: BatchOrder) => void;
  editingOrderId?: string | null;
}

function cleanCustomerName(rawName: string): string {
  return rawName.replace(/\s*\(\d+%\)\s*$/g, '').trim();
}

function formatPostsCompact(posts: string[], session: SessionId): string {
  if (session === 'PM_1630' && posts.length >= 7) return 'ALL';
  if (session === 'EV_1830' && posts.length >= 4) return 'ABCD';
  return posts.join('');
}

export const PosOrdersLedger: React.FC<PosOrdersLedgerProps> = ({
  settings,
  selectedDate,
  selectedSession,
  isLocked,
  sessionOrders,
  filteredOrders,
  orderFilter,
  onChangeOrderFilter,
  orderSearch,
  onChangeOrderSearch,
  loSlot2D,
  loSlot3D,
  onViewInvoice,
  onViewHistory,
  onStartEditOrder,
  voidPromptId,
  voidReasonInput,
  onOpenVoidPrompt,
  onCancelVoidPrompt,
  onChangeVoidReason,
  onConfirmVoidOrder,
  onQuickMarkPaid,
  editingOrderId,
}) => {
  const lang = settings.languageMode;
  const rate = settings.exchangeRateKHRPerUSD;

  const [expandedOrderIds, setExpandedOrderIds] = useState<Record<string, boolean>>({});
  const [showAllOrders, setShowAllOrders] = useState(false);
  const [openMenuOrderId, setOpenMenuOrderId] = useState<string | null>(null);
  const menuContainerRef = useRef<HTMLDivElement | null>(null);

  const DEFAULT_VISIBLE_ROWS = 6;
  const isSearchActive = orderSearch.trim().length > 0;
  const displayedOrders =
    showAllOrders || isSearchActive
      ? filteredOrders
      : filteredOrders.slice(0, DEFAULT_VISIBLE_ROWS);
  const hiddenOrdersCount = Math.max(0, filteredOrders.length - displayedOrders.length);

  useEffect(() => {
    if (!openMenuOrderId) return;
    const handleOutside = (e: MouseEvent) => {
      if (menuContainerRef.current && !menuContainerRef.current.contains(e.target as Node)) {
        setOpenMenuOrderId(null);
      }
    };
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenuOrderId(null);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [openMenuOrderId]);

  const rollups = useMemo(() => {
    let activeTotalKHR = 0;
    let creditDueKHR = 0;
    let activeCount = 0;
    let creditCount = 0;
    let voidedCount = 0;

    for (const o of sessionOrders) {
      if (o.status === 'VOIDED') {
        voidedCount += 1;
        continue;
      }
      activeCount += 1;
      activeTotalKHR += o.netTotalKHR;
      if (o.paymentMode === 'CREDIT') {
        const unpaid = Math.max(0, o.netTotalKHR - o.paidAmountKHR);
        if (unpaid > 0) {
          creditCount += 1;
          creditDueKHR += unpaid;
        }
      }
    }

    return { activeTotalKHR, creditDueKHR, activeCount, creditCount, voidedCount };
  }, [sessionOrders]);

  const sessionClockLabel = selectedSession === 'PM_1630' ? '4:30 PM' : '6:30 PM';

  return (
    <section className="ledger-card rounded-2xl border border-slate-200 dark:border-[var(--border-hairline)] bg-white dark:bg-[var(--bg-surface)] p-4 sm:p-5 shadow-xs">
      {/* Header Bar */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 dark:border-[var(--border-hairline)] pb-4">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="apple-display km-label text-base font-bold text-slate-900 dark:text-[var(--text-primary)]">
              {bi('Ticket List & Revision History', 'បញ្ជីសំបុត្រ និងប្រវត្តិកែប្រែ', lang)}
            </h2>
            <span className="inline-flex items-center rounded-md bg-slate-100 dark:bg-[var(--bg-subtle)] px-2.5 py-0.5 font-mono text-xs font-medium text-slate-600 dark:text-[var(--text-secondary)]">
              {selectedDate} · {sessionClockLabel}
            </span>
            <span className="km-label text-xs font-medium text-slate-500 dark:text-[var(--text-muted)] tabular-nums">
              {sessionOrders.length} {bi('records', 'កំណត់ត្រា', lang)}
            </span>
          </div>

          {/* Live Rollup Pills */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-800 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300 tabular-nums">
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="km-label">{bi('Active:', 'សកម្ម៖', lang)}</span>
              <span className="font-mono">{formatKHR(rollups.activeTotalKHR)}</span>
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-300 tabular-nums">
              <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="km-label">{bi('Credit:', 'ជំពាក់៖', lang)}</span>
              <span className="font-mono">{formatKHR(rollups.creditDueKHR)}</span>
            </span>
          </div>
        </div>

        {/* Search, Segmented Filter & CSV Export Controls */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={filteredOrders.length === 0}
            onClick={() =>
              downloadCsvFile(
                `pos-tickets-${selectedDate}-${selectedSession}.csv`,
                buildOrdersCsv(filteredOrders)
              )
            }
            aria-label={bi('Export tickets to CSV', 'នាំចេញសំបុត្រជា CSV', lang)}
            title={bi('Export filtered tickets as UTF-8 CSV', 'នាំចេញសំបុត្រជាឯកសារ CSV', lang)}
            className="apple-btn-press km-label inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-slate-200 dark:border-[var(--border-hairline)] bg-white dark:bg-[var(--bg-subtle)] px-3 text-xs font-semibold text-slate-700 dark:text-[var(--text-primary)] hover:border-[#0265DC] hover:text-[#0265DC] disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>CSV</span>
          </button>

          <div className="relative">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500 dark:text-[var(--text-muted)]"
              aria-hidden="true"
            />
            <input
              type="text"
              value={orderSearch}
              onChange={(e) => onChangeOrderSearch(e.target.value)}
              aria-label={bi('Search tickets by ID, buyer, or number', 'ស្វែងរកសំបុត្រ អតិថិជន ឬលេខ', lang)}
              placeholder={bi('Search ticket / customer / #...', 'ស្វែងរកសំបុត្រ / អតិថិជន / លេខ...', lang)}
              className="min-h-[36px] w-52 sm:w-56 rounded-xl border border-slate-200 dark:border-[var(--border-hairline)] bg-slate-50 dark:bg-[var(--bg-subtle)] pl-8 pr-3 text-xs text-slate-900 dark:text-[var(--text-primary)] placeholder:text-slate-500 focus:border-[#0265DC] focus:bg-white dark:focus:bg-[var(--bg-surface)] focus:outline-none"
            />
          </div>

          <div
            role="group"
            aria-label={bi('Filter tickets by status', 'ច្រោះសំបុត្រតាមស្ថានភាព', lang)}
            className="inline-flex flex-wrap items-center gap-0.5 rounded-xl border border-slate-200 dark:border-[var(--border-hairline)] bg-slate-100 dark:bg-[var(--bg-subtle)] p-1"
          >
            {(
              [
                { id: 'ALL', label: bi('All', 'ទាំងអស់', lang), count: sessionOrders.length },
                { id: 'ACTIVE', label: bi('Active', 'សកម្ម', lang), count: rollups.activeCount },
                { id: 'CREDIT', label: bi('Credit', 'ជំពាក់', lang), count: rollups.creditCount },
                { id: 'VOIDED', label: bi('Voided', 'បានលុប', lang), count: rollups.voidedCount },
              ] as const
            ).map((f) => {
              const active = orderFilter === f.id;
              return (
                <button
                  key={f.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onChangeOrderFilter(f.id)}
                  className={`apple-btn-press km-label min-h-[30px] rounded-lg px-2.5 text-xs font-semibold tabular-nums transition-colors ${
                    active
                      ? 'bg-[#0265DC] text-white shadow-xs dark:bg-[#d4b170] dark:text-[#0b0e14]'
                      : 'text-slate-600 dark:text-[var(--text-secondary)] hover:text-slate-900 dark:hover:text-[var(--text-primary)]'
                  }`}
                >
                  {f.label} <span>({f.count})</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* 6 Clean De-duplicated Columns Table */}
      <div
        className="mt-3 overflow-x-auto focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
        role="region"
        aria-label={bi('Session ticket ledger', 'តារាងសំបុត្រវគ្គនេះ', lang)}
        tabIndex={0}
      >
        <table className="w-full min-w-[820px] text-left text-[13px]">
          <thead>
            <tr className="km-label border-b border-slate-200 dark:border-[var(--border-hairline)] text-[11px] font-semibold uppercase tracking-wider text-slate-600 dark:text-[var(--text-muted)]">
              <th className="py-2.5 pr-3">{bi('Ticket ID', 'លេខសំបុត្រ', lang)}</th>
              <th className="py-2.5 pr-3">{bi('Customer', 'អតិថិជន', lang)}</th>
              <th className="py-2.5 pr-3">{bi('Bet Summary', 'សង្ខេបលេខ', lang)}</th>
              <th className="py-2.5 pr-3">{bi('Payment', 'ការទូទាត់', lang)}</th>
              <th className="py-2.5 pr-3 text-right">{bi('Total Due', 'សរុបត្រូវបង់', lang)}</th>
              <th className="py-2.5 text-right">{bi('Actions', 'សកម្មភាព', lang)}</th>
            </tr>
          </thead>

          <tbody className="divide-y divide-slate-100 dark:divide-[var(--border-hairline)]">
            {filteredOrders.length === 0 ? (
              <tr>
                <td
                  colSpan={6}
                  className="km-label py-10 text-center text-xs text-slate-500 dark:text-[var(--text-muted)]"
                >
                  {bi(
                    'No tickets match your current filter.',
                    'គ្មានសំបុត្រណាមួយត្រូវនឹងការច្រោះនេះទេ។',
                    lang
                  )}
                </td>
              </tr>
            ) : (
              displayedOrders.map((order) => {
                const isVoided = order.status === 'VOIDED';
                const isEditingThis = editingOrderId === order.id;
                const canClickToEdit = !isVoided && !isLocked;
                const unpaidKHR = Math.max(0, order.netTotalKHR - order.paidAmountKHR);
                const isUnpaidCredit =
                  !isVoided && order.paymentMode === 'CREDIT' && unpaidKHR > 0;
                const isPaidCredit =
                  !isVoided && order.paymentMode === 'CREDIT' && unpaidKHR === 0;
                const isExpanded = Boolean(expandedOrderIds[order.id]);
                const visibleLines = isExpanded ? order.lines : order.lines.slice(0, 2);
                const hiddenCount = Math.max(0, order.lines.length - 2);
                const displayCustomer = cleanCustomerName(order.buyerName);

                const tierBadge =
                  order.discountPercent >= 18
                    ? bi(`Partner ${order.discountPercent}%`, `ដៃគូ ${order.discountPercent}%`, lang)
                    : order.discountPercent > 0
                    ? bi(`VIP ${order.discountPercent}%`, `VIP ${order.discountPercent}%`, lang)
                    : bi('Walk-in', 'អតិថិជនទូទៅ', lang);

                return (
                  <React.Fragment key={order.id}>
                    <tr
                      onClick={() => {
                        if (!canClickToEdit) return;
                        onStartEditOrder(order);
                        if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
                          window.scrollTo({ top: 0, behavior: 'smooth' });
                        }
                      }}
                      title={
                        canClickToEdit
                          ? bi('Click row to edit in Ticket Summary', 'ចុចលើជួរដើម្បីកែប្រែក្នុងសង្ខេបលម្អិតសំបុត្រ', lang)
                          : undefined
                      }
                      className={`ledger-row-virtual transition-colors ${
                        isEditingThis
                          ? 'bg-amber-50/75 dark:bg-amber-950/30 ring-1 ring-inset ring-amber-300 dark:ring-amber-700'
                          : isVoided
                            ? 'bg-rose-50/40 dark:bg-rose-950/15'
                            : canClickToEdit
                              ? 'cursor-pointer hover:bg-blue-50/50 dark:hover:bg-[var(--bg-subtle)]/70'
                              : 'hover:bg-slate-50/80 dark:hover:bg-[var(--bg-subtle)]/60'
                      }`}
                    >
                      {/* Col 1: Ticket ID + Revision Pill + Time */}
                      <td className="py-3 pr-3 align-top">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`font-mono text-sm font-bold ${
                              isVoided
                                ? 'text-slate-500 line-through dark:text-slate-400'
                                : 'text-slate-900 dark:text-[var(--text-primary)]'
                            }`}
                          >
                            #{order.id}
                          </span>
                          {order.version > 1 && (
                            <button
                              type="button"
                              onClick={() => onViewHistory(order)}
                              title={bi('View revision history', 'មើលប្រវត្តិកែប្រែ', lang)}
                              className="apple-btn-press inline-flex items-center gap-0.5 rounded-full border border-amber-300 bg-amber-50 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-800 hover:bg-amber-100 dark:border-amber-700 dark:bg-amber-950/60 dark:text-amber-300"
                            >
                              <History className="h-2.5 w-2.5" aria-hidden="true" />
                              v{order.version}
                            </button>
                          )}
                        </div>
                        <div className="mt-0.5 font-mono text-[11px] text-slate-500 dark:text-[var(--text-muted)]">
                          {formatTimeShort(order.updatedAt)}
                        </div>
                      </td>

                      {/* Col 2: Customer + Single Tier Badge */}
                      <td className="py-3 pr-3 align-top">
                        <div className="km-label font-semibold text-slate-900 dark:text-[var(--text-primary)]">
                          {displayCustomer}
                        </div>
                        <div className="mt-1">
                          <span
                            className={`km-label inline-flex items-center rounded-md border px-1.5 py-0.5 text-[10.5px] font-semibold ${
                              order.discountPercent > 0
                                ? 'border-blue-200 bg-blue-50 text-[#0265DC] dark:border-amber-700/60 dark:bg-amber-950/40 dark:text-[#d4b170]'
                                : 'border-slate-200 bg-slate-100 text-slate-600 dark:border-[var(--border-hairline)] dark:bg-[var(--bg-subtle)] dark:text-[var(--text-secondary)]'
                            }`}
                          >
                            {tierBadge}
                          </span>
                        </div>
                      </td>

                      {/* Col 3: Structured Bet Micro-Pills + Expand + Head-count + Void Banner */}
                      <td className="py-3 pr-3 align-top max-w-[330px]">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {visibleLines.map((line) => {
                            const postLabel =
                              line.allocationMode === 'LO'
                                ? `Lo×${line.loSlotCount ?? (line.skuTier === 'TIER_3' ? loSlot3D : loSlot2D)}`
                                : formatPostsCompact(line.posts, order.session);
                            return (
                              <span
                                key={line.id}
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-[var(--border-hairline)] bg-slate-50 dark:bg-[var(--bg-subtle)] px-2 py-0.5 font-mono text-[11px]"
                              >
                                <span className="font-bold text-slate-900 dark:text-[var(--text-primary)]">
                                  {line.normalizedCode}
                                </span>
                                <span className="rounded bg-blue-100/80 dark:bg-blue-950/60 px-1 py-px text-[10px] font-semibold text-[#0265DC] dark:text-blue-300">
                                  {postLabel}
                                </span>
                                <span className="text-slate-600 dark:text-[var(--text-muted)]">
                                  {line.currency === 'USD'
                                    ? `$${line.originalAmount}`
                                    : formatCompactKHR(line.unitRateKHR)}
                                </span>
                              </span>
                            );
                          })}

                          {hiddenCount > 0 && (
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedOrderIds((prev) => ({
                                  ...prev,
                                  [order.id]: !prev[order.id],
                                }))
                              }
                              className="apple-btn-press km-label inline-flex items-center rounded-lg border border-blue-200 bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-[#0265DC] hover:bg-blue-100 dark:border-blue-800 dark:bg-blue-950/50 dark:text-blue-300"
                            >
                              {isExpanded
                                ? bi('Collapse', 'បង្រួម', lang)
                                : bi(`+${hiddenCount} more`, `+${hiddenCount} ទៀត`, lang)}
                            </button>
                          )}

                          <span className="km-label text-[11px] font-medium text-slate-500 dark:text-[var(--text-muted)] tabular-nums">
                            {order.totalExpandedEntries} {bi('heads', 'ក្បាល', lang)}
                          </span>
                        </div>

                        {isVoided && order.voidReason && (
                          <div className="mt-1.5 inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-[11px] font-medium text-rose-800 dark:border-rose-800/70 dark:bg-rose-950/50 dark:text-rose-300">
                            <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                            <span className="km-label">
                              {bi('Void reason:', 'មូលហេតុលុប៖', lang)} {order.voidReason}
                            </span>
                          </div>
                        )}
                      </td>

                      {/* Col 4: Semantic Rounded-Full Payment Pill */}
                      <td className="py-3 pr-3 align-top">
                        {isVoided ? (
                          <span className="km-label inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-[11px] font-semibold text-rose-800 dark:border-rose-800 dark:bg-rose-950/50 dark:text-rose-300">
                            <XCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                            {bi('Voided', 'បានលុប', lang)}
                          </span>
                        ) : isUnpaidCredit ? (
                          <div>
                            <span className="km-label inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-300">
                              <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                              {bi('Credit', 'ជំពាក់', lang)}
                            </span>
                            <div className="mt-1 font-mono text-[10.5px] text-slate-600 dark:text-[var(--text-muted)] tabular-nums">
                              {formatCompactKHR(order.paidAmountKHR)} /{' '}
                              {formatCompactKHR(order.netTotalKHR)}
                            </div>
                          </div>
                        ) : (
                          <span className="km-label inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300">
                            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                            {isPaidCredit
                              ? bi('Paid · Settled', 'បានបង់ · ទូទាត់រួច', lang)
                              : bi('Paid · Cash', 'បានបង់ · សាច់ប្រាក់', lang)}
                          </span>
                        )}
                      </td>

                      {/* Col 5: Right-Aligned Total Due (KHR + USD) */}
                      <td className="py-3 pr-3 align-top text-right font-mono tabular-nums">
                        <div
                          className={`text-sm font-bold ${
                            isVoided
                              ? 'line-through text-slate-600 dark:text-slate-400'
                              : 'text-slate-900 dark:text-[var(--text-primary)]'
                          }`}
                        >
                          {formatKHR(order.netTotalKHR)}
                        </div>
                        <div
                          className={`text-[11px] ${
                            isVoided
                              ? 'line-through text-slate-600 dark:text-slate-400'
                              : 'text-slate-500 dark:text-[var(--text-muted)]'
                          }`}
                        >
                          {formatUSD(order.netTotalKHR, rate)}
                        </div>
                      </td>

                      {/* Col 6: Safe Touch Actions (Invoice, Edit, ••• Overflow) */}
                      <td
                        className="py-3 align-top text-right"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="relative inline-flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => onViewInvoice(order)}
                            className="apple-btn-press km-label inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-200 dark:border-[var(--border-hairline)] bg-white dark:bg-[var(--bg-subtle)] px-2.5 text-xs font-semibold text-slate-700 dark:text-[var(--text-primary)] hover:border-[#0265DC] hover:text-[#0265DC]"
                          >
                            <Receipt className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{bi('Invoice', 'វិក្កយបត្រ', lang)}</span>
                          </button>

                          {!isVoided && !isLocked && (
                            <button
                              type="button"
                              onClick={() => onStartEditOrder(order)}
                              className="apple-btn-press km-label inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-200 dark:border-[var(--border-hairline)] bg-white dark:bg-[var(--bg-subtle)] px-2.5 text-xs font-semibold text-slate-700 dark:text-[var(--text-primary)] hover:border-[#0265DC] hover:text-[#0265DC]"
                            >
                              <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>{bi('Edit', 'កែប្រែ', lang)}</span>
                            </button>
                          )}

                          {(!isVoided && !isLocked) || order.version > 1 ? (
                            <div
                              ref={openMenuOrderId === order.id ? menuContainerRef : undefined}
                              className="relative"
                            >
                              <button
                                type="button"
                                aria-haspopup="menu"
                                aria-expanded={openMenuOrderId === order.id}
                                aria-label={bi(
                                  `More actions for ticket ${order.id}`,
                                  `សកម្មភាពផ្សេងទៀតសម្រាប់សំបុត្រ ${order.id}`,
                                  lang
                                )}
                                onClick={() =>
                                  setOpenMenuOrderId((cur) => (cur === order.id ? null : order.id))
                                }
                                className="apple-btn-press inline-flex min-h-[34px] min-w-[34px] items-center justify-center rounded-lg border border-slate-200 dark:border-[var(--border-hairline)] bg-white dark:bg-[var(--bg-subtle)] text-slate-600 dark:text-[var(--text-secondary)] hover:border-slate-300 hover:text-slate-900"
                              >
                                <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
                              </button>

                              {openMenuOrderId === order.id && (
                                <div
                                  role="menu"
                                  className="popover-in absolute right-0 z-30 mt-1.5 w-48 rounded-xl border border-slate-200 dark:border-[var(--border-hairline)] bg-white dark:bg-[var(--bg-surface)] p-1.5 shadow-xl text-left"
                                >
                                  {isUnpaidCredit && onQuickMarkPaid && (
                                    <button
                                      type="button"
                                      role="menuitem"
                                      onClick={() => {
                                        onQuickMarkPaid(order);
                                        setOpenMenuOrderId(null);
                                      }}
                                      className="km-label flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-semibold text-emerald-700 hover:bg-emerald-50 dark:text-emerald-300 dark:hover:bg-emerald-950/40"
                                    >
                                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                                      <span>{bi('Mark Paid', 'ទូទាត់រួច', lang)}</span>
                                    </button>
                                  )}

                                  {order.version > 1 && (
                                    <button
                                      type="button"
                                      role="menuitem"
                                      onClick={() => {
                                        onViewHistory(order);
                                        setOpenMenuOrderId(null);
                                      }}
                                      className="km-label flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 dark:text-[var(--text-primary)] dark:hover:bg-[var(--bg-subtle)]"
                                    >
                                      <History className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                                      <span>{bi('Revision History', 'ប្រវត្តិកែប្រែ', lang)}</span>
                                    </button>
                                  )}

                                  {!isVoided && !isLocked && (
                                    <button
                                      type="button"
                                      role="menuitem"
                                      onClick={() => {
                                        onOpenVoidPrompt(order.id);
                                        setOpenMenuOrderId(null);
                                      }}
                                      className="km-label flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-50 dark:text-rose-300 dark:hover:bg-rose-950/40"
                                    >
                                      <Trash2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                                      <span>{bi('Void', 'លុប', lang)}</span>
                                    </button>
                                  )}
                                </div>
                              )}
                            </div>
                          ) : null}
                        </div>
                      </td>
                    </tr>

                    {/* Inline Void Confirmation Drawer */}
                    {voidPromptId === order.id && (
                      <tr className="bg-rose-50/70 dark:bg-rose-950/25">
                        <td colSpan={6} className="px-3 py-3">
                          <div className="flex flex-wrap items-center justify-between gap-2.5">
                            <div className="flex flex-1 min-w-[240px] items-center gap-2">
                              <AlertCircle
                                className="h-4 w-4 shrink-0 text-rose-700 dark:text-rose-300"
                                aria-hidden="true"
                              />
                              <input
                                type="text"
                                autoFocus
                                value={voidReasonInput}
                                onChange={(e) => onChangeVoidReason(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' && voidReasonInput.trim()) {
                                    e.preventDefault();
                                    onConfirmVoidOrder(order.id, voidReasonInput.trim());
                                  } else if (e.key === 'Escape') {
                                    e.preventDefault();
                                    onCancelVoidPrompt();
                                  }
                                }}
                                aria-label={bi('Void reason', 'មូលហេតុនៃការលុប', lang)}
                                placeholder={bi(
                                  'Enter required reason to void this ticket...',
                                  'សូមបញ្ចូលមូលហេតុដើម្បីលុបសំបុត្រនេះ...',
                                  lang
                                )}
                                className="min-h-[36px] flex-1 rounded-xl border border-rose-300 dark:border-rose-800 bg-white dark:bg-[var(--bg-surface)] px-3 text-xs text-slate-900 dark:text-[var(--text-primary)] focus:border-rose-600 focus:outline-none"
                              />
                            </div>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={onCancelVoidPrompt}
                                className="apple-btn-press km-label min-h-[36px] rounded-lg border border-slate-300 dark:border-[var(--border-hairline)] bg-white dark:bg-[var(--bg-subtle)] px-3 text-xs font-semibold text-slate-700 dark:text-[var(--text-primary)]"
                              >
                                {bi('Cancel', 'បោះបង់', lang)}
                              </button>
                              <button
                                type="button"
                                disabled={!voidReasonInput.trim()}
                                onClick={() => onConfirmVoidOrder(order.id, voidReasonInput.trim())}
                                className="apple-btn-press km-label min-h-[36px] rounded-lg bg-[#BE123C] px-3.5 text-xs font-semibold text-white hover:bg-[#9F1239] disabled:cursor-not-allowed disabled:opacity-45"
                              >
                                {bi('Confirm Void', 'បញ្ជាក់ការលុប', lang)}
                              </button>
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Show latest 6 / Show all toggle footer */}
      {!isSearchActive && filteredOrders.length > DEFAULT_VISIBLE_ROWS && (
        <div className="mt-3 flex items-center justify-between border-t border-slate-100 dark:border-[var(--border-hairline)] pt-3">
          <span className="km-label text-xs text-slate-500 dark:text-[var(--text-muted)] tabular-nums">
            {showAllOrders
              ? bi(
                  `Showing all ${filteredOrders.length} tickets`,
                  `កំពុងបង្ហាញសំបុត្រទាំងអស់ ${filteredOrders.length}`,
                  lang
                )
              : bi(
                  `Showing latest ${displayedOrders.length} of ${filteredOrders.length} tickets`,
                  `កំពុងបង្ហាញ ${displayedOrders.length} ចុងក្រោយ ក្នុងចំណោម ${filteredOrders.length}`,
                  lang
                )}
          </span>
          <button
            type="button"
            onClick={() => setShowAllOrders((prev) => !prev)}
            className="apple-btn-press km-label inline-flex min-h-[32px] items-center gap-1.5 rounded-lg border border-slate-200 dark:border-[var(--border-hairline)] bg-slate-50 dark:bg-[var(--bg-subtle)] px-3 text-xs font-semibold text-slate-700 dark:text-[var(--text-primary)] hover:border-[#0265DC] hover:text-[#0265DC]"
          >
            {showAllOrders ? (
              <>
                <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{bi(`Show latest ${DEFAULT_VISIBLE_ROWS}`, `បង្ហាញ ${DEFAULT_VISIBLE_ROWS} ចុងក្រោយ`, lang)}</span>
              </>
            ) : (
              <>
                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  {bi(
                    `Show all (${hiddenOrdersCount} more)`,
                    `បង្ហាញទាំងអស់ (+${hiddenOrdersCount})`,
                    lang
                  )}
                </span>
              </>
            )}
          </button>
        </div>
      )}
    </section>
  );
};
