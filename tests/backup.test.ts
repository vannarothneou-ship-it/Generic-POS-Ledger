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
  assert.equal(parsed.version, 1);
  assert.deepEqual(parsed.snapshot, JSON.parse(JSON.stringify(snapshot)));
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
