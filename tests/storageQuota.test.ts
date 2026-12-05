import test from 'node:test';
import assert from 'node:assert/strict';

import { LocalStorageRepository, RepositoryStorageError, STORAGE_KEY } from '../src/services/repository.ts';

test('Repository: classifies browser quota exhaustion and preserves the previous value', async () => {
  let value: string | null = null;
  let quotaExceeded = false;
  const storage = {
    get length() { return value === null ? 0 : 1; },
    clear() { value = null; },
    getItem(key: string) { return key === STORAGE_KEY ? value : null; },
    key(index: number) { return index === 0 && value !== null ? STORAGE_KEY : null; },
    removeItem(key: string) { if (key === STORAGE_KEY) value = null; },
    setItem(key: string, next: string) {
      if (quotaExceeded) {
        const error = new Error('storage full');
        error.name = 'QuotaExceededError';
        throw error;
      }
      if (key === STORAGE_KEY) value = next;
    },
  } as Storage;
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage });

  try {
    const repository = new LocalStorageRepository();
    const snapshot = repository.loadState();
    const before = value;
    quotaExceeded = true;

    await assert.rejects(
      () => repository.saveState(snapshot),
      (error: unknown) =>
        error instanceof RepositoryStorageError &&
        error.operation === 'quota' &&
        /storage is full/i.test(error.message)
    );
    assert.equal(value, before, 'failed quota write must not replace the previous snapshot');
  } finally {
    if (descriptor) Object.defineProperty(globalThis, 'localStorage', descriptor);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  }
});
