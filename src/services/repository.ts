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

export class LocalStorageRepository implements StorageRepository {
  loadState(): AppStateSnapshot {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<AppStateSnapshot>;
        if (
          Array.isArray(parsed.buyers) &&
          Array.isArray(parsed.tickets) &&
          parsed.drawResults &&
          parsed.settings
        ) {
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
            buyers: migratedBuyers,
            tickets: existingTickets,
            drawResults: existingDraws,
            payments: Array.isArray(parsed.payments) ? parsed.payments : [],
            settings: { ...DEFAULT_SETTINGS, ...parsed.settings },
          };
        }
      }
    } catch {
      // Fallback to fresh seed data if storage is unavailable or corrupted
    }
    const seed = createSeedDataset();
    const initial: AppStateSnapshot = {
      ...seed,
      settings: DEFAULT_SETTINGS,
    };
    this.saveState(initial);
    return initial;
  }

  saveState(state: AppStateSnapshot): void {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Ignore storage quota errors gracefully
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
