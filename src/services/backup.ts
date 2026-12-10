import {
  ALL_POSTS,
  PM_STATION_REGIONS,
  SESSION_CONFIGS,
  type AppSettings,
  type BatchOrder,
  type BuyerProfile,
  type LedgerPayment,
  type OrderLine,
  type WindowReferenceRecord,
} from '../types/pos';
import type { AppStateSnapshot } from './repository';

export interface BackupEnvelope {
  format: 'generic-pos-ledger-backup';
  version: 2;
  exportedAt: string;
  snapshot: AppStateSnapshot;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isDate(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value));
}

function isSafeAmount(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

function isBuyer(value: unknown): value is BuyerProfile {
  if (!isRecord(value)) return false;
  return (
    isNonEmptyString(value.id) &&
    isNonEmptyString(value.name) &&
    ['AGENT', 'WALK_IN', 'VIP'].includes(String(value.role)) &&
    typeof value.discountPercent === 'number' &&
    Number.isFinite(value.discountPercent) &&
    value.discountPercent >= 0 &&
    value.discountPercent <= 100 &&
    typeof value.rateFactorT2 === 'number' &&
    Number.isFinite(value.rateFactorT2) &&
    value.rateFactorT2 >= 0 &&
    typeof value.rateFactorT3 === 'number' &&
    Number.isFinite(value.rateFactorT3) &&
    value.rateFactorT3 >= 0 &&
    ['CASH', 'CREDIT'].includes(String(value.defaultPaymentMode)) &&
    typeof value.allowCreditOverflow === 'boolean' &&
    (value.sessionBudgetLimitKHR === null || isSafeAmount(value.sessionBudgetLimitKHR)) &&
    isDate(value.createdAt)
  );
}

function isOrderLine(value: unknown): value is OrderLine {
  if (!isRecord(value)) return false;
  return (
    isNonEmptyString(value.id) &&
    typeof value.rawInput === 'string' &&
    isNonEmptyString(value.normalizedCode) &&
    ['TIER_2', 'TIER_3'].includes(String(value.skuTier)) &&
    (value.allocationMode === undefined ||
      ['CHANNEL', 'LO'].includes(String(value.allocationMode))) &&
    typeof value.isVariantSet === 'boolean' &&
    typeof value.isSequence === 'boolean' &&
    Array.isArray(value.expandedNumbers) &&
    value.expandedNumbers.every((entry) => typeof entry === 'string') &&
    ['KHR', 'USD'].includes(String(value.currency)) &&
    typeof value.originalAmount === 'number' &&
    Number.isFinite(value.originalAmount) &&
    value.originalAmount >= 0 &&
    (value.exchangeRateKHRPerUSD === undefined ||
      (typeof value.exchangeRateKHRPerUSD === 'number' &&
        Number.isFinite(value.exchangeRateKHRPerUSD) && value.exchangeRateKHRPerUSD > 0)) &&
    typeof value.unitRateKHR === 'number' &&
    Number.isFinite(value.unitRateKHR) &&
    value.unitRateKHR >= 0 &&
    Array.isArray(value.posts) &&
        value.posts.every((post) => ALL_POSTS.includes(post as (typeof ALL_POSTS)[number])) &&
    (value.loRegions === undefined ||
      (Array.isArray(value.loRegions) &&
        value.loRegions.every((region) =>
          PM_STATION_REGIONS.includes(region as (typeof PM_STATION_REGIONS)[number])
        ))) &&
    (value.loSlotCount === undefined ||
      (isSafeAmount(value.loSlotCount) && (value.loSlotCount as number) >= 1)) &&
    isSafeAmount(value.lineGrossKHR)
  );
}

function getOrderValidationIssue(value: unknown): string | null {
  if (!isRecord(value)) return 'not an object';
  const checks: Array<[string, boolean]> = [
    ['identity/date/session/customer', isNonEmptyString(value.id) && typeof value.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value.date) && Object.prototype.hasOwnProperty.call(SESSION_CONFIGS, value.session as string) && isNonEmptyString(value.buyerId) && isNonEmptyString(value.buyerName)],
    ['discount/rates', typeof value.discountPercent === 'number' && Number.isFinite(value.discountPercent) && value.discountPercent >= 0 && value.discountPercent <= 100 && typeof value.rateFactorT2 === 'number' && Number.isFinite(value.rateFactorT2) && value.rateFactorT2 >= 0 && typeof value.rateFactorT3 === 'number' && Number.isFinite(value.rateFactorT3) && value.rateFactorT3 >= 0],
    ['payment mode/lines', ['CASH', 'CREDIT'].includes(String(value.paymentMode)) && Array.isArray(value.lines)],
    ['order line records', Array.isArray(value.lines) && value.lines.every(isOrderLine)],
    ['order totals', isSafeAmount(value.totalExpandedEntries) && isSafeAmount(value.grossTotalKHR) && isSafeAmount(value.discountAmountKHR) && isSafeAmount(value.netTotalKHR) && isSafeAmount(value.paidAmountKHR) && value.discountAmountKHR <= value.grossTotalKHR && value.netTotalKHR === value.grossTotalKHR - value.discountAmountKHR && value.paidAmountKHR <= value.netTotalKHR],
    ['status/version/revisions', ['ACTIVE', 'VOIDED'].includes(String(value.status)) && Number.isSafeInteger(value.version) && (value.version as number) > 0 && Array.isArray(value.revisions) && value.revisions.every((revision) => isRecord(revision) && Number.isSafeInteger(revision.version) && isDate(revision.editedAt) && isNonEmptyString(revision.reason) && isSafeAmount(revision.previousGrossKHR) && isSafeAmount(revision.newGrossKHR) && isSafeAmount(revision.previousNetKHR) && isSafeAmount(revision.newNetKHR))],
    ['optional metadata/timestamps', (value.voidReason === undefined || typeof value.voidReason === 'string') && (value.voidedAt === undefined || isDate(value.voidedAt)) && (value.rolloverFromOrderId === undefined || isNonEmptyString(value.rolloverFromOrderId)) && (value.settlementCleared === undefined || typeof value.settlementCleared === 'boolean') && (value.settlementClearedAt === undefined || isDate(value.settlementClearedAt)) && isDate(value.createdAt) && isDate(value.updatedAt)],
  ];
  return checks.find(([, valid]) => !valid)?.[0] ?? null;
}

