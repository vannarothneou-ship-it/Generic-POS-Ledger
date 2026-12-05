import test from 'node:test';
import assert from 'node:assert/strict';

import { LedgerPayment, Ticket } from '../src/types/lottery.ts';
import { buildFinancialReport, financialReportToCsv } from '../src/utils/financialReporting.ts';

const makeTicket = (overrides: Partial<Ticket> = {}): Ticket => ({
  id: 'ticket-1',
  date: '2026-12-05',
  session: 'PM_1630',
  buyerId: 'buyer-1',
  buyerName: 'Customer',
  discountPercent: 0,
  multiplier2D: 80,
  multiplier3D: 700,
  paymentMode: 'CASH',
  lines: [],
  totalExpandedEntries: 1,
  grossTotalKHR: 1100,
  discountAmountKHR: 100,
  netTotalKHR: 1000,
  paidAmountKHR: 1000,
  status: 'ACTIVE',
  version: 1,
  revisions: [],
  createdAt: '2026-12-05T08:00:00.000Z',
  updatedAt: '2026-12-05T08:00:00.000Z',
  ...overrides,
});

const payment = (
  id: string,
  direction: LedgerPayment['direction'],
  amountKHR: number,
  date = '2026-12-05',
  extra: Partial<LedgerPayment> = {}
): LedgerPayment => ({
  id,
  date,
  buyerId: 'buyer-1',
  buyerName: 'Customer',
  amountKHR,
  direction,
  note: id,
  createdAt: `${date}T10:00:00.000Z`,
  ...extra,
});

test('financial report: separates sales, credit, cash collections, and payouts', () => {
  const tickets = [
    makeTicket(),
    makeTicket({
      id: 'ticket-2',
      paymentMode: 'CREDIT',
      grossTotalKHR: 2200,
      discountAmountKHR: 200,
      netTotalKHR: 2000,
      paidAmountKHR: 500,
    }),
    makeTicket({ id: 'void-ticket', status: 'VOIDED', grossTotalKHR: 9000, netTotalKHR: 9000 }),
  ];
  const payments = [
    payment('collection-1', 'COLLECT_CREDIT', 500),
    payment('payout-1', 'PAY_WINNINGS', -200),
    payment('reversal-1', 'REVERSAL', 0, '2026-12-05', {
      reversalOfPaymentId: 'collection-reversed',
      reversalReason: 'Duplicate entry',
    }),
    payment('collection-reversed', 'COLLECT_CREDIT', 700),
    payment('rollover-1', 'ROLLOVER_APPLIED', 400),
  ];

  const report = buildFinancialReport(tickets, payments, '2026-12-05', '2026-12-05', 5000);
  assert.equal(report.totals.grossSalesKHR, 3300);
  assert.equal(report.totals.discountsKHR, 300);
  assert.equal(report.totals.netSalesKHR, 3000);
  assert.equal(report.totals.cashSalesKHR, 1000);
  assert.equal(report.totals.creditSalesKHR, 2000);
  assert.equal(report.totals.customerCollectionsKHR, 500);
  assert.equal(report.totals.payoutsPaidKHR, 200);
  assert.equal(report.totals.cashInflowsKHR, 1500);
  assert.equal(report.totals.cashOutflowsKHR, 200);
  assert.equal(report.totals.netCashMovementKHR, 1300);
  assert.equal(report.closingCashEstimateKHR, 6300);
});

test('financial report: includes empty dates and filters transactions outside the range', () => {
  const report = buildFinancialReport(
    [makeTicket({ date: '2026-12-04' }), makeTicket({ id: 'later', date: '2026-12-07' })],
    [payment('old-collection', 'COLLECT_CREDIT', 400, '2026-12-04')],
    '2026-12-05',
    '2026-12-06'
  );
  assert.equal(report.days.length, 2);
  assert.equal(report.days[0].date, '2026-12-05');
  assert.equal(report.days[1].date, '2026-12-06');
  assert.equal(report.totals.netSalesKHR, 0);
  assert.equal(report.totals.customerCollectionsKHR, 0);
  assert.equal(report.closingCashEstimateKHR, null);
});

test('financial report: validates date range and optional opening cash', () => {
  assert.throws(() => buildFinancialReport([], [], '2026-12-06', '2026-12-05'));
  assert.throws(() => buildFinancialReport([], [], '2026-12-05', '2026-12-05', -1));
  assert.throws(() => buildFinancialReport([], [], '2026-12-05', '2026-12-05', 1.5));
});

test('financial report: exports daily detail, totals, and opening/closing cash to CSV', () => {
  const report = buildFinancialReport([makeTicket()], [], '2026-12-05', '2026-12-05', 2500);
  const csv = financialReportToCsv(report);
  assert.match(csv, /Gross sales \(KHR\)/);
  assert.match(csv, /2026-12-05/);
  assert.match(csv, /Opening cash \(KHR\),2500/);
  assert.match(csv, /Estimated closing cash \(KHR\),3500/);
});
