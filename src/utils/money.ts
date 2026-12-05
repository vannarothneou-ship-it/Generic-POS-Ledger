/**
 * Shared KHR money arithmetic.
 *
 * KHR is stored as whole riel in this application. Every helper validates finite
 * inputs and rounds monetary results to whole riel using the existing Math.round
 * convention, keeping the current POS totals and receipts compatible.
 */

function assertFinite(value: number, label: string): void {
  if (!Number.isFinite(value)) {
    throw new RangeError(`${label} must be a finite number.`);
  }
}

function assertSafeInteger(value: number, label: string): void {
  if (!Number.isSafeInteger(value)) {
    throw new RangeError(`${label} exceeds the safe integer range.`);
  }
}

export function roundKHR(amount: number): number {
  assertFinite(amount, 'KHR amount');
  const rounded = Math.round(amount);
  assertSafeInteger(rounded, 'KHR amount');
  return rounded;
}

export function addKHR(...amounts: number[]): number {
  let total = 0;
  for (const amount of amounts) {
    assertFinite(amount, 'KHR amount');
    total += amount;
    assertSafeInteger(total, 'KHR total');
  }
  return roundKHR(total);
}

export function sumKHR(amounts: readonly number[]): number {
  return addKHR(...amounts);
}

export function subtractKHR(minuend: number, subtrahend: number): number {
  assertFinite(minuend, 'KHR minuend');
  assertFinite(subtrahend, 'KHR subtrahend');
  return roundKHR(minuend - subtrahend);
}

export function multiplyKHR(amount: number, ...factors: number[]): number {
  assertFinite(amount, 'KHR amount');
  let result = amount;
  for (const factor of factors) {
    assertFinite(factor, 'Money multiplier');
    result *= factor;
    assertFinite(result, 'KHR multiplication result');
  }
  return roundKHR(result);
}

export function calculateDiscountKHR(grossKHR: number, discountPercent: number): number {
  assertFinite(discountPercent, 'Discount percentage');
  if (discountPercent < 0 || discountPercent > 100) {
    throw new RangeError('Discount percentage must be between 0 and 100.');
  }
  return multiplyKHR(grossKHR, discountPercent / 100);
}

export function convertToKHR(
  amount: number,
  currency: 'KHR' | 'USD',
  exchangeRateKHRPerUSD: number
): number {
  assertFinite(amount, 'Original amount');
  if (amount < 0) throw new RangeError('Original amount cannot be negative.');
  if (currency === 'KHR') return roundKHR(amount);
  assertFinite(exchangeRateKHRPerUSD, 'Exchange rate');
  if (exchangeRateKHRPerUSD <= 0) {
    throw new RangeError('Exchange rate must be greater than zero.');
  }
  return multiplyKHR(amount, exchangeRateKHRPerUSD);
}

export function calculateLineGrossKHR(
  expandedNumberCount: number,
  unitBetKHR: number,
  slotCount: number
): number {
  for (const [value, label] of [
    [expandedNumberCount, 'Expanded number count'],
    [slotCount, 'Slot count'],
  ] as const) {
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new RangeError(`${label} must be a non-negative safe integer.`);
    }
  }
  if (expandedNumberCount > 0 && slotCount > 0 && unitBetKHR < 0) {
    throw new RangeError('Unit stake cannot be negative.');
  }
  return multiplyKHR(unitBetKHR, expandedNumberCount, slotCount);
}