function isOrder(value: unknown): value is BatchOrder {
  return getOrderValidationIssue(value) === null;
}

function isPayment(value: unknown): value is LedgerPayment {
  if (!isRecord(value)) return false;
  return (
    isNonEmptyString(value.id) &&
    typeof value.date === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(value.date) &&
    isNonEmptyString(value.buyerId) &&
    isNonEmptyString(value.buyerName) &&
    Number.isSafeInteger(value.amountKHR) &&
    ['COLLECT_CREDIT', 'PAY_SETTLEMENT', 'ROLLOVER_APPLIED', 'REVERSAL'].includes(
      String(value.direction)
    ) &&
    (value.direction !== 'COLLECT_CREDIT' || (value.amountKHR as number) > 0) &&
    (value.direction !== 'PAY_SETTLEMENT' || (value.amountKHR as number) < 0) &&
    (value.direction !== 'REVERSAL' || value.amountKHR === 0) &&
    (value.reversalOfPaymentId === undefined || isNonEmptyString(value.reversalOfPaymentId)) &&
    (value.reversalReason === undefined || typeof value.reversalReason === 'string') &&
    (value.allocations === undefined ||
      (Array.isArray(value.allocations) &&
        value.allocations.every(
          (allocation) =>
            isRecord(allocation) &&
            isNonEmptyString(allocation.orderId) &&
            Number.isSafeInteger(allocation.amountKHR) &&
            (allocation.amountKHR as number) > 0
        ))) &&
    typeof value.note === 'string' &&
    isDate(value.createdAt)
  );
}

function isOfficialSourceMeta(value: unknown): boolean {
  if (value === undefined) return true;
  if (!isRecord(value)) return false;
  return (
    typeof value.provider === 'string' &&
    ['LIVE', 'CACHED', 'MANUAL', 'UNAVAILABLE'].includes(String(value.feedStatus)) &&
    (value.cached === undefined || typeof value.cached === 'boolean') &&
    (value.regionLabel === undefined || typeof value.regionLabel === 'string') &&
    (value.warning === undefined || typeof value.warning === 'string')
  );
}

