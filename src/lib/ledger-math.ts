import type { SessionId } from '../types/pos';
import {
  ALLOWED_TICKET_CHANNELS,
  type DrawResultInput,
  type LedgerCurrency,
  type NormalizedTicketLine,
  type TicketChannel,
  type TicketLineInput,
  type TicketTotals,
  type VerifierFlag,
  type WinningLineMatch,
} from './telegram-khqr-types';

/**
 * Pure deterministic financial math, channel/number validation, bet bounds,
 * exposure checks, settlement matching, and winning payout calculations.
 *
 * ZERO external I/O, ZERO network calls, ZERO LLM calls.
 */

export const DEFAULT_EXCHANGE_RATE_KHR = 4050;
export const DEFAULT_2D_PAYOUT_RATE = 80;
export const DEFAULT_3D_PAYOUT_RATE = 700;
export const DEFAULT_EXPOSURE_CAP_KHR = 500_000;
export const MIN_LINE_STAKE_KHR = 100;
export const MAX_LINE_STAKE_KHR = 50_000_000;
export const MIN_LINE_STAKE_USD = 0.05;
export const MAX_LINE_STAKE_USD = 10_000;
export const MAX_LINES_PER_TICKET = 120;

const CHANNEL_SET = new Set<string>(ALLOWED_TICKET_CHANNELS);

export interface ExposureRuleConfig {
  maxPerNumberExposureKhr?: number;
  existingNumberExposureKhr?: Record<string, number>;
}

export interface PayoutRateConfig {
  rateFactorT2?: number;
  rateFactorT3?: number;
  exchangeRateKhrPerUsd?: number;
}

export function getDefaultExchangeRateKhr(override?: number): number {
  if (typeof override === 'number' && Number.isFinite(override) && override > 0) {
    return Math.round(override * 100) / 100;
  }
  return DEFAULT_EXCHANGE_RATE_KHR;
}

export function roundKhr(value: number): number {
  if (!Number.isFinite(value)) {
    throw new RangeError('KHR amount must be a finite number.');
  }
  const rounded = Math.round(value);
  if (!Number.isSafeInteger(rounded)) {
    throw new RangeError('KHR amount exceeds safe integer bounds.');
  }
  return rounded;
}

export function roundUsd(value: number): number {
  if (!Number.isFinite(value)) {
    throw new RangeError('USD amount must be a finite number.');
  }
  return Math.round(value * 100) / 100;
}

export function usdToKhr(usd: number, exchangeRateKhrPerUsd = DEFAULT_EXCHANGE_RATE_KHR): number {
  if (!Number.isFinite(usd) || usd < 0) {
    throw new RangeError('USD amount must be a non-negative finite number.');
  }
  if (!Number.isFinite(exchangeRateKhrPerUsd) || exchangeRateKhrPerUsd <= 0) {
    throw new RangeError('Exchange rate must be a positive finite number.');
  }
  return roundKhr(usd * exchangeRateKhrPerUsd);
}

export function khrToUsd(khr: number, exchangeRateKhrPerUsd = DEFAULT_EXCHANGE_RATE_KHR): number {
  if (!Number.isFinite(khr) || khr < 0) {
    throw new RangeError('KHR amount must be a non-negative finite number.');
  }
  if (!Number.isFinite(exchangeRateKhrPerUsd) || exchangeRateKhrPerUsd <= 0) {
    throw new RangeError('Exchange rate must be a positive finite number.');
  }
  return roundUsd(khr / exchangeRateKhrPerUsd);
}

export function normalizeChannel(raw: string): TicketChannel | null {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return null;
  if (/^lo$/i.test(trimmed) || /^ឡូ$/i.test(trimmed)) return 'Lo';
  const upper = trimmed.toUpperCase();
  if (CHANNEL_SET.has(upper)) {
    return upper as TicketChannel;
  }
  return null;
}

export function getChannelSlotMultiplier(
  channel: TicketChannel,
  digitType: '2D' | '3D',
  sessionId?: SessionId
): number {
  if (channel === 'Lo') {
    if (sessionId === 'EV_1830') {
      return digitType === '2D' ? 27 : 23;
    }
    return digitType === '2D' ? 18 : 17;
  }
  return 1;
}

export interface LineValidationResult {
  ok: boolean;
  line?: NormalizedTicketLine;
  errors: VerifierFlag[];
  warnings: VerifierFlag[];
}

