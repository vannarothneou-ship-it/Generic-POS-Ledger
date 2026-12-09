import React from 'react';
import { ArrowRightCircle, CheckCircle2, CheckSquare, Search, Users } from 'lucide-react';
import { LanguageMode, OrderSettlement, SessionId } from '../../types/pos';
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
  onMarkSettlementCleared: (orderId: string) => void;
  onRolloverToEvening: (settlement: OrderSettlement) => void;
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
  onMarkSettlementCleared,
  onRolloverToEvening,
}) => {
  return (
    <div className={`space-y-4 ${mobileVisible ? 'block' : 'hidden md:block'}`}>
      <section className="ledger-card rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#edf0f5] dark:border-[#262B36] pb-3">
          <div>
            <h3 className="apple-display km-label text-sm font-semibold text-[#111827] dark:text-[#F3F4F6]">
              {bi('Entered Numbers Comparison vs. Results', 'ផ្ទៀងផ្ទាត់លេខដែលបានកត់ត្រា ជាមួយលទ្ធផល', lang)}
            </h3>
            <p className="km-label text-[11px] text-[#505056] dark:text-[#8B93A1]">
              {bi(
                'Compare every active ticket line against current session results before confirming settlement.',
                'ពិនិត្យលេខសំបុត្រទាំងអស់ធៀបនឹងលទ្ធផលបច្ចុប្បន្ន មុនពេលបញ្ជាក់ការទូទាត់។',
                lang
              )}
            </p>
          </div>
          <div className="relative min-w-[180px]">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#505056] dark:text-[#8B93A1]" />
            <input
              type="text"
              value={compareSearch}
              onChange={(e) => onChangeCompareSearch(e.target.value)}
              aria-label={bi('Filter comparison by ticket, buyer, or number', 'ស្វែងរកតាមសំបុត្រ អតិថិជន ឬលេខ', lang)}
              placeholder={bi('Filter ticket, buyer, number...', 'ស្វែងរកសំបុត្រ អតិថិជន ឬលេខ...', lang)}
              className="h-8 w-full rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] pl-8 pr-2.5 text-xs text-[#111827] dark:text-[#F3F4F6] focus:border-[#0071e3] dark:focus:border-[#C9A86A] focus:outline-none"
            />
          </div>
        </div>

        {comparisonRows.length === 0 ? (
          <div className="km-label py-6 text-center text-xs text-[#505056] dark:text-[#8B93A1]">
            {bi('No active ticket lines to compare.', 'មិនមានលេខសំបុត្រសកម្មសម្រាប់ផ្ទៀងផ្ទាត់ទេ។', lang)}
          </div>
        ) : (
          <div
            className="mt-3 max-h-72 overflow-auto focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0066cc] dark:focus-visible:outline-[#C9A86A]"
            role="region"
            aria-label={bi('Entered numbers comparison table', 'តារាងផ្ទៀងផ្ទាត់លេខ', lang)}
            tabIndex={0}
          >
            <table className="w-full min-w-[660px] text-left text-xs">
              <thead>
                <tr className="border-b border-[#dce1e8] dark:border-[#262B36] text-[11px] font-semibold uppercase tracking-wider text-[#505056] dark:text-[#8B93A1]">
                  <th className="py-2 pr-2">{bi('Ticket', 'សំបុត្រ', lang)}</th>
                  <th className="py-2 pr-2">{bi('Buyer', 'អតិថិជន', lang)}</th>
                  <th className="py-2 pr-2">{bi('Entered Code', 'លេខកត់ត្រា', lang)}</th>
                  <th className="py-2 pr-2">{bi('Target Posts', 'ប៉ុស្តិ៍', lang)}</th>
                  <th className="py-2 pr-2 text-right">{bi('Unit Bet', 'ទឹកប្រាក់', lang)}</th>
                  <th className="py-2 pr-2">{bi('Comparison', 'លទ្ធផលផ្ទៀងផ្ទាត់', lang)}</th>
                  <th className="py-2 text-right">{bi('Payout', 'ប្រាក់ត្រូវ', lang)}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#edf0f5] dark:divide-[#262B36]">
                {comparisonRows.slice(0, 60).map((row) => (
                  <tr
                    key={row.id}
                    className={
                      row.status === 'MATCH'
                        ? 'bg-[#1F8F7A]/8'
                        : 'hover:bg-[#f4f6f9] dark:hover:bg-[#1E232D]/50'
                    }
                  >
                    <td className="py-1.5 pr-2 font-mono-digits font-semibold text-[#111827] dark:text-[#F3F4F6]">
                      #{row.orderId}
                    </td>
                    <td className="py-1.5 pr-2 text-[#374151] dark:text-[#D1D5DB]">{row.buyerName}</td>
                    <td className="py-1.5 pr-2 font-mono-digits text-sm font-medium text-[#111827] dark:text-[#F3F4F6]">
                      {row.rawCode}
                      {row.numbers.length > 1 && (
                        <span className="ml-1 text-[11px] text-[#505056] dark:text-[#8B93A1]">
                          ({row.numbers.length})
                        </span>
                      )}
                    </td>
                    <td className="py-1.5 pr-2 km-label font-medium text-[#374151] dark:text-[#D1D5DB]">
                      {row.modeLabel}
                    </td>
                    <td className="py-1.5 pr-2 text-right font-mono-digits text-[#374151] dark:text-[#D1D5DB]">
                      {formatKHR(row.unitRateKHR)}
                    </td>
                    <td className="py-1.5 pr-2">
                      {row.status === 'MATCH' ? (
                        <span className="inline-flex items-center gap-1 rounded-[4px] border border-[#1F8F7A]/40 bg-[#1F8F7A]/12 px-1.5 py-0.5 font-mono-digits text-[11px] font-semibold text-[var(--status-success-fg)]">
                          {row.matchedNumbers.join(' · ')}
                        </span>
                      ) : row.status === 'NEAR' ? (
                        <span className="km-label inline-flex items-center gap-1 rounded-[4px] border border-[#D97706]/40 bg-[#D97706]/12 px-1.5 py-0.5 font-mono-digits text-[11px] font-medium text-[var(--status-warning-fg)]">
                          {bi('Near', 'ជិតត្រូវ', lang)}: {row.nearHits.join(' · ')}
                        </span>
                      ) : row.status === 'PENDING' ? (
                        <span className="km-label text-[11px] text-[#505056] dark:text-[#8B93A1]">
                          {bi('Awaiting results', 'រង់ចាំលទ្ធផល', lang)}
                        </span>
                      ) : (
                        <span className="km-label text-[11px] text-[#505056] dark:text-[#8B93A1]">
                          {bi('No hit', 'មិនត្រូវ', lang)}
                        </span>
                      )}
                    </td>
                    <td className="py-1.5 text-right font-mono-digits font-semibold text-[var(--status-success-fg)]">
                      {row.payoutKHR > 0 ? formatKHR(row.payoutKHR) : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="ledger-card rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#edf0f5] dark:border-[#262B36] pb-3">
          <div className="flex items-center gap-2">
            <Users className="h-4 w-4 text-[#0066cc] dark:text-[#C9A86A]" />
            <h3 className="apple-display km-label text-sm font-semibold text-[#111827] dark:text-[#F3F4F6]">
              {bi('Buyer & Agent Pre-Settlement Summary', 'សង្ខេបទូទាត់តាមអតិថិជន និងភ្នាក់ងារ', lang)}
            </h3>
          </div>
          <span className="km-label text-[11px] font-medium text-[#505056] dark:text-[#8B93A1]">
            {isConfirmed
              ? bi('Committed Official Ledger', 'បានរក្សាទុកក្នុងបញ្ជីផ្លូវការ', lang)
              : bi('Live Preview Before Commit', 'ការគណនាប៉ាន់ស្មានមុនបញ្ជាក់', lang)}
          </span>
        </div>

        {customerPreviews.length === 0 ? (
          <div className="km-label py-6 text-center text-xs text-[#505056] dark:text-[#8B93A1]">
            {bi('No active tickets in this session yet.', 'មិនទាន់មានសំបុត្រសកម្មក្នុងវគ្គនេះទេ។', lang)}
          </div>
        ) : (
          <div
            className="mt-3 overflow-x-auto overscroll-x-contain focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0066cc] dark:focus-visible:outline-[#C9A86A]"
            role="region"
            aria-label={bi('Buyer and agent settlement preview table', 'តារាងសង្ខេបទូទាត់អតិថិជន', lang)}
            tabIndex={0}
          >
            <table className="w-full min-w-[740px] text-left text-[13px]">
              <caption className="km-label pb-2 text-left text-[10px] font-medium normal-case tracking-normal text-[#505056] dark:text-[#8B93A1] md:hidden">
                {bi('Swipe horizontally to view all columns', 'អូសទៅឆ្វេង/ស្តាំ ដើម្បីមើលជួរឈរទាំងអស់', lang)}
              </caption>
              <thead>
                <tr className="border-b border-[#dce1e8] dark:border-[#262B36] text-[11px] font-semibold uppercase tracking-wider text-[#505056] dark:text-[#8B93A1]">
                  <th className="py-2 pr-3">{bi('Buyer / Agent', 'អតិថិជន / ភ្នាក់ងារ', lang)}</th>
                  <th className="py-2 pr-3 text-right">{bi('Net Billed', 'លក់សុទ្ធ', lang)}</th>
                  <th className="py-2 pr-3 text-right">{bi('Unpaid Credit', 'ជំពាក់មិនទាន់បង់', lang)}</th>
                  <th className="py-2 pr-3 text-right">{bi('Post Payout', 'រង្វាន់ប៉ុស្តិ៍', lang)}</th>
                  <th className="py-2 pr-3 text-right">{bi('Lo (ឡូ) Payout', 'រង្វាន់ឡូ', lang)}</th>
                  <th className="py-2 text-right">{bi('Net Payable / Receivable', 'សមតុល្យសុទ្ធ', lang)}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#edf0f5] dark:divide-[#262B36]">
                {customerPreviews.map((bp) => (
                  <tr key={bp.buyerId} className="hover:bg-[#f4f6f9] dark:hover:bg-[#1E232D]/70">
                    <td className="py-2.5 pr-3 font-medium text-[#111827] dark:text-[#F3F4F6]">
                      {bp.buyerName}
                      <span className="km-label ml-2 font-mono-digits text-[11px] text-[#505056] dark:text-[#8B93A1]">
                        ({bp.orderCount} {bi('tkt', 'សំបុត្រ', lang)})
                      </span>
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono-digits text-sm text-[#374151] dark:text-[#D1D5DB]">
                      {formatKHR(bp.netBilledKHR)}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono-digits text-sm text-[var(--status-warning-fg)]">
                      {bp.unpaidCreditKHR > 0 ? formatKHR(bp.unpaidCreditKHR) : '—'}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono-digits text-sm text-[#111827] dark:text-[#F3F4F6]">
                      {bp.channelRebateKHR > 0 ? formatKHR(bp.channelRebateKHR) : '—'}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono-digits text-sm text-[var(--status-success-fg)]">
                      {bp.loRebateKHR > 0 ? formatKHR(bp.loRebateKHR) : '—'}
                    </td>
                    <td className="py-2.5 text-right font-mono-digits text-sm font-semibold">
                      {bp.netSettlementToBuyerKHR > 0 ? (
                        <span className="text-[var(--status-success-fg)]">
                          {bi('Pay', 'សង', lang)} {formatKHR(bp.netSettlementToBuyerKHR)}
                        </span>
                      ) : bp.netSettlementToBuyerKHR < 0 ? (
                        <span className="text-[var(--status-warning-fg)]">
                          {bi('Collect', 'ទារ', lang)} {formatKHR(Math.abs(bp.netSettlementToBuyerKHR))}
                        </span>
                      ) : (
                        <span className="km-label text-[#505056] dark:text-[#8B93A1]">
                          {bi('Even (0 ៛)', 'ស្មើគ្នា (0 ៛)', lang)}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Detailed Matched Tickets & Settlement Table */}
      <section className="ledger-card rounded-[6px] border border-[#dce1e8] dark:border-[#262B36] bg-white dark:bg-[#161920] p-4 sm:p-5">
        <div className="flex items-center gap-2 border-b border-[#edf0f5] dark:border-[#262B36] pb-3">
          <CheckSquare className="h-4 w-4 text-[#0066cc] dark:text-[#C9A86A]" />
          <h3 className="apple-display km-label text-sm font-semibold text-[#111827] dark:text-[#F3F4F6]">
            {bi('Matched Tickets & Payouts', 'សំបុត្រត្រូវលេខ និងការទូទាត់', lang)}
          </h3>
        </div>

        {!hasAnyDigitsEntered ? (
          <div className="km-label py-8 text-center text-xs text-[#505056] dark:text-[#8B93A1]">
            {bi(
              'Enter official draw results above or click Fetch Official Results to scan all Post & Lo tickets for hits.',
              'បញ្ចូលលទ្ធផលផ្លូវការខាងលើ ឬចុច ទាញលទ្ធផលផ្លូវការ ដើម្បីស្វែងរកសំបុត្រត្រូវលេខ។',
              lang
            )}
          </div>
        ) : matchedOrders.length === 0 ? (
          <div className="km-label py-8 text-center text-xs font-semibold text-[var(--status-success-fg)]">
            {bi(
              `No winning numbers found across ${activeOrderCount} active tickets.`,
              `មិនមានលេខត្រូវក្នុងសំបុត្រសកម្មទាំង ${activeOrderCount} ទេ។`,
              lang
            )}
          </div>
        ) : (
          <div
            className="mt-3 overflow-x-auto overscroll-x-contain focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0066cc] dark:focus-visible:outline-[#C9A86A]"
            role="region"
            aria-label={bi('Matched tickets and payouts table', 'តារាងសំបុត្រត្រូវរង្វាន់', lang)}
            tabIndex={0}
          >
            <table className="w-full min-w-[780px] text-left text-[13px]">
              <caption className="km-label pb-2 text-left text-[10px] font-medium normal-case tracking-normal text-[#505056] dark:text-[#8B93A1] md:hidden">
                {bi('Swipe horizontally to view all columns', 'អូសទៅឆ្វេង/ស្តាំ ដើម្បីមើលជួរឈរទាំងអស់', lang)}
              </caption>
              <thead>
                <tr className="border-b border-[#dce1e8] dark:border-[#262B36] text-[11px] font-semibold uppercase tracking-wider text-[#505056] dark:text-[#8B93A1]">
                  <th className="py-2 pr-3">{bi('Ticket #', 'លេខសំបុត្រ', lang)}</th>
                  <th className="py-2 pr-3">{bi('Buyer', 'អតិថិជន', lang)}</th>
                  <th className="py-2 pr-3">{bi('Winning Hits', 'លេខត្រូវរង្វាន់', lang)}</th>
                  <th className="py-2 pr-3 text-right">{bi('Total Payout', 'រង្វាន់សរុប', lang)}</th>
                  <th className="py-2 pr-3 text-right">{bi('Unpaid Ticket', 'សំបុត្រជំពាក់', lang)}</th>
                  <th className="py-2 pr-3 text-right">{bi('Net Payout Due', 'ត្រូវសងសុទ្ធ', lang)}</th>
                  <th className="py-2 text-right">{bi('Actions', 'សកម្មភាព', lang)}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#edf0f5] dark:divide-[#262B36]">
                {matchedOrders.map((os) => (
                  <tr key={os.order.id} className="hover:bg-[#f4f6f9] dark:hover:bg-[#1E232D]/70">
                    <td className="py-2.5 pr-3 align-top font-mono-digits font-semibold text-[#111827] dark:text-[#F3F4F6]">
                      #{os.order.id}
                      <div className="km-label text-[11px] font-normal text-[#505056] dark:text-[#8B93A1]">
                        {bi(
                          `${os.matchCount} hit${os.matchCount > 1 ? 's' : ''}`,
                          `ត្រូវ ${os.matchCount} លេខ`,
                          lang
                        )}
                      </div>
                    </td>
                    <td className="py-2.5 pr-3 align-top font-medium text-[#111827] dark:text-[#F3F4F6]">
                      {os.order.buyerName}
                    </td>
                    <td className="py-2.5 pr-3 align-top">
                      <div className="flex flex-wrap gap-1.5">
                        {os.matches.map((m) => (
                          <span
                            key={`${m.lineId}:${m.allocationMode}:${m.post}:${m.regionId ?? ''}:${m.matchedNumber}`}
                            className="km-label rounded-[5px] border border-[#1F8F7A]/40 bg-[#1F8F7A]/12 px-2 py-0.5 text-xs font-medium text-[var(--status-success-fg)]"
                          >
                            <span className="font-mono-digits text-sm font-medium tracking-wide">
                              {m.allocationMode === 'LO'
                                ? `Lo ${m.skuTier === 'TIER_3' ? '3D' : '2D'}${m.regionId ? `(${m.regionId})` : ''}:${m.matchedNumber}`
                                : `${formatPostBadge(m.post)}:${m.matchedNumber}`}
                            </span>{' '}
                            <span className="font-mono-digits text-[11px]">
                              {m.allocationMode === 'LO'
                                ? `(${m.matchMultiplierCount ?? 1}×${m.unitRateKHR.toLocaleString()}×${m.rateFactor})`
                                : (m.matchMultiplierCount ?? 1) > 1
                                ? `(${m.matchMultiplierCount}×${m.unitRateKHR.toLocaleString()}×${m.rateFactor})`
                                : `(${m.unitRateKHR.toLocaleString()}×${m.rateFactor})`}
                            </span>
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="py-2.5 pr-3 text-right align-top font-mono-digits font-medium text-[#111827] dark:text-[#F3F4F6]">
                      {formatKHR(os.totalRebateKHR)}
                    </td>
                    <td className="py-2.5 pr-3 text-right align-top font-mono-digits text-[var(--status-warning-fg)]">
                      {os.unpaidCostKHR > 0 ? `-${formatKHR(os.unpaidCostKHR)}` : '—'}
                    </td>
                    <td className="py-2.5 pr-3 text-right align-top font-mono-digits">
                      <div className="font-semibold text-[var(--status-success-fg)]">
                        {formatKHR(os.netSettlementDueKHR)}
                      </div>
                      <div className="text-[11px] text-[#505056] dark:text-[#8B93A1]">
                        {formatUSD(os.netSettlementDueKHR, rate)}
                      </div>
                    </td>
                    <td className="py-2.5 text-right align-top">
                      <div className="inline-flex flex-wrap justify-end gap-1.5">
                        {os.order.settlementCleared ? (
                          <span className="inline-flex h-8 items-center gap-1 rounded-[5px] border border-[#1F8F7A]/40 bg-[#1F8F7A]/12 px-2.5 text-xs font-semibold text-[var(--status-success-fg)]">
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            {bi('Settled', 'បានទូទាត់', lang)}
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => onMarkSettlementCleared(os.order.id)}
                            className="apple-btn-press km-label h-8 min-h-[44px] rounded-[5px] border border-[#dce1e8] dark:border-[#262B36] bg-[#fafbfc] dark:bg-[#1E232D] px-2.5 text-xs font-semibold text-[#111827] dark:text-[#D1D5DB] hover:border-[#0066cc] dark:hover:border-[#C9A86A]"
                          >
                            {bi('Mark Settled', 'ទូទាត់រួច', lang)}
                          </button>
                        )}

                        {selectedSession === 'PM_1630' && os.netSettlementDueKHR > 0 && (
                          <button
                            type="button"
                            onClick={() => onRolloverToEvening(os)}
                            className="apple-btn-primary km-label h-8 min-h-[44px] inline-flex items-center gap-1 px-2.5 text-xs font-semibold"
                          >
                            <span>{bi('Roll Over to 6:30 PM', 'បង្វិលទៅវគ្គ ៦:៣០', lang)}</span>
                            <ArrowRightCircle className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
