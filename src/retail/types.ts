export type RetailCurrency = 'KHR' | 'USD';
export type ProductStatus = 'ACTIVE' | 'ARCHIVED';
export type SaleStatus = 'DRAFT' | 'COMPLETED' | 'VOIDED' | 'REFUNDED';
export type PaymentMethod = 'CASH' | 'BANK_TRANSFER' | 'CARD' | 'OTHER';
export type RegisterSessionStatus = 'OPEN' | 'CLOSED';
export type StockMovementReason = 'PURCHASE' | 'SALE' | 'RETURN' | 'ADJUSTMENT' | 'DAMAGE' | 'OPENING';

export interface RetailProduct {
  id: string;
  sku: string;
  name: string;
  barcode?: string;
  categoryId?: string;
  unit: string;
  currency: RetailCurrency;
  /** KHR whole riel or USD integer cents. */
  unitPriceMinor: number;
  status: ProductStatus;
  createdAt: string;
  updatedAt: string;
}

export interface InventoryBalance {
  productId: string;
  locationId: string;
  /** Whole units in this first domain version. */
  quantityOnHand: number;
  reorderLevel: number;
  updatedAt: string;
}

export interface StockMovement {
  id: string;
  productId: string;
  locationId: string;
  /** Signed whole-unit change. */
  quantityDelta: number;
  reason: StockMovementReason;
  referenceId?: string;
  note?: string;
  createdAt: string;
}

export interface RetailSaleLine {
  id: string;
  productId: string;
  sku: string;
  description: string;
  quantity: number;
  /** KHR whole riel or USD integer cents. */
  unitPriceMinor: number;
  /** KHR whole riel or USD integer cents. */
  lineTotalMinor: number;
}

export interface RetailSale {
  id: string;
  saleNumber: string;
  customerId?: string;
  currency: RetailCurrency;
  lines: RetailSaleLine[];
  subtotalMinor: number;
  discountMinor: number;
  /** Explicit tax amount; tax policy/rate is configured separately after accountant approval. */
  taxMinor: number;
  totalMinor: number;
  status: SaleStatus;
  createdAt: string;
  updatedAt: string;
}

export interface RetailPayment {
  id: string;
  saleId: string;
  method: PaymentMethod;
  currency: RetailCurrency;
  /** KHR whole riel or USD integer cents. */
  amountMinor: number;
  reference?: string;
  createdAt: string;
}

export interface RegisterSession {
  id: string;
  registerId: string;
  openedBy: string;
  openedAt: string;
  openingCashKHR: number;
  status: RegisterSessionStatus;
  closedBy?: string;
  closedAt?: string;
  countedCashKHR?: number;
  expectedCashKHR?: number;
  varianceKHR?: number;
}
