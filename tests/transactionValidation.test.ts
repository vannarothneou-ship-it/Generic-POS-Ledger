import test from 'node:test';
import assert from 'node:assert/strict';

import {
  TransactionValidationError,
  validateBuyerProfile,
  validateTicketDraft,
  validateTicketLines,
} from '../src/utils/transactionValidation.ts';
import { parseSingleBetLine } from '../src/utils/parser.ts';
import { ABCD_POSTS, BuyerProfile, Ticket } from '../src/types/lottery.ts';

const buyer: BuyerProfile = {
  id: 'buyer-1',
  name: 'Test Buyer',
  role: 'WALK_IN',
  discountPercent: 10,
  multiplier2D: 80,
  multiplier3D: 700,
  defaultPaymentMode: 'CASH',
  allowCreditOverflow: false,
  sessionBudgetLimitKHR: null,
  createdAt: '2026-12-05T00:00:00.000Z',
};

function makeLine() {
  const parsed = parseSingleBetLine('12-500 A', ABCD_POSTS, 'KHR', 4000, 'test');
  assert.ok(parsed.line, parsed.error);
  return parsed.line;
}

function makeTicket(overrides: Partial<Ticket> = {}): Ticket {
  const line = makeLine();
  return {
    id: 'PM-0001',
    date: '2026-12-05',
    session: 'PM_1630',
    buyerId: buyer.id,
    buyerName: buyer.name,
    discountPercent: 10,
    multiplier2D: 80,
    multiplier3D: 700,
    paymentMode: 'CREDIT',
    lines: [line],
    totalExpandedEntries: 1,
    grossTotalKHR: 500,
    discountAmountKHR: 50,
    netTotalKHR: 450,
    paidAmountKHR: 100,
    status: 'ACTIVE',
    version: 1,
    revisions: [],
    createdAt: '2026-12-05T00:00:00.000Z',
    updatedAt: '2026-12-05T00:00:00.000Z',
    ...overrides,
  };
}

test('Validation: accepts valid buyer and ticket lines', () => {
  validateBuyerProfile(buyer);
  const totals = validateTicketLines([makeLine()]);
  assert.equal(totals.totalExpandedEntries, 1);
  assert.equal(totals.grossTotalKHR, 500);
});

test('Validation: rejects invalid discounts, multipliers, and budgets', () => {
  assert.throws(
    () => validateBuyerProfile({ ...buyer, discountPercent: 101 }),
    TransactionValidationError
  );
  assert.throws(
    () => validateBuyerProfile({ ...buyer, multiplier2D: 0 }),
    TransactionValidationError
  );
  assert.throws(
    () => validateBuyerProfile({ ...buyer, sessionBudgetLimitKHR: -1 }),
    TransactionValidationError
  );
});

test('Validation: rejects empty, duplicate, and malformed ticket lines', () => {
  assert.throws(() => validateTicketLines([]), TransactionValidationError);
  const line = makeLine();
  assert.throws(() => validateTicketLines([line, line]), /duplicate line ID/);
  assert.throws(
    () => validateTicketLines([{ ...line, expandedNumbers: ['1A'] }]),
    /invalid format/
  );
  assert.throws(
    () => validateTicketLines([{ ...line, posts: [] }]),
    /post channels/
  );
});

test('Validation: rejects negative or stale line amounts', () => {
  const line = makeLine();
  assert.throws(
    () => validateTicketLines([{ ...line, unitBetKHR: -500 }]),
    /non-negative whole-riel/
  );
  assert.throws(
    () => validateTicketLines([{ ...line, lineGrossKHR: 999 }]),
    /out of date/
  );
});

test('Validation: calculates trusted ticket totals from validated line data', () => {
  const totals = validateTicketDraft({
    buyer,
    paymentMode: 'CASH',
    lines: [makeLine()],
    tickets: [],
  });
  assert.equal(totals.grossTotalKHR, 500);
  assert.equal(totals.discountAmountKHR, 50);
  assert.equal(totals.netTotalKHR, 450);
  assert.equal(totals.paidAmountKHR, 450);
});

test('Validation: preserves an existing partial payment during ticket edits', () => {
  const existing = makeTicket();
  const totals = validateTicketDraft({
    buyer,
    paymentMode: 'CREDIT',
    lines: [makeLine()],
    existingTicket: existing,
    tickets: [existing],
  });
  assert.equal(totals.paidAmountKHR, 100);
});

test('Validation: blocks edits that would make recorded payments exceed the new total', () => {
  const existing = makeTicket({ paidAmountKHR: 500 });
  assert.throws(
    () =>
      validateTicketDraft({
        buyer,
        paymentMode: 'CREDIT',
        lines: [makeLine()],
        existingTicket: existing,
        tickets: [existing],
      }),
    /already paid/
  );
});

test('Validation: rejects missing or voided rollover source tickets', () => {
  const line = makeLine();
  assert.throws(
    () =>
      validateTicketDraft({
        buyer,
        paymentMode: 'CASH',
        lines: [line],
        rolloverFromTicketId: 'PM-MISSING',
        tickets: [],
      }),
    /rollover source/
  );
  const voided = makeTicket({ status: 'VOIDED' });
  assert.throws(
    () =>
      validateTicketDraft({
        buyer,
        paymentMode: 'CASH',
        lines: [line],
        rolloverFromTicketId: voided.id,
        tickets: [voided],
      }),
    /rollover source/
  );
});
