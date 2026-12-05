import type {
  InventoryBalance,
  RegisterSession,
  RetailPayment,
  RetailProduct,
  RetailSale,
  StockMovement,
} from './types';
import {
  RetailValidationError,
  validateInventoryBalance,
  validateRegisterSession,
  validateRetailPayment,
  validateRetailSale,
  validateStockMovement,
  validateUniqueProductSkus,
} from './validation';

export const RETAIL_STORAGE_KEY = 'generic_pos_retail_v1';
export const RETAIL_BACKUP_FORMAT = 'generic-pos-retail-backup' as const;
export const RETAIL_SCHEMA_VERSION = 1 as const;

export interface RetailPersistenceState {
  schemaVersion: typeof RETAIL_SCHEMA_VERSION;
  products: RetailProduct[];
  inventory: InventoryBalance[];
  stockMovements: StockMovement[];
  sales: RetailSale[];
  payments: RetailPayment[];
  registerSessions: RegisterSession[];
}

export interface RetailStorageEnvelope {
  schemaVersion: typeof RETAIL_SCHEMA_VERSION;
  revision: number;
  state: RetailPersistenceState;
}

export interface RetailBackupEnvelope {
  format: typeof RETAIL_BACKUP_FORMAT;
  version: typeof RETAIL_SCHEMA_VERSION;
  exportedAt: string;
  state: RetailPersistenceState;
}

export type RetailStorageOperation = 'read' | 'parse' | 'validate' | 'write' | 'conflict';

export class RetailPersistenceError extends Error {
  readonly operation: RetailStorageOperation;
  readonly originalError?: unknown;

  constructor(operation: RetailStorageOperation, message: string, originalError?: unknown) {
    super(message);
    this.name = 'RetailPersistenceError';
    this.operation = operation;
    this.originalError = originalError;
  }
}

export interface RetailStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function createEmptyRetailState(): RetailPersistenceState {
  return {
    schemaVersion: RETAIL_SCHEMA_VERSION,
    products: [],
    inventory: [],
    stockMovements: [],
    sales: [],
    payments: [],
    registerSessions: [],
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isValidDate(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value));
}

function assertUniqueIds(items: readonly { id: string }[], label: string): void {
  const ids = new Set<string>();
  for (const item of items) {
    if (ids.has(item.id)) throw new RetailValidationError(`${label} IDs must be unique.`);
    ids.add(item.id);
  }
}

