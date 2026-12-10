import React, { useMemo, useState } from 'react';
import {
  ArrowRightCircle,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  Receipt,
  RotateCcw,
  Search,
  Users,
} from 'lucide-react';
import { BatchOrder, LanguageMode, OrderSettlement, SessionId } from '../../types/pos';
import { bi, formatKHR, formatPostBadge, formatUSD } from '../../utils/formatters';

export interface ComparisonRow {
  id: string;
  orderId: string;
  buyerName: string;
  rawCode: string;
  modeLabel: string;
  numbers: string[];
  matchedNumbers: string[];
  nearHits: string[];
  unitRateKHR: number;
  payoutKHR: number;
  status: 'MATCH' | 'NEAR' | 'MISS' | 'PENDING';
}

export interface CustomerPreviewRow {
  buyerId: string;
  buyerName: string;
  orderCount: number;
  netBilledKHR: number;
  unpaidCreditKHR: number;
  channelRebateKHR: number;
  loRebateKHR: number;
  netSettlementToBuyerKHR: number;
}

interface SettlementComparisonSectionProps {
  lang: LanguageMode;
  rate: number;
  selectedSession: SessionId;
  mobileVisible: boolean;
  isConfirmed: boolean;
  hasAnyDigitsEntered: boolean;
  activeOrderCount: number;
  compareSearch: string;
  onChangeCompareSearch: (value: string) => void;
  comparisonRows: ComparisonRow[];
  customerPreviews: CustomerPreviewRow[];
  matchedOrders: OrderSettlement[];
  activeOrders?: BatchOrder[];
  onMarkSettlementCleared: (orderId: string) => void;
  onUnmarkSettlementCleared?: (orderId: string) => void;
  onRolloverToEvening: (settlement: OrderSettlement) => void;
  onViewInvoice?: (order: BatchOrder) => void;
}

const DEFAULT_VISIBLE_ROWS = 8;

function shortBuyerName(name: string): string {
  return name.replace(/\s*\([^)]*\)\s*/g, '').trim() || name;
}

