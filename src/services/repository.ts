import {
  AppSettings,
  BuyerProfile,
  DrawResultRecord,
  LedgerPayment,
  Ticket,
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

const STORAGE_KEY = 'chnaot_pos_ledger_pro_v1';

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
          return {
            buyers: parsed.buyers,
            tickets: parsed.tickets,
            drawResults: parsed.drawResults,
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