function isWindowResult(value: unknown, key: string): value is WindowReferenceRecord {
  if (!isRecord(value) || !isRecord(value.posts)) return false;
  const expectedPosts = ALL_POSTS;
  const posts = value.posts as Record<string, unknown>;
  const validPosts = expectedPosts.every((post) => {
    const codes = posts[post];
    if (codes === undefined && (post === 'K' || post === 'P' || post === 'O' || post === 'Z')) {
      return true;
    }
    return (
      isRecord(codes) &&
      typeof codes.twoDigit === 'string' &&
      typeof codes.threeDigit === 'string' &&
      (codes.twoDigits === undefined ||
        (Array.isArray(codes.twoDigits) && codes.twoDigits.every((d) => typeof d === 'string'))) &&
      (codes.threeDigits === undefined ||
        (Array.isArray(codes.threeDigits) && codes.threeDigits.every((d) => typeof d === 'string')))
    );
  });
  return (
    value.key === key &&
    typeof value.date === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(value.date) &&
    Object.prototype.hasOwnProperty.call(SESSION_CONFIGS, value.session as string) &&
    validPosts &&
    (value.activeMainRegionId === undefined ||
      PM_STATION_REGIONS.includes(value.activeMainRegionId as (typeof PM_STATION_REGIONS)[number])) &&
    ['UNENTERED', 'DRAFT', 'CONFIRMED'].includes(String(value.status)) &&
    (value.sourceLabel === undefined || typeof value.sourceLabel === 'string') &&
    (value.fetchedAt === undefined || isDate(value.fetchedAt)) &&
    (value.confirmedAt === undefined || isDate(value.confirmedAt)) &&
    isOfficialSourceMeta(value.officialSourceMeta)
  );
}

function isLoRuleConfig(value: unknown): boolean {
  if (value === undefined) return true;
  if (!isRecord(value)) return false;
  return (
    ['ALL_TIERS', 'TOP_PRIZES_ONLY', 'CUSTOM_TIERS'].includes(String(value.preset)) &&
    Array.isArray(value.includedTiers) &&
    value.includedTiers.every((t) => typeof t === 'string') &&
    (value.channelLabel === undefined || typeof value.channelLabel === 'string') &&
    typeof value.allow2D === 'boolean' &&
    typeof value.allow3D === 'boolean' &&
    (value.billingMode === undefined ||
      ['PER_DRAW', 'FLAT_UNIT'].includes(String(value.billingMode))) &&
    (value.stationScope === undefined ||
      ['S1', 'ALL_ACTIVE'].includes(String(value.stationScope)))
  );
}

function isSettings(value: unknown): value is AppSettings {
  if (!isRecord(value)) return false;
  return (
    isNonEmptyString(value.hostName) &&
    typeof value.exchangeRateKHRPerUSD === 'number' &&
    Number.isFinite(value.exchangeRateKHRPerUSD) &&
    value.exchangeRateKHRPerUSD > 0 &&
    typeof value.defaultRateFactorT2 === 'number' &&
    Number.isFinite(value.defaultRateFactorT2) &&
    value.defaultRateFactorT2 >= 0 &&
    typeof value.defaultRateFactorT3 === 'number' &&
    Number.isFinite(value.defaultRateFactorT3) &&
    value.defaultRateFactorT3 >= 0 &&
    isSafeAmount(value.riskAlertThresholdKHR) &&
    isSafeAmount(value.maxAcceptableSessionLossKHR) &&
    ['75', '100', '125', '150', '175', '200'].includes(String(value.displayScale)) &&
    typeof value.highContrast === 'boolean' &&
    ['light', 'dark'].includes(String(value.themeMode)) &&
    ['KHR', 'USD', 'BOTH'].includes(String(value.currencyDisplay)) &&
    ['BILINGUAL', 'EN', 'KM'].includes(String(value.languageMode)) &&
    typeof value.hostOverrideCutoff === 'boolean' &&
    isLoRuleConfig(value.loRuleConfig) &&
    (value.loRuleBySession === undefined ||
      (isRecord(value.loRuleBySession) &&
        isLoRuleConfig(value.loRuleBySession.PM_1630) &&
        isLoRuleConfig(value.loRuleBySession.EV_1830)))
  );
}

