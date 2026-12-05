import type { InventoryBalance, RetailProduct, StockMovement } from './types';
import type { RetailPersistenceState } from './persistence';
import { RetailValidationError, validateInventoryBalance, validateProduct, validateStockMovement } from './validation';

export interface ProductDraft {
  sku: string;
  name: string;
  barcode?: string;
  categoryId?: string;
  unit: string;
  currency: RetailProduct['currency'];
  unitPriceMinor: number;
}

export interface StockAdjustment {
  productId: string;
  locationId: string;
  quantityDelta: number;
  note?: string;
}

export function normalizeSku(value: string): string {
  return value.trim().toLocaleUpperCase('en');
}

export function assertUniqueProductIdentifiers(
  products: readonly RetailProduct[],
  candidate: Pick<RetailProduct, 'sku' | 'barcode'>,
  excludingId?: string
): void {
  const sku = normalizeSku(candidate.sku);
  const barcode = candidate.barcode?.trim();
  for (const product of products) {
    if (product.id === excludingId) continue;
    if (normalizeSku(product.sku) === sku) {
      throw new RetailValidationError('That SKU is already assigned to another product.');
    }
    if (barcode && product.barcode?.trim() === barcode) {
      throw new RetailValidationError('That barcode is already assigned to another product.');
    }
  }
}

export function createRetailProduct(
  state: RetailPersistenceState,
  draft: ProductDraft,
  id: string,
  now = new Date().toISOString()
): RetailPersistenceState {
  const product: RetailProduct = {
    id,
    sku: normalizeSku(draft.sku),
    name: draft.name.trim(),
    ...(draft.barcode?.trim() ? { barcode: draft.barcode.trim() } : {}),
    ...(draft.categoryId?.trim() ? { categoryId: draft.categoryId.trim() } : {}),
    unit: draft.unit.trim(),
    currency: draft.currency,
    unitPriceMinor: draft.unitPriceMinor,
    status: 'ACTIVE',
    createdAt: now,
    updatedAt: now,
  };
  validateProduct(product);
  assertUniqueProductIdentifiers(state.products, product);
  return { ...state, products: [...state.products, product] };
}

export function updateRetailProduct(
  state: RetailPersistenceState,
  productId: string,
  draft: ProductDraft,
  now = new Date().toISOString()
): RetailPersistenceState {
  const existing = state.products.find((product) => product.id === productId);
  if (!existing) throw new RetailValidationError('Product could not be found.');
  const product: RetailProduct = {
    ...existing,
    sku: normalizeSku(draft.sku),
    name: draft.name.trim(),
    barcode: draft.barcode?.trim() || undefined,
    categoryId: draft.categoryId?.trim() || undefined,
    unit: draft.unit.trim(),
    currency: draft.currency,
    unitPriceMinor: draft.unitPriceMinor,
    updatedAt: now,
  };
  validateProduct(product);
  assertUniqueProductIdentifiers(state.products, product, productId);
  return { ...state, products: state.products.map((item) => item.id === productId ? product : item) };
}

export function setRetailProductStatus(
  state: RetailPersistenceState,
  productId: string,
  status: RetailProduct['status'],
  now = new Date().toISOString()
): RetailPersistenceState {
  const existing = state.products.find((product) => product.id === productId);
  if (!existing) throw new RetailValidationError('Product could not be found.');
  return {
    ...state,
    products: state.products.map((product) =>
      product.id === productId ? { ...product, status, updatedAt: now } : product
    ),
  };
}

export function adjustRetailStock(
  state: RetailPersistenceState,
  adjustment: StockAdjustment,
  movementId: string,
  now = new Date().toISOString()
): RetailPersistenceState {
  const product = state.products.find((item) => item.id === adjustment.productId);
  if (!product) throw new RetailValidationError('Select an existing product before adjusting stock.');
  if (product.status !== 'ACTIVE') throw new RetailValidationError('Archived products cannot receive stock adjustments.');
  if (!Number.isSafeInteger(adjustment.quantityDelta) || adjustment.quantityDelta === 0) {
    throw new RetailValidationError('Stock adjustment must be a non-zero whole number.');
  }
  if (!adjustment.locationId.trim()) throw new RetailValidationError('Stock location is required.');

  const existing = state.inventory.find((balance) =>
    balance.productId === adjustment.productId && balance.locationId === adjustment.locationId.trim()
  );
  const nextQuantity = (existing?.quantityOnHand ?? 0) + adjustment.quantityDelta;
  if (!Number.isSafeInteger(nextQuantity) || nextQuantity < 0) {
    throw new RetailValidationError('Stock cannot become negative or exceed the safe integer limit.');
  }
  const balance: InventoryBalance = {
    productId: adjustment.productId,
    locationId: adjustment.locationId.trim(),
    quantityOnHand: nextQuantity,
    reorderLevel: existing?.reorderLevel ?? 0,
    updatedAt: now,
  };
  const movement: StockMovement = {
    id: movementId,
    productId: adjustment.productId,
    locationId: adjustment.locationId.trim(),
    quantityDelta: adjustment.quantityDelta,
    reason: 'ADJUSTMENT',
    ...(adjustment.note?.trim() ? { note: adjustment.note.trim() } : {}),
    createdAt: now,
  };
  validateInventoryBalance(balance);
  validateStockMovement(movement);
  return {
    ...state,
    inventory: existing
      ? state.inventory.map((item) => item.productId === balance.productId && item.locationId === balance.locationId ? balance : item)
      : [...state.inventory, balance],
    stockMovements: [...state.stockMovements, movement],
  };
}
