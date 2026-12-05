import test from 'node:test';
import assert from 'node:assert/strict';

import { BuyerProfile, LedgerPayment, Ticket } from '../src/types/lottery.ts';
import { reconcileLedger } from '../src/utils/ledgerReconciliation.ts';

const buyer: BuyerProfile = {
  id: 'buyer-1',
  name: 'Reconciliation Test',
  role: 'WALK_IN',
  discountPercent: 0,
  multiplier2D: 80,
  multiplier3D: 700,
  defaultPaymentMode: 'CREDIT',
  allowCreditOverflow: false,
  sessionBudgetLimitKHR: null,
  createdAt: '2026-12-05T00:00:00.000Z',
};

const ticket: Ticket = {
  id: 'PM-0001',
  date: '2026-12-04',
  session: 'PM_1630',
  buyerId: buyer.id,
  buyerName: buyer.name,
  discountPercent: 0,
  multiplier2D: 80,
  multiplier3D: 700,
  paymentMode: 'CREDIT',
  lines: [],
  totalExpandedEntries: 1,
  grossTotalKHR: 1000,
  discountAmountKHR: 0,
  netTotalKHR: 1000,
  paidAmountKHR: 300,
  status: 'ACTIVE',
  version: 1,
  revisions: [],
  createdAt: '2026-12-04T08:00:00.000Z',
  updatedAt: '2026-12-05T10:00:00.000Z',
};

const collection: LedgerPayment = {
  id: 'pay-1',
  date: '2026-12-05',
  buyerId: buyer.id,
  buyerName: buyer.name,
  amountKHR: 300,
  direction: 'COLLECT_CREDIT',
  allocations: [{ ticketId: ticket.id, amountKHR: 300 }],
  note: 'Partial collection',
  createdAt: '2026-12-05T10:00:00.000Z',
};

test('reconciliation: reports a clean allocated collection ledger as healthy', () => {
  const report = reconcileLedger([buyer], [ticket], [collection]);
  assert.equal(report.healthy, true);
  assert.equal(report.errorCount, 0);
  assert.equal(report.warningCount, 0);
  assert.equal(report.totals.activeCreditOutstandingKHR, 700);
  assert.equal(report.totals.allocatedCollectionsKHR, 300);
});

test('reconciliation: identifies duplicate IDs, orphan references, and allocation mismatches', () => {
  const brokenPayment: LedgerPayment = {
    ...collection,
    allocations: [{ ticketId: 'missing-ticket', amountKHR: 250 }],
  };
  const report = reconcileLedger(
    [buyer, buyer],
    [ticket, ticket],
    [brokenPayment, { ...brokenPayment, id: 'pay-1', buyerId: 'missing-buyer' }]
  );
  const codes = report.findings.map((finding) => finding.code);
  assert.ok(codes.includes('DUPLICATE_BUYER_ID'));
  assert.ok(codes.includes('DUPLICATE_TICKET_ID'));
  assert.ok(codes.includes('DUPLICATE_PAYMENT_ID'));
  assert.ok(codes.includes('ORPHAN_PAYMENT_BUYER'));
  assert.ok(codes.includes('ORPHAN_ALLOCATION'));
  assert.ok(codes.includes('ALLOCATION_TOTAL_MISMATCH'));
});

test('reconciliation: flags legacy unallocated collections without silently applying them', () => {
  const legacy: LedgerPayment = { ...collection, id: 'legacy', allocations: undefined, amountKHR: 500 };
  const report = reconcileLedger([buyer], [ticket], [legacy]);
  assert.equal(report.totals.legacyUnallocatedCollectionsKHR, 500);
  assert.ok(report.findings.some((finding) => finding.code === 'LEGACY_UNALLOCATED_COLLECTIONS'));
  assert.equal(report.totals.activeCreditOutstandingKHR, 700);
});

test('reconciliation: resolves reversal sources regardless of event ordering', () => {
  const reversal: LedgerPayment = {
    id: 'reversal_pay-1',
    date: '2026-12-05',
    buyerId: buyer.id,
    buyerName: buyer.name,
    amountKHR: 0,
    direction: 'REVERSAL',
    reversalOfPaymentId: collection.id,
    reversalReason: 'Correction',
    note: 'Reversal',
    createdAt: '2026-12-05T11:00:00.000Z',
  };
  const report = reconcileLedger([buyer], [{ ...ticket, paidAmountKHR: 0 }], [reversal, collection]);
  assert.equal(report.findings.some((finding) => finding.code === 'ORPHAN_REVERSAL'), false);
  assert.equal(report.totals.allocatedCollectionsKHR, 0);
  assert.equal(report.findings.some((finding) => finding.code === 'ALLOCATIONS_EXCEED_PAID'), false);
});

test('reconciliation: detects multiple reversals and ticket overpayment', () => {
  const reversal = (id: string): LedgerPayment => ({
    id,
    date: '2026-12-05',
    buyerId: buyer.id,
    buyerName: buyer.name,
    amountKHR: 0,
    direction: 'REVERSAL',
    reversalOfPaymentId: collection.id,
    reversalReason: 'Correction',
    note: 'Reversal',
    createdAt: '2026-12-05T11:00:00.000Z',
  });
  const report = reconcileLedger(
    [buyer],
    [{ ...ticket, paidAmountKHR: 1500 }],
    [collection, reversal('reversal-1'), reversal('reversal-2')]
  );
  assert.ok(report.findings.some((finding) => finding.code === 'DUPLICATE_REVERSAL'));
  assert.ok(report.findings.some((finding) => finding.code === 'TICKET_OVERPAID'));
});