export const SettlementComparisonSection: React.FC<SettlementComparisonSectionProps> = ({
  lang,
  rate,
  selectedSession,
  mobileVisible,
  isConfirmed,
  hasAnyDigitsEntered,
  activeOrderCount,
  compareSearch,
  onChangeCompareSearch,
  comparisonRows,
  customerPreviews,
  matchedOrders,
  activeOrders = [],
  onMarkSettlementCleared,
  onUnmarkSettlementCleared,
  onRolloverToEvening,
  onViewInvoice,
}) => {
  const [payoutFilter, setPayoutFilter] = useState<'ALL' | 'UNSETTLED'>('ALL');
  const [showAllWinners, setShowAllWinners] = useState(false);
  const [showAllCustomers, setShowAllCustomers] = useState(false);
  const [compareMode, setCompareMode] = useState<'HITS' | 'ALL'>('HITS');
  const [showAllCompare, setShowAllCompare] = useState(false);

  const orderById = useMemo(() => {
    const map = new Map<string, BatchOrder>();
    for (const o of activeOrders) map.set(o.id, o);
    for (const os of matchedOrders) map.set(os.order.id, os.order);
    return map;
  }, [activeOrders, matchedOrders]);

  const openOrderInvoice = (orderId: string) => {
    if (!onViewInvoice) return;
    const found = orderById.get(orderId);
    if (found) onViewInvoice(found);
  };

  const openBuyerInvoice = (buyerId: string) => {
    if (!onViewInvoice) return;
    const winning = matchedOrders.find((os) => os.order.buyerId === buyerId)?.order;
    if (winning) {
      onViewInvoice(winning);
      return;
    }
    const first = activeOrders.find((o) => o.buyerId === buyerId);
    if (first) onViewInvoice(first);
  };

  // Filtered Winning Tickets
  const filteredMatchedOrders = useMemo(() => {
    if (payoutFilter === 'UNSETTLED') {
      return matchedOrders.filter((os) => !os.order.settlementCleared);
    }
    return matchedOrders;
  }, [matchedOrders, payoutFilter]);

  const totalNetPayoutKHR = useMemo(
    () => matchedOrders.reduce((sum, os) => sum + os.netSettlementDueKHR, 0),
    [matchedOrders]
  );
  const unsettledCount = useMemo(
    () => matchedOrders.filter((os) => !os.order.settlementCleared).length,
    [matchedOrders]
  );

  const visibleWinners = showAllWinners
    ? filteredMatchedOrders
    : filteredMatchedOrders.slice(0, DEFAULT_VISIBLE_ROWS);

  // Customer preview rows
  const visibleCustomers = showAllCustomers
    ? customerPreviews
    : customerPreviews.slice(0, DEFAULT_VISIBLE_ROWS);

  // Comparison rows (Hits-only vs All)
  const hitCompareCount = useMemo(
    () => comparisonRows.filter((r) => r.status === 'MATCH').length,
    [comparisonRows]
  );
  const filteredCompareRows = useMemo(() => {
    if (compareMode === 'HITS' && hitCompareCount > 0 && !compareSearch.trim()) {
      return comparisonRows.filter((r) => r.status === 'MATCH');
    }
    return comparisonRows;
  }, [comparisonRows, compareMode, hitCompareCount, compareSearch]);

  const visibleCompareRows = showAllCompare
    ? filteredCompareRows.slice(0, 80)
    : filteredCompareRows.slice(0, DEFAULT_VISIBLE_ROWS);

  return (
    <div className={`space-y-4 ${mobileVisible ? 'block' : 'hidden md:block'}`}>
      {/* 1. TOP CARD: Winning Tickets & Payouts (សំបុត្រត្រូវលេខ និងការទូទាត់) */}
      <section className="ledger-card rounded-2xl border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[#edf0f5] dark:border-[#262B36] pb-3">
          <div className="flex flex-wrap items-center gap-2">
            <CheckSquare className="h-4 w-4 text-[#0D9488]" aria-hidden="true" />
            <h3 className="apple-display km-label text-sm font-bold text-[#111827] dark:text-[#F3F4F6]">
              {bi('Winning Tickets & Payouts', 'សំបុត្រត្រូវលេខ និងការទូទាត់', lang)}
            </h3>
            {matchedOrders.length > 0 && (
              <span className="tabular-nums km-label rounded-full bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800/60 px-2.5 py-0.5 text-[11px] font-bold text-emerald-700 dark:text-emerald-300 whitespace-nowrap">
                {matchedOrders.length} {bi('won', 'សំបុត្រ', lang)} · {formatKHR(totalNetPayoutKHR)}
              </span>
            )}
          </div>

          {matchedOrders.length > 0 && (
            <div className="inline-flex items-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-0.5">
              <button
                type="button"
                onClick={() => setPayoutFilter('ALL')}
                className={`km-label rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                  payoutFilter === 'ALL'
                    ? 'bg-white dark:bg-[#161920] text-[#111827] dark:text-white shadow-xs'
                    : 'text-[var(--text-secondary)]'
                }`}
              >
                {bi('All', 'ទាំងអស់', lang)} ({matchedOrders.length})
              </button>
              <button
                type="button"
                onClick={() => setPayoutFilter('UNSETTLED')}
                className={`km-label rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                  payoutFilter === 'UNSETTLED'
                    ? 'bg-white dark:bg-[#161920] text-[#111827] dark:text-white shadow-xs'
                    : 'text-[var(--text-secondary)]'
                }`}
              >
                {bi('Pending', 'មិនទាន់សង', lang)} ({unsettledCount})
              </button>
            </div>
          )}
        </div>

        {!hasAnyDigitsEntered ? (
          <div className="km-label py-7 text-center text-xs text-[#505056] dark:text-[#8B93A1]">
            {bi(
              'Enter official draw results above or click Fetch Official Results to scan all Post & Lo tickets for hits.',
              'បញ្ចូលលទ្ធផលផ្លូវការខាងលើ ឬចុច ទាញលទ្ធផលផ្លូវការ ដើម្បីស្វែងរកសំបុត្រត្រូវលេខ។',
              lang
            )}
          </div>
        ) : filteredMatchedOrders.length === 0 ? (
          <div className="km-label py-7 text-center text-xs font-semibold text-[var(--status-success-fg)]">
            {payoutFilter === 'UNSETTLED' && matchedOrders.length > 0
              ? bi('All winning tickets have been settled.', 'សំបុត្រត្រូវរង្វាន់ទាំងអស់ត្រូវបានទូទាត់រួចរាល់ហើយ។', lang)
              : bi(
                  `No winning numbers found across ${activeOrderCount} active tickets.`,
                  `មិនមានលេខត្រូវក្នុងសំបុត្រសកម្មទាំង ${activeOrderCount} ទេ។`,
                  lang
                )}
          </div>
        ) : (
          <>
            <div
              className="mt-2.5 overflow-x-auto overscroll-x-contain"
              role="region"
              aria-label={bi('Matched tickets and payouts table', 'តារាងសំបុត្រត្រូវរង្វាន់', lang)}
              tabIndex={0}
            >
              <table className="w-full text-left text-[13px]">
                <thead>
                  <tr className="border-b border-[#dce1e8] dark:border-[#262B36] text-[11px] font-semibold uppercase tracking-wider text-[#505056] dark:text-[#8B93A1]">
                    <th className="py-2 pr-3 whitespace-nowrap">{bi('Ticket / Buyer', 'សំបុត្រ / អតិថិជន', lang)}</th>
                    <th className="py-2 pr-3">{bi('Winning Hits', 'លេខត្រូវរង្វាន់', lang)}</th>
                    <th className="py-2 pr-3 text-right whitespace-nowrap">{bi('Net Payout', 'ត្រូវសងសុទ្ធ', lang)}</th>
                    <th className="py-2 text-right whitespace-nowrap">{bi('Action', 'សកម្មភាព', lang)}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#edf0f5] dark:divide-[#262B36]">
                  {visibleWinners.map((os) => (
                    <tr
                      key={os.order.id}
                      onClick={() => openOrderInvoice(os.order.id)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          openOrderInvoice(os.order.id);
                        }
                      }}
                      tabIndex={onViewInvoice ? 0 : undefined}
                      title={bi('Click row to view official invoice', 'ចុចដើម្បីបើកមើលវិក្កយបត្រផ្លូវការ', lang)}
                      className={`transition-colors ${
                        onViewInvoice
                          ? 'cursor-pointer hover:bg-blue-50/50 dark:hover:bg-[#1E232D]/80 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#2563EB]'
                          : 'hover:bg-[#f4f6f9] dark:hover:bg-[#1E232D]/70'
                      }`}
                    >
                      <td className="py-2.5 pr-3 align-middle whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <span className="tabular-nums text-[13px] font-bold text-[#111827] dark:text-[#F3F4F6]">
                            #{os.order.id}
                          </span>
                          {onViewInvoice && (
                            <Receipt className="h-3 w-3 text-[#2563EB] opacity-70" aria-hidden="true" />
                          )}
                        </div>
                        <div className="km-label text-[11px] text-[#505056] dark:text-[#8B93A1]">
                          {shortBuyerName(os.order.buyerName)} ·{' '}
                          {bi(`${os.matchCount} hit`, `ត្រូវ ${os.matchCount}`, lang)}
                        </div>
                      </td>

                      <td className="py-2.5 pr-3 align-middle">
                        <div className="flex flex-wrap gap-1">
                          {os.matches.map((m) => (
                            <span
                              key={`${m.lineId}:${m.allocationMode}:${m.post}:${m.regionId ?? ''}:${m.matchedNumber}`}
                              className="inline-flex items-center gap-1 rounded-md border border-emerald-200 dark:border-emerald-800/60 bg-emerald-50/80 dark:bg-emerald-950/40 px-2 py-0.5 text-emerald-800 dark:text-emerald-300 whitespace-nowrap"
                            >
                              <span className="tabular-nums text-[13px] font-bold">
                                {m.allocationMode === 'LO'
                                  ? `Lo${m.skuTier === 'TIER_3' ? '3' : '2'}:${m.matchedNumber}`
                                  : `${formatPostBadge(m.post)}:${m.matchedNumber}`}
                              </span>
                              <span className="tabular-nums text-[11px] opacity-80">
                                ({(m.matchMultiplierCount ?? 1) > 1 ? `${m.matchMultiplierCount}×` : ''}
                                {m.unitRateKHR.toLocaleString()}×{m.rateFactor})
                              </span>
                            </span>
                          ))}
                        </div>
                      </td>

                      <td className="py-2.5 pr-3 text-right align-middle whitespace-nowrap tabular-nums">
                        <div className="text-[14px] font-bold text-[#0D9488] dark:text-emerald-400">
                          {formatKHR(os.netSettlementDueKHR)}
                        </div>
                        <div className="text-[11px] text-[#505056] dark:text-[#8B93A1]">
                          {formatUSD(os.netSettlementDueKHR, rate)}
                          {os.unpaidCostKHR > 0 && (
                            <span className="ml-1.5 text-amber-600 dark:text-amber-400">
                              (-{formatKHR(os.unpaidCostKHR)})
                            </span>
                          )}
                        </div>
                      </td>

                      <td
                        className="py-2.5 text-right align-middle whitespace-nowrap"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="inline-flex items-center justify-end gap-1.5">
                          {os.order.settlementCleared ? (
                            onUnmarkSettlementCleared ? (
                              <button
                                type="button"
                                onClick={() => onUnmarkSettlementCleared(os.order.id)}
                                title={bi('Click to undo Settled', 'ចុចដើម្បីដកការទូទាត់វិញ (Undo)', lang)}
                                className="apple-btn-press group inline-flex h-8 items-center gap-1 rounded-lg border border-emerald-200 dark:border-emerald-800/60 bg-emerald-50 dark:bg-emerald-950/40 px-2.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 hover:border-rose-300 hover:bg-rose-50 hover:text-rose-700 dark:hover:bg-rose-950/40 dark:hover:text-rose-300 whitespace-nowrap transition-colors"
                              >
                                <CheckCircle2 className="h-3.5 w-3.5 shrink-0 group-hover:hidden" aria-hidden="true" />
                                <RotateCcw className="hidden h-3.5 w-3.5 shrink-0 group-hover:inline" aria-hidden="true" />
                                <span className="km-label group-hover:hidden">{bi('Settled', 'បានទូទាត់', lang)}</span>
                                <span className="km-label hidden group-hover:inline">{bi('Undo', 'ដកវិញ', lang)}</span>
                              </button>
                            ) : (
                              <span className="inline-flex h-8 items-center gap-1 rounded-lg border border-emerald-200 dark:border-emerald-800/60 bg-emerald-50 dark:bg-emerald-950/40 px-2.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 whitespace-nowrap">
                                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                                <span className="km-label">{bi('Settled', 'បានទូទាត់', lang)}</span>
                              </span>
                            )
                          ) : (
                            <button
                              type="button"
                              onClick={() => onMarkSettlementCleared(os.order.id)}
                              className="apple-btn-press km-label h-8 rounded-lg border border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] px-2.5 text-[11px] font-semibold text-[#111827] dark:text-[#D1D5DB] hover:border-[#0D9488] hover:text-[#0D9488] whitespace-nowrap"
                            >
                              {bi('Mark Settled', 'ទូទាត់រួច', lang)}
                            </button>
                          )}

                          {selectedSession === 'PM_1630' && os.netSettlementDueKHR > 0 && (
                            <button
                              type="button"
                              onClick={() => onRolloverToEvening(os)}
                              title={bi('Roll Over to 6:30 PM', 'បង្វិលទៅវគ្គ ៦:៣០', lang)}
                              className="apple-btn-primary km-label h-8 inline-flex items-center gap-1 rounded-lg px-2.5 text-[11px] font-semibold whitespace-nowrap"
                            >
                              <span>{bi('6:30 PM', 'បង្វិល ៦:៣០', lang)}</span>
                              <ArrowRightCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {filteredMatchedOrders.length > DEFAULT_VISIBLE_ROWS && (
              <div className="mt-2.5 flex justify-center border-t border-[#edf0f5] dark:border-[#262B36] pt-2.5">
                <button
                  type="button"
                  onClick={() => setShowAllWinners((v) => !v)}
                  className="km-label inline-flex items-center gap-1 rounded-lg px-3 py-1 text-xs font-semibold text-[#2563EB] hover:bg-blue-50 dark:hover:bg-blue-950/40"
                >
                  {showAllWinners ? (
                    <>
                      <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{bi('Show less', 'បង្ហាញតិច', lang)}</span>
                    </>
                  ) : (
                    <>
                      <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>
                        {bi(
                          `Show all ${filteredMatchedOrders.length} winning tickets`,
                          `បង្ហាញសំបុត្រត្រូវទាំងអស់ (${filteredMatchedOrders.length})`,
                          lang
                        )}
                      </span>
                    </>
                  )}
                </button>
              </div>
            )}
          </>
        )}
      </section>

      {/* 2. MIDDLE CARD: Simplified Buyer & Agent Summary (សង្ខេបទូទាត់តាមអតិថិជន និងភ្នាក់ងារ) */}
      <section className="ledger-card rounded-2xl border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#edf0f5] dark:border-[#262B36] pb-3">
          <div className="flex items-center gap-2">
            <Users className="h-4 w-4 text-[#2563EB] dark:text-[#C9A86A]" aria-hidden="true" />
            <h3 className="apple-display km-label text-sm font-bold text-[#111827] dark:text-[#F3F4F6]">
              {bi('Buyer & Agent Summary', 'សង្ខេបទូទាត់តាមអតិថិជន និងភ្នាក់ងារ', lang)}
            </h3>
          </div>
          <span className="km-label text-[11px] font-medium text-[#505056] dark:text-[#8B93A1]">
            {isConfirmed
              ? bi('Official Ledger', 'ក្នុងបញ្ជីផ្លូវការ', lang)
              : bi('Live Preview', 'គណនាប៉ាន់ស្មាន', lang)}
          </span>
        </div>

        {customerPreviews.length === 0 ? (
          <div className="km-label py-6 text-center text-xs text-[#505056] dark:text-[#8B93A1]">
            {bi('No active tickets in this session yet.', 'មិនទាន់មានសំបុត្រសកម្មក្នុងវគ្គនេះទេ។', lang)}
          </div>
        ) : (
          <>
            <div
              className="mt-2.5 overflow-x-auto overscroll-x-contain"
              role="region"
              aria-label={bi('Buyer and agent settlement preview table', 'តារាងសង្ខេបទូទាត់អតិថិជន', lang)}
              tabIndex={0}
            >
              <table className="w-full text-left text-[13px]">
                <thead>
                  <tr className="border-b border-[#dce1e8] dark:border-[#262B36] text-[11px] font-semibold uppercase tracking-wider text-[#505056] dark:text-[#8B93A1]">
                    <th className="py-2 pr-3">{bi('Buyer / Agent', 'អតិថិជន / ភ្នាក់ងារ', lang)}</th>
                    <th className="py-2 pr-3 text-right whitespace-nowrap">{bi('Net Sales', 'លក់សុទ្ធ', lang)}</th>
                    <th className="py-2 pr-3 text-right whitespace-nowrap">{bi('Total Payout', 'រង្វាន់សរុប', lang)}</th>
                    <th className="py-2 text-right whitespace-nowrap">{bi('Net Balance', 'សមតុល្យសុទ្ធ', lang)}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#edf0f5] dark:divide-[#262B36]">
                  {visibleCustomers.map((bp) => {
                    const totalPayout = bp.channelRebateKHR + bp.loRebateKHR;
                    return (
                      <tr
                        key={bp.buyerId}
                        onClick={() => openBuyerInvoice(bp.buyerId)}
                        title={bi('Click to open customer ticket invoice', 'ចុចដើម្បីមើលវិក្កយបត្រអតិថិជន', lang)}
                        className={`transition-colors ${
                          onViewInvoice
                            ? 'cursor-pointer hover:bg-blue-50/50 dark:hover:bg-[#1E232D]/80'
                            : 'hover:bg-[#f4f6f9] dark:hover:bg-[#1E232D]/70'
                        }`}
                      >
                        <td className="py-2.5 pr-3">
                          <span className="font-semibold text-[#111827] dark:text-[#F3F4F6]">
                            {shortBuyerName(bp.buyerName)}
                          </span>
                          <span className="km-label tabular-nums ml-1.5 rounded-md bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 text-[10px] font-semibold text-[#505056] dark:text-[#8B93A1] whitespace-nowrap">
                            {bp.orderCount} {bi('tkt', 'សំបុត្រ', lang)}
                          </span>
                        </td>

                        <td className="py-2.5 pr-3 text-right whitespace-nowrap tabular-nums">
                          <div className="text-[13px] font-semibold text-[#374151] dark:text-[#D1D5DB]">
                            {formatKHR(bp.netBilledKHR)}
                          </div>
                          {bp.unpaidCreditKHR > 0 && (
                            <div className="km-label text-[10px] font-medium text-amber-600 dark:text-amber-400">
                              {bi('Credit', 'ជំពាក់', lang)} {formatKHR(bp.unpaidCreditKHR)}
                            </div>
                          )}
                        </td>

                        <td className="py-2.5 pr-3 text-right whitespace-nowrap tabular-nums">
                          <div className="text-[13px] font-semibold text-[#111827] dark:text-[#F3F4F6]">
                            {totalPayout > 0 ? formatKHR(totalPayout) : '—'}
                          </div>
                          {bp.channelRebateKHR > 0 && bp.loRebateKHR > 0 && (
                            <div className="km-label text-[10px] text-[#505056] dark:text-[#8B93A1]">
                              {bi('Post', 'ប៉ុស្តិ៍', lang)} {formatKHR(bp.channelRebateKHR)} · Lo{' '}
                              {formatKHR(bp.loRebateKHR)}
                            </div>
                          )}
                        </td>

                        <td className="py-2.5 text-right whitespace-nowrap tabular-nums">
                          {bp.netSettlementToBuyerKHR > 0 ? (
                            <span className="inline-flex items-center rounded-md bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60 px-2 py-0.5 text-[12px] font-bold text-emerald-700 dark:text-emerald-300">
                              {bi('Pay', 'សង', lang)} {formatKHR(bp.netSettlementToBuyerKHR)}
                            </span>
                          ) : bp.netSettlementToBuyerKHR < 0 ? (
                            <span className="inline-flex items-center rounded-md bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 px-2 py-0.5 text-[12px] font-bold text-amber-700 dark:text-amber-300">
                              {bi('Collect', 'ទារ', lang)} {formatKHR(Math.abs(bp.netSettlementToBuyerKHR))}
                            </span>
                          ) : (
                            <span className="km-label text-xs text-[#505056] dark:text-[#8B93A1]">
                              {bi('Even', 'ស្មើ 0 ៛', lang)}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {customerPreviews.length > DEFAULT_VISIBLE_ROWS && (
              <div className="mt-2.5 flex justify-center border-t border-[#edf0f5] dark:border-[#262B36] pt-2.5">
                <button
                  type="button"
                  onClick={() => setShowAllCustomers((v) => !v)}
                  className="km-label inline-flex items-center gap-1 rounded-lg px-3 py-1 text-xs font-semibold text-[#2563EB] hover:bg-blue-50 dark:hover:bg-blue-950/40"
                >
                  {showAllCustomers ? (
                    <>
                      <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{bi('Show less', 'បង្ហាញតិច', lang)}</span>
                    </>
                  ) : (
                    <>
                      <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>
                        {bi(
                          `Show all ${customerPreviews.length} buyers`,
                          `បង្ហាញអតិថិជនទាំងអស់ (${customerPreviews.length})`,
                          lang
                        )}
                      </span>
                    </>
                  )}
                </button>
              </div>
            )}
          </>
        )}
      </section>

      {/* 3. BOTTOM CARD: Simplified Line-by-Line Match Check (ផ្ទៀងផ្ទាត់លេខដែលបានកត់ត្រា ជាមួយលទ្ធផល) */}
      <section className="ledger-card rounded-2xl border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#edf0f5] dark:border-[#262B36] pb-3">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="apple-display km-label text-sm font-bold text-[#111827] dark:text-[#F3F4F6]">
              {bi('Line Match Verification', 'ផ្ទៀងផ្ទាត់លេខដែលបានកត់ត្រា ជាមួយលទ្ធផល', lang)}
            </h3>
            {hitCompareCount > 0 && (
              <div className="inline-flex items-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-0.5">
                <button
                  type="button"
                  onClick={() => setCompareMode('HITS')}
                  className={`km-label rounded-md px-2 py-0.5 text-[11px] font-semibold transition-colors ${
                    compareMode === 'HITS'
                      ? 'bg-white dark:bg-[#161920] text-[#0D9488] shadow-xs'
                      : 'text-[var(--text-secondary)]'
                  }`}
                >
                  {bi('Hits', 'ត្រូវលេខ', lang)} ({hitCompareCount})
                </button>
                <button
                  type="button"
                  onClick={() => setCompareMode('ALL')}
                  className={`km-label rounded-md px-2 py-0.5 text-[11px] font-semibold transition-colors ${
                    compareMode === 'ALL'
                      ? 'bg-white dark:bg-[#161920] text-[#111827] dark:text-white shadow-xs'
                      : 'text-[var(--text-secondary)]'
                  }`}
                >
                  {bi('All', 'ទាំងអស់', lang)} ({comparisonRows.length})
                </button>
              </div>
            )}
          </div>

          <div className="relative min-w-[170px]">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#505056] dark:text-[#8B93A1]" />
            <input
              type="text"
              value={compareSearch}
              onChange={(e) => onChangeCompareSearch(e.target.value)}
              aria-label={bi('Filter comparison by ticket, buyer, or number', 'ស្វែងរកតាមសំបុត្រ អតិថិជន ឬលេខ', lang)}
              placeholder={bi('Search ticket, buyer, number...', 'ស្វែងរកសំបុត្រ អតិថិជន លេខ...', lang)}
              className="h-8 w-full rounded-lg border border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] pl-8 pr-2.5 text-xs text-[#111827] dark:text-[#F3F4F6] focus:border-[#2563EB] focus:outline-none"
            />
          </div>
        </div>

        {filteredCompareRows.length === 0 ? (
          <div className="km-label py-6 text-center text-xs text-[#505056] dark:text-[#8B93A1]">
            {bi('No active ticket lines to compare.', 'មិនមានលេខសំបុត្រសកម្មសម្រាប់ផ្ទៀងផ្ទាត់ទេ។', lang)}
          </div>
        ) : (
          <>
            <div
              className="mt-2.5 overflow-x-auto"
              role="region"
              aria-label={bi('Entered numbers comparison table', 'តារាងផ្ទៀងផ្ទាត់លេខ', lang)}
              tabIndex={0}
            >
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[#dce1e8] dark:border-[#262B36] text-[11px] font-semibold uppercase tracking-wider text-[#505056] dark:text-[#8B93A1]">
                    <th className="py-2 pr-3 whitespace-nowrap">{bi('Ticket / Buyer', 'សំបុត្រ / អតិថិជន', lang)}</th>
                    <th className="py-2 pr-3 whitespace-nowrap">{bi('Number · Posts', 'លេខ · ប៉ុស្តិ៍', lang)}</th>
                    <th className="py-2 pr-3">{bi('Result', 'លទ្ធផល', lang)}</th>
                    <th className="py-2 text-right whitespace-nowrap">{bi('Payout', 'ប្រាក់ត្រូវ', lang)}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#edf0f5] dark:divide-[#262B36]">
                  {visibleCompareRows.map((row) => (
                    <tr
                      key={row.id}
                      onClick={() => openOrderInvoice(row.orderId)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          openOrderInvoice(row.orderId);
                        }
                      }}
                      tabIndex={onViewInvoice ? 0 : undefined}
                      title={bi('Click row to view official invoice', 'ចុចដើម្បីបើកមើលវិក្កយបត្រផ្លូវការ', lang)}
                      className={`transition-colors ${
                        onViewInvoice ? 'cursor-pointer' : ''
                      } ${
                        row.status === 'MATCH'
                          ? 'bg-emerald-50/40 dark:bg-emerald-950/20 hover:bg-emerald-50/80 dark:hover:bg-emerald-950/40'
                          : 'hover:bg-blue-50/40 dark:hover:bg-[#1E232D]/60'
                      }`}
                    >
                      <td className="py-2 pr-3 whitespace-nowrap">
                        <div className="tabular-nums font-bold text-[#111827] dark:text-[#F3F4F6]">
                          #{row.orderId}
                        </div>
                        <div className="km-label text-[11px] text-[#505056] dark:text-[#8B93A1]">
                          {shortBuyerName(row.buyerName)}
                        </div>
                      </td>

                      <td className="py-2 pr-3 whitespace-nowrap">
                        <div className="tabular-nums text-[13px] font-bold text-[#111827] dark:text-[#F3F4F6]">
                          {row.rawCode}
                          <span className="ml-1.5 text-[11px] font-medium text-[#505056] dark:text-[#8B93A1]">
                            · {row.modeLabel}
                          </span>
                        </div>
                        <div className="tabular-nums text-[11px] text-[#505056] dark:text-[#8B93A1]">
                          {formatKHR(row.unitRateKHR)}
                        </div>
                      </td>

                      <td className="py-2 pr-3">
                        {row.status === 'MATCH' ? (
                          <span className="inline-flex items-center rounded-md border border-emerald-200 dark:border-emerald-800/60 bg-emerald-50 dark:bg-emerald-950/40 px-2 py-0.5 tabular-nums text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
                            {row.matchedNumbers.join(' · ')}
                          </span>
                        ) : row.status === 'NEAR' ? (
                          <span className="km-label inline-flex items-center rounded-md border border-amber-200 dark:border-amber-800/60 bg-amber-50 dark:bg-amber-950/40 px-2 py-0.5 tabular-nums text-[11px] font-medium text-amber-700 dark:text-amber-300">
                            {bi('Near', 'ជិតត្រូវ', lang)}: {row.nearHits.join(' · ')}
                          </span>
                        ) : row.status === 'PENDING' ? (
                          <span className="km-label text-[11px] text-[#505056] dark:text-[#8B93A1]">
                            {bi('Awaiting', 'រង់ចាំ', lang)}
                          </span>
                        ) : (
                          <span className="km-label text-[11px] text-[#505056] dark:text-[#8B93A1]">
                            {bi('No hit', 'មិនត្រូវ', lang)}
                          </span>
                        )}
                      </td>

                      <td className="py-2 text-right whitespace-nowrap tabular-nums text-[13px] font-bold text-[#0D9488] dark:text-emerald-400">
                        {row.payoutKHR > 0 ? formatKHR(row.payoutKHR) : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {filteredCompareRows.length > DEFAULT_VISIBLE_ROWS && (
              <div className="mt-2.5 flex justify-center border-t border-[#edf0f5] dark:border-[#262B36] pt-2.5">
                <button
                  type="button"
                  onClick={() => setShowAllCompare((v) => !v)}
                  className="km-label inline-flex items-center gap-1 rounded-lg px-3 py-1 text-xs font-semibold text-[#2563EB] hover:bg-blue-50 dark:hover:bg-blue-950/40"
                >
                  {showAllCompare ? (
                    <>
                      <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{bi('Show less', 'បង្ហាញតិច', lang)}</span>
                    </>
                  ) : (
                    <>
                      <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>
                        {bi(
                          `Show more (${filteredCompareRows.length})`,
                          `បង្ហាញបន្ថែម (${filteredCompareRows.length})`,
                          lang
                        )}
                      </span>
                    </>
                  )}
                </button>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
};
