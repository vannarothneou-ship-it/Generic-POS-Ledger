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
import { isNonEmptyString, isRecord } from '../utils/guards';

export interface BackupEnvelope {
  format: 'generic-pos-ledger-backup';
  version: 2;
  exportedAt: string;
  /** Optional SHA-256 hex digest over canonical { format, version, exportedAt, snapshot }. */
  integritySha256?: string;
  snapshot: AppStateSnapshot;
}

export interface EncryptedBackupEnvelope {
  format: 'generic-pos-ledger-backup-encrypted';
  version: 1;
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  cipher: 'AES-256-GCM';
  saltB64: string;
  ivB64: string;
  ciphertextB64: string;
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
    ...(typeof parsed.integritySha256 === 'string' ? { integritySha256: parsed.integritySha256 } : {}),
    snapshot: parsed.snapshot as AppStateSnapshot,
  };
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  if (typeof Buffer !== 'undefined') {
    const buf = Buffer.from(b64, 'base64');
    const out = new Uint8Array(new ArrayBuffer(buf.length));
    out.set(buf);
    return out;
  }
  const binary = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

async function computeBackupSha256(envelope: Omit<BackupEnvelope, 'integritySha256'>): Promise<string> {
  const canonical = JSON.stringify({
    format: envelope.format,
    version: envelope.version,
    exportedAt: envelope.exportedAt,
    snapshot: envelope.snapshot,
  });
  const encoded = new TextEncoder().encode(canonical);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', encoded);
  return bytesToHex(new Uint8Array(digest));
}

/** Exports a backup JSON string with a SHA-256 integrity checksum. */
export async function serializeVerifiedBackup(
  snapshot: AppStateSnapshot,
  exportedAt = new Date().toISOString()
): Promise<string> {
  if (!isSnapshot(snapshot) || !Number.isFinite(Date.parse(exportedAt))) {
    throw new TypeError(
      `Cannot export an invalid application snapshot: ${getSnapshotValidationIssue(snapshot) ?? 'invalid export timestamp'}.`
    );
  }
  const base = {
    format: 'generic-pos-ledger-backup' as const,
    version: 2 as const,
    exportedAt,
    snapshot,
  };
  const integritySha256 = await computeBackupSha256(base);
  const envelope: BackupEnvelope = { ...base, integritySha256 };
  return JSON.stringify(envelope, null, 2);
}

/** Parses a backup and verifies its SHA-256 checksum when present. */
export async function verifyAndParseBackup(raw: string): Promise<BackupEnvelope> {
  const envelope = parseBackup(raw);
  if (envelope.integritySha256) {
    const expected = await computeBackupSha256({
      format: envelope.format,
      version: envelope.version,
      exportedAt: envelope.exportedAt,
      snapshot: envelope.snapshot,
    });
    if (envelope.integritySha256.toLowerCase() !== expected.toLowerCase()) {
      throw new TypeError('Backup integrity check failed (SHA-256 mismatch — file may be corrupted or modified).');
    }
  }
  return envelope;
}

const PBKDF2_ITERATIONS = 250_000;

async function deriveAesKey(passphrase: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<CryptoKey> {
  const keyMaterial = await globalThis.crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return globalThis.crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

/** Encrypts a verified backup snapshot using PBKDF2-SHA256 + AES-256-GCM. */
export async function encryptBackupWithPassphrase(
  snapshot: AppStateSnapshot,
  passphrase: string,
  exportedAt = new Date().toISOString()
): Promise<string> {
  if (!passphrase || passphrase.length < 6) {
    throw new TypeError('Backup passphrase must be at least 6 characters.');
  }
  const plaintext = await serializeVerifiedBackup(snapshot, exportedAt);
  const salt = new Uint8Array(new ArrayBuffer(16));
  const iv = new Uint8Array(new ArrayBuffer(12));
  globalThis.crypto.getRandomValues(salt);
  globalThis.crypto.getRandomValues(iv);
  const key = await deriveAesKey(passphrase, salt, PBKDF2_ITERATIONS);
  const encrypted = await globalThis.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    new TextEncoder().encode(plaintext)
  );
  const envelope: EncryptedBackupEnvelope = {
    format: 'generic-pos-ledger-backup-encrypted',
    version: 1,
    kdf: 'PBKDF2-SHA256',
    iterations: PBKDF2_ITERATIONS,
    cipher: 'AES-256-GCM',
    saltB64: bytesToBase64(salt),
    ivB64: bytesToBase64(iv),
    ciphertextB64: bytesToBase64(new Uint8Array(encrypted)),
  };
  return JSON.stringify(envelope, null, 2);
}

/** Decrypts an AES-256-GCM encrypted backup and verifies its inner SHA-256 checksum. */
export async function decryptBackupWithPassphrase(
  rawEncrypted: string,
  passphrase: string
): Promise<BackupEnvelope> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawEncrypted);
  } catch {
    throw new TypeError('Encrypted backup is not valid JSON.');
  }
  if (
    !isRecord(parsed) ||
    parsed.format !== 'generic-pos-ledger-backup-encrypted' ||
    parsed.version !== 1 ||
    parsed.kdf !== 'PBKDF2-SHA256' ||
    parsed.cipher !== 'AES-256-GCM' ||
    typeof parsed.iterations !== 'number' ||
    parsed.iterations < 100_000 ||
    typeof parsed.saltB64 !== 'string' ||
    typeof parsed.ivB64 !== 'string' ||
    typeof parsed.ciphertextB64 !== 'string'
  ) {
    throw new TypeError('Unsupported or malformed encrypted backup envelope.');
  }
  const salt = base64ToBytes(parsed.saltB64);
  const iv = base64ToBytes(parsed.ivB64);
  const ciphertext = base64ToBytes(parsed.ciphertextB64);
  const key = await deriveAesKey(passphrase, salt, parsed.iterations);
  let decrypted: ArrayBuffer;
  try {
    decrypted = await globalThis.crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext);
  } catch {
    throw new TypeError('Wrong passphrase or corrupted encrypted backup.');
  }
  const plaintext = new TextDecoder().decode(decrypted);
  return verifyAndParseBackup(plaintext);
}
