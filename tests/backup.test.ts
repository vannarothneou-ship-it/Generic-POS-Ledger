import test from 'node:test';
import assert from 'node:assert/strict';

import { createSeedDataset, DEFAULT_SETTINGS } from '../src/data/seedData.ts';
import { parseBackup, serializeBackup } from '../src/services/backup.ts';

test('Backup: serializes and verifies a complete versioned snapshot round trip', () => {
  const seed = createSeedDataset();
  const snapshot = { ...seed, payments: [], settings: DEFAULT_SETTINGS };
  const raw = serializeBackup(snapshot, '2026-12-05T03:00:00.000Z');
  const parsed = parseBackup(raw);

  assert.equal(parsed.format, 'generic-pos-ledger-backup');
  assert.equal(parsed.version, 2);
  assert.deepEqual(parsed.snapshot, JSON.parse(JSON.stringify(snapshot)));
});


test('Backup: migrates version 1 envelopes to version 2 without changing historical snapshot values', () => {
  const seed = createSeedDataset();
  const snapshot = { ...seed, payments: [], settings: DEFAULT_SETTINGS };
  const v2 = JSON.parse(serializeBackup(snapshot, '2026-12-05T03:00:00.000Z'));
  const legacyLine = v2.snapshot.orders[0]?.lines[0];
  if (legacyLine) delete legacyLine.exchangeRateKHRPerUSD;
  const v1 = { ...v2, version: 1 };

  const migrated = parseBackup(JSON.stringify(v1));
  assert.equal(migrated.version, 2);
  assert.deepEqual(migrated.snapshot, v1.snapshot);
  assert.equal(migrated.snapshot.orders[0].grossTotalKHR, snapshot.orders[0].grossTotalKHR);
});

test('Backup: rejects malformed JSON and unsupported envelope versions', () => {
  assert.throws(() => parseBackup('{broken'), /valid JSON/);
  assert.throws(
    () => parseBackup(JSON.stringify({
      format: 'generic-pos-ledger-backup',
      version: 99,
      exportedAt: '2026-12-05T03:00:00.000Z',
      snapshot: {},
    })),
    /unsupported version or invalid data structure/
  );
});

test('Backup: refuses incomplete snapshots and invalid export timestamps', () => {
  assert.throws(
    () => serializeBackup({ buyers: [] } as never),
    /invalid application snapshot/
  );
  const seed = createSeedDataset();
  assert.throws(
    () => serializeBackup({ ...seed, payments: [], settings: DEFAULT_SETTINGS }, 'invalid'),
    /invalid application snapshot/
  );
});


test('Backup: rejects malformed nested buyer, order, and settings values', () => {
  const seed = createSeedDataset();
  const snapshot = { ...seed, payments: [], settings: DEFAULT_SETTINGS };

  assert.throws(
    () => serializeBackup({
      ...snapshot,
      buyers: [{ ...snapshot.buyers[0], discountPercent: 150 }],
    }),
    /invalid application snapshot/
  );
  assert.throws(
    () => serializeBackup({
      ...snapshot,
      orders: [{ ...snapshot.orders[0], paidAmountKHR: snapshot.orders[0].netTotalKHR + 1 }],
    }),
    /invalid application snapshot/
  );
  assert.throws(
    () => serializeBackup({
      ...snapshot,
      settings: { ...DEFAULT_SETTINGS, exchangeRateKHRPerUSD: 0 },
    }),
    /invalid application snapshot/
  );
});

test('Backup: rejects duplicate entity IDs and malformed window reference records', () => {
  const seed = createSeedDataset();
  const snapshot = { ...seed, payments: [], settings: DEFAULT_SETTINGS };
  const firstBuyer = snapshot.buyers[0];

  assert.throws(
    () => serializeBackup({ ...snapshot, buyers: [...snapshot.buyers, { ...firstBuyer }] }),
    /invalid application snapshot/
  );
  const [windowKey, windowRecord] = Object.entries(snapshot.windowResults)[0];
  assert.ok(windowKey);
  assert.throws(
    () => serializeBackup({
      ...snapshot,
      windowResults: {
        ...snapshot.windowResults,
        [windowKey]: { ...windowRecord, posts: {} as never },
      },
    }),
    /invalid application snapshot/
  );
});

