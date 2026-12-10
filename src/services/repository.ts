import {
  AppSettings,
  BatchOrder,
  BuyerProfile,
  ChannelMatrixMap,
  isPostAllowedInSession,
  LedgerPayment,
  OrderLine,
  PM_STATION_REGIONS,
  PostId,
  RegionCycleColumn,
  RegionId,
  SESSION_CONFIGS,
  WindowReferenceRecord,
} from '../types/pos';
import {
  createSeedDataset,
  DEFAULT_LO_RULE_BY_SESSION,
  DEFAULT_SETTINGS,
} from '../data/seedData';
import { parseBackup } from './backup';

export interface AppStateSnapshot {
  buyers: BuyerProfile[];
  orders: BatchOrder[];
  windowResults: Record<string, WindowReferenceRecord>;
  payments: LedgerPayment[];
  settings: AppSettings;
}

export interface StorageRepository {
  loadState(): AppStateSnapshot;
  saveState(state: AppStateSnapshot): Promise<void>;
  resetToDemo(): Promise<AppStateSnapshot>;
  restoreBackup(raw: string): Promise<AppStateSnapshot>;
}

export type RepositoryStorageOperation = 'read' | 'parse' | 'validate' | 'write' | 'quota' | 'conflict';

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

export const STORAGE_KEY = 'generic_pos_pro_v2';
const STORAGE_WRITE_LOCK = `${STORAGE_KEY}:exclusive-write`;

function migratePostIds(rawPosts: unknown[]): PostId[] {
  const expanded: PostId[] = [];
  for (const item of rawPosts) {
    const p = String(item);
    if (p === 'HO' || p === 'ហូ') {
      expanded.push('F', 'I', 'N');
    } else if (p === 'A' || p === 'B' || p === 'C' || p === 'D' || p === 'F' || p === 'I' || p === 'N') {
      expanded.push(p);
    }
  }
  return expanded;
}

function migrateRegionId(r: string): RegionId | null {
  if (r === 'S1' || r === 'S2' || r === 'S3' || r === 'S4') return r;
  if (r === 'F') return 'S2';
  if (r === 'I') return 'S3';
  if (r === 'N') return 'S4';
  return null;
}

function deduplicateOrderIds(orders: BatchOrder[]): BatchOrder[] {
  const counts = new Map<string, number>();
  for (const order of orders) {
    counts.set(order.id, (counts.get(order.id) ?? 0) + 1);
  }
  const hasDuplicates = Array.from(counts.values()).some((count) => count > 1);
  if (!hasDuplicates) return orders;

  // Keep the earliest-created record for each duplicated ID so existing payment
  // allocations and rollover links stay attached to the original ticket.
  const keeperIndexById = new Map<string, number>();
  orders.forEach((order, index) => {
    const prevIdx = keeperIndexById.get(order.id);
    if (prevIdx === undefined) {
      keeperIndexById.set(order.id, index);
      return;
    }
    const prevCreated = Date.parse(orders[prevIdx].createdAt);
    const currCreated = Date.parse(order.createdAt);
    if (
      Number.isFinite(currCreated) &&
      (!Number.isFinite(prevCreated) || currCreated < prevCreated)
    ) {
      keeperIndexById.set(order.id, index);
    }
  });

  const usedIds = new Set(orders.map((o) => o.id));
  const maxNumByPrefix: Record<string, number> = { PM: 0, EV: 0 };
  for (const order of orders) {
    const m = order.id.match(/^(PM|EV)-(\d+)$/);
    if (m) {
      const p = m[1] as 'PM' | 'EV';
      const n = Number.parseInt(m[2], 10);
      if (n > maxNumByPrefix[p]) maxNumByPrefix[p] = n;
    }
  }

  return orders.map((order, index) => {
    if (keeperIndexById.get(order.id) === index) {
      return order;
    }
    const prefix = SESSION_CONFIGS[order.session]?.codePrefix ?? 'PM';
    let nextNum = (maxNumByPrefix[prefix] ?? 0) + 1;
    let nextId = `${prefix}-${String(nextNum).padStart(4, '0')}`;
    while (usedIds.has(nextId)) {
      nextNum += 1;
      nextId = `${prefix}-${String(nextNum).padStart(4, '0')}`;
    }
    maxNumByPrefix[prefix] = nextNum;
    usedIds.add(nextId);
    return { ...order, id: nextId };
  });
}

