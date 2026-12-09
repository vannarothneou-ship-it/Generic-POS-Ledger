import type { AppStateSnapshot } from './repository';

export type OutboxOperation =
  | 'SAVE_ORDER'
  | 'VOID_ORDER'
  | 'RECORD_COLLECTION'
  | 'UPSERT_BUYER'
  | 'MARK_CLAIMED'
  | 'SAVE_WINDOW_RESULT';

export interface OutboxMutation {
  id: string;
  idempotencyKey: string;
  entityId: string;
  operation: OutboxOperation;
  payload: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
  retryCount: number;
  lastError?: string;
}

export function generateClientMutationUuid(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return `mut_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export function createOutboxMutation(
  entityId: string,
  operation: OutboxOperation,
  payload: Record<string, unknown>,
  nowISO = new Date().toISOString()
): OutboxMutation {
  const uuid = generateClientMutationUuid();
  return {
    id: uuid,
    idempotencyKey: `${operation.toLowerCase()}_${uuid}`,
    entityId,
    operation,
    payload,
    createdAt: nowISO,
    updatedAt: nowISO,
    retryCount: 0,
  };
}

const DB_NAME = 'generic_pos_ledger_idb_v1';
const DB_VERSION = 1;
const SNAPSHOT_STORE = 'snapshots';
const OUTBOX_STORE = 'sync_outbox';
const PRIMARY_SNAPSHOT_KEY = 'primary';

function hasIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined';
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!hasIndexedDb()) {
      reject(new Error('IndexedDB is unavailable in this environment.'));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(SNAPSHOT_STORE)) {
        db.createObjectStore(SNAPSHOT_STORE);
      }
      if (!db.objectStoreNames.contains(OUTBOX_STORE)) {
        const store = db.createObjectStore(OUTBOX_STORE, { keyPath: 'id' });
        store.createIndex('createdAt', 'createdAt', { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Failed to open IndexedDB.'));
  });
}

function runTx<T>(
  storeName: string,
  mode: IDBTransactionMode,
  action: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
  return openDatabase().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(storeName, mode);
        const store = tx.objectStore(storeName);
        const req = action(store);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error ?? new Error(`IndexedDB ${storeName} request failed.`));
        tx.oncomplete = () => db.close();
        tx.onerror = () => {
          db.close();
          reject(tx.error ?? new Error(`IndexedDB ${storeName} transaction failed.`));
        };
      })
  );
}

/**
 * Zero-dependency IndexedDB persistence for local-first POS snapshots and
 * a crash-safe offline sync outbox that survives tab reloads.
 */
export const indexedDbStore = {
  isSupported(): boolean {
    return hasIndexedDb();
  },

  async saveSnapshot(snapshot: AppStateSnapshot): Promise<void> {
    if (!hasIndexedDb()) return;
    await runTx(SNAPSHOT_STORE, 'readwrite', (store) =>
      store.put({ savedAt: new Date().toISOString(), snapshot }, PRIMARY_SNAPSHOT_KEY)
    );
  },

  async loadSnapshot(): Promise<AppStateSnapshot | null> {
    if (!hasIndexedDb()) return null;
    const record = await runTx<{ savedAt: string; snapshot: AppStateSnapshot } | undefined>(
      SNAPSHOT_STORE,
      'readonly',
      (store) => store.get(PRIMARY_SNAPSHOT_KEY)
    );
    return record?.snapshot ?? null;
  },

  async enqueueMutation(mutation: OutboxMutation): Promise<void> {
    if (!hasIndexedDb()) return;
    await runTx(OUTBOX_STORE, 'readwrite', (store) => store.put(mutation));
  },

  async listMutations(): Promise<OutboxMutation[]> {
    if (!hasIndexedDb()) return [];
    const items = await runTx<OutboxMutation[]>(OUTBOX_STORE, 'readonly', (store) =>
      store.getAll()
    );
    return items.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  },

  async removeMutation(id: string): Promise<void> {
    if (!hasIndexedDb()) return;
    await runTx(OUTBOX_STORE, 'readwrite', (store) => store.delete(id));
  },

  async clearOutbox(): Promise<void> {
    if (!hasIndexedDb()) return;
    await runTx(OUTBOX_STORE, 'readwrite', (store) => store.clear());
  },
};
