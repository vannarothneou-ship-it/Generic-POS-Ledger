import type {
  InventoryBalance,
  RegisterSession,
  RetailCurrency,
  RetailPayment,
  RetailProduct,
  RetailSale,
  RetailSaleLine,
  StockMovement,
} from './types';

export class RetailValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RetailValidationError';
  }
}

function requireText(value: unknown, label: string): asserts value is string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new RetailValidationError(`${label} is required.`);
  }
}

function requireSafeInteger(value: unknown, label: string, minimum = 0): asserts value is number {
  if (!Number.isSafeInteger(value) || (value as number) < minimum) {
    throw new RetailValidationError(`${label} must be a safe integer of at least ${minimum}.`);
  }
}

export function validateRetailCurrency(currency: unknown): asserts currency is RetailCurrency {
  if (currency !== 'KHR' && currency !== 'USD') {
    throw new RetailValidationError('Currency must be KHR or USD.');
  }
}

export function validateProduct(product: RetailProduct): void {
  requireText(product.id, 'Product ID');
  requireText(product.sku, 'SKU');
  requireText(product.name, 'Product name');
  requireText(product.unit, 'Product unit');
  validateRetailCurrency(product.currency);
  requireSafeInteger(product.unitPriceMinor, 'Unit price');
  if (product.status !== 'ACTIVE' && product.status !== 'ARCHIVED') {
    throw new RetailValidationError('Product status is invalid.');
  }
  if (Number.isNaN(Date.parse(product.createdAt)) || Number.isNaN(Date.parse(product.updatedAt))) {
    throw new RetailValidationError('Product timestamps must be valid dates.');
  }
}

export function validateUniqueProductSkus(products: readonly RetailProduct[]): void {
  const seen = new Set<string>();
  for (const product of products) {
    validateProduct(product);
    const sku = product.sku.trim().toLocaleLowerCase('en');
    if (seen.has(sku)) throw new RetailValidationError('Product SKUs must be unique.');
    seen.add(sku);
  }
}

export function validateInventoryBalance(balance: InventoryBalance): void {
  requireText(balance.productId, 'Product ID');
  requireText(balance.locationId, 'Location ID');
  requireSafeInteger(balance.quantityOnHand, 'Quantity on hand');
  requireSafeInteger(balance.reorderLevel, 'Reorder level');
  if (Number.isNaN(Date.parse(balance.updatedAt))) {
    throw new RetailValidationError('Inventory timestamp must be a valid date.');
  }
}

export function validateStockMovement(movement: StockMovement): void {
  requireText(movement.id, 'Movement ID');
  requireText(movement.productId, 'Product ID');
  requireText(movement.locationId, 'Location ID');
  if (!Number.isSafeInteger(movement.quantityDelta) || movement.quantityDelta === 0) {
    throw new RetailValidationError('Stock movement quantity must be a non-zero safe integer.');
  }
  if (!['PURCHASE', 'SALE', 'RETURN', 'ADJUSTMENT', 'DAMAGE', 'OPENING'].includes(movement.reason)) {
    throw new RetailValidationError('Stock movement reason is invalid.');
  }
  if (Number.isNaN(Date.parse(movement.createdAt))) {
    throw new RetailValidationError('Stock movement timestamp must be a valid date.');
  }
}

export function calculateRetailLineTotal(line: Pick<RetailSaleLine, 'quantity' | 'unitPriceMinor'>): number {
  requireSafeInteger(line.quantity, 'Quantity', 1);
  requireSafeInteger(line.unitPriceMinor, 'Unit price');
  const total = line.quantity * line.unitPriceMinor;
  requireSafeInteger(total, 'Line total');
  return total;
}

