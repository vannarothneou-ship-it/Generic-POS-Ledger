import test, { afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import {
  LocalStorageRepository,
  RepositoryStorageError,
} from '../src/services/repository.ts';
import { createSeedDataset, DEFAULT_SETTINGS } from '../src/data/seedData.ts';
import { serializeBackup } from '../src/services/backup.ts';

const STORAGE_KEY = 'generic_pos_pro_v2';

type StorageBehavior = {
  value: string | null;
  failRead?: boolean;
  failWrite?: boolean;
};

function createStorage(behavior: StorageBehavior): Storage {
  return {
    get length() {
      return behavior.value === null ? 0 : 1;
    },
    clear() {
      behavior.value = null;
    },
    getItem(key: string) {
      if (behavior.failRead) throw new Error('read blocked');
      return key === STORAGE_KEY ? behavior.value : null;
    },
    key(index: number) {
      return index === 0 && behavior.value !== null ? STORAGE_KEY : null;
    },
    removeItem(key: string) {
      if (key === STORAGE_KEY) behavior.value = null;
    },
    setItem(key: string, value: string) {
      if (behavior.failWrite) throw new Error('write blocked');
      if (key === STORAGE_KEY) behavior.value = value;
    },
  };
}

let originalStorageDescriptor: PropertyDescriptor | undefined;

beforeEach(() => {
  originalStorageDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
});

afterEach(() => {
  if (originalStorageDescriptor) {
    Object.defineProperty(globalThis, 'localStorage', originalStorageDescriptor);
  } else {
    Reflect.deleteProperty(globalThis, 'localStorage');
  }
});

function installStorage(behavior: StorageBehavior): void {
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: createStorage(behavior),
  });
}

test('Repository: initializes demo state only when no saved value exists', () => {
  const behavior: StorageBehavior = { value: null };
  installStorage(behavior);

  const repository = new LocalStorageRepository();
  const loaded = repository.loadState();

  assert.ok(Array.isArray(loaded.buyers));
  assert.ok(Array.isArray(loaded.orders));
  assert.ok(loaded.settings);
  assert.ok(behavior.value, 'initial state should be persisted');
  // The persisted envelope also carries a private revision counter.
  const persisted = JSON.parse(behavior.value!);
  delete persisted._revision;
  assert.deepEqual(persisted, JSON.parse(JSON.stringify(loaded)));
});

test('Repository: saves and reloads the existing snapshot', async () => {
  const behavior: StorageBehavior = { value: null };
  installStorage(behavior);

  const repository = new LocalStorageRepository();
  const initial = createSeedDataset();
  const snapshot = { ...initial, payments: [], settings: DEFAULT_SETTINGS };

  await repository.saveState(snapshot);
  const loaded = repository.loadState();

  assert.deepEqual(loaded.payments, []);
  assert.ok(snapshot.buyers.every((buyer) => loaded.buyers.some((item) => item.id === buyer.id)));
  assert.ok(snapshot.orders.every((order) => loaded.orders.some((item) => item.id === order.id)));
  assert.deepEqual(loaded.settings, snapshot.settings);
});

test('Repository: defaults missing legacy payments to an empty array', () => {
  const behavior: StorageBehavior = { value: null };
  installStorage(behavior);

  const seed = createSeedDataset();
  const legacySnapshot = {
    buyers: seed.buyers,
    orders: seed.orders,
    windowResults: seed.windowResults,
    settings: DEFAULT_SETTINGS,
  };
  behavior.value = JSON.stringify(legacySnapshot);

  const loaded = new LocalStorageRepository().loadState();

  assert.deepEqual(loaded.payments, []);
});

test('Repository: corrupted JSON is reported and preserved without seeding over it', () => {
  const corrupted = '{not valid json';
  const behavior: StorageBehavior = { value: corrupted };
  installStorage(behavior);

  assert.throws(
    () => new LocalStorageRepository().loadState(),
    (error: unknown) =>
      error instanceof RepositoryStorageError && error.operation === 'parse'
  );
  assert.equal(behavior.value, corrupted);
});

