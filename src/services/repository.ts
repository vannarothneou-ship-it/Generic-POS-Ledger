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

export type PersistenceIssueCode =
  | 'STORAGE_UNAVAILABLE'
  | 'CORRUPT_STORED_DATA'
  | 'STORAGE_QUOTA_EXCEEDED'
  | 'STORAGE_WRITE_FAILED';

export interface PersistenceIssue {
  code: PersistenceIssueCode;
  message: string;
  messageKm: string;
}

export interface LoadStateResult {
  state: AppStateSnapshot;
  issue: PersistenceIssue | null;
}

export type SaveStateResult =
  | { ok: true }
  | { ok: false; issue: PersistenceIssue };

export interface StorageRepository {
  loadState(): LoadStateResult;
  saveState(state: AppStateSnapshot): SaveStateResult;
  resetToDemo(): AppStateSnapshot;
}

const STORAGE_KEY = 'chnaot_pos_ledger_pro_v1';

function createInitialState(): AppStateSnapshot {
  const seed = createSeedDataset();
  return {
    ...seed,
    settings: DEFAULT_SETTINGS,
  };
}

function createPersistenceIssue(
  code: PersistenceIssueCode,
  message: string,
  messageKm: string
): PersistenceIssue {
  return { code, message, messageKm };
}

function isQuotaExceededError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null || !('name' in error)) {
    return false;
  }

  const errorName = String(error.name);
  return errorName === 'QuotaExceededError' || errorName === 'NS_ERROR_DOM_QUOTA_REACHED';
}

function migratePostId(p: string): PostId {
  if (p === 'HO' || p === 'F') return 'F';
  if (p === 'A' || p === 'B' || p === 'C' || p === 'D') return p;
  return 'F';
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
      F: rawPosts.F ?? rawPosts.HO ?? { twoDigit: '', threeDigit: '' },
      A: rawPosts.A ?? { twoDigit: '', threeDigit: '' },
      B: rawPosts.B ?? { twoDigit: '', threeDigit: '' },
      C: rawPosts.C ?? { twoDigit: '', threeDigit: '' },
      D: rawPosts.D ?? { twoDigit: '', threeDigit: '' },
    };
    out[k] = {
      ...rec,
      posts: migratedPosts,
    };
  }
  return out;
}

export class LocalStorageRepository implements StorageRepository {
  loadState(): LoadStateResult {
    let raw: string | null;

    try {
      raw = localStorage.getItem(STORAGE_KEY);
    } catch {
      return {
        state: createInitialState(),
        issue: createPersistenceIssue(
          'STORAGE_UNAVAILABLE',
          'Browser storage is unavailable. This session is temporary and changes will not be saved.',
          'មិនអាចប្រើកន្លែងផ្ទុកទិន្នន័យ Browser បានទេ។ សម័យប្រើប្រាស់នេះជាបណ្ដោះអាសន្ន ហើយការផ្លាស់ប្ដូរនឹងមិនត្រូវបានរក្សាទុកទេ។'
        ),
      };
    }

    if (!raw) {
      return { state: createInitialState(), issue: null };
    }

    try {
      const parsed = JSON.parse(raw) as Partial<AppStateSnapshot>;
      if (
        !Array.isArray(parsed.buyers) ||
        !Array.isArray(parsed.tickets) ||
        !parsed.drawResults ||
        typeof parsed.drawResults !== 'object' ||
        !parsed.settings ||
        typeof parsed.settings !== 'object'
      ) {
        throw new Error('Stored application data has an invalid structure.');
      }

      const migratedBuyers = [...parsed.buyers];
      const existingTickets = migrateTickets(parsed.tickets);
      const existingDraws = migrateDrawResults(parsed.drawResults);

      // Backfill 30-day historical seed data & Walk-in buyer for existing users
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
        state: {
          buyers: migratedBuyers,
          tickets: existingTickets,
          drawResults: existingDraws,
          payments: Array.isArray(parsed.payments) ? parsed.payments : [],
          settings: { ...DEFAULT_SETTINGS, ...parsed.settings },
        },
        issue: null,
      };
    } catch {
      return {
        state: createInitialState(),
        issue: createPersistenceIssue(
          'CORRUPT_STORED_DATA',
          'Saved data could not be read. Your existing stored data has been left untouched; this session is temporary.',
          'មិនអាចអានទិន្នន័យដែលបានរក្សាទុកបានទេ។ ទិន្នន័យចាស់ត្រូវបានទុកដដែល ហើយសម័យប្រើប្រាស់នេះជាបណ្ដោះអាសន្ន។'
        ),
      };
    }
  }

  saveState(state: AppStateSnapshot): SaveStateResult {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      return { ok: true };
    } catch (error) {
      if (isQuotaExceededError(error)) {
        return {
          ok: false,
          issue: createPersistenceIssue(
            'STORAGE_QUOTA_EXCEEDED',
            'Browser storage is full. Your latest changes have not been saved.',
            'កន្លែងផ្ទុកទិន្នន័យ Browser ពេញហើយ។ ការផ្លាស់ប្ដូរចុងក្រោយមិនត្រូវបានរក្សាទុកទេ។'
          ),
        };
      }

      return {
        ok: false,
        issue: createPersistenceIssue(
          'STORAGE_WRITE_FAILED',
          'Unable to save changes to browser storage. Your latest changes have not been saved.',
          'មិនអាចរក្សាទុកការផ្លាស់ប្ដូរទៅកន្លែងផ្ទុកទិន្នន័យ Browser បានទេ។ ការផ្លាស់ប្ដូរចុងក្រោយមិនត្រូវបានរក្សាទុកទេ។'
        ),
      };
    }
  }

  resetToDemo(): AppStateSnapshot {
    const fresh = createInitialState();
    this.saveState(fresh);
    return fresh;
  }
}

export const repository: StorageRepository = new LocalStorageRepository();
