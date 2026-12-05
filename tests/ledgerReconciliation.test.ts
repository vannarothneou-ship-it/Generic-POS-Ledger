import test from 'node:test';
import assert from 'node:assert/strict';

import type { JournalEntry } from '../src/types/accounting.ts';
import { reconcilePostingCoverage } from '../src/utils/ledgerReconciliation.ts';

function entry(id: string, sourceId: string, sourceType = 'ORDER'): JournalEntry {
  return {
    id,
    effectiveDate: '2026-12-05',
    postedAt: '2026-12-05T10:00:00.000Z',
    currency: 'KHR',
    sourceType,
    sourceId,
    idempotencyKey: `order:${sourceId}`,
    payloadHash: `hash:${sourceId}`,
    lines: [
      { id: `${id}-d`, accountId: 'cash', side: 'DEBIT', amountMinor: 100, currency: 'KHR' },
      { id: `${id}-c`, accountId: 'sales', side: 'CREDIT', amountMinor: 100, currency: 'KHR' },
    ],
  };
}

test('posting coverage identifies missing, orphaned, and duplicate source identities', () => {
  const result = reconcilePostingCoverage(
    [
      { sourceType: 'ORDER', sourceId: 'order-1' },
      { sourceType: 'ORDER', sourceId: 'order-2' },
      { sourceType: 'ORDER', sourceId: 'order-2' },
    ],
    [
      entry('journal-1', 'order-1'),
      entry('journal-2', 'orphan'),
      entry('journal-3', 'order-1'),
    ]
  );

  assert.deepEqual(result.missingSources, [{ sourceType: 'ORDER', sourceId: 'order-2' }]);
  assert.deepEqual(result.orphanedEntries.map((item) => item.id), ['journal-2']);
  assert.deepEqual(result.duplicateSourceEvents, [{ sourceType: 'ORDER', sourceId: 'order-2' }]);
  assert.deepEqual(result.duplicateJournalSources, [{ sourceType: 'ORDER', sourceId: 'order-1' }]);
});

test('posting coverage is stable under input ordering for generated event sets', () => {
  const sources = Array.from({ length: 150 }, (_, index) => ({
    sourceType: index % 3 === 0 ? 'PAYMENT' : 'ORDER',
    sourceId: `source-${index.toString().padStart(3, '0')}`,
  }));
  const journals = sources
    .filter((_, index) => index % 2 === 0)
    .map((source, index) =>\n      entry(`journal-${index.toString().padStart(3, '0')}`, source.sourceId, source.sourceType)\n    );

  const forward = reconcilePostingCoverage(sources, journals);
  const reversed = reconcilePostingCoverage([...sources].reverse(), [...journals].reverse());

  assert.deepEqual(reversed, forward);
  assert.equal(forward.missingSources.length, 75);
  assert.equal(forward.orphanedEntries.length, 0);
  assert.equal(forward.duplicateSourceEvents.length, 0);
  assert.equal(forward.duplicateJournalSources.length, 0);
});
