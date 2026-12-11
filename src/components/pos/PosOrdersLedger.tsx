import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeftRight,
  BadgeCheck,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Download,
  Edit3,
  History,
  MoreHorizontal,
  Printer,
  Receipt,
  RotateCcw,
  Search,
  Trash2,
  XCircle,
} from 'lucide-react';
import { AppSettings, BatchOrder, SessionId, WindowReferenceRecord } from '../../types/pos';
import { buildOrdersCsv, downloadCsvFile } from '../../utils/csvExport';
import {
  bi,
  formatCompactKHR,
  formatKHR,
  formatTimeShort,
  formatUSD,
} from '../../utils/formatters';
import { AllTicketsA4PrintModal } from './AllTicketsA4PrintModal';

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
  onRestoreVoidedOrder?: (orderId: string) => void;
  onQuickMarkPaid?: (order: BatchOrder) => void;
  onTogglePaymentMode?: (order: BatchOrder) => void;
  onUnmarkInvoiceClaimed?: (orderId: string) => void;
  editingOrderId?: string | null;
  windowResult?: WindowReferenceRecord;
}

function cleanCustomerName(rawName: string): string {
  const withoutParens = rawName.replace(/\s*\([^)]*\)\s*/g, '').trim();
  if (/^walk-in\s+cash/i.test(withoutParens)) return 'Walk-in Cash';
  return withoutParens || rawName;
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
  onRestoreVoidedOrder,
  onQuickMarkPaid,
  onTogglePaymentMode,
  onUnmarkInvoiceClaimed,
  editingOrderId,
  windowResult,
}) => {
  const lang = settings.languageMode;
  const rate = settings.exchangeRateKHRPerUSD;

  const [expandedOrderIds, setExpandedOrderIds] = useState<Record<string, boolean>>({});
  const [showAllOrders, setShowAllOrders] = useState(false);
  const [allTicketsPrintOpen, setAllTicketsPrintOpen] = useState(false);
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
      {/* Compact Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-[var(--border-hairline)] pb-3.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <h2 className="apple-display km-label text-sm sm:text-base font-bold text-slate-900 dark:text-[var(--text-primary)]">
            {bi('Ticket List', 'បញ្ជីសំបុត្រ', lang)}
          </h2>
          <span className="tabular-nums rounded-md bg-slate-100 dark:bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px] font-semibold text-slate-600 dark:text-[var(--text-secondary)] whitespace-nowrap">
            {selectedDate} · {sessionClockLabel}
          </span>
          <span className="tabular-nums inline-flex items-center gap-1 rounded-full bg-emerald-50 dark:bg-emerald-950/40 px-2.5 py-0.5 text-[11px] font-bold text-emerald-700 dark:text-emerald-300 whitespace-nowrap">
            <CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden="true" />
            {formatKHR(rollups.activeTotalKHR)}
          </span>
          {rollups.creditDueKHR > 0 && (
            <span className="tabular-nums inline-flex items-center gap-1 rounded-full bg-amber-50 dark:bg-amber-950/40 px-2.5 py-0.5 text-[11px] font-bold text-amber-700 dark:text-amber-300 whitespace-nowrap">
              <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />
              {formatKHR(rollups.creditDueKHR)}
            </span>
          )}
        </div>

        {/* Search, Filter & CSV Icon Controls */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              type="text"
              value={orderSearch}
              onChange={(e) => onChangeOrderSearch(e.target.value)}
              aria-label={bi('Search tickets by ID, buyer, or number', 'ស្វែងរកសំបុត្រ អតិថិជន ឬលេខ', lang)}
              placeholder={bi('Search...', 'ស្វែងរក...', lang)}
              className="h-8 w-40 sm:w-48 rounded-lg border border-slate-200 dark:border-[var(--border-hairline)] bg-slate-50 dark:bg-[var(--bg-subtle)] pl-8 pr-2.5 text-xs text-slate-900 dark:text-[var(--text-primary)] placeholder:text-slate-400 focus:border-[#2563EB] focus:bg-white dark:focus:bg-[var(--bg-surface)] focus:outline-none"
            />
          </div>

          <div
            role="group"
            aria-label={bi('Filter tickets by status', 'ច្រោះសំបុត្រតាមស្ថានភាព', lang)}
            className="inline-flex items-center gap-0.5 rounded-lg border border-slate-200 dark:border-[var(--border-hairline)] bg-slate-100/80 dark:bg-[var(--bg-subtle)] p-0.5"
          >
            {(
              [
                { id: 'ALL', label: bi('All', 'ទាំងអស់', lang), count: sessionOrders.length },
                { id: 'ACTIVE', label: bi('Active', 'សកម្ម', lang), count: rollups.activeCount },
                { id: 'CREDIT', label: bi('Credit', 'ជំពាក់', lang), count: rollups.creditCount },
                { id: 'VOIDED', label: bi('Void', 'លុប', lang), count: rollups.voidedCount },
              ] as const
            ).map((f) => {
              const active = orderFilter === f.id;
              return (
                <button
                  key={f.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onChangeOrderFilter(f.id)}
                  className={`apple-btn-press km-label h-7 rounded-md px-2 text-[11px] font-semibold tabular-nums transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-white dark:bg-[#161920] text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-500 dark:text-[var(--text-secondary)] hover:text-slate-800 dark:hover:text-[var(--text-primary)]'
                  }`}
                >
                  {f.label} <span className="tabular-nums opacity-70">{f.count}</span>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            disabled={rollups.activeCount === 0}
            onClick={() => setAllTicketsPrintOpen(true)}
            title={bi('Print all active tickets on A4 with grand total & win marks', 'ព្រីនបញ្ជីសំបុត្រទាំងអស់លើក្រដាស A4 មានសរុបរួម និងគូសចំណាំលេខត្រូវ', lang)}
            className="apple-btn-press km-label h-8 inline-flex items-center gap-1.5 rounded-lg border border-[#0265DC]/30 bg-blue-50/80 dark:bg-blue-950/40 px-2.5 text-[11px] font-semibold text-[#0265DC] dark:text-blue-300 hover:border-[#0265DC] disabled:opacity-40 whitespace-nowrap"
          >
            <Printer className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{bi('Print All A4', 'ព្រីន A4 ទាំងអស់', lang)}</span>
          </button>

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
            title={bi('Export CSV', 'នាំចេញ CSV', lang)}
            className="apple-btn-press inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 dark:border-[var(--border-hairline)] bg-white dark:bg-[var(--bg-subtle)] text-slate-600 dark:text-[var(--text-secondary)] hover:border-slate-300 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Simplified Calm Table */}
      <div
        className="mt-2 overflow-x-auto focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
        role="region"
        aria-label={bi('Session ticket ledger', 'តារាងសំបុត្រវគ្គនេះ', lang)}
        tabIndex={0}
      >
        <table className="w-full min-w-[720px] text-left text-[13px]">
          <thead>
            <tr className="km-label border-b border-slate-200 dark:border-[var(--border-hairline)] text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-[var(--text-muted)]">
              <th className="py-2 pr-3 whitespace-nowrap">{bi('Ticket', 'សំបុត្រ', lang)}</th>
              <th className="py-2 pr-3 whitespace-nowrap">{bi('Customer', 'អតិថិជន', lang)}</th>
              <th className="py-2 pr-3">{bi('Numbers', 'លេខ', lang)}</th>
              <th className="py-2 pr-3 whitespace-nowrap">{bi('Payment', 'ទូទាត់', lang)}</th>
              <th className="py-2 pr-3 text-right whitespace-nowrap">{bi('Total', 'សរុប', lang)}</th>
              <th className="py-2 text-right whitespace-nowrap">{bi('Actions', 'សកម្មភាព', lang)}</th>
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
                const canTogglePayment =
                  Boolean(onTogglePaymentMode) &&
                  !isVoided &&
                  !isLocked &&
                  !order.settlementCleared &&
                  !isPaidCredit;
                const isExpanded = Boolean(expandedOrderIds[order.id]);
                const visibleLines = isExpanded ? order.lines : order.lines.slice(0, 2);
                const hiddenCount = Math.max(0, order.lines.length - 2);
                const displayCustomer = cleanCustomerName(order.buyerName);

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
                          ? 'bg-amber-50/70 dark:bg-amber-950/30 ring-1 ring-inset ring-amber-300 dark:ring-amber-700'
                          : isVoided
                            ? 'bg-rose-50/35 dark:bg-rose-950/15'
                            : canClickToEdit
                              ? 'cursor-pointer hover:bg-slate-50 dark:hover:bg-[var(--bg-subtle)]/70'
                              : 'hover:bg-slate-50/80 dark:hover:bg-[var(--bg-subtle)]/60'
                      }`}
                    >
                      {/* Col 1: Ticket ID + Time */}
                      <td className="py-2.5 pr-3 align-middle whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`tabular-nums text-[13px] font-bold ${
                              isVoided
                                ? 'text-slate-400 line-through'
                                : 'text-slate-900 dark:text-[var(--text-primary)]'
                            }`}
                          >
                            #{order.id}
                          </span>
                          {order.version > 1 && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onViewHistory(order);
                              }}
                              title={bi('Revision history', 'ប្រវត្តិកែប្រែ', lang)}
                              className="tabular-nums inline-flex items-center gap-0.5 rounded bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 text-[10px] font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-200"
                            >
                              v{order.version}
                            </button>
                          )}
                        </div>
                        <div className="tabular-nums text-[11px] text-slate-400">
                          {formatTimeShort(order.updatedAt)}
                        </div>
                      </td>

                      {/* Col 2: Clean Customer Name + Optional Discount Tag */}
                      <td className="py-2.5 pr-3 align-middle whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <span className="km-label text-[13px] font-semibold text-slate-800 dark:text-[var(--text-primary)]">
                            {displayCustomer}
                          </span>
                          {order.discountPercent > 0 && (
                            <span className="tabular-nums rounded bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 text-[10px] font-semibold text-slate-500 dark:text-slate-400">
                              -{order.discountPercent}%
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Col 3: Calm Monochrome Number Chips */}
                      <td className="py-2.5 pr-3 align-middle max-w-[300px]">
                        <div className="flex flex-wrap items-center gap-1">
                          {visibleLines.map((line) => {
                            const postLabel =
                              line.allocationMode === 'LO'
                                ? `Lo${line.loSlotCount ?? (line.skuTier === 'TIER_3' ? loSlot3D : loSlot2D)}`
                                : formatPostsCompact(line.posts, order.session);
                            return (
                              <span
                                key={line.id}
                                className="tabular-nums inline-flex items-center gap-1 rounded-md border border-slate-200/90 dark:border-[var(--border-hairline)] bg-slate-50/90 dark:bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[11.5px] whitespace-nowrap"
                              >
                                <span className="font-bold text-slate-800 dark:text-[var(--text-primary)]">
                                  {line.normalizedCode}
                                </span>
                                <span className="text-[10px] font-semibold text-slate-500 dark:text-slate-400">
                                  {postLabel}
                                </span>
                                <span className="text-slate-500 dark:text-[var(--text-muted)]">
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
                              onClick={(e) => {
                                e.stopPropagation();
                                setExpandedOrderIds((prev) => ({
                                  ...prev,
                                  [order.id]: !prev[order.id],
                                }));
                              }}
                              className="tabular-nums inline-flex items-center rounded-md bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 text-[11px] font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-200"
                            >
                              {isExpanded ? bi('Less', 'តិច', lang) : `+${hiddenCount}`}
                            </button>
                          )}

                          <span className="km-label tabular-nums text-[11px] text-slate-400 whitespace-nowrap">
                            · {order.totalExpandedEntries}
                          </span>
                        </div>

                        {isVoided && order.voidReason && (
                          <div className="mt-1 inline-flex items-center gap-1 text-[11px] text-rose-600 dark:text-rose-400">
                            <AlertCircle className="h-3 w-3 shrink-0" aria-hidden="true" />
                            <span className="km-label">{order.voidReason}</span>
                          </div>
                        )}
                      </td>

                      {/* Col 4: Interactive 1-Click Payment Toggle Pill (Paid <-> Credit) */}
                      <td
                        className="py-2.5 pr-3 align-middle whitespace-nowrap"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {isVoided ? (
                          <span className="km-label inline-flex items-center gap-1 rounded-full bg-rose-50 dark:bg-rose-950/40 px-2.5 py-1 text-[11px] font-semibold text-rose-600 dark:text-rose-300">
                            <XCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                            {bi('Voided', 'បានលុប', lang)}
                          </span>
                        ) : isUnpaidCredit ? (
                          <div>
                            <button
                              type="button"
                              disabled={!canTogglePayment}
                              onClick={() => canTogglePayment && onTogglePaymentMode?.(order)}
                              title={
                                canTogglePayment
                                  ? bi('Click to switch to Paid', 'ចុចដើម្បីប្តូរទៅ បង់រួច', lang)
                                  : undefined
                              }
                              className={`km-label group inline-flex items-center gap-1.5 rounded-full border border-amber-200/90 bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-700 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-300 transition-colors ${
                                canTogglePayment
                                  ? 'cursor-pointer hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-700'
                                  : 'cursor-default'
                              }`}
                            >
                              <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                              <span>{bi('Credit', 'ជំពាក់', lang)}</span>
                              {canTogglePayment && (
                                <ArrowLeftRight
                                  className="h-3 w-3 opacity-45 group-hover:opacity-100"
                                  aria-hidden="true"
                                />
                              )}
                            </button>
                            {order.paidAmountKHR > 0 && (
                              <div className="mt-0.5 tabular-nums text-[10px] text-slate-400">
                                {formatCompactKHR(order.paidAmountKHR)} /{' '}
                                {formatCompactKHR(order.netTotalKHR)}
                              </div>
                            )}
                          </div>
                        ) : (
                          <div className="flex flex-wrap items-center gap-1">
                            <button
                              type="button"
                              disabled={!canTogglePayment}
                              onClick={() => canTogglePayment && onTogglePaymentMode?.(order)}
                              title={
                                canTogglePayment
                                  ? bi('Click to switch to Credit', 'ចុចដើម្បីប្តូរទៅ ជំពាក់', lang)
                                  : undefined
                              }
                              className={`km-label group inline-flex items-center gap-1.5 rounded-full border border-emerald-200/90 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/40 dark:text-emerald-300 transition-colors ${
                                canTogglePayment
                                  ? 'cursor-pointer hover:border-amber-300 hover:bg-amber-50 hover:text-amber-700'
                                  : 'cursor-default'
                              }`}
                            >
                              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                              <span>{bi('Paid', 'បង់រួច', lang)}</span>
                              {canTogglePayment && (
                                <ArrowLeftRight
                                  className="h-3 w-3 opacity-45 group-hover:opacity-100"
                                  aria-hidden="true"
                                />
                              )}
                            </button>
                            {order.settlementCleared &&
                              (onUnmarkInvoiceClaimed ? (
                                <button
                                  type="button"
                                  onClick={() => onUnmarkInvoiceClaimed(order.id)}
                                  title={bi('Click to undo Claimed / Settled', 'ចុចដើម្បីដកការបើករង្វាន់វិញ (Undo)', lang)}
                                  className="apple-btn-press km-label group inline-flex items-center gap-1 rounded-full border border-blue-200/80 dark:border-blue-800/60 bg-blue-50 dark:bg-blue-950/40 px-2 py-0.5 text-[10px] font-bold text-[#2563EB] dark:text-blue-300 hover:border-rose-300 hover:bg-rose-50 hover:text-rose-700 dark:hover:bg-rose-950/40 dark:hover:text-rose-300 transition-colors cursor-pointer"
                                >
                                  <BadgeCheck className="h-3 w-3 shrink-0 group-hover:hidden" aria-hidden="true" />
                                  <RotateCcw className="hidden h-3 w-3 shrink-0 group-hover:inline" aria-hidden="true" />
                                  <span>{bi('Claimed', 'បើករង្វាន់រួច', lang)}</span>
                                </button>
                              ) : (
                                <span
                                  title={bi('Payout claimed / settled', 'បានបើករង្វាន់ / ទូទាត់រួច', lang)}
                                  className="km-label inline-flex items-center gap-1 rounded-full bg-blue-50 dark:bg-blue-950/40 px-2 py-0.5 text-[10px] font-bold text-[#2563EB] dark:text-blue-300"
                                >
                                  <BadgeCheck className="h-3 w-3 shrink-0" aria-hidden="true" />
                                  {bi('Claimed', 'បើករង្វាន់រួច', lang)}
                                </span>
                              ))}
                          </div>
                        )}
                      </td>

                      {/* Col 5: Right-Aligned Total Due (Arial KHR + USD) */}
                      <td className="py-2.5 pr-3 align-middle text-right tabular-nums whitespace-nowrap">
                        <div
                          className={`text-[13.5px] font-bold ${
                            isVoided
                              ? 'line-through text-slate-400'
                              : 'text-slate-900 dark:text-[var(--text-primary)]'
                          }`}
                        >
                          {formatKHR(order.netTotalKHR)}
                        </div>
                        <div
                          className={`text-[11px] ${
                            isVoided ? 'line-through text-slate-400' : 'text-slate-400'
                          }`}
                        >
                          {formatUSD(order.netTotalKHR, rate)}
                        </div>
                      </td>

                      {/* Col 6: Compact Icon-Only Actions */}
                      <td
                        className="py-2.5 align-middle text-right whitespace-nowrap"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="relative inline-flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => onViewInvoice(order)}
                            title={bi('View Invoice', 'មើលវិក្កយបត្រ', lang)}
                            aria-label={bi(`Invoice ${order.id}`, `វិក្កយបត្រ ${order.id}`, lang)}
                            className="apple-btn-press inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 dark:border-[var(--border-hairline)] bg-white dark:bg-[var(--bg-subtle)] text-slate-600 dark:text-slate-300 hover:border-[#2563EB] hover:text-[#2563EB]"
                          >
                            <Receipt className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>

                          {isVoided && onRestoreVoidedOrder && (
                            <button
                              type="button"
                              onClick={() => onRestoreVoidedOrder(order.id)}
                              title={bi('Restore voided ticket to Active', 'ស្ដារសំបុត្រដែលបានលុបឡើងវិញ', lang)}
                              className="apple-btn-press km-label inline-flex h-8 items-center gap-1 rounded-lg border border-emerald-200 dark:border-emerald-800/60 bg-emerald-50 dark:bg-emerald-950/40 px-2 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100/80"
                            >
                              <RotateCcw className="h-3 w-3" aria-hidden="true" />
                              <span>{bi('Restore', 'ស្ដារវិញ', lang)}</span>
                            </button>
                          )}

                          {!isVoided && !isLocked && (
                            <button
                              type="button"
                              onClick={() => onStartEditOrder(order)}
                              title={bi('Edit Ticket', 'កែប្រែសំបុត្រ', lang)}
                              aria-label={bi(`Edit ${order.id}`, `កែប្រែ ${order.id}`, lang)}
                              className="apple-btn-press inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 dark:border-[var(--border-hairline)] bg-white dark:bg-[var(--bg-subtle)] text-slate-600 dark:text-slate-300 hover:border-[#2563EB] hover:text-[#2563EB]"
                            >
                              <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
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
                                className="apple-btn-press inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 dark:border-[var(--border-hairline)] bg-white dark:bg-[var(--bg-subtle)] text-slate-500 dark:text-[var(--text-secondary)] hover:border-slate-300 hover:text-slate-900"
                              >
                                <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
                              </button>

                              {openMenuOrderId === order.id && (
                                <div
                                  role="menu"
                                  className="popover-in absolute right-0 z-30 mt-1.5 w-44 rounded-xl border border-slate-200 dark:border-[var(--border-hairline)] bg-white dark:bg-[var(--bg-surface)] p-1.5 shadow-xl text-left"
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

                                  {isVoided && onRestoreVoidedOrder && (
                            <button
                              type="button"
                              onClick={() => onRestoreVoidedOrder(order.id)}
                              title={bi('Restore voided ticket to Active', 'ស្ដារសំបុត្រដែលបានលុបឡើងវិញ', lang)}
                              className="apple-btn-press km-label inline-flex h-8 items-center gap-1 rounded-lg border border-emerald-200 dark:border-emerald-800/60 bg-emerald-50 dark:bg-emerald-950/40 px-2 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100/80"
                            >
                              <RotateCcw className="h-3 w-3" aria-hidden="true" />
                              <span>{bi('Restore', 'ស្ដារវិញ', lang)}</span>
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
        <div className="mt-2.5 flex items-center justify-between border-t border-slate-100 dark:border-[var(--border-hairline)] pt-2.5">
          <span className="km-label tabular-nums text-xs text-slate-400">
            {displayedOrders.length} / {filteredOrders.length}
          </span>
          <button
            type="button"
            onClick={() => setShowAllOrders((prev) => !prev)}
            className="apple-btn-press km-label inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 dark:border-[var(--border-hairline)] bg-slate-50 dark:bg-[var(--bg-subtle)] px-3 text-xs font-semibold text-slate-600 dark:text-[var(--text-primary)] hover:border-slate-300 hover:text-slate-900"
          >
            {showAllOrders ? (
              <>
                <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{bi('Show less', 'បង្ហាញតិច', lang)}</span>
              </>
            ) : (
              <>
                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{bi(`Show all (+${hiddenCountLabel(hiddenOrdersCount)})`, `បង្ហាញទាំងអស់ (+${hiddenOrdersCount})`, lang)}</span>
              </>
            )}
          </button>
        </div>
      )}
      <AllTicketsA4PrintModal
        isOpen={allTicketsPrintOpen}
        onClose={() => setAllTicketsPrintOpen(false)}
        selectedDate={selectedDate}
        selectedSession={selectedSession}
        orders={sessionOrders}
        windowResult={windowResult}
        settings={settings}
      />
    </section>
  );
};

function hiddenCountLabel(count: number): string {
  return String(count);
}
