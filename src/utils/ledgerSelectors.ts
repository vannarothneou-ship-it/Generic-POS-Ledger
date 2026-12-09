/**
 * Single import surface for derived ledger/POS read models.
 * Pure functions only: no React, no storage. Cashflow, settlement and the
 * daily closing report all derive from the same session metrics so their
 * totals can never disagree.
 */
import type {
  BatchOrder,
  BuyerProfile,
  LedgerPayment,
  OrderSettlement,
  SessionSummaryMetrics,
  WindowReferenceRecord,
} from '../types/pos';
import { allocateCreditPayment } from './paymentAllocation';
import {
  computeCustomerLedgerSummaries,
  computeSessionMetrics,
  getWindowKey,
  type LoRuleInput,
} from './settlementEngine';

export { computeBatchBreakdownTotals } from './parser';
export { filterBuyers, getBuyerSessionStats } from './posSelectors';
export type { BuyerSessionStats } from './posSelectors';
export { getCashflowBreakdown } from './cashflowSelectors';

export type CashflowScope = 'PM_1630' | 'EV_1830' | 'COMBINED';

export interface CashflowSummary {
  pmMetrics: SessionSummaryMetrics;
  evMetrics: SessionSummaryMetrics;
  activeMetrics: SessionSummaryMetrics;
}

export function selectCashflowSummary(
  orders: BatchOrder[],
  windowResults: Record<string, WindowReferenceRecord>,
  selectedDate: string,
  scope: CashflowScope,
  loRuleInput?: LoRuleInput
): CashflowSummary {
  const pmMetrics = computeSessionMetrics(
    selectedDate,
    'PM_1630',
    orders,
    windowResults[getWindowKey(selectedDate, 'PM_1630')],
    loRuleInput
  );
  const evMetrics = computeSessionMetrics(
    selectedDate,
    'EV_1830',
    orders,
    windowResults[getWindowKey(selectedDate, 'EV_1830')],
    loRuleInput
  );

  let activeMetrics: SessionSummaryMetrics;
  if (scope === 'PM_1630') {
    activeMetrics = pmMetrics;
  } else if (scope === 'EV_1830') {
    activeMetrics = evMetrics;
  } else {
    activeMetrics = {
      date: selectedDate,
      session: 'PM_1630',
      activeOrderCount: pmMetrics.activeOrderCount + evMetrics.activeOrderCount,
      voidedOrderCount: pmMetrics.voidedOrderCount + evMetrics.voidedOrderCount,
      grossSalesKHR: pmMetrics.grossSalesKHR + evMetrics.grossSalesKHR,
      discountTotalKHR: pmMetrics.discountTotalKHR + evMetrics.discountTotalKHR,
      netCollectedKHR: pmMetrics.netCollectedKHR + evMetrics.netCollectedKHR,
      cashCollectedKHR: pmMetrics.cashCollectedKHR + evMetrics.cashCollectedKHR,
      creditIssuedKHR: pmMetrics.creditIssuedKHR + evMetrics.creditIssuedKHR,
      totalSettlementKHR: pmMetrics.totalSettlementKHR + evMetrics.totalSettlementKHR,
      netProfitKHR: pmMetrics.netProfitKHR + evMetrics.netProfitKHR,
      isSettled: pmMetrics.isSettled && evMetrics.isSettled,
    };
  }
  return { pmMetrics, evMetrics, activeMetrics };
}

export interface CreditAllocationPreviewRow {
  orderId: string;
  outstanding: number;
  allocated: number;
}

export function getReversedPaymentIds(payments: readonly LedgerPayment[]): Set<string> {
  return new Set(
    payments
      .filter((payment) => payment.direction === 'REVERSAL' && payment.reversalOfPaymentId)
      .map((payment) => payment.reversalOfPaymentId as string)
  );
}

/** FIFO preview of where a customer credit collection would be applied. */
export function selectCreditAllocationPreview(
  orders: BatchOrder[],
  payments: LedgerPayment[],
  buyerId: string,
  amountKHR: number
): CreditAllocationPreviewRow[] {
  const reversedIds = getReversedPaymentIds(payments);
  const priorUnallocated = payments
    .filter(
      (p) =>
        p.buyerId === buyerId &&
        p.direction === 'COLLECT_CREDIT' &&
        !reversedIds.has(p.id) &&
        (!p.allocations || p.allocations.length === 0)
    )
    .reduce((sum, p) => sum + p.amountKHR, 0);
  const result = allocateCreditPayment(orders, buyerId, amountKHR, priorUnallocated);
  return result.allocations.map((allocation) => {
    const order = orders.find((o) => o.id === allocation.orderId);
    return {
      orderId: allocation.orderId,
      outstanding: order ? order.netTotalKHR - order.paidAmountKHR : allocation.amountKHR,
      allocated: allocation.amountKHR,
    };
  });
}

export interface SettlementSessionTotals {
  totalNetCollectedKHR: number;
  totalSettlementKHR: number;
  netMarginKHR: number;
}

export function selectSettlementSessionTotals(
  sessionOrders: BatchOrder[],
  summary: { settlements: OrderSettlement[]; totalSettlementKHR: number }
): SettlementSessionTotals {
  const totalNetCollectedKHR = sessionOrders
    .filter((o) => o.status === 'ACTIVE')
    .reduce((sum, o) => sum + o.netTotalKHR, 0);
  return {
    totalNetCollectedKHR,
    totalSettlementKHR: summary.totalSettlementKHR,
    netMarginKHR: totalNetCollectedKHR - summary.totalSettlementKHR,
  };
}

export interface DailyClosingReportInput {
  selectedDate: string;
  scope: CashflowScope;
  orders: BatchOrder[];
  windowResults: Record<string, WindowReferenceRecord>;
  buyers: BuyerProfile[];
  payments: LedgerPayment[];
  loRuleInput?: LoRuleInput;
}

export function selectDailyClosingReport(input: DailyClosingReportInput) {
  const { pmMetrics, evMetrics, activeMetrics } = selectCashflowSummary(
    input.orders,
    input.windowResults,
    input.selectedDate,
    input.scope,
    input.loRuleInput
  );

  const reversedIds = getReversedPaymentIds(input.payments);
  const onDate = input.payments.filter(
    (p) => p.date === input.selectedDate && !reversedIds.has(p.id)
  );
  const creditCollectedOnDateKHR = onDate
    .filter((p) => p.direction === 'COLLECT_CREDIT')
    .reduce((sum, p) => sum + p.amountKHR, 0);
  const settlementPaidOnDateKHR = onDate
    .filter((p) => p.direction === 'PAY_SETTLEMENT')
    .reduce((sum, p) => sum + Math.abs(p.amountKHR), 0);

  const customerBalances = computeCustomerLedgerSummaries(
    input.buyers,
    input.orders,
    input.windowResults,
    input.payments,
    input.loRuleInput
  );

  return {
    selectedDate: input.selectedDate,
    scope: input.scope,
    pmMetrics,
    evMetrics,
    activeMetrics,
    creditCollectedOnDateKHR,
    settlementPaidOnDateKHR,
    customerBalances,
  };
}
