import assert from 'node:assert/strict';
import test from 'node:test';
import { compareSourceIdentityCoverage } from '../src/utils/ledgerSourceCoverage.ts';

test('reports missing, orphaned, and duplicate source identities deterministically', () => {
  const result = compareSourceIdentityCoverage(
    [
      { sourceType: 'POS_ORDER', sourceId: 'order-1' },
      { sourceType: 'POS_ORDER', sourceId: 'order-2' },
      { sourceType: 'POS_ORDER', sourceId: 'order-2' },
      { sourceType: 'POS_PAYMENT', sourceId: 'payment-1' },
    ],
    [
      { sourceType: 'POS_ORDER', sourceId: 'order-1' },
      { sourceType: 'POS_PAYMENT', sourceId: 'payment-orphan' },
      { sourceType: 'POS_PAYMENT', sourceId: 'payment-orphan' },
    ],
  );

  assert.deepEqual(result.missingInLedger, [
    { sourceType: 'POS_ORDER', sourceId: 'order-2' },
    { sourceType: 'POS_PAYMENT', sourceId: 'payment-1' },
  ]);
  assert.deepEqual(result.orphanedInLedger, [
    { sourceType: 'POS_PAYMENT', sourceId: 'payment-orphan' },
  ]);
  assert.deepEqual(result.duplicateLocalSources, [
    { sourceType: 'POS_ORDER', sourceId: 'order-2' },
  ]);
  assert.deepEqual(result.duplicateLedgerSources, [
    { sourceType: 'POS_PAYMENT', sourceId: 'payment-orphan' },
  ]);
});

test('treats source type and source ID as a composite identity', () => {
  const result = compareSourceIdentityCoverage(
    [{ sourceType: 'POS_ORDER', sourceId: 'same-id' }],
    [{ sourceType: 'POS_PAYMENT', sourceId: 'same-id' }],
  );
  assert.equal(result.missingInLedger.length, 1);
  assert.equal(result.orphanedInLedger.length, 1);
});

test('returns empty coverage for empty source sets', () => {
  assert.deepEqual(compareSourceIdentityCoverage([], []), {
    missingInLedger: [],
    orphanedInLedger: [],
    duplicateLocalSources: [],
    duplicateLedgerSources: [],
  });
});