function getSnapshotValidationIssue(value: unknown): string | null {
  if (!isRecord(value)) return 'snapshot must be an object';
  if (!Array.isArray(value.buyers) || !value.buyers.every(isBuyer)) return 'buyer records are invalid';
  if (!Array.isArray(value.orders)) return 'orders must be an array';
  const invalidOrderIndex = value.orders.findIndex((order) => !isOrder(order));
  if (invalidOrderIndex >= 0) {
    const invalidOrder = value.orders[invalidOrderIndex];
    const invalidId = isRecord(invalidOrder) ? String(invalidOrder.id ?? invalidOrderIndex) : String(invalidOrderIndex);
    return `order record ${invalidId} is invalid: ${getOrderValidationIssue(invalidOrder) ?? 'unknown validation failure'}`;
  }
  if (!isRecord(value.windowResults)) return 'window results must be an object';
  if (!Array.isArray(value.payments) || !value.payments.every(isPayment)) return 'payment records are invalid';
  if (!isSettings(value.settings)) return 'settings are invalid';

  const buyerIds = new Set<string>();
  for (const buyer of value.buyers) {
    if (buyerIds.has(buyer.id)) return 'buyer IDs are duplicated';
    buyerIds.add(buyer.id);
  }

  const orderIds = new Set<string>();
  for (const order of value.orders) {
    if (orderIds.has(order.id)) return 'order IDs are duplicated';
    orderIds.add(order.id);
    if (!buyerIds.has(order.buyerId)) {
      return `order ${order.id} references a missing customer`;
    }
  }

  const paymentIds = new Set<string>();
  for (const payment of value.payments) {
    if (paymentIds.has(payment.id)) return 'payment IDs are duplicated';
    paymentIds.add(payment.id);
    if (!buyerIds.has(payment.buyerId)) {
      return `payment ${payment.id} references a missing customer`;
    }
    if (payment.allocations?.length) {
      const allocationTotal = payment.allocations.reduce(
        (sum, allocation) => sum + allocation.amountKHR,
        0
      );
      const expectedAllocationTotal =
        payment.direction === 'COLLECT_CREDIT'
          ? payment.amountKHR
          : payment.direction === 'PAY_SETTLEMENT'
            ? Math.abs(payment.amountKHR)
            : null;
      if (
        expectedAllocationTotal === null ||
        !Number.isSafeInteger(allocationTotal) ||
        allocationTotal !== expectedAllocationTotal
      ) {
        return 'payment allocation totals are inconsistent';
      }
      if (
        payment.allocations.some((allocation) => {
          const linkedOrder = (value.orders as unknown[]).find(
            (order: unknown): order is Record<string, unknown> =>
              isRecord(order) && order.id === allocation.orderId
          );
          return !linkedOrder || linkedOrder.buyerId !== payment.buyerId;
        })
      ) {
        return 'payment allocation references a missing order or another customer';
      }
    }
    if (payment.allocations?.some((allocation) => !orderIds.has(allocation.orderId))) {
      return 'payment allocation references a missing order';
    }
    if (
      payment.reversalOfPaymentId !== undefined &&
      !value.payments.some((candidate) => candidate.id === payment.reversalOfPaymentId)
    ) {
      return 'payment reversal references a missing source payment';
    }
  }

  for (const [key, result] of Object.entries(value.windowResults)) {
    if (!isWindowResult(result, key)) return `window result ${key} is invalid`;
  }
  return null;
}

function isSnapshot(value: unknown): value is AppStateSnapshot {
  return getSnapshotValidationIssue(value) === null;
}

export function serializeBackup(
  snapshot: AppStateSnapshot,
  exportedAt = new Date().toISOString()
): string {
  if (!isSnapshot(snapshot) || !Number.isFinite(Date.parse(exportedAt))) {
    throw new TypeError(`Cannot export an invalid application snapshot: ${getSnapshotValidationIssue(snapshot) ?? 'invalid export timestamp'}.`);
  }
  const envelope: BackupEnvelope = {
    format: 'generic-pos-ledger-backup',
    version: 2,
    exportedAt,
    snapshot,
  };
  return JSON.stringify(envelope, null, 2);
}

export function parseBackup(raw: string): BackupEnvelope {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new TypeError('Backup file is not valid JSON.');
  }
  if (
    !isRecord(parsed) ||
    parsed.format !== 'generic-pos-ledger-backup' ||
    (parsed.version !== 1 && parsed.version !== 2) ||
    typeof parsed.exportedAt !== 'string' ||
    !Number.isFinite(Date.parse(parsed.exportedAt)) ||
    !isSnapshot(parsed.snapshot)
  ) {
    throw new TypeError('Backup file has an unsupported version or invalid data structure.');
  }
  // Version 1 remains importable. Parsing normalizes the envelope to the current
  // version without rewriting historical KHR totals or inventing missing FX rates.
  return {
    format: 'generic-pos-ledger-backup',
    version: 2,
    exportedAt: parsed.exportedAt,
    snapshot: parsed.snapshot as AppStateSnapshot,
  };
}
