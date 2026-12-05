export const KHR_PER_USD = 4000;

function assertFinite(value: number, label: string): void {
  if (!Number.isFinite(value)) throw new RangeError(`${label} must be finite.`);
}

function assertSafeInteger(value: number, label: string): void {
  if (!Number.isSafeInteger(value)) throw new RangeError(`${label} exceeds the safe integer range.`);
}

export function roundKHR(value: number): number {
  assertFinite(value, 'KHR amount');
  const rounded = Math.round(value);
  assertSafeInteger(rounded, 'KHR amount');
  return rounded;
}

export function sumKHR(values: readonly number[]): number {
  return values.reduce((total, value) => {
    assertFinite(value, 'KHR amount');
    const next = total + value;
    assertSafeInteger(next, 'KHR total');
    return next;
  }, 0);
}

export function calculateDiscountKHR(subtotalKHR: number, discountPercent: number): number {
  if (!Number.isFinite(discountPercent) || discountPercent < 0 || discountPercent > 100) {
    throw new RangeError('Discount must be between 0 and 100 percent.');
  }
  if (!Number.isSafeInteger(subtotalKHR) || subtotalKHR < 0) {
    throw new RangeError('Subtotal must be a non-negative whole-riel amount.');
  }
  return roundKHR(subtotalKHR * discountPercent / 100);
}

export function usdToKHR(usd: number): number {
  if (!Number.isFinite(usd) || usd < 0) throw new RangeError('USD amount must be non-negative.');
  return roundKHR(usd * KHR_PER_USD);
}

export function formatKHR(value: number): string {
  return `${Math.round(value).toLocaleString('en-US')} ៛`;
}

export function formatUSDFromKHR(valueKHR: number): string {
  return `$${(valueKHR / KHR_PER_USD).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
