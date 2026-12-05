import test from 'node:test';
import assert from 'node:assert/strict';

import type { JournalEntry } from '../src/types/accounting.ts';
import {
  invertJournalLines,
  JournalValidationError,
  validateJournalEntry,
  validateJournalPostingSet,
  validateJournalReversal,
} from '../src/utils/journal.ts';

function entry(overrides: Partial<JournalEntry> = {}): JournalEntry {
  return {
    id: 'je-1',
    effectiveDate: '2026-12-05',
    postedAt: '2026-12-05T12:00:00.000Z',
    currency: 'KHR',
    sourceType: 'ORDER',
    sourceId: 'order-1',
    idempotencyKey: 'order:order-1:v1',
    payloadHash: 'hash-1',
    lines: [
      { id: 'line-1', accountId: 'cash-khr', side: 'DEBIT', amountMinor: 10000, currency: 'KHR' },
      { id: 'line-2', accountId: 'sales-khr', side: 'CREDIT', amountMinor: 10000, currency: 'KHR' },
    ],
    ...overrides,
  };
}

test('journal: accepts balanced entries with integer minor-unit amounts', () => {
  assert.doesNotThrow(() => validateJournalEntry(entry()));
});

test('journal: rejects unbalanced entries and one-line entries', () => {
  assert.throws(() => validateJournalEntry(entry({
    lines: [entry().lines[0], { ...entry().lines[1], amountMinor: 9999 }],
  })), /unbalanced/);
  assert.throws(() => validateJournalEntry(entry({ lines: [entry().lines[0]] })), /at least two lines/);
});

test('journal: rejects mixed currencies, non-positive values, and fractional minor units', () => {
  assert.throws(() => validateJournalEntry(entry({
    lines: [entry().lines[0], { ...entry().lines[1], currency: 'USD' }],
  })), /mixed-currency/);
  for (const amountMinor of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => validateJournalEntry(entry({
      lines: [ { ...entry().lines[0], amountMinor }, entry().lines[1] ],
    })), JournalValidationError);
  }
});


test('journal: validates USD cents against an exact decimal FX snapshot and KHR carrying amount', () => {
  const usdLines = [
    {
      id: 'usd-debit', accountId: 'cash-usd', side: 'DEBIT' as const,
      amountMinor: 100, currency: 'USD' as const, functionalAmountKHR: 4000,
      fxRateKhrPerUSD: '4000.00000000', fxRateSource: 'approved-rate-sheet',
      fxRateAt: '2026-12-05T10:00:00.000Z',
    },
    {
      id: 'usd-credit', accountId: 'sales-usd', side: 'CREDIT' as const,
      amountMinor: 100, currency: 'USD' as const, functionalAmountKHR: 4000,
      fxRateKhrPerUSD: '4000.00000000', fxRateSource: 'approved-rate-sheet',
      fxRateAt: '2026-12-05T10:00:00.000Z',
    },
  ];
  assert.doesNotThrow(() => validateJournalEntry(entry({ currency: 'USD', lines: usdLines })));

  assert.throws(() => validateJournalEntry(entry({
    currency: 'USD',
    lines: usdLines.map((line) => ({ ...line, functionalAmountKHR: 3999 })),
  })), /FX snapshot result/);
  assert.throws(() => validateJournalEntry(entry({
    currency: 'USD',
    lines: usdLines.map(({ fxRateSource: _source, ...line }) => line),
  })), /FX rate source is required/);
  assert.throws(() => validateJournalEntry(entry({
    currency: 'USD',
    lines: usdLines.map((line) => ({ ...line, fxRateKhrPerUSD: '4e3' })),
  })), /positive decimal string/);
  assert.throws(() => validateJournalEntry(entry({
    currency: 'USD',
    lines: usdLines.map((line) => ({ ...line, fxRateAt: '2026-12-05T10:00:00' })),
  })), /explicit timezone/);
});

test('journal: rounds USD cents to whole riel using integer half-up arithmetic', () => {
  const line = {
    id: 'usd-round', accountId: 'cash-usd', side: 'DEBIT' as const,
    amountMinor: 1, currency: 'USD' as const, functionalAmountKHR: 41,
    fxRateKhrPerUSD: '4050', fxRateSource: 'rate-source',
    fxRateAt: '2026-12-05T10:00:00.000Z',
  };
  const balancing = { ...line, id: 'usd-round-credit', accountId: 'sales-usd', side: 'CREDIT' as const };
  assert.doesNotThrow(() => validateJournalEntry(entry({ currency: 'USD', lines: [line, balancing] })));
  assert.throws(() => validateJournalEntry(entry({
    currency: 'USD',
    lines: [line, { ...balancing, functionalAmountKHR: 40 }],
  })), /FX snapshot result \(41\)/);
});


test('journal: rejects source-balanced USD lines that do not balance in functional KHR', () => {
  const debit = {
    id: 'usd-debit', accountId: 'cash-usd', side: 'DEBIT' as const,
    amountMinor: 100, currency: 'USD' as const, functionalAmountKHR: 4000,
    fxRateKhrPerUSD: '4000', fxRateSource: 'rate-source',
    fxRateAt: '2026-12-05T10:00:00.000Z',
  };
  const credit = {
    ...debit, id: 'usd-credit', accountId: 'sales-usd', side: 'CREDIT' as const,
    functionalAmountKHR: 4010, fxRateKhrPerUSD: '4010',
  };
  assert.throws(() => validateJournalEntry(entry({
    currency: 'USD',
    lines: [debit, credit],
  })), /unbalanced in functional KHR/);
});