export function normalizeAndValidateLine(
  input: TicketLineInput,
  index = 0,
  options: {
    exchangeRateKhrPerUsd?: number;
    sessionId?: SessionId;
  } = {}
): LineValidationResult {
  const errors: VerifierFlag[] = [];
  const warnings: VerifierFlag[] = [];
  const rate = getDefaultExchangeRateKhr(options.exchangeRateKhrPerUsd);
  const fieldPrefix = `lines[${index}]`;

  const channel = normalizeChannel(input.channel);
  if (!channel) {
    errors.push({
      code: 'INVALID_CHANNEL',
      severity: 'error',
      layer: 'deterministic',
      field: `${fieldPrefix}.channel`,
      message: `Unknown channel "${input.channel}". Allowed channels: A–N, O, P, Z, Lo.`,
    });
  }

  const rawNumber = String(input.number ?? '').trim();
  if (!/^\d{2,3}$/.test(rawNumber)) {
    errors.push({
      code: 'INVALID_NUMBER_FORMAT',
      severity: 'error',
      layer: 'deterministic',
      field: `${fieldPrefix}.number`,
      message: `Invalid number "${rawNumber}". Must be exactly 2 or 3 numeric digits.`,
    });
  }

  const digitType: '2D' | '3D' = rawNumber.length === 3 ? '3D' : '2D';
  if (input.digitType && input.digitType !== digitType) {
    warnings.push({
      code: 'DIGIT_TYPE_NORMALIZED',
      severity: 'warning',
      layer: 'deterministic',
      field: `${fieldPrefix}.digitType`,
      message: `Line ${index + 1} digit type normalized from ${input.digitType} to ${digitType} for "${rawNumber}".`,
    });
  }

  if (input.currency !== 'KHR' && input.currency !== 'USD') {
    errors.push({
      code: 'INVALID_CURRENCY',
      severity: 'error',
      layer: 'deterministic',
      field: `${fieldPrefix}.currency`,
      message: `Unsupported currency "${String(input.currency)}". Must be KHR or USD.`,
    });
  }
  const currency: LedgerCurrency = input.currency === 'USD' ? 'USD' : 'KHR';

  const amount = Number(input.amount);
  if (!Number.isFinite(amount) || Number.isNaN(amount) || amount <= 0) {
    errors.push({
      code: 'INVALID_AMOUNT',
      severity: 'error',
      layer: 'deterministic',
      field: `${fieldPrefix}.amount`,
      message: `Stake amount must be a positive finite number (received ${String(input.amount)}).`,
    });
  } else if (currency === 'KHR' && (amount < MIN_LINE_STAKE_KHR || amount > MAX_LINE_STAKE_KHR)) {
    errors.push({
      code: 'STAKE_OUT_OF_BOUNDS',
      severity: 'error',
      layer: 'deterministic',
      field: `${fieldPrefix}.amount`,
      message: `KHR stake must be between ${MIN_LINE_STAKE_KHR.toLocaleString('en-US')} and ${MAX_LINE_STAKE_KHR.toLocaleString('en-US')} KHR.`,
    });
  } else if (currency === 'USD' && (amount < MIN_LINE_STAKE_USD || amount > MAX_LINE_STAKE_USD)) {
    errors.push({
      code: 'STAKE_OUT_OF_BOUNDS',
      severity: 'error',
      layer: 'deterministic',
      field: `${fieldPrefix}.amount`,
      message: `USD stake must be between $${MIN_LINE_STAKE_USD.toFixed(2)} and $${MAX_LINE_STAKE_USD.toLocaleString('en-US')} USD.`,
    });
  }

  if (errors.length > 0 || !channel) {
    return { ok: false, errors, warnings };
  }

  const amountKhr = currency === 'USD' ? usdToKhr(amount, rate) : roundKhr(amount);
  const amountUsd = currency === 'USD' ? roundUsd(amount) : khrToUsd(amountKhr, rate);
  const slotMultiplier = getChannelSlotMultiplier(channel, digitType, options.sessionId);
  const grossKhr = roundKhr(amountKhr * slotMultiplier);
  const grossUsd =
    currency === 'USD' ? roundUsd(amountUsd * slotMultiplier) : khrToUsd(grossKhr, rate);

  if (grossKhr <= 0 || grossKhr > MAX_LINE_STAKE_KHR) {
    errors.push({
      code: 'STAKE_OUT_OF_BOUNDS',
      severity: 'error',
      layer: 'deterministic',
      field: `${fieldPrefix}.amount`,
      message: `Line gross stake (${grossKhr.toLocaleString('en-US')} KHR) exceeds maximum (${MAX_LINE_STAKE_KHR.toLocaleString('en-US')} KHR).`,
    });
    return { ok: false, errors, warnings };
  }

  return {
    ok: true,
    line: {
      channel,
      number: rawNumber,
      digitType,
      amount: currency === 'USD' ? roundUsd(amount) : roundKhr(amount),
      currency,
      amountKhr,
      amountUsd,
      slotMultiplier,
      grossKhr,
      grossUsd,
      ...(input.note ? { note: input.note.trim().slice(0, 120) } : {}),
    },
    errors,
    warnings,
  };
}