test('Backup: rejects allocations with mismatched totals or missing order references', () => {
  const seed = createSeedDataset();
  const snapshot = { ...seed, payments: [], settings: DEFAULT_SETTINGS };
  const orderId = snapshot.orders[0].id;
  const payment = {
    id: 'backup-payment-1',
    date: '2026-12-05',
    buyerId: snapshot.buyers[0].id,
    buyerName: snapshot.buyers[0].name,
    amountKHR: 1000,
    direction: 'COLLECT_CREDIT' as const,
    allocations: [{ orderId, amountKHR: 500 }],
    note: 'Backup validation fixture',
    createdAt: '2026-12-05T03:00:00.000Z',
  };

  assert.throws(
    () => serializeBackup({ ...snapshot, payments: [payment] }),
    /invalid application snapshot/
  );
  assert.throws(
    () => serializeBackup({
      ...snapshot,
      payments: [{
        ...payment,
        allocations: [{ orderId: 'missing-order', amountKHR: 1000 }],
      }],
    }),
    /invalid application snapshot/
  );
});


test('Backup: rejects payment amounts whose signs contradict their direction', () => {
  const seed = createSeedDataset();
  const snapshot = { ...seed, payments: [], settings: DEFAULT_SETTINGS };
  const envelope = JSON.parse(serializeBackup(snapshot, '2026-12-05T03:00:00.000Z'));

  const payment = (direction: string, amountKHR: number) => ({
    id: `backup-${direction.toLowerCase()}`,
    date: '2026-12-05',
    buyerId: snapshot.buyers[0].id,
    buyerName: snapshot.buyers[0].name,
    amountKHR,
    direction,
    note: 'Backup direction validation fixture',
    createdAt: '2026-12-05T03:00:00.000Z',
  });

  const invalidPayments = [
    payment('COLLECT_CREDIT', -100),
    payment('PAY_SETTLEMENT', 100),
    payment('REVERSAL', 1),
  ];

  for (const invalidPayment of invalidPayments) {
    const candidate = {
      ...envelope,
      snapshot: { ...envelope.snapshot, payments: [invalidPayment] },
    };
    assert.throws(
      () => parseBackup(JSON.stringify(candidate)),
      /unsupported version or invalid data structure/
    );
  }

  const validLegacyCollection = payment('COLLECT_CREDIT', 100);
  const validSettlement = payment('PAY_SETTLEMENT', -100);
  assert.doesNotThrow(() => parseBackup(JSON.stringify({
    ...envelope,
    snapshot: { ...envelope.snapshot, payments: [validLegacyCollection, validSettlement] },
  })));
});


test('Backup: round-trips order-linked outgoing settlement allocations', () => {
  const seed = createSeedDataset();
  const snapshot = { ...seed, payments: [], settings: DEFAULT_SETTINGS };
  const order = snapshot.orders[0];
  const payment = {
    id: 'backup-settlement-allocated',
    date: order.date,
    buyerId: order.buyerId,
    buyerName: order.buyerName,
    amountKHR: -1000,
    direction: 'PAY_SETTLEMENT' as const,
    allocations: [{ orderId: order.id, amountKHR: 1000 }],
    note: 'Allocated settlement payout',
    createdAt: '2026-12-05T03:00:00.000Z',
  };

  const raw = serializeBackup({ ...snapshot, payments: [payment] });
  const parsed = parseBackup(raw);
  assert.deepEqual(parsed.snapshot.payments, [payment]);

  assert.throws(
    () => serializeBackup({
      ...snapshot,
      payments: [{ ...payment, allocations: [{ orderId: order.id, amountKHR: 999 }] }],
    }),
    /invalid application snapshot/
  );
  assert.throws(
    () => serializeBackup({
      ...snapshot,
      payments: [{
        ...payment,
        buyerId: 'another-customer',
      }],
    }),
    /invalid application snapshot/
  );
});


test('Backup: rejects orphaned order and payment customer references', () => {
  const seed = createSeedDataset();
  const snapshot = { ...seed, payments: [], settings: DEFAULT_SETTINGS };
  const order = snapshot.orders[0];

  assert.throws(
    () => serializeBackup({
      ...snapshot,
      orders: [{ ...order, buyerId: 'missing-customer' }],
    }),
    /invalid application snapshot/
  );

  const orphanPayment = {
    id: 'orphan-payment',
    date: '2026-12-05',
    buyerId: 'missing-customer',
    buyerName: 'Unknown customer',
    amountKHR: 100,
    direction: 'COLLECT_CREDIT' as const,
    note: 'Orphan payment fixture',
    createdAt: '2026-12-05T03:00:00.000Z',
  };
  assert.throws(
    () => serializeBackup({ ...snapshot, payments: [orphanPayment] }),
    /invalid application snapshot/
  );
});