test('Repository: invalid saved structure is reported and preserved', () => {
  const invalid = JSON.stringify({ buyers: 'not-an-array', orders: [], windowResults: {}, settings: {} });
  const behavior: StorageBehavior = { value: invalid };
  installStorage(behavior);

  assert.throws(
    () => new LocalStorageRepository().loadState(),
    (error: unknown) =>
      error instanceof RepositoryStorageError && error.operation === 'validate'
  );
  assert.equal(behavior.value, invalid);
});

test('Repository: unavailable storage reads are reported without replacing data', () => {
  installStorage({ value: null, failRead: true });

  assert.throws(
    () => new LocalStorageRepository().loadState(),
    (error: unknown) =>
      error instanceof RepositoryStorageError && error.operation === 'read'
  );
});

test('Repository: failed writes are surfaced to the caller', async () => {
  installStorage({ value: null, failWrite: true });

  const seed = createSeedDataset();
  await assert.rejects(
    () => new LocalStorageRepository().saveState({ ...seed, settings: DEFAULT_SETTINGS }),
    (error: unknown) =>
      error instanceof RepositoryStorageError && error.operation === 'write'
  );
});

test('Repository: demo reset reports persistence failure instead of claiming success', async () => {
  installStorage({ value: null, failWrite: true });

  await assert.rejects(
    () => new LocalStorageRepository().resetToDemo(),
    (error: unknown) =>
      error instanceof RepositoryStorageError && error.operation === 'write'
  );
});

test('Repository: detects stale writes from another tab instead of overwriting newer snapshots', async () => {
  const behavior: StorageBehavior = { value: null };
  installStorage(behavior);

  const firstTab = new LocalStorageRepository();
  const secondTab = new LocalStorageRepository();
  const firstSnapshot = firstTab.loadState();
  const secondSnapshot = secondTab.loadState();

  await firstTab.saveState({
    ...firstSnapshot,
    settings: { ...firstSnapshot.settings, hostName: 'First tab' },
  });

  await assert.rejects(
    () => secondTab.saveState({
      ...secondSnapshot,
      settings: { ...secondSnapshot.settings, hostName: 'Stale second tab' },
    }),
    (error: unknown) =>
      error instanceof RepositoryStorageError && error.operation === 'conflict'
  );

  const persisted = JSON.parse(behavior.value!);
  assert.equal(persisted.settings.hostName, 'First tab');
  assert.equal(persisted._revision, 2);
});

test('Repository: upgrades legacy snapshots with a revision on their next save', async () => {
  const seed = createSeedDataset();
  const legacy = {
    buyers: seed.buyers,
    orders: seed.orders,
    windowResults: seed.windowResults,
    payments: [],
    settings: DEFAULT_SETTINGS,
  };
  const behavior: StorageBehavior = { value: JSON.stringify(legacy) };
  installStorage(behavior);

  const repository = new LocalStorageRepository();
  const loaded = repository.loadState();
  await repository.saveState(loaded);

  assert.equal(JSON.parse(behavior.value!)._revision, 1);
});

test('Repository: explicit demo reset can recover malformed JSON without a prior successful load', async () => {
  const behavior: StorageBehavior = { value: '{corrupted snapshot' };
  installStorage(behavior);

  const fresh = await new LocalStorageRepository().resetToDemo();
  const persisted = JSON.parse(behavior.value!);

  assert.ok(Array.isArray(fresh.orders));
  assert.equal(persisted._revision, 1);
  assert.ok(Array.isArray(persisted.orders));
});


test('Repository: refuses to recreate a snapshot removed after this tab loaded it', async () => {
  const seed = createSeedDataset();
  const behavior: StorageBehavior = {
    value: JSON.stringify({ ...seed, payments: [], settings: DEFAULT_SETTINGS }),
  };
  installStorage(behavior);

  const repository = new LocalStorageRepository();
  const loaded = repository.loadState();
  behavior.value = null;

  await assert.rejects(
    () => repository.saveState(loaded),
    (error: unknown) =>
      error instanceof RepositoryStorageError && error.operation === 'conflict'
  );
  assert.equal(behavior.value, null);
});