export function calculateRetailSaleTotals(
  lines: readonly RetailSaleLine[],
  discountMinor = 0,
  taxMinor = 0
): { subtotalMinor: number; discountMinor: number; taxMinor: number; totalMinor: number } {
  if (lines.length === 0) throw new RetailValidationError('A sale must contain at least one line.');
  let subtotalMinor = 0;
  for (const line of lines) {
    requireText(line.id, 'Sale line ID');
    requireText(line.productId, 'Product ID');
    requireText(line.sku, 'SKU');
    requireText(line.description, 'Description');
    const expected = calculateRetailLineTotal(line);
    if (line.lineTotalMinor !== expected) {
      throw new RetailValidationError('Sale line total does not match quantity multiplied by unit price.');
    }
    subtotalMinor += expected;
    requireSafeInteger(subtotalMinor, 'Sale subtotal');
  }
  requireSafeInteger(discountMinor, 'Discount');
  requireSafeInteger(taxMinor, 'Tax');
  if (discountMinor > subtotalMinor) throw new RetailValidationError('Discount cannot exceed subtotal.');
  const totalMinor = subtotalMinor - discountMinor + taxMinor;
  requireSafeInteger(totalMinor, 'Sale total');
  return { subtotalMinor, discountMinor, taxMinor, totalMinor };
}

export function validateRetailSale(sale: RetailSale): void {
  requireText(sale.id, 'Sale ID');
  requireText(sale.saleNumber, 'Sale number');
  validateRetailCurrency(sale.currency);
  const totals = calculateRetailSaleTotals(sale.lines, sale.discountMinor, sale.taxMinor);
  if (
    totals.subtotalMinor !== sale.subtotalMinor ||
    totals.totalMinor !== sale.totalMinor
  ) {
    throw new RetailValidationError('Sale totals do not match the sale lines and adjustments.');
  }
  if (!['DRAFT', 'COMPLETED', 'VOIDED', 'REFUNDED'].includes(sale.status)) {
    throw new RetailValidationError('Sale status is invalid.');
  }
  if (Number.isNaN(Date.parse(sale.createdAt)) || Number.isNaN(Date.parse(sale.updatedAt))) {
    throw new RetailValidationError('Sale timestamps must be valid dates.');
  }
}

export function validateRetailPayment(payment: RetailPayment): void {
  requireText(payment.id, 'Payment ID');
  requireText(payment.saleId, 'Sale ID');
  validateRetailCurrency(payment.currency);
  requireSafeInteger(payment.amountMinor, 'Payment amount', 1);
  if (!['CASH', 'BANK_TRANSFER', 'CARD', 'OTHER'].includes(payment.method)) {
    throw new RetailValidationError('Payment method is invalid.');
  }
  if (Number.isNaN(Date.parse(payment.createdAt))) {
    throw new RetailValidationError('Payment timestamp must be a valid date.');
  }
}

export function validateRegisterSession(session: RegisterSession): void {
  requireText(session.id, 'Register session ID');
  requireText(session.registerId, 'Register ID');
  requireText(session.openedBy, 'Opening operator');
  requireSafeInteger(session.openingCashKHR, 'Opening cash');
  if (Number.isNaN(Date.parse(session.openedAt))) {
    throw new RetailValidationError('Register opening timestamp must be a valid date.');
  }
  if (session.status === 'CLOSED') {
    requireText(session.closedBy, 'Closing operator');
    requireSafeInteger(session.countedCashKHR, 'Counted cash');
    requireSafeInteger(session.expectedCashKHR, 'Expected cash');
    if (!Number.isSafeInteger(session.varianceKHR)) {
      throw new RetailValidationError('Cash variance must be a safe integer.');
    }
    if (session.countedCashKHR! - session.expectedCashKHR! !== session.varianceKHR) {
      throw new RetailValidationError('Cash variance does not match counted minus expected cash.');
    }
    if (!session.closedAt || Number.isNaN(Date.parse(session.closedAt))) {
      throw new RetailValidationError('Register closing timestamp must be a valid date.');
    }
  } else if (session.status !== 'OPEN') {
    throw new RetailValidationError('Register session status is invalid.');
  }
}
