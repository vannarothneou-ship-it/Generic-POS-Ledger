import { RepositoryStorageError } from './repository';

export type SyncStatus = 'synced' | 'pending' | 'failed';

export interface SyncQueueSnapshot {
  status: SyncStatus;
  isOnline: boolean;
  pendingCount: number;
  lastSyncedAt: string | null;
  lastError: string | null;
  errorOperation: string | null;
  /** True when a conflict/validation error means writes must stop until reload. */
  fatalBlockingError: boolean;
}

interface QueuedTask {
  id: string;
  label: string;
  run: () => Promise<void>;
}

type Listener = (snapshot: SyncQueueSnapshot) => void;

const FATAL_OPERATIONS = new Set(['conflict', 'parse', 'validate']);

/**
 * Tiny write queue in front of the persistence layer.
 * - Tasks sharing an id are coalesced (latest wins), so rapid state changes
 *   never pile up stale snapshot writes.
 * - Offline tasks stay pending and flush automatically when back online.
 * - Failed tasks stay queued for `flush()` (retry). Conflicts stop all writes.
 */
export class SyncQueueController {
  private queue: QueuedTask[] = [];
  private online = true;
  private flushing: Promise<void> | null = null;
  private listeners = new Set<Listener>();
  private snapshot: SyncQueueSnapshot = {
    status: 'synced',
    isOnline: true,
    pendingCount: 0,
    lastSyncedAt: null,
    lastError: null,
    errorOperation: null,
    fatalBlockingError: false,
  };

  getSnapshot(): SyncQueueSnapshot {
    return this.snapshot;
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  setOnline(isOnline: boolean): void {
    if (this.online === isOnline) return;
    this.online = isOnline;
    this.update({});
    if (isOnline && this.queue.length > 0 && !this.snapshot.fatalBlockingError) {
      void this.flush();
    }
  }

  async enqueue(id: string, label: string, run: () => Promise<void>): Promise<void> {
    if (this.snapshot.fatalBlockingError) return;
    const task: QueuedTask = { id, label, run };
    const existing = this.queue.findIndex((t) => t.id === id);
    if (existing >= 0) {
      this.queue[existing] = task;
    } else {
      this.queue.push(task);
    }
    this.update({});
    if (this.online) {
      await this.flush();
    }
  }

  flush(): Promise<void> {
    if (this.flushing) return this.flushing;
    if (this.snapshot.fatalBlockingError || !this.online) return Promise.resolve();
    this.flushing = this.drain().finally(() => {
      this.flushing = null;
    });
    return this.flushing;
  }

  private async drain(): Promise<void> {
    while (this.queue.length > 0 && this.online) {
      const task = this.queue[0];
      try {
        await task.run();
        // A newer task with the same id may have replaced it while running.
        if (this.queue[0] === task) this.queue.shift();
        this.update({
          lastSyncedAt: new Date().toISOString(),
          lastError: null,
          errorOperation: null,
        });
      } catch (error) {
        const operation = error instanceof RepositoryStorageError ? error.operation : 'write';
        this.update({
          lastError: error instanceof Error ? error.message : 'Unable to save data.',
          errorOperation: operation,
          fatalBlockingError: FATAL_OPERATIONS.has(operation),
          forceFailed: true,
        });
        return;
      }
    }
    this.update({});
  }

  private update(
    patch: Partial<SyncQueueSnapshot> & { forceFailed?: boolean }
  ): void {
    const { forceFailed, ...rest } = patch;
    const next: SyncQueueSnapshot = { ...this.snapshot, ...rest };
    next.isOnline = this.online;
    next.pendingCount = this.queue.length;
    if (forceFailed || (next.lastError !== null && next.pendingCount > 0)) {
      next.status = 'failed';
    } else if (next.pendingCount > 0) {
      next.status = 'pending';
    } else {
      next.status = 'synced';
    }
    this.snapshot = next;
    this.listeners.forEach((listener) => listener(next));
  }
}