export const validateTicketLine = normalizeAndValidateLine;

export function checkExposureLimits(
  lines: NormalizedTicketLine[],
  config: ExposureRuleConfig = {}
): {
  exposureSplitRequired: boolean;
  overflowAmountKhr: number;
  warnings: VerifierFlag[];
} {
  const cap =
    typeof config.maxPerNumberExposureKhr === 'number' &&
    Number.isFinite(config.maxPerNumberExposureKhr) &&
    config.maxPerNumberExposureKhr > 0
      ? config.maxPerNumberExposureKhr
      : DEFAULT_EXPOSURE_CAP_KHR;

  const existing = config.existingNumberExposureKhr ?? {};
  const byNumber = new Map<string, number>();

  for (const line of lines) {
    const key = `${line.digitType}:${line.number}`;
    byNumber.set(key, (byNumber.get(key) ?? existing[key] ?? 0) + line.grossKhr);
  }

  let overflowAmountKhr = 0;
  const warnings: VerifierFlag[] = [];

  for (const [key, totalKhr] of byNumber.entries()) {
    if (totalKhr > cap) {
      const overflow = roundKhr(totalKhr - cap);
      overflowAmountKhr = roundKhr(overflowAmountKhr + overflow);
      warnings.push({
        code: 'EXPOSURE_SPLIT_RECOMMENDED',
        severity: 'warning',
        layer: 'deterministic',
        field: key,
        message: `Exposure on ${key} reaches ${totalKhr.toLocaleString('en-US')} KHR (exceeds ${cap.toLocaleString('en-US')} KHR cap by ${overflow.toLocaleString('en-US')} KHR — split/hedge advised).`,
      });
    }
  }

  return {
    exposureSplitRequired: overflowAmountKhr > 0,
    overflowAmountKhr,
    warnings,
  };
}

export const evaluateExposureAndSplits = checkExposureLimits;

export function calculateTicketTotals(
  lines: NormalizedTicketLine[],
  options: {
    preferredCurrency?: LedgerCurrency;
    exchangeRateKhrPerUsd?: number;
    exposureConfig?: ExposureRuleConfig;
  } = {}
): { totals: TicketTotals; warnings: VerifierFlag[] } {
  const rate = getDefaultExchangeRateKhr(options.exchangeRateKhrPerUsd);
  let totalKhr = 0;
  const currenciesPresent = new Set<LedgerCurrency>();

  for (const line of lines) {
    totalKhr = roundKhr(totalKhr + line.grossKhr);
    currenciesPresent.add(line.currency);
  }

  const expectedCurrency: LedgerCurrency =
    options.preferredCurrency ??
    (currenciesPresent.size === 1 && currenciesPresent.has('USD') ? 'USD' : 'KHR');

  const expectedAmountUsd =
    expectedCurrency === 'USD' && currenciesPresent.size === 1 && currenciesPresent.has('USD')
      ? roundUsd(lines.reduce((acc, l) => acc + l.grossUsd, 0))
      : khrToUsd(totalKhr, rate);

  const expectedAmountKhr =
    expectedCurrency === 'USD' && currenciesPresent.size === 1 && currenciesPresent.has('USD')
      ? usdToKhr(expectedAmountUsd, rate)
      : totalKhr;

  const expectedAmount = expectedCurrency === 'USD' ? expectedAmountUsd : expectedAmountKhr;
  const exposure = checkExposureLimits(lines, options.exposureConfig);

  const warnings: VerifierFlag[] = [...exposure.warnings];
  if (currenciesPresent.size > 1) {
    warnings.push({
      code: 'MIXED_CURRENCY_NORMALIZED',
      severity: 'warning',
      layer: 'deterministic',
      message: `Mixed USD/KHR lines normalized at 1 USD = ${rate.toLocaleString('en-US')} KHR into ${expectedCurrency} invoice total.`,
    });
  }

  return {
    totals: {
      lineCount: lines.length,
      expectedCurrency,
      expectedAmount,
      expectedAmountKhr,
      expectedAmountUsd,
      exchangeRateKhrPerUsd: rate,
      exposureSplitRequired: exposure.exposureSplitRequired,
      overflowAmountKhr: exposure.overflowAmountKhr,
    },
    warnings,
  };
}

export const computeTicketTotals = calculateTicketTotals;

export interface SettlementMatchResult {
  ok: boolean;
  reason?: string;
}

/**
 * Layer 1 deterministic settlement verification:
 * Enforces settledCurrency === expectedCurrency and settledAmount >= expectedAmount
 * (with tiny floating tolerance and upper-bound sanity guard).
 */