test('Repository: refuses to increment an exhausted safe revision counter', async () => {
  const seed = createSeedDataset();
  const behavior: StorageBehavior = {
    value: JSON.stringify({
      ...seed,
      payments: [],
      settings: DEFAULT_SETTINGS,
      _revision: Number.MAX_SAFE_INTEGER,
    }),
  };
  installStorage(behavior);

  const repository = new LocalStorageRepository();
  const loaded = repository.loadState();

  await assert.rejects(
    () => repository.saveState(loaded),
    (error: unknown) =>
      error instanceof RepositoryStorageError && error.operation === 'validate'
  );
  assert.equal(JSON.parse(behavior.value!)._revision, Number.MAX_SAFE_INTEGER);
});

test('Repository: confirmed reset refuses to overflow an exhausted safe revision counter', async () => {
  const seed = createSeedDataset();
  const behavior: StorageBehavior = {
    value: JSON.stringify({
      ...seed,
      payments: [],
      settings: DEFAULT_SETTINGS,
      _revision: Number.MAX_SAFE_INTEGER,
    }),
  };
  installStorage(behavior);

  await assert.rejects(
    () => new LocalStorageRepository().resetToDemo(),
    (error: unknown) =>
      error instanceof RepositoryStorageError && error.operation === 'validate'
  );
  assert.equal(JSON.parse(behavior.value!)._revision, Number.MAX_SAFE_INTEGER);
});


test('Repository: Web Locks serialize concurrent tab writes before revision checks', async () => {
  const behavior: StorageBehavior = { value: null };
  installStorage(behavior);

  const navigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  let lockTail: Promise<void> = Promise.resolve();
  let lockCalls = 0;
  const locks = {
    request: async (_name: string, callback: () => Promise<unknown>) => {
      lockCalls += 1;
      const previous = lockTail;
      let release!: () => void;
      lockTail = new Promise<void>((resolve) => { release = resolve; });
      await previous;
      try {
        return await callback();
      } finally {
        release();
      }
    },
  };
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { locks },
  });

  try {
    const firstTab = new LocalStorageRepository();
    const secondTab = new LocalStorageRepository();
    const firstSnapshot = firstTab.loadState();
    const secondSnapshot = secondTab.loadState();

    const results = await Promise.allSettled([
      firstTab.saveState({
        ...firstSnapshot,
        settings: { ...firstSnapshot.settings, hostName: 'First tab' },
      }),
      secondTab.saveState({
        ...secondSnapshot,
        settings: { ...secondSnapshot.settings, hostName: 'Second tab' },
      }),
    ]);

    assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
    const rejected = results.find((result) => result.status === 'rejected');
    assert.ok(rejected && rejected.status === 'rejected');
    assert.ok(rejected.reason instanceof RepositoryStorageError);
    assert.equal(rejected.reason.operation, 'conflict');
    assert.ok(['First tab', 'Second tab'].includes(JSON.parse(behavior.value!).settings.hostName));
    assert.equal(JSON.parse(behavior.value!)._revision, 2);

    await firstTab.resetToDemo();
    assert.equal(lockCalls, 3, 'both saves and the explicit reset use the same lock');
    assert.equal(JSON.parse(behavior.value!)._revision, 3);

    const restoreRaw = serializeBackup(
      { ...firstTab.loadState(), settings: { ...firstSnapshot.settings, hostName: 'Restored by lock' } },
      '2026-12-05T03:00:00.000Z'
    );
    await firstTab.restoreBackup(restoreRaw);
    assert.equal(lockCalls, 4, 'backup restore uses the same exclusive lock');
    assert.equal(JSON.parse(behavior.value!)._revision, 4);
  } finally {
    if (navigatorDescriptor) Object.defineProperty(globalThis, 'navigator', navigatorDescriptor);
    else Reflect.deleteProperty(globalThis, 'navigator');
  }
});


test('Repository: rejects an invalid backup before changing the existing snapshot', async () => {
  const existing = JSON.stringify({ preserved: true, _revision: 7 });
  const behavior: StorageBehavior = { value: existing };
  installStorage(behavior);

  await assert.rejects(
    () => new LocalStorageRepository().restoreBackup('{invalid backup'),
    (error: unknown) =>
      error instanceof RepositoryStorageError && error.operation === 'validate'
  );
  assert.equal(behavior.value, existing);
});

