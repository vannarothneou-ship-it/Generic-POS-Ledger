import { LedgerPayment, Ticket } from '../types/lottery';
import { addKHR, subtractKHR } from './money';

export interface DailyFinancialSummary {
  date: string;
  grossSalesKHR: number;
  discountsKHR: number;
  netSalesKHR: number;
  cashSalesKHR: number;
  creditSalesKHR: number;
  customerCollectionsKHR: number;
  payoutsPaidKHR: number;
  cashInflowsKHR: number;
  cashOutflowsKHR: number;
  netCashMovementKHR: number;
}

export interface FinancialReport {
  fromDate: string;
  toDate: string;
  openingCashKHR: number | null;
  closingCashEstimateKHR: number | null;
  totals: Omit<DailyFinancialSummary, 'date'>;
  days: DailyFinancialSummary[];
}

/**
 * Produces a cash movement report from existing ticket and payment records.
 * Sales are recognized from active tickets; customer collections and payouts
 * are recognized from dated ledger events. Reversed collections are excluded.
 * Rollover entries are non-cash and are intentionally omitted.
 */
export function buildFinancialReport(
  tickets: Ticket[],
  payments: LedgerPayment[],
  fromDate: string,
  toDate: string,
  openingCashKHR?: number
): FinancialReport {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fromDate) || !/^\d{4}-\d{2}-\d{2}$/.test(toDate) || fromDate > toDate) {
    throw new Error('Choose a valid date range with the start date on or before the end date.');
  }
  if (openingCashKHR !== undefined && (!Number.isSafeInteger(openingCashKHR) || openingCashKHR < 0)) {
    throw new Error('Opening cash must be a non-negative whole-riel amount.');
  }

  const dayMap = new Map<string, DailyFinancialSummary>();
  const cursor = new Date(`${fromDate}T00:00:00.000Z`);
  const end = new Date(`${toDate}T00:00:00.000Z`);
  while (cursor <= end) {
    const date = cursor.toISOString().slice(0, 10);
    dayMap.set(date, {
      date,
      grossSalesKHR: 0,
      discountsKHR: 0,
      netSalesKHR: 0,
      cashSalesKHR: 0,
      creditSalesKHR: 0,
      customerCollectionsKHR: 0,
      payoutsPaidKHR: 0,
      cashInflowsKHR: 0,
      cashOutflowsKHR: 0,
      netCashMovementKHR: 0,
    });
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }

  for (const ticket of tickets) {
    if (ticket.status !== 'ACTIVE' || ticket.date < fromDate || ticket.date > toDate) continue;
    const day = dayMap.get(ticket.date);
    if (!day) continue;
    day.grossSalesKHR = addKHR(day.grossSalesKHR, ticket.grossTotalKHR);
    day.discountsKHR = addKHR(day.discountsKHR, ticket.discountAmountKHR);
    day.netSalesKHR = addKHR(day.netSalesKHR, ticket.netTotalKHR);
    if (ticket.paymentMode === 'CASH') day.cashSalesKHR = addKHR(day.cashSalesKHR, ticket.netTotalKHR);
    else day.creditSalesKHR = addKHR(day.creditSalesKHR, ticket.netTotalKHR);
  }

  const reversedPaymentIds = new Set(
    payments
      .filter((payment) => payment.direction === 'REVERSAL')
      .map((payment) => payment.reversalOfPaymentId)
      .filter((id): id is string => Boolean(id))
  );

  for (const payment of payments) {
    if (payment.date < fromDate || payment.date > toDate || reversedPaymentIds.has(payment.id)) continue;
    const day = dayMap.get(payment.date);
    if (!day) continue;
    if (payment.direction === 'COLLECT_CREDIT') {
      day.customerCollectionsKHR = addKHR(day.customerCollectionsKHR, payment.amountKHR);
    } else if (payment.direction === 'PAY_WINNINGS') {
      day.payoutsPaidKHR = addKHR(day.payoutsPaidKHR, Math.abs(payment.amountKHR));
    }
  }

  const days = [...dayMap.values()].map((day) => {
    const cashInflowsKHR = addKHR(day.cashSalesKHR, day.customerCollectionsKHR);
    const cashOutflowsKHR = day.payoutsPaidKHR;
    return {
      ...day,
      cashInflowsKHR,
      cashOutflowsKHR,
      netCashMovementKHR: subtractKHR(cashInflowsKHR, cashOutflowsKHR),
    };
  });

  const keys: Array<keyof Omit<DailyFinancialSummary, 'date'>> = [
    'grossSalesKHR',
    'discountsKHR',
    'netSalesKHR',
    'cashSalesKHR',
    'creditSalesKHR',
    'customerCollectionsKHR',
    'payoutsPaidKHR',
    'cashInflowsKHR',
    'cashOutflowsKHR',
    'netCashMovementKHR',
  ];
  const totals = Object.fromEntries(
    keys.map((key) => [key, days.reduce((sum, day) => addKHR(sum, day[key]), 0)])
  ) as Omit<DailyFinancialSummary, 'date'>;

  return {
    fromDate,
    toDate,
    openingCashKHR: openingCashKHR ?? null,
    closingCashEstimateKHR:
      openingCashKHR === undefined ? null : addKHR(openingCashKHR, totals.netCashMovementKHR),
    totals,
    days,
  };
}

export function financialReportToCsv(report: FinancialReport): string {
  const columns: Array<[keyof DailyFinancialSummary, string]> = [
    ['date', 'Date'],
    ['grossSalesKHR', 'Gross sales (KHR)'],
    ['discountsKHR', 'Discounts (KHR)'],
    ['netSalesKHR', 'Net sales (KHR)'],
    ['cashSalesKHR', 'Cash sales (KHR)'],
    ['creditSalesKHR', 'Credit sales (KHR)'],
    ['customerCollectionsKHR', 'Customer collections (KHR)'],
    ['payoutsPaidKHR', 'Payouts paid (KHR)'],
    ['cashInflowsKHR', 'Cash inflows (KHR)'],
    ['cashOutflowsKHR', 'Cash outflows (KHR)'],
    ['netCashMovementKHR', 'Net cash movement (KHR)'],
  ];
  const escape = (value: string | number) => {
    const text = String(value);
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const rows = [
    columns.map(([, label]) => escape(label)).join(','),
    ...report.days.map((day) => columns.map(([key]) => escape(day[key])).join(',')),
    columns.map(([, label]) => escape(label)).join(','),
    columns.map(([key]) => escape(key === 'date' ? 'TOTAL' : report.totals[key])).join(','),
    escape('Opening cash (KHR)') + ',' + escape(report.openingCashKHR ?? 'Not entered'),
    escape('Estimated closing cash (KHR)') + ',' + escape(report.closingCashEstimateKHR ?? 'Not calculated'),
  ];
  return rows.join('\n');
}