export function validateRetailState(value: unknown): asserts value is RetailPersistenceState {
  if (!isRecord(value) || value.schemaVersion !== RETAIL_SCHEMA_VERSION) {
    throw new RetailValidationError('Retail state schema version is unsupported.');
  }
  const collections = ['products', 'inventory', 'stockMovements', 'sales', 'payments', 'registerSessions'] as const;
  for (const key of collections) {
    if (!Array.isArray(value[key])) throw new RetailValidationError(`Retail ${key} must be an array.`);
  }

  const state = value as unknown as RetailPersistenceState;
  validateUniqueProductSkus(state.products);
  assertUniqueIds(state.products, 'Product');
  assertUniqueIds(state.stockMovements, 'Stock movement');
  assertUniqueIds(state.sales, 'Sale');
  assertUniqueIds(state.payments, 'Payment');
  assertUniqueIds(state.registerSessions, 'Register session');

  const productById = new Map(state.products.map((product) => [product.id, product]));
  const inventoryKeys = new Set<string>();
  for (const balance of state.inventory) {
    validateInventoryBalance(balance);
    if (!productById.has(balance.productId)) {
      throw new RetailValidationError(`Inventory references missing product ${balance.productId}.`);
    }
    const key = `${balance.productId}\u0000${balance.locationId}`;
    if (inventoryKeys.has(key)) throw new RetailValidationError('Inventory product/location pairs must be unique.');
    inventoryKeys.add(key);
  }

  for (const movement of state.stockMovements) {
    validateStockMovement(movement);
    if (!productById.has(movement.productId)) {
      throw new RetailValidationError(`Stock movement references missing product ${movement.productId}.`);
    }
  }

  const saleById = new Map<string, RetailSale>();
  for (const sale of state.sales) {
    validateRetailSale(sale);
    saleById.set(sale.id, sale);
    for (const line of sale.lines) {
      const product = productById.get(line.productId);
      if (!product) throw new RetailValidationError(`Sale ${sale.id} references missing product ${line.productId}.`);
      if (product.currency !== sale.currency) {
        throw new RetailValidationError(`Sale ${sale.id} currency does not match product ${product.id}.`);
      }
    }
  }

  const paidBySale = new Map<string, number>();
  for (const payment of state.payments) {
    validateRetailPayment(payment);
    const sale = saleById.get(payment.saleId);
    if (!sale) throw new RetailValidationError(`Payment ${payment.id} references missing sale ${payment.saleId}.`);
    if (sale.currency !== payment.currency) {
      throw new RetailValidationError(`Payment ${payment.id} currency does not match its sale.`);
    }
    const paid = (paidBySale.get(sale.id) ?? 0) + payment.amountMinor;
    if (!Number.isSafeInteger(paid) || paid > sale.totalMinor) {
      throw new RetailValidationError(`Payments exceed the total for sale ${sale.id}.`);
    }
    paidBySale.set(sale.id, paid);
  }

  const openRegisters = new Set<string>();
  for (const session of state.registerSessions) {
    validateRegisterSession(session);
    if (session.status === 'OPEN') {
      if (openRegisters.has(session.registerId)) {
        throw new RetailValidationError(`Register ${session.registerId} already has an open session.`);
      }
      openRegisters.add(session.registerId);
    }
  }
}

function parseJson(raw: string, label: string): unknown {
  try {
    return JSON.parse(raw) as unknown;
  } catch (error) {
    throw new RetailPersistenceError('parse', `${label} is not valid JSON.`, error);
  }
}

function validateEnvelope(value: unknown): RetailStorageEnvelope {
  if (
    !isRecord(value) ||
    value.schemaVersion !== RETAIL_SCHEMA_VERSION ||
    !Number.isSafeInteger(value.revision) ||
    (value.revision as number) < 0
  ) {
    throw new RetailPersistenceError('validate', 'Saved retail data has an unsupported envelope or revision.');
  }
  try {
    validateRetailState(value.state);
  } catch (error) {
    throw new RetailPersistenceError(
      'validate',
      error instanceof Error ? error.message : 'Saved retail data failed validation.',
      error
    );
  }
  return value as unknown as RetailStorageEnvelope;
}

function getBrowserStorage(): RetailStorage {
  if (typeof globalThis.localStorage === 'undefined') {
    throw new RetailPersistenceError('read', 'Browser storage is not available.');
  }
  return globalThis.localStorage;
}

export function serializeRetailBackup(
  state: RetailPersistenceState,
  exportedAt = new Date().toISOString()
): string {
  try {
    validateRetailState(state);
  } catch (error) {
    throw new TypeError(error instanceof Error ? error.message : 'Retail backup state is invalid.');
  }
  if (!isValidDate(exportedAt)) throw new TypeError('Retail backup export timestamp is invalid.');
  const envelope: RetailBackupEnvelope = {
    format: RETAIL_BACKUP_FORMAT,
    version: RETAIL_SCHEMA_VERSION,
    exportedAt,
    state,
  };
  return JSON.stringify(envelope, null, 2);
}

export function parseRetailBackup(raw: string): RetailBackupEnvelope {
  const parsed = parseJson(raw, 'Retail backup');
  if (
    !isRecord(parsed) ||
    parsed.format !== RETAIL_BACKUP_FORMAT ||
    parsed.version !== RETAIL_SCHEMA_VERSION ||
    !isValidDate(parsed.exportedAt)
  ) {
    throw new RetailPersistenceError('validate', 'Retail backup format or version is unsupported.');
  }
  try {
    validateRetailState(parsed.state);
  } catch (error) {
    throw new RetailPersistenceError(
      'validate',
      error instanceof Error ? error.message : 'Retail backup state is invalid.',
      error
    );
  }
  return parsed as unknown as RetailBackupEnvelope;
}

