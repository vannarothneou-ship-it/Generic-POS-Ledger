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

export interface CartLine {
  productId: string;
  quantity: number;
}

export interface SaleLine {
  productId: string;
  sku: string;
  name: string;
  quantity: number;
  unitPriceMinor: number;
  lineTotalMinor: number;
}

export interface Sale {
  id: string;
  createdAt: string;
  currency: Currency;
  lines: SaleLine[];
  subtotalMinor: number;
  discountMinor: number;
  totalMinor: number;
  amountPaidMinor: number;
  changeMinor: number;
}

export interface RetailState {
  products: Product[];
  sales: Sale[];
}

export const STORAGE_KEY = 'retail-pos-ledger-v1';

export const seedRetailState: RetailState = {
  products: [
    { id: 'p-001', sku: 'SKU-001', name: 'Everyday Notebook', priceMinor: 5000, currency: 'KHR', stock: 30, active: true },
    { id: 'p-002', sku: 'SKU-002', name: 'Black Ballpoint Pen', priceMinor: 2500, currency: 'KHR', stock: 60, active: true },
    { id: 'p-003', sku: 'SKU-003', name: 'A4 Paper Pack', priceMinor: 12000, currency: 'KHR', stock: 20, active: true },
    { id: 'p-004', sku: 'SKU-004', name: 'Desk Organizer', priceMinor: 4, currency: 'USD', stock: 12, active: true },
  ],
  sales: [],
};

export function isSafeAmount(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

export function calculateSale(
  state: RetailState,
  cart: CartLine[],
  currency: Currency,
  amountPaidMinor: number,
  discountMinor = 0,
  id = 'SALE-PREVIEW',
  createdAt = new Date().toISOString(),
): Sale {
  if (!Array.isArray(cart) || cart.length === 0) throw new Error('Add at least one item.');
  if (!isSafeAmount(amountPaidMinor) || !isSafeAmount(discountMinor)) {
    throw new Error('Payment and discount must be valid non-negative whole amounts.');
  }

  const seen = new Set<string>();
  const lines = cart.map((entry): SaleLine => {
    if (!Number.isSafeInteger(entry.quantity) || entry.quantity <= 0) {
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
    return {
      productId: product.id,
      sku: product.sku,
      name: product.name,
      quantity: entry.quantity,
      unitPriceMinor: product.priceMinor,
      lineTotalMinor,
    };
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
    if (!parsed || typeof parsed !== 'object' || !Array.isArray((parsed as RetailState).products) || !Array.isArray((parsed as RetailState).sales)) {
      return { state: seedRetailState, warning: 'Saved data could not be read. Your original browser data was preserved.' };
    }
    return { state: parsed as RetailState, warning: null };
  } catch {
    return { state: seedRetailState, warning: 'Browser storage is unavailable or saved data is damaged. Your original data was not overwritten.' };
  }
}
