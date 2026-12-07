import React from 'react';
import { CheckCircle2, Edit3, FileText, History, Search, XCircle } from 'lucide-react';
import type { AppSettings, BatchOrder, SessionId } from '../../types/pos';
import {
  bi,
  formatKHR,
  formatPostBadge,
  formatTimeShort,
  formatUSD,
} from '../../utils/formatters';

export type OrderFilterTab = 'ALL' | 'ACTIVE' | 'CREDIT' | 'VOIDED';

interface PosOrdersLedgerProps {
  settings: AppSettings;
  selectedDate: string;
  selectedSession: SessionId;
  isLocked: boolean;
  sessionOrders: BatchOrder[];
  filteredOrders: BatchOrder[];
  orderFilter: OrderFilterTab;
  onChangeOrderFilter: (tab: OrderFilterTab) => void;
  orderSearch: string;
  onChangeOrderSearch: (value: string) => void;
  loSlot2D: number;
  loSlot3D: number;
  onViewInvoice: (order: BatchOrder) => void;
  onViewHistory: (order: BatchOrder) => void;
  onStartEditOrder: (order: BatchOrder) => void;
  voidPromptId: string | null;
  voidReasonInput: string;
  onOpenVoidPrompt: (orderId: string) => void;
  onCancelVoidPrompt: () => void;
  onChangeVoidReason: (value: string) => void;
  onConfirmVoidOrder: (orderId: string, reason: string) => void;
}

const FILTER_TABS: OrderFilterTab[] = ['ALL', 'ACTIVE', 'CREDIT', 'VOIDED'];