test('Repository: validates then commits a backup as one revisioned snapshot', async () => {
  const currentSeed = createSeedDataset();
  const current = { ...currentSeed, payments: [], settings: DEFAULT_SETTINGS };
  const behavior: StorageBehavior = {
    value: JSON.stringify({ ...current, _revision: 4 }),
  };
  installStorage(behavior);

  const restoredSeed = createSeedDataset();
  const restored = {
    ...restoredSeed,
    buyers: restoredSeed.buyers.map((buyer, index) =>
      index === 0 ? { ...buyer, name: 'Restored customer' } : buyer
    ),
    payments: [],
    settings: DEFAULT_SETTINGS,
  };
  const raw = serializeBackup(restored, '2026-12-05T03:00:00.000Z');
  const repository = new LocalStorageRepository();
  const result = await repository.restoreBackup(raw);
  const persisted = JSON.parse(behavior.value!);

  assert.deepEqual(result, JSON.parse(JSON.stringify(restored)));
  assert.equal(persisted.buyers[0].name, 'Restored customer');
  assert.equal(persisted._revision, 5);
});

test('Repository: failed backup commit preserves the previous stored value', async () => {
  const seed = createSeedDataset();
  const existing = JSON.stringify({ preserved: true, _revision: 2 });
  const behavior: StorageBehavior = { value: existing, failWrite: true };
  installStorage(behavior);

  const raw = serializeBackup(
    { ...seed, payments: [], settings: DEFAULT_SETTINGS },
    '2026-12-05T03:00:00.000Z'
  );
  await assert.rejects(
    () => new LocalStorageRepository().restoreBackup(raw),
    (error: unknown) =>
      error instanceof RepositoryStorageError && error.operation === 'write'
  );
  assert.equal(behavior.value, existing);
});

test('Repository: backup restore invalidates a previously loaded stale tab', async () => {
  const seed = createSeedDataset();
  const snapshot = { ...seed, payments: [], settings: DEFAULT_SETTINGS };
  const behavior: StorageBehavior = {
    value: JSON.stringify({ ...snapshot, _revision: 3 }),
  };
  installStorage(behavior);

  const staleTab = new LocalStorageRepository();
  const staleSnapshot = staleTab.loadState();
  const raw = serializeBackup(
    { ...snapshot, settings: { ...snapshot.settings, hostName: 'Restored host' } },
    '2026-12-05T03:00:00.000Z'
  );
  await new LocalStorageRepository().restoreBackup(raw);

  await assert.rejects(
    () => staleTab.saveState({
      ...staleSnapshot,
      settings: { ...staleSnapshot.settings, hostName: 'Stale tab write' },
    }),
    (error: unknown) =>
      error instanceof RepositoryStorageError && error.operation === 'conflict'
  );
  assert.equal(JSON.parse(behavior.value!).settings.hostName, 'Restored host');
  assert.equal(JSON.parse(behavior.value!)._revision, 4);
});

test('Repository: deduplicates legacy cross-date duplicate order IDs on load while keeping earliest record ID', () => {
  const seed = createSeedDataset();
  const originalPm1 = seed.orders.find((o) => o.id === 'PM-0001')!;
  const collidedPm1 = {
    ...originalPm1,
    date: '2026-12-08',
    createdAt: new Date(Date.parse(originalPm1.createdAt) + 86_400_000).toISOString(),
    updatedAt: new Date(Date.parse(originalPm1.createdAt) + 86_400_000).toISOString(),
  };
  const snapshotWithCollision = {
    buyers: seed.buyers,
    orders: [collidedPm1, ...seed.orders],
    windowResults: seed.windowResults,
    payments: [],
    settings: DEFAULT_SETTINGS,
  };
  const behavior: StorageBehavior = { value: JSON.stringify(snapshotWithCollision) };
  installStorage(behavior);

  const loaded = new LocalStorageRepository().loadState();
  const ids = loaded.orders.map((o) => o.id);
  assert.equal(new Set(ids).size, ids.length, 'all loaded order IDs must be unique');
  const keptOriginal = loaded.orders.find((o) => o.id === 'PM-0001');
  assert.equal(keptOriginal?.date, originalPm1.date);
  const rekeyedNewer = loaded.orders.find((o) => o.date === '2026-12-08' && o.session === 'PM_1630');
  assert.ok(rekeyedNewer && rekeyedNewer.id !== 'PM-0001');
});