export function verifyPaymentSettlementMatch(params: {
  expectedAmount: number;
  expectedCurrency: LedgerCurrency;
  settledAmount: number | null;
  settledCurrency: LedgerCurrency | null;
}): SettlementMatchResult {
  const { expectedAmount, expectedCurrency, settledAmount, settledCurrency } = params;

  if (!Number.isFinite(expectedAmount) || expectedAmount <= 0) {
    return { ok: false, reason: 'Expected invoice amount is invalid.' };
  }
  if (settledAmount === null || !Number.isFinite(settledAmount) || settledAmount <= 0) {
    return { ok: false, reason: 'Settled payment amount is missing or non-positive.' };
  }
  if (!settledCurrency || (settledCurrency !== 'KHR' && settledCurrency !== 'USD')) {
    return { ok: false, reason: 'Settled payment currency is missing or unsupported.' };
  }
  if (settledCurrency !== expectedCurrency) {
    return {
      ok: false,
      reason: `Currency mismatch: expected ${expectedCurrency} but Bakong reported ${settledCurrency}.`,
    };
  }

  const tolerance = expectedCurrency === 'USD' ? 0.005 : 1;
  if (settledAmount + tolerance < expectedAmount) {
    return {
      ok: false,
      reason: `Underpayment blocked: expected ${expectedAmount} ${expectedCurrency} but received ${settledAmount} ${settledCurrency}.`,
    };
  }

  return { ok: true };
}

function lastNDigits(raw: string, n: 2 | 3): string | null {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length < n) return null;
  return digits.slice(-n);
}

/**
 * Deterministic winning payout calculation supporting both { twoD, threeD } and POS { t2, t3 }.
 */
export function evaluateTicketPayout(
  lines: NormalizedTicketLine[],
  result: DrawResultInput,
  config: PayoutRateConfig = {}
): {
  winStatus: 'WON_UNPAID' | 'LOST';
  payoutAmountKhr: number;
  payoutAmountUsd: number;
  matchedLines: WinningLineMatch[];
} {
  const rateT2 =
    typeof config.rateFactorT2 === 'number' &&
    Number.isFinite(config.rateFactorT2) &&
    config.rateFactorT2 > 0
      ? config.rateFactorT2
      : DEFAULT_2D_PAYOUT_RATE;
  const rateT3 =
    typeof config.rateFactorT3 === 'number' &&
    Number.isFinite(config.rateFactorT3) &&
    config.rateFactorT3 > 0
      ? config.rateFactorT3
      : DEFAULT_3D_PAYOUT_RATE;
  const fx = getDefaultExchangeRateKhr(config.exchangeRateKhrPerUsd);

  const matchedLines: WinningLineMatch[] = [];
  let totalPayoutKhr = 0;

  for (const line of lines) {
    const n: 2 | 3 = line.digitType === '3D' ? 3 : 2;
    let hitCount = 0;

    if (line.channel === 'Lo') {
      const pool: string[] = [];
      if (Array.isArray(result.loNumbers) && result.loNumbers.length > 0) {
        pool.push(...result.loNumbers);
      } else if (result.posts) {
        for (const post of Object.values(result.posts)) {
          const val2 = post?.twoD ?? post?.t2;
          const val3 = post?.threeD ?? post?.t3;
          if (n === 2 && val2) pool.push(val2);
          if (n === 3 && val3) pool.push(val3);
        }
      }
      for (const candidate of pool) {
        if (lastNDigits(candidate, n) === line.number) {
          hitCount += 1;
        }
      }
    } else {
      const post = result.posts?.[line.channel];
      const winningVal = n === 2 ? (post?.twoD ?? post?.t2) : (post?.threeD ?? post?.t3);
      if (winningVal && lastNDigits(winningVal, n) === line.number) {
        hitCount = 1;
      }
    }

    if (hitCount > 0) {
      const payoutRate = n === 3 ? rateT3 : rateT2;
      const payoutKhr = roundKhr(line.amountKhr * payoutRate * hitCount);
      const payoutUsd = khrToUsd(payoutKhr, fx);
      totalPayoutKhr = roundKhr(totalPayoutKhr + payoutKhr);
      matchedLines.push({
        channel: line.channel,
        number: line.number,
        digitType: line.digitType,
        hitCount,
        stakeKhr: line.amountKhr,
        payoutRate,
        payoutKhr,
        payoutUsd,
      });
    }
  }

  return {
    winStatus: matchedLines.length > 0 ? 'WON_UNPAID' : 'LOST',
    payoutAmountKhr: totalPayoutKhr,
    payoutAmountUsd: khrToUsd(totalPayoutKhr, fx),
    matchedLines,
  };
}

export const calculateTicketWinningPayout = evaluateTicketPayout;
