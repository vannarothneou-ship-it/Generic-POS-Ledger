import {
  AppSettings,
  BuyerProfile,
  DrawPostMap,
  DrawResultRecord,
  LedgerPayment,
  PostId,
  Ticket,
  TicketLine,
} from '../types/lottery';
import { createSeedDataset, DEFAULT_SETTINGS } from '../data/seedData';

export interface AppStateSnapshot {
  buyers: BuyerProfile[];
  tickets: Ticket[];
  drawResults: Record<string, DrawResultRecord>;
  payments: LedgerPayment[];
  settings: AppSettings;
}

export interface StorageRepository {
  loadState(): AppStateSnapshot;
  saveState(state: AppStateSnapshot): void;
  resetToDemo(): AppStateSnapshot;
}

export type RepositoryStorageOperation = 'read' | 'parse' | 'validate' | 'write';

export class RepositoryStorageError extends Error {
  readonly operation: RepositoryStorageOperation;
  readonly originalError?: unknown;

  constructor(
    operation: RepositoryStorageOperation,
    message: string,
    originalError?: unknown
  ) {
    super(message);
    this.name = 'RepositoryStorageError';
    this.operation = operation;
    this.originalError = originalError;
  }
}

const STORAGE_KEY = 'generic_pos_pro_v2';

function migratePostId(p: string): PostId {
  if (p === 'HO' || p === 'ហូ') return 'HO';
  if (p === 'F' || p === 'A' || p === 'B' || p === 'C' || p === 'D') return p;
  return 'A';
}

function migrateTickets(tickets: Ticket[]): Ticket[] {
  return tickets.map((t) => ({
    ...t,
    lines: t.lines.map((l): TicketLine => {
      const rawPosts = (l.posts as unknown as string[]).map(migratePostId);
      const uniquePosts = Array.from(new Set(rawPosts));
      return {
        ...l,
        posts: uniquePosts,
        currency: l.currency ?? 'KHR',
        originalAmount: l.originalAmount ?? l.unitBetKHR,
      };
    }),
  }));
}

function migrateDrawResults(
  drawResults: Record<string, DrawResultRecord>
): Record<string, DrawResultRecord> {
  const out: Record<string, DrawResultRecord> = {};
  for (const [k, rec] of Object.entries(drawResults)) {
    const rawPosts = rec.posts as unknown as Record<
      string,
      { twoDigit: string; threeDigit: string }
    >;
    const migratedPosts: DrawPostMap = {
      HO: rawPosts.HO ?? { twoDigit: '', threeDigit: '' },
      A: rawPosts.A ?? { twoDigit: '', threeDigit: '' },
      B: rawPosts.B ?? { twoDigit: '', threeDigit: '' },
      C: rawPosts.C ?? { twoDigit: '', threeDigit: '' },
      D: rawPosts.D ?? { twoDigit: '', threeDigit: '' },
      F: rawPosts.F ?? { twoDigit: '', threeDigit: '' },
    };
    out[k] = {
      ...rec,
      posts: migratedPosts,
    };
  }
  return out;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isAppStateSnapshot(value: unknown): value is Partial<AppStateSnapshot> & {
  buyers: BuyerProfile[];
  tickets: Ticket[];
  drawResults: Record<string, DrawResultRecord>;
  settings: AppSettings;
} {
  if (!isRecord(value)) return false;
  return (
    Array.isArray(value.buyers) &&
    Array.isArray(value.tickets) &&
    isRecord(value.drawResults) &&
    isRecord(value.settings) &&
    (value.payments === undefined || Array.isArray(value.payments))
  );
}

export class LocalStorageRepository implements StorageRepository {
  loadState(): AppStateSnapshot {
    let raw: string | null;
    try {
      raw = localStorage.getItem(STORAGE_KEY);
    } catch (error) {
      throw new RepositoryStorageError(
        'read',
        'Unable to read saved application data. Your existing data has not been replaced.',
        error
      );
    }

    if (raw === null) {
      const seed = createSeedDataset();
      const initial: AppStateSnapshot = {
        ...seed,
        settings: DEFAULT_SETTINGS,
      };
      // Initial demo data is written only when this storage key does not exist.
      this.saveState(initial);
      return initial;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      throw new RepositoryStorageError(
        'parse',
        'Saved application data is not valid JSON. It was left untouched for recovery.',
        error
      );
    }

    if (!isAppStateSnapshot(parsed)) {
      throw new RepositoryStorageError(
        'validate',
        'Saved application data has an invalid structure. It was left untouched for recovery.'
      );
    }

    try {
      const migratedBuyers = [...parsed.buyers];
      const existingTickets = migrateTickets(parsed.tickets);
      const existingDraws = migrateDrawResults(parsed.drawResults);

      // Backfill 30-day historical seed data & Walk-in buyer for existing users.
      // Kept unchanged in this phase to avoid altering existing migration behavior.
      const seed = createSeedDataset();
      const hasWalkin = migratedBuyers.some((b) => b.id === 'b_walkin');
      if (!hasWalkin) {
        const walkin = seed.buyers.find((b) => b.id === 'b_walkin');
        if (walkin) migratedBuyers.unshift(walkin);
      }

      const existingTicketIds = new Set(existingTickets.map((t) => t.id));
      for (const [drawKey, drawVal] of Object.entries(seed.drawResults)) {
        if (!existingDraws[drawKey]) {
          existingDraws[drawKey] = drawVal;
        }
      }
      for (const seedTicket of seed.tickets) {
        if (seedTicket.id.includes('-H') && !existingTicketIds.has(seedTicket.id)) {
          existingTickets.push(seedTicket);
        }
      }

      return {
        buyers: migratedBuyers,
        tickets: existingTickets,
        drawResults: existingDraws,
        payments: Array.isArray(parsed.payments) ? parsed.payments : [],
        settings: { ...DEFAULT_SETTINGS, ...parsed.settings },
      };
    } catch (error) {
      if (error instanceof RepositoryStorageError) throw error;
      throw new RepositoryStorageError(
        'validate',
        'Saved application data could not be migrated safely. The original data was left untouched.',
        error
      );
    }
  }

  saveState(state: AppStateSnapshot): void {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (error) {
      throw new RepositoryStorageError(
        'write',
        'Unable to save application data. Your changes may not have been persisted.',
        error
      );
    }
  }

  resetToDemo(): AppStateSnapshot {
    const seed = createSeedDataset();
    const fresh: AppStateSnapshot = {
      ...seed,
      settings: DEFAULT_SETTINGS,
    };
    this.saveState(fresh);
    return fresh;
  }
}

export const repository: StorageRepository = new LocalStorageRepository();
