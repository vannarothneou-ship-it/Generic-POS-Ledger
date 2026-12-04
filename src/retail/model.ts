export type Currency = 'KHR' | 'USD';

export interface Product {
  id: string;
  sku: string;
  name: string;
  priceMinor: number;
  currency: Currency;
  stock: number;
  active: boolean;
}
export interface CartLine { productId: string; quantity: number; }
export interface SaleLine {
  productId: string; sku: string; name: string; quantity: number;
  unitPriceMinor: number; lineTotalMinor: number;
}
export interface Sale {
  id: string; createdAt: string; currency: Currency; lines: SaleLine[];
  subtotalMinor: number; discountMinor: number; totalMinor: number;
  amountPaidMinor: number; changeMinor: number;
}
export interface RetailState { products: Product[]; sales: Sale[]; }

export const STORAGE_KEY = 'retail-pos-ledger-v1';
export const seedRetailState: RetailState = {
  products: [
    { id: 'p-001', sku: 'SKU-001', name: 'Everyday Notebook', priceMinor: 5000, currency: 'KHR', stock: 30, active: true },
    { id: 'p-002', sku: 'SKU-002', name: 'Black Ballpoint Pen', priceMinor: 2500, currency: 'KHR', stock: 60, active: true },
    { id: 'p-003', sku: 'SKU-003', name: 'A4 Paper Pack', priceMinor: 12000, currency: 'KHR', stock: 20, active: true },
    { id: 'p-004', sku: 'SKU-004', name: 'Desk Organizer', priceMinor: 400, currency: 'USD', stock: 12, active: true },
  ],
  sales: [],
};

