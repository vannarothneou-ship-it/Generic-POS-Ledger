import test from 'node:test';
import assert from 'node:assert/strict';

import { createSeedDataset } from '../src/data/seedData.ts';
import { createOutboxMutation } from '../src/services/indexedDbStore.ts';
import { mergeOrdersDeterministic } from '../src/services/realtimeSync.ts';

test('Cloud Sync: outbox mutations attach unique client UUID idempotency keys and timestamps', () => {
  const m1 = createOutboxMutation('entity-1', 'MARK_CLAIMED', { orderId: 'PM-0001' });
  const m2 = createOutboxMutation('entity-1', 'MARK_CLAIMED', { orderId: 'PM-0001' });

  assert.ok(m1.id.length > 0);
  assert.notEqual(m1.id, m2.id);
  assert.notEqual(m1.idempotencyKey, m2.idempotencyKey);
  assert.ok(m1.idempotencyKey.startsWith('mark_claimed_'));
  assert.equal(m1.retryCount, 0);
  assert.equal(m1.createdAt, m1.updatedAt);
});

test('Cloud Sync: deterministic order merge picks higher version/LWW and keeps settlementCleared sticky', () => {
  const seed = createSeedDataset();
  const base = seed.orders.find((o) => o.status === 'ACTIVE');
  assert.ok(base);

  // Device A edits order to v2 (unclaimed); Device B concurrently claims v1
  const deviceA = {
    ...base,
    version: 2,
    netTotalKHR: base.netTotalKHR + 1000,
    settlementCleared: false,
    updatedAt: '2026-12-09T10:05:00.000Z',
  };
  const deviceB = {
    ...base,
    version: 1,
    settlementCleared: true,
    settlementClearedAt: '2026-12-09T10:04:00.000Z',
    updatedAt: '2026-12-09T10:04:00.000Z',
  };

  const merged = mergeOrdersDeterministic([deviceA], [deviceB]);
  assert.equal(merged.length, 1);
  // Higher version wins for order payload, while claimed status remains sticky across devices
  assert.equal(merged[0].version, 2);
  assert.equal(merged[0].netTotalKHR, base.netTotalKHR + 1000);
  assert.equal(merged[0].settlementCleared, true);
  assert.equal(merged[0].settlementClearedAt, '2026-12-09T10:04:00.000Z');
});