export function PosOrdersLedger({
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
}: PosOrdersLedgerProps) {
  const lang = settings.languageMode;
  const rate = settings.exchangeRateKHRPerUSD;

  const tabLabel = (tab: OrderFilterTab): string => {
    switch (tab) {
      case 'ALL':
        return bi('All', 'ទាំងអស់', lang);
      case 'ACTIVE':
        return bi('Active', 'សកម្ម', lang);
      case 'CREDIT':
        return bi('Credit', 'ជំពាក់', lang);
      default:
        return bi('Voided', 'បានលុប', lang);
    }
  };

  return (
    <section className="ledger-card rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] pb-3">
        <div>
          <h3 className="apple-display km-label text-[15px] font-semibold text-[var(--text-primary)]">
            {bi('Session Tickets & Audit Trail', 'បញ្ជីសំបុត្រ និងប្រវត្តិកែប្រែ', lang)}
          </h3>
          <p className="text-[11px] text-[var(--text-muted)] tabular-nums">
            {sessionOrders.length} {bi('records', 'កំណត់ត្រា', lang)} · {selectedDate} ·{' '}
            {selectedSession === 'PM_1630' ? '4:30 PM' : '6:30 PM'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]"
              aria-hidden="true"
            />
            <input
              type="text"
              value={orderSearch}
              onChange={(e) => onChangeOrderSearch(e.target.value)}
              aria-label={bi('Search tickets', 'ស្វែងរកសំបុត្រ', lang)}
              placeholder={bi('Search #ID, buyer, number...', 'ស្វែងរកលេខវិក្កយបត្រ ឬឈ្មោះ...', lang)}
              className="h-8 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] pl-8 pr-3 text-xs text-[var(--text-primary)] focus:border-[var(--focus-ring)] focus:outline-none"
            />
          </div>

          <div
            role="group"
            aria-label={bi('Ticket filter', 'ត្រងសំបុត្រ', lang)}
            className="flex items-center gap-0.5 rounded-[6px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-0.5"
          >
            {FILTER_TABS.map((tab) => (
              <button
                key={tab}
                type="button"
                aria-pressed={orderFilter === tab}
                onClick={() => onChangeOrderFilter(tab)}
                className={`apple-btn-press km-label h-7 rounded-[5px] px-2.5 text-[11px] font-semibold ${
                  orderFilter === tab
                    ? 'bg-[#0066cc] text-white dark:bg-[rgba(201,168,106,0.14)] dark:text-[#C9A86A] dark:border dark:border-[#C9A86A]/45'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {tabLabel(tab)}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="mt-2 overflow-x-auto">
        <table className="w-full min-w-[760px] text-left text-[13px]">
          <thead>
            <tr className="km-label border-b border-[var(--border-hairline)] text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              <th scope="col" className="py-2 pr-3">{bi('Ticket #', 'លេខសំបុត្រ', lang)}</th>
              <th scope="col" className="py-2 pr-3">{bi('Buyer', 'អតិថិជន', lang)}</th>
              <th scope="col" className="py-2 pr-3">{bi('Lines Summary', 'សង្ខេបលេខ', lang)}</th>
              <th scope="col" className="py-2 pr-3">{bi('Payment', 'ការទូទាត់', lang)}</th>
              <th scope="col" className="py-2 pr-3 text-right">{bi('Net Payable', 'សរុបត្រូវបង់', lang)}</th>
              <th scope="col" className="py-2 text-right">{bi('Actions', 'សកម្មភាព', lang)}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-hairline)]">
            {filteredOrders.length === 0 ? (
              <tr>
                <td colSpan={6} className="km-label py-6 text-center text-xs text-[var(--text-muted)]">
                  {bi(
                    'No tickets match this filter in the active session.',
                    'គ្មានសំបុត្រត្រូវនឹងការត្រងនេះទេ។',
                    lang
                  )}
                </td>
              </tr>
            ) : (
              filteredOrders.map((o) => {
                const fullyPaid = o.paidAmountKHR >= o.netTotalKHR;
                return (
                  <tr
                    key={o.id}
                    className={`min-h-[36px] ${
                      o.status === 'VOIDED'
                        ? 'bg-[#DC2626]/5 text-[var(--text-muted)]'
                        : 'hover:bg-[var(--bg-subtle)]'
                    }`}
                  >
                    <td className="whitespace-nowrap py-1.5 pr-3 align-middle">
                      <span className="font-mono-digits font-semibold text-[var(--text-primary)]">#{o.id}</span>
                      {o.version > 1 && (
                        <span className="ml-1.5 text-[11px] font-semibold text-[#D97706]">v{o.version}</span>
                      )}
                      <span className="ml-2 text-[11px] tabular-nums text-[var(--text-muted)]">
                        {formatTimeShort(o.createdAt, lang)}
                      </span>
                    </td>
                    <td className="whitespace-nowrap py-1.5 pr-3 align-middle">
                      <span className="font-medium text-[var(--text-primary)]">{o.buyerName}</span>
                      <span className="ml-2 text-[11px] tabular-nums text-[var(--text-muted)]">
                        {o.discountPercent}% · {o.totalExpandedEntries}b
                      </span>
                    </td>
                    <td className="py-1.5 pr-3 align-middle">
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-[var(--text-secondary)]">
                        {o.lines.slice(0, 3).map((l) => (
                          <span key={l.id} className="inline-flex items-baseline gap-1">
                            <span className="font-mono-digits text-[13px] font-medium text-[var(--text-primary)]">
                              {l.normalizedCode}
                            </span>
                            <span className="font-mono-digits text-[11px] text-[var(--text-muted)]">
                              (
                              {l.allocationMode === 'LO'
                                ? `Lo×${l.loSlotCount ?? (l.skuTier === 'TIER_3' ? loSlot3D : loSlot2D)}`
                                : l.posts.map(formatPostBadge).join('')}
                              ) {l.currency === 'USD' ? `${l.originalAmount}$` : l.unitRateKHR.toLocaleString()}
                            </span>
                          </span>
                        ))}
                        {o.lines.length > 3 && (
                          <span className="text-[11px] text-[var(--text-muted)]">+{o.lines.length - 3} more</span>
                        )}
                      </div>
                      {o.status === 'VOIDED' && o.voidReason && (
                        <div className="text-[11px] font-medium text-[#DC2626] dark:text-[#F87171]">
                          Void: {o.voidReason}
                        </div>
                      )}
                    </td>
                    <td className="whitespace-nowrap py-1.5 pr-3 align-middle">
                      {o.status === 'VOIDED' ? (
                        <span className="text-[11px] font-semibold text-[#DC2626] dark:text-[#F87171]">VOIDED</span>
                      ) : (
                        <div className="flex flex-col items-start gap-0.5">
                          <span
                            className={`inline-flex items-center gap-1 text-[11px] font-semibold ${
                              fullyPaid ? 'text-[#1F8F7A] dark:text-[#34D399]' : 'text-[#B45309] dark:text-[#F59E0B]'
                            }`}
                          >
                            {fullyPaid ? <CheckCircle2 className="h-3 w-3" aria-hidden="true" /> : null}
                            {fullyPaid
                              ? `PAID · ${o.paymentMode}`
                              : o.paidAmountKHR > 0
                                ? 'PARTIAL · CREDIT'
                                : 'UNPAID · CREDIT'}
                          </span>
                          {o.paymentMode === 'CREDIT' && (
                            <span className="font-mono-digits text-[10px] text-[var(--text-muted)]">
                              {formatKHR(o.paidAmountKHR)} / {formatKHR(o.netTotalKHR)}
                            </span>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="font-mono-digits whitespace-nowrap py-1.5 pr-3 text-right align-middle">
                      <span
                        className={`font-semibold ${
                          o.status === 'VOIDED'
                            ? 'text-[var(--text-muted)] line-through'
                            : 'text-[var(--text-primary)]'
                        }`}
                      >
                        {formatKHR(o.netTotalKHR)}
                      </span>
                      <span className="ml-1.5 text-[11px] text-[var(--text-muted)]">
                        {formatUSD(o.netTotalKHR, rate)}
                      </span>
                    </td>
                    <td className="whitespace-nowrap py-1.5 text-right align-middle">
                      <div className="inline-flex items-center justify-end gap-1">
                        <button
                          type="button"
                          onClick={() => onViewInvoice(o)}
                          className="apple-btn-press km-label inline-flex h-7 items-center gap-1 rounded-[5px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2 text-[11px] font-semibold text-[var(--text-primary)]"
                        >
                          <FileText className="h-3 w-3" aria-hidden="true" />
                          <span>{bi('Invoice', 'វិក្កយបត្រ', lang)}</span>
                        </button>
                        {o.revisions.length > 0 && (
                          <button
                            type="button"
                            onClick={() => onViewHistory(o)}
                            aria-label={`Revision history for ${o.id}`}
                            className="apple-btn-press inline-flex h-7 items-center gap-1 rounded-[5px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2 text-[11px] font-semibold text-[var(--text-primary)]"
                          >
                            <History className="h-3 w-3" aria-hidden="true" />
                            <span>v{o.version}</span>
                          </button>
                        )}
                        {o.status === 'ACTIVE' && !isLocked && (
                          <>
                            <button
                              type="button"
                              onClick={() => onStartEditOrder(o)}
                              className="apple-btn-press km-label inline-flex h-7 items-center gap-1 rounded-[5px] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2 text-[11px] font-semibold text-[#0066cc] dark:text-[#C9A86A]"
                            >
                              <Edit3 className="h-3 w-3" aria-hidden="true" />
                              <span>{bi('Edit', 'កែប្រែ', lang)}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => onOpenVoidPrompt(o.id)}
                              className="apple-btn-press km-label inline-flex h-7 items-center gap-1 rounded-[5px] border border-[#DC2626]/40 bg-[var(--bg-subtle)] px-2 text-[11px] font-semibold text-[#DC2626] hover:bg-[#DC2626]/10 dark:text-[#F87171]"
                            >
                              <XCircle className="h-3 w-3" aria-hidden="true" />
                              <span>{bi('Void', 'លុប', lang)}</span>
                            </button>
                          </>
                        )}
                      </div>

                      {voidPromptId === o.id && (
                        <div className="mt-2 rounded-[6px] border border-[#DC2626]/50 bg-[#DC2626]/10 p-2.5 text-left">
                          <div className="text-xs font-semibold text-[#DC2626] dark:text-[#FCA5A5]">
                            Confirm Void #{o.id}
                          </div>
                          <input
                            type="text"
                            value={voidReasonInput}
                            onChange={(e) => onChangeVoidReason(e.target.value)}
                            maxLength={240}
                            aria-label={`Reason for voiding ticket ${o.id}`}
                            placeholder="Reason for voiding..."
                            className="mt-1.5 h-8 w-full rounded-[6px] border border-[#DC2626]/40 bg-[var(--bg-surface)] px-2.5 text-xs text-[var(--text-primary)] focus:outline-none"
                          />
                          <div className="mt-2 flex justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={onCancelVoidPrompt}
                              className="apple-btn-press h-7 rounded-[5px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-xs font-semibold text-[var(--text-secondary)]"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              onClick={() => onConfirmVoidOrder(o.id, voidReasonInput.trim())}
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
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