export function isSafeAmount(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

function isCurrency(value: unknown): value is Currency {
  return value === 'KHR' || value === 'USD';
}

export function isRetailState(value: unknown): value is RetailState {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as RetailState;
  if (!Array.isArray(candidate.products) || !Array.isArray(candidate.sales)) return false;
  const productIds = new Set<string>();
  const skus = new Set<string>();
  for (const product of candidate.products) {
    if (!product || typeof product.id !== 'string' || !product.id.trim() ||
      typeof product.sku !== 'string' || !product.sku.trim() ||
      typeof product.name !== 'string' || !product.name.trim() ||
      !isSafeAmount(product.priceMinor) || product.priceMinor === 0 ||
      !isCurrency(product.currency) || !Number.isSafeInteger(product.stock) ||
      product.stock < 0 || typeof product.active !== 'boolean' ||
      productIds.has(product.id) || skus.has(product.sku.toLowerCase())) return false;
    productIds.add(product.id);
    skus.add(product.sku.toLowerCase());
  }
  for (const sale of candidate.sales) {
    if (!sale || typeof sale.id !== 'string' || typeof sale.createdAt !== 'string' ||
      !Number.isFinite(Date.parse(sale.createdAt)) || !isCurrency(sale.currency) ||
      !Array.isArray(sale.lines) || sale.lines.length === 0 ||
      !isSafeAmount(sale.subtotalMinor) || !isSafeAmount(sale.discountMinor) ||
      !isSafeAmount(sale.totalMinor) || !isSafeAmount(sale.amountPaidMinor) ||
      !isSafeAmount(sale.changeMinor) || sale.discountMinor > sale.subtotalMinor ||
      sale.totalMinor !== sale.subtotalMinor - sale.discountMinor ||
      sale.amountPaidMinor < sale.totalMinor ||
      sale.changeMinor !== sale.amountPaidMinor - sale.totalMinor) return false;
    let sum = 0;
    for (const line of sale.lines) {
      if (!line || typeof line.productId !== 'string' || typeof line.sku !== 'string' ||
        typeof line.name !== 'string' || !Number.isSafeInteger(line.quantity) ||
        line.quantity <= 0 || !isSafeAmount(line.unitPriceMinor) ||
        line.unitPriceMinor === 0 || !isSafeAmount(line.lineTotalMinor) ||
        line.lineTotalMinor !== line.quantity * line.unitPriceMinor) return false;
      sum += line.lineTotalMinor;
    }
    if (sum !== sale.subtotalMinor || !isSafeAmount(sum)) return false;
  }
  return true;
}

export function calculateSale(
  state: RetailState, cart: CartLine[], currency: Currency, amountPaidMinor: number,
  discountMinor = 0, id = 'SALE-PREVIEW', createdAt = new Date().toISOString(),
): Sale {
  if (!isRetailState(state)) throw new Error('Saved retail data is invalid.');
  if (!Array.isArray(cart) || cart.length === 0) throw new Error('Add at least one item.');
  if (!isSafeAmount(amountPaidMinor) || !isSafeAmount(discountMinor)) {
    throw new Error('Payment and discount must be valid non-negative whole amounts.');
  }
  const seen = new Set<string>();
  const lines = cart.map((entry): SaleLine => {
    if (!entry || typeof entry.productId !== 'string' ||
      !Number.isSafeInteger(entry.quantity) || entry.quantity <= 0) {
      throw new Error('Quantity must be a positive whole number.');
    }
    if (seen.has(entry.productId)) throw new Error('Duplicate cart line detected.');
    seen.add(entry.productId);
    const product = state.products.find((item) => item.id === entry.productId && item.active);
    if (!product) throw new Error('A selected product is unavailable.');
    if (product.currency !== currency) throw new Error('A sale cannot mix currencies.');
    if (entry.quantity > product.stock) throw new Error(`Insufficient stock for ${product.name}.`);
    const lineTotalMinor = product.priceMinor * entry.quantity;
    if (!isSafeAmount(lineTotalMinor)) throw new Error('Line total exceeds the supported amount.');
    return { productId: product.id, sku: product.sku, name: product.name,
      quantity: entry.quantity, unitPriceMinor: product.priceMinor, lineTotalMinor };
  });
  const subtotalMinor = lines.reduce((sum, line) => sum + line.lineTotalMinor, 0);
  if (!isSafeAmount(subtotalMinor) || discountMinor > subtotalMinor) {
    throw new Error('Discount cannot exceed the subtotal.');
  }
  const totalMinor = subtotalMinor - discountMinor;
  if (amountPaidMinor < totalMinor) throw new Error('Payment is less than the sale total.');
  const changeMinor = amountPaidMinor - totalMinor;
  if (!isSafeAmount(changeMinor)) throw new Error('Change exceeds the supported amount.');
  return { id, createdAt, currency, lines, subtotalMinor, discountMinor, totalMinor, amountPaidMinor, changeMinor };
}

export function applySale(state: RetailState, sale: Sale): RetailState {
  if (!isRetailState(state) || !sale || !Array.isArray(sale.lines) || sale.lines.length === 0) {
    throw new Error('Sale cannot be applied to invalid data.');
  }
  const verified = calculateSale(
    state,
    sale.lines.map((line) => ({ productId: line.productId, quantity: line.quantity })),
    sale.currency,
    sale.amountPaidMinor,
    sale.discountMinor,
    sale.id,
    sale.createdAt,
  );
  if (JSON.stringify(verified) !== JSON.stringify(sale)) {
    throw new Error('Sale totals do not match the current product prices.');
  }
  const sold = new Map(sale.lines.map((line) => [line.productId, line.quantity]));
  return {
    products: state.products.map((product) => {
      const quantity = sold.get(product.id) ?? 0;
      return quantity ? { ...product, stock: product.stock - quantity } : product;
    }),
    sales: [sale, ...state.sales],
  };
}

export function loadRetailState(storage: Pick<Storage, 'getItem'>): { state: RetailState; warning: string | null } {
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return { state: seedRetailState, warning: null };
    const parsed: unknown = JSON.parse(raw);
    if (!isRetailState(parsed)) {
      return { state: seedRetailState, warning: 'Saved data could not be validated. Your original browser data was preserved.' };
    }
    return { state: parsed, warning: null };
  } catch {
    return { state: seedRetailState, warning: 'Browser storage is unavailable or saved data is damaged. Your original data was not overwritten.' };
  }
}