function migrateOrders(orders: BatchOrder[]): BatchOrder[] {
  const migrated = orders.map((o) => ({
    ...o,
    lines: o.lines.map((l): OrderLine => {
      const legacyLine = l as OrderLine & { standardRegions?: unknown };
      const rawPosts = migratePostIds(l.posts as unknown as unknown[])
        .filter((p): p is PostId => isPostAllowedInSession(p, o.session));
      const uniquePosts = Array.from(new Set(rawPosts));
      const allocationMode =
        (l.allocationMode as string | undefined) === 'STANDARD' ? 'LO' : l.allocationMode;
      const migratedLine: OrderLine = {
        ...l,
        allocationMode,
        posts: allocationMode === 'LO' ? [] : uniquePosts,
        currency: l.currency ?? 'KHR',
        originalAmount: l.originalAmount ?? l.unitRateKHR,
      };
      if (allocationMode === 'LO') {
        const validRegions = (l.loRegions ?? [])
          .map((r) => migrateRegionId(String(r)))
          .filter((r): r is RegionId => r !== null && PM_STATION_REGIONS.includes(r));
        migratedLine.loRegions = validRegions.length > 0 ? Array.from(new Set(validRegions)) : ['S1'];
      }
      if ('standardRegions' in legacyLine) {
        delete (migratedLine as OrderLine & { standardRegions?: unknown }).standardRegions;
      }
      return migratedLine;
    }),
  }));
  return deduplicateOrderIds(migrated);
}