/**
 * Retail data is stored under a new, separate key. This repository deliberately
 * never reads, converts, overwrites, or deletes the legacy application key.
 */
export class RetailLocalStorageRepository {
  private lastRevision: number | null = null;
  private readonly storage: RetailStorage;

  constructor(storage?: RetailStorage) {
    this.storage = storage ?? getBrowserStorage();
  }

  loadState(): RetailPersistenceState {
    let raw: string | null;
    try {
      raw = this.storage.getItem(RETAIL_STORAGE_KEY);
    } catch (error) {
      throw new RetailPersistenceError('read', 'Unable to read retail data. Existing records were not changed.', error);
    }
    if (raw === null) {
      this.lastRevision = 0;
      return createEmptyRetailState();
    }
    const envelope = validateEnvelope(parseJson(raw, 'Saved retail data'));
    this.lastRevision = envelope.revision;
    return envelope.state;
  }

  saveState(state: RetailPersistenceState): void {
    try {
      validateRetailState(state);
    } catch (error) {
      throw new RetailPersistenceError(
        'validate',
        error instanceof Error ? error.message : 'Retail state failed validation.',
        error
      );
    }

    let currentRaw: string | null;
    try {
      currentRaw = this.storage.getItem(RETAIL_STORAGE_KEY);
    } catch (error) {
      throw new RetailPersistenceError('read', 'Unable to verify current retail data before saving.', error);
    }

    let currentRevision = 0;
    if (currentRaw !== null) {
      const current = validateEnvelope(parseJson(currentRaw, 'Saved retail data'));
      currentRevision = current.revision;
    }

    if (
      (this.lastRevision === null && currentRaw !== null) ||
      (this.lastRevision !== null && currentRevision !== this.lastRevision) ||
      (this.lastRevision !== null && currentRaw === null)
    ) {
      throw new RetailPersistenceError('conflict', 'Retail data changed in another tab or session. Reload before saving.');
    }
    if (currentRevision >= Number.MAX_SAFE_INTEGER) {
      throw new RetailPersistenceError('validate', 'Retail data revision reached its safe integer limit.');
    }

    const envelope: RetailStorageEnvelope = {
      schemaVersion: RETAIL_SCHEMA_VERSION,
      revision: currentRevision + 1,
      state,
    };
    try {
      this.storage.setItem(RETAIL_STORAGE_KEY, JSON.stringify(envelope));
      this.lastRevision = envelope.revision;
    } catch (error) {
      throw new RetailPersistenceError('write', 'Unable to save retail data. Existing records were not confirmed as changed.', error);
    }
  }

  restoreBackup(raw: string): RetailPersistenceState {
    const backup = parseRetailBackup(raw);
    let currentRaw: string | null;
    try {
      currentRaw = this.storage.getItem(RETAIL_STORAGE_KEY);
    } catch (error) {
      throw new RetailPersistenceError('read', 'Unable to inspect retail storage. The backup was not restored.', error);
    }

    let nextRevision = 1;
    if (currentRaw !== null) {
      const current = validateEnvelope(parseJson(currentRaw, 'Saved retail data'));
      if (current.revision >= Number.MAX_SAFE_INTEGER) {
        throw new RetailPersistenceError('validate', 'Retail data revision reached its safe integer limit.');
      }
      nextRevision = current.revision + 1;
    }
    const envelope: RetailStorageEnvelope = {
      schemaVersion: RETAIL_SCHEMA_VERSION,
      revision: nextRevision,
      state: backup.state,
    };
    try {
      this.storage.setItem(RETAIL_STORAGE_KEY, JSON.stringify(envelope));
      this.lastRevision = nextRevision;
    } catch (error) {
      throw new RetailPersistenceError('write', 'Unable to restore the retail backup. Existing data was not confirmed as changed.', error);
    }
    return backup.state;
  }
}