test('journal: KHR source lines reject FX metadata and mismatched carrying amounts', () => {
  assert.throws(() => validateJournalEntry(entry({
    lines: entry().lines.map((line) => ({ ...line, fxRateSource: 'not-applicable' })),
  })), /KHR source lines must not carry FX evidence/);
  assert.throws(() => validateJournalEntry(entry({
    lines: entry().lines.map((line) => ({ ...line, functionalAmountKHR: line.amountMinor - 1 })),
  })), /must equal the whole-riel source amount/);
});

test('journal: rejects duplicate line IDs and unsafe aggregate totals', () => {
  assert.throws(() => validateJournalEntry(entry({
    lines: [entry().lines[0], { ...entry().lines[1], id: 'line-1' }],
  })), /Duplicate journal line ID/);
  assert.throws(() => validateJournalEntry(entry({
    lines: [
      { id: 'a', accountId: 'cash', side: 'DEBIT', amountMinor: Number.MAX_SAFE_INTEGER, currency: 'KHR' },
      { id: 'b', accountId: 'cash2', side: 'DEBIT', amountMinor: 1, currency: 'KHR' },
      { id: 'c', accountId: 'sales', side: 'CREDIT', amountMinor: Number.MAX_SAFE_INTEGER, currency: 'KHR' },
      { id: 'd', accountId: 'sales2', side: 'CREDIT', amountMinor: 1, currency: 'KHR' },
    ],
  })), /safe integer/);
});

test('journal: rejects duplicate IDs, source postings, and idempotency collisions', () => {
  assert.throws(() => validateJournalPostingSet([entry(), entry({ id: 'je-1', sourceId: 'order-2', idempotencyKey: 'other' })]), /Duplicate journal entry ID/);
  assert.throws(() => validateJournalPostingSet([entry(), entry({ id: 'je-2', idempotencyKey: 'other' })]), /source event/);
  assert.throws(() => validateJournalPostingSet([entry(), entry({ sourceId: 'order-2', id: 'je-2' })]), /idempotency key/);
  assert.throws(() => validateJournalPostingSet([entry()], [
    { idempotencyKey: 'order:order-1:v1', payloadHash: 'different-hash', entryId: 'je-old' },
  ]), /different payload/);
  assert.throws(() => validateJournalPostingSet([entry()], [
    { idempotencyKey: 'order:order-1:v1', payloadHash: 'hash-1', entryId: 'je-old' },
  ]), /already been posted/);
});

test('journal: builds and validates an exact reversal', () => {
  const original = entry();
  const lines = invertJournalLines(original.lines, (_line, index) => `reverse-${index + 1}`);
  const reversal = entry({
    id: 'je-reversal-1',
    sourceType: 'REVERSAL',
    sourceId: 'je-1',
    idempotencyKey: 'reversal:je-1',
    payloadHash: 'reversal-hash',
    reversalOfEntryId: original.id,
    lines,
  });
  assert.doesNotThrow(() => validateJournalReversal(original, reversal, [original]));
  assert.throws(() => validateJournalReversal(original, entry({
    id: 'je-bad-reversal',
    reversalOfEntryId: original.id,
    lines: [
      { ...original.lines[0], id: 'x', side: 'CREDIT' },
      { ...original.lines[1], id: 'y', accountId: 'wrong-sales', side: 'DEBIT' },
    ],
  }), [original]), /exactly invert/);
  assert.throws(() => validateJournalReversal(original, reversal, [original, reversal]), /already been reversed/);
});


test('journal: exact USD reversal must preserve the original FX evidence', () => {
  const originalLines = [
    {
      id: 'usd-original-debit', accountId: 'cash-usd', side: 'DEBIT' as const,
      amountMinor: 100, currency: 'USD' as const, functionalAmountKHR: 4000,
      fxRateKhrPerUSD: '4000', fxRateSource: 'rate-source',
      fxRateAt: '2026-12-05T10:00:00.000Z',
    },
    {
      id: 'usd-original-credit', accountId: 'sales-usd', side: 'CREDIT' as const,
      amountMinor: 100, currency: 'USD' as const, functionalAmountKHR: 4000,
      fxRateKhrPerUSD: '4000', fxRateSource: 'rate-source',
      fxRateAt: '2026-12-05T10:00:00.000Z',
    },
  ];
  const original = entry({ id: 'original-usd', currency: 'USD', lines: originalLines });
  const reversalLines = invertJournalLines(originalLines, (_line, index) => `reverse-usd-${index}`);
  const reversal = entry({
    id: 'reversal-usd', currency: 'USD', sourceType: 'REVERSAL',
    sourceId: original.id, idempotencyKey: 'reverse-usd',
    reversalOfEntryId: original.id, lines: reversalLines,
  });
  assert.doesNotThrow(() => validateJournalReversal(original, reversal, [original]));
  const altered = {
    ...reversal,
    lines: reversal.lines.map((line) => ({ ...line, fxRateSource: 'different-rate-source' })),
  };
  assert.throws(() => validateJournalReversal(original, altered, [original]), /exactly invert/);
});

test('journal: validates effective dates and reversal references', () => {
  assert.throws(() => validateJournalEntry(entry({ effectiveDate: '05-12-2026' })), /YYYY-MM-DD/);
  assert.throws(() => validateJournalEntry(entry({ effectiveDate: '2026-02-31' })), /YYYY-MM-DD/);
  assert.throws(() => validateJournalEntry(entry({ reversalOfEntryId: 'je-1' })), /cannot reverse itself/);
});
