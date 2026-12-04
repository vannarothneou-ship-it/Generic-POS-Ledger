import assert from 'node:assert/strict';
import test from 'node:test';
import { createSeedDataset, DEFAULT_SETTINGS } from '../data/seedData';
import { LocalStorageRepository } from './repository';

const STORAGE_KEY = 'chnaot_pos_ledger_pro_v1';

function createSnapshot() {
  return { ...createSeedDataset(), settings: DEFAULT_SETTINGS };
}

class MemoryStorage implements Storage {
  private values = new Map<string, string>();
  readable = true;
  writeError: Error | null = null;

  get length(): number {
    return this.values.size;
  }

  clear(): void {
    this.values.clear();
  }

  getItem(key: string): string | null {
    if (!this.readable) throw new Error('Storage unavailable');
    return this.values.get(key) ?? null;
  }

  key(index: number): string | null {
    return Array.from(this.values.keys())[index] ?? null;
  }

  removeItem(key: string): void {
    this.values.delete(key);
  }

  setItem(key: string, value: string): void {
    if (this.writeError) throw this.writeError;
    this.values.set(key, String(value));
  }
}

function withStorage<T>(storage: Storage, run: () => T): T {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: storage,
  });

  try {
    return run();
  } finally {
    if (previous) {
      Object.defineProperty(globalThis, 'localStorage', previous);
    } else {
      Reflect.deleteProperty(globalThis, 'localStorage');
    }
  }
}

test('reports unavailable browser storage without attempting a write', () => {
  const storage = new MemoryStorage();
  storage.readable = false;

  withStorage(storage, () => {
    const result = new LocalStorageRepository().loadState();
    assert.equal(result.issue?.code, 'STORAGE_UNAVAILABLE');
    assert.ok(result.state.buyers.length > 0);
    assert.equal(storage.length, 0);
  });
});

test('preserves malformed stored JSON and reports corruption', () => {
  const storage = new MemoryStorage();
  storage.setItem(STORAGE_KEY, '{malformed');

  withStorage(storage, () => {
    const result = new LocalStorageRepository().loadState();
    assert.equal(result.issue?.code, 'CORRUPT_STORED_DATA');
    assert.equal(storage.getItem(STORAGE_KEY), '{malformed');
  });
});

test('reports quota errors as failed saves', () => {
  const storage = new MemoryStorage();
  storage.writeError = new DOMException('Storage full', 'QuotaExceededError');

  withStorage(storage, () => {
    const result = new LocalStorageRepository().saveState(createSeedDataset());
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.issue.code, 'STORAGE_QUOTA_EXCEEDED');
    }
  });
});

test('loads valid existing data', () => {
  const storage = new MemoryStorage();
  const seed = createSeedDataset();
  storage.setItem(STORAGE_KEY, JSON.stringify(seed));

  withStorage(storage, () => {
    const result = new LocalStorageRepository().loadState();
    assert.equal(result.issue, null);
    assert.equal(result.state.buyers.length, seed.buyers.length);
    assert.equal(result.state.payments.length, seed.payments.length);
  });
});

test('backfills missing optional fields and settings defaults', () => {
  const storage = new MemoryStorage();
  type LegacySnapshot = {
    tickets: Array<{ id: string; lines: Array<Record<string, unknown>> }>;
    payments?: unknown[];
    settings: Record<string, unknown>;
  };
  const legacy = JSON.parse(JSON.stringify(createSeedDataset())) as LegacySnapshot;
  const firstTicket = legacy.tickets.find((ticket) => ticket.lines.length > 0);
  assert.ok(firstTicket);
  const firstLine = firstTicket.lines[0];
  assert.ok(firstLine);
  delete firstLine.currency;
  delete firstLine.originalAmount;
  delete legacy.payments;
  legacy.settings = { hostName: legacy.settings.hostName };
  storage.setItem(STORAGE_KEY, JSON.stringify(legacy));

  withStorage(storage, () => {
    const result = new LocalStorageRepository().loadState();
    assert.equal(result.issue, null);
    assert.equal(result.state.payments.length, 0);
    assert.ok(result.state.settings.themeMode);
    const migratedLine = result.state.tickets.find((ticket) => ticket.id === firstTicket.id)?.lines[0];
    assert.equal(migratedLine?.currency, 'KHR');
    assert.ok(typeof migratedLine?.originalAmount === 'number');
  });
});

test('preserves the existing draw-result migration behavior', () => {
  const storage = new MemoryStorage();
  type LegacyDraw = {
    key: string;
    posts: Record<string, unknown>;
  };
  type LegacySnapshot = {
    drawResults: Record<string, LegacyDraw>;
  };
  const legacy = JSON.parse(JSON.stringify(createSeedDataset())) as LegacySnapshot;
  const draw = Object.values(legacy.drawResults)[0];
  assert.ok(draw);
  const posts = draw.posts as Record<string, unknown>;
  posts.HO = { twoDigit: '12', threeDigit: '123' };
  delete posts.F;
  storage.setItem(STORAGE_KEY, JSON.stringify(legacy));

  withStorage(storage, () => {
    const result = new LocalStorageRepository().loadState();
    assert.equal(result.issue, null);
    const migratedDraw = result.state.drawResults[draw.key];
    assert.deepEqual(migratedDraw.posts.F, { twoDigit: '12', threeDigit: '123' });
  });
});

test('can load stored data after browser storage becomes available again', () => {
  const storage = new MemoryStorage();
  storage.readable = false;
  const seed = createSeedDataset();

  withStorage(storage, () => {
    const repository = new LocalStorageRepository();
    const unavailable = repository.loadState();
    assert.equal(unavailable.issue?.code, 'STORAGE_UNAVAILABLE');

    storage.readable = true;
    storage.setItem(STORAGE_KEY, JSON.stringify(seed));
    const recovered = repository.loadState();
    assert.equal(recovered.issue, null);
    assert.equal(recovered.state.buyers.length, seed.buyers.length);
  });
});