function migrateWindowResults(
  windowResults: Record<string, WindowReferenceRecord>
): Record<string, WindowReferenceRecord> {
  const out: Record<string, WindowReferenceRecord> = {};
  for (const [k, rec] of Object.entries(windowResults)) {
    const rawPosts = rec.posts as unknown as Record<
      string,
      { twoDigit: string; threeDigit: string; twoDigits?: string[]; threeDigits?: string[] }
    >;
    const legacyHo = rawPosts['ហូ'] ?? rawPosts.HO ?? { twoDigit: '', threeDigit: '' };
    const migratedPosts: ChannelMatrixMap = {
      A: rawPosts.A ?? { twoDigit: '', threeDigit: '' },
      B: rawPosts.B ?? { twoDigit: '', threeDigit: '' },
      C: rawPosts.C ?? { twoDigit: '', threeDigit: '' },
      D: rawPosts.D ?? { twoDigit: '', threeDigit: '' },
      F: rawPosts.F ?? legacyHo,
      I: rawPosts.I ?? { twoDigit: '', threeDigit: '' },
      N: rawPosts.N ?? { twoDigit: '', threeDigit: '' },
      K: rawPosts.K ?? { twoDigit: '', threeDigit: '' },
      P: rawPosts.P ?? { twoDigit: '', threeDigit: '' },
      O: rawPosts.O ?? { twoDigit: '', threeDigit: '' },
      Z: rawPosts.Z ?? { twoDigit: '', threeDigit: '' },
    };
    let migratedRegions: Partial<Record<RegionId, RegionCycleColumn>> | undefined;
    if (rec.regions) {
      const rawRegions = rec.regions as Record<string, RegionCycleColumn | undefined>;
      const nextRegions: Partial<Record<RegionId, RegionCycleColumn>> = {};
      for (const [rawKey, col] of Object.entries(rawRegions)) {
        if (!col) continue;
        const rid = migrateRegionId(rawKey);
        if (!rid || nextRegions[rid]) continue;
        nextRegions[rid] = { ...col, id: rid };
      }
      if (Object.keys(nextRegions).length > 0) {
        migratedRegions = nextRegions;
      }
    }
    const cleaned = { ...rec } as WindowReferenceRecord & { finMappingMode?: unknown };
    delete cleaned.finMappingMode;
    out[k] = {
      ...cleaned,
      posts: migratedPosts,
      regions: migratedRegions,
    };
  }
  return out;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isQuotaExceededError(error: unknown): boolean {
  if (!isRecord(error)) return false;
  return (
    error.name === 'QuotaExceededError' ||
    error.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    error.code === 22 ||
    error.code === 1014
  );
}

function createStorageWriteError(message: string, error: unknown): RepositoryStorageError {
  if (isQuotaExceededError(error)) {
    return new RepositoryStorageError(
      'quota',
      'Browser storage is full. Your latest changes were not saved. Export a backup, then free browser storage before retrying.',
      error
    );
  }
  return new RepositoryStorageError('write', message, error);
}

function isAppStateSnapshot(value: unknown): value is Partial<AppStateSnapshot> & {
  buyers: BuyerProfile[];
  orders: BatchOrder[];
  windowResults: Record<string, WindowReferenceRecord>;
  settings: AppSettings;
} {
  if (!isRecord(value)) return false;
  return (
    Array.isArray(value.buyers) &&
    Array.isArray(value.orders) &&
    isRecord(value.windowResults) &&
    isRecord(value.settings) &&
    (value.payments === undefined || Array.isArray(value.payments))
  );
}

export class LocalStorageRepository implements StorageRepository {
  private lastRevision: number | null = null;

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
      // Both tabs create the same deterministic seed; subsequent writes are locked.
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...initial, _revision: 1 }));
        this.lastRevision = 1;
      } catch (error) {
        throw createStorageWriteError(
          'Unable to initialize application data. No saved records were replaced.',
          error
        );
      }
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

    const storedRevision = (parsed as Record<string, unknown>)._revision;
    if (
      storedRevision !== undefined &&
      (!Number.isSafeInteger(storedRevision) || (storedRevision as number) < 0)
    ) {
      throw new RepositoryStorageError(
        'validate',
        'Saved application data has invalid revision metadata. It was left untouched for recovery.'
      );
    }
    this.lastRevision = typeof storedRevision === 'number' ? storedRevision : 0;

    try {
      const migratedBuyers = [...parsed.buyers];
      const existingOrders = migrateOrders(parsed.orders);
      const existingWindows = migrateWindowResults(parsed.windowResults);

      // Backfill 30-day historical seed data & Walk-in customer for existing users.
      const seed = createSeedDataset();
      const hasWalkin = migratedBuyers.some((b) => b.id === 'b_walkin');
      if (!hasWalkin) {
        const walkin = seed.buyers.find((b) => b.id === 'b_walkin');
        if (walkin) migratedBuyers.unshift(walkin);
      }

      const existingOrderIds = new Set(existingOrders.map((o) => o.id));
      const hasLegacyTodayDemo =
        existingOrderIds.has('PM-0001') && !existingOrderIds.has('PM-0015');
      const HIGH_VOLUME_TODAY_IDS = new Set([
        'PM-0015',
        'PM-0016',
        'PM-0017',
        'PM-0018',
        'PM-0019',
        'PM-0020',
        'EV-0011',
        'EV-0012',
        'EV-0013',
        'EV-0014',
      ]);

      for (const [windowKey, windowVal] of Object.entries(seed.windowResults)) {
        if (!existingWindows[windowKey]) {
          existingWindows[windowKey] = windowVal;
        }
      }
      for (const seedOrder of seed.orders) {
        const isMonthlySeedOrder =
          seedOrder.id.includes('-H') || /^(PM|EV)-\d{6}-\d+$/.test(seedOrder.id);
        const isTodayVolumeUpgrade =
          hasLegacyTodayDemo && HIGH_VOLUME_TODAY_IDS.has(seedOrder.id);
        if ((isMonthlySeedOrder || isTodayVolumeUpgrade) && !existingOrderIds.has(seedOrder.id)) {
          existingOrders.push(seedOrder);
          existingOrderIds.add(seedOrder.id);
        }
      }

      const existingPayments = Array.isArray(parsed.payments) ? [...parsed.payments] : [];
      if (existingPayments.some((p) => p.id === 'pay_1')) {
        const existingPayIds = new Set(existingPayments.map((p) => p.id));
        for (const seedPayment of seed.payments) {
          if (!existingPayIds.has(seedPayment.id)) {
            existingPayments.push(seedPayment);
            existingPayIds.add(seedPayment.id);
          }
        }
      }

      const mergedSettings: AppSettings = {
        ...DEFAULT_SETTINGS,
        ...parsed.settings,
        riskAlertThresholdKHR:
          parsed.settings?.riskAlertThresholdKHR === 250_000
            ? DEFAULT_SETTINGS.riskAlertThresholdKHR
            : (parsed.settings?.riskAlertThresholdKHR ?? DEFAULT_SETTINGS.riskAlertThresholdKHR),
        maxAcceptableSessionLossKHR:
          parsed.settings?.maxAcceptableSessionLossKHR === 500_000
            ? DEFAULT_SETTINGS.maxAcceptableSessionLossKHR
            : (parsed.settings?.maxAcceptableSessionLossKHR ??
              DEFAULT_SETTINGS.maxAcceptableSessionLossKHR),
        loRuleConfig: {
          ...DEFAULT_SETTINGS.loRuleConfig!,
          ...(parsed.settings?.loRuleConfig ?? {}),
        },
        loRuleBySession: {
          PM_1630: {
            ...DEFAULT_LO_RULE_BY_SESSION.PM_1630,
            ...(parsed.settings?.loRuleBySession?.PM_1630 ?? {}),
          },
          EV_1830: {
            ...DEFAULT_LO_RULE_BY_SESSION.EV_1830,
            ...(parsed.settings?.loRuleBySession?.EV_1830 ?? {}),
          },
        },
      };

      return {
        buyers: migratedBuyers,
        orders: existingOrders,
        windowResults: existingWindows,
        payments: existingPayments,
        settings: mergedSettings,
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

  async saveState(state: AppStateSnapshot): Promise<void> {
    const write = async (): Promise<void> => {
    let currentRaw: string | null;
    try {
      currentRaw = localStorage.getItem(STORAGE_KEY);
    } catch (error) {
      throw new RepositoryStorageError(
        'read',
        'Unable to verify the latest saved data before writing. Your changes were not saved.',
        error
      );
    }

    let currentRevision = 0;
    if (currentRaw !== null) {
      try {
        const current: unknown = JSON.parse(currentRaw);
        if (!isRecord(current)) throw new Error('Invalid snapshot envelope');
        const revision = current._revision;
        if (revision !== undefined && (!Number.isSafeInteger(revision) || (revision as number) < 0)) {
          throw new Error('Invalid snapshot revision');
        }
        currentRevision = typeof revision === 'number' ? revision : 0;
      } catch (error) {
        throw new RepositoryStorageError(
          'conflict',
          'Saved data changed or became unreadable. Reload and reconcile before saving again.',
          error
        );
      }
    }

    if (
      (this.lastRevision === null && currentRaw !== null) ||
      (this.lastRevision !== null && (currentRaw === null || currentRevision !== this.lastRevision))
    ) {
      throw new RepositoryStorageError(
        'conflict',
        'Another tab or session changed the saved data. This tab is now read-only to prevent overwriting newer transactions. Reload before continuing.'
      );
    }

    if (currentRevision >= Number.MAX_SAFE_INTEGER) {
      throw new RepositoryStorageError(
        'validate',
        'Saved data revision has reached its safe limit. Export a backup and migrate storage before continuing.'
      );
    }
    const nextRevision = currentRevision + 1;
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ ...state, _revision: nextRevision })
      );
      this.lastRevision = nextRevision;
    } catch (error) {
      throw createStorageWriteError(
        'Unable to save application data. Your changes may not have been persisted.',
        error
      );
    }
    };

    // Web Locks serializes read/compare/write across tabs on supported browsers.
    // The revision check remains as a best-effort fallback where Web Locks is absent.
    if (typeof navigator !== 'undefined' && navigator.locks?.request) {
      await navigator.locks.request(STORAGE_WRITE_LOCK, write);
    } else {
      await write();
    }
  }

  async restoreBackup(raw: string): Promise<AppStateSnapshot> {
    const restore = async (): Promise<AppStateSnapshot> => {
      // Validate the complete backup before reading or mutating current storage.
      let snapshot: AppStateSnapshot;
      try {
        snapshot = parseBackup(raw).snapshot;
      } catch (error) {
        throw new RepositoryStorageError(
          'validate',
          error instanceof Error
            ? `Backup was rejected: ${error.message}`
            : 'Backup was rejected because its structure is invalid.',
          error
        );
      }

      let currentRaw: string | null;
      try {
        currentRaw = localStorage.getItem(STORAGE_KEY);
      } catch (error) {
        throw new RepositoryStorageError(
          'read',
          'Unable to inspect current storage. The backup was not restored and existing data was not replaced.',
          error
        );
      }

      // Restore is an explicit recovery action: malformed current data may be
      // replaced, but a readable revision is always advanced to invalidate stale tabs.
      let nextRevision = 1;
      if (currentRaw !== null) {
        try {
          const current: unknown = JSON.parse(currentRaw);
          if (isRecord(current)) {
            const revision = current._revision;
            if (
              Number.isSafeInteger(revision) &&
              (revision as number) >= 0
            ) {
              if ((revision as number) >= Number.MAX_SAFE_INTEGER) {
                throw new RepositoryStorageError(
                  'validate',
                  'Saved data revision has reached its safe limit. Export and reconcile storage before restoring.'
                );
              }
              nextRevision = (revision as number) + 1;
            }
          }
        } catch (error) {
          if (error instanceof RepositoryStorageError) throw error;
          // Explicit restore is also the recovery path for malformed local JSON.
        }
      }

      try {
        // A single localStorage key replacement is the commit point. setItem
        // either succeeds as one value or throws without partially changing it.
        localStorage.setItem(
          STORAGE_KEY,
          JSON.stringify({ ...snapshot, _revision: nextRevision })
        );
        this.lastRevision = nextRevision;
      } catch (error) {
        throw createStorageWriteError(
          'Backup validation passed, but storage could not commit the restore. Existing saved data was not confirmed as replaced.',
          error
        );
      }

      return snapshot;
    };

    if (typeof navigator !== 'undefined' && navigator.locks?.request) {
      return navigator.locks.request(STORAGE_WRITE_LOCK, restore);
    }
    return restore();
  }

  async resetToDemo(): Promise<AppStateSnapshot> {
    const reset = async (): Promise<AppStateSnapshot> => {
    const seed = createSeedDataset();
    const fresh: AppStateSnapshot = {
      ...seed,
      settings: DEFAULT_SETTINGS,
    };

    // This method is reached only after the operator explicitly confirms a
    // destructive demo reset. It must remain usable even when the old
    // snapshot is malformed or unreadable.
    let nextRevision = 1;
    let raw: string | null;
    try {
      raw = localStorage.getItem(STORAGE_KEY);
    } catch (error) {
      throw new RepositoryStorageError(
        'write',
        'Unable to access application storage for the confirmed demo reset.',
        error
      );
    }
    if (raw !== null) {
      try {
        const current: unknown = JSON.parse(raw);
        if (
          isRecord(current) &&
          Number.isSafeInteger(current._revision) &&
          (current._revision as number) >= 0
        ) {
          if ((current._revision as number) >= Number.MAX_SAFE_INTEGER) {
            throw new RepositoryStorageError(
              'validate',
              'Saved data revision has reached its safe limit. Export a backup before resetting storage.'
            );
          }
          nextRevision = (current._revision as number) + 1;
        }
      } catch (error) {
        if (error instanceof RepositoryStorageError) throw error;
        // A confirmed reset is the explicit recovery path for malformed JSON.
      }
    }
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...fresh, _revision: nextRevision }));
      this.lastRevision = nextRevision;
    } catch (error) {
      throw createStorageWriteError(
        'Unable to reset application data. Existing saved data has not been confirmed as replaced.',
        error
      );
    }
    return fresh;
    };

    if (typeof navigator !== 'undefined' && navigator.locks?.request) {
      return navigator.locks.request(STORAGE_WRITE_LOCK, reset);
    }
    return reset();
  }
}

export const repository: StorageRepository = new LocalStorageRepository();
