import crypto from 'node:crypto';
import QRCode from 'qrcode';
import type {
  BakongKhqrPayload,
  BakongVerificationResult,
  LedgerCurrency,
} from '../telegram-khqr-types';

export const KHQR_TTL_MS = 10 * 60 * 1000; // 10 minutes
const NBC_BAKONG_CHECK_MD5_URL = 'https://api-bakong.nbc.gov.kh/v1/check_transaction_by_md5';

interface MockPaymentRecord {
  md5: string;
  amount: number;
  currency: LedgerCurrency;
  transactionHash: string;
  fromAccountId: string;
  paidAtIso: string;
}

let runtimeMockModeOverride: boolean | null = null;
const mockSettledPayments = new Map<string, MockPaymentRecord>();

export function setBakongMockModeOverride(enabled: boolean | null): void {
  runtimeMockModeOverride = enabled;
}

export function isBakongMockMode(): boolean {
  if (runtimeMockModeOverride !== null) return runtimeMockModeOverride;
  const raw = (process.env.BAKONG_MOCK_MODE || '').trim().toLowerCase();
  return raw === 'true' || raw === '1' || raw === 'yes';
}

export function registerMockBakongPayment(params: {
  md5: string;
  amount: number;
  currency: LedgerCurrency;
  fromAccountId?: string;
}): void {
  const normalizedMd5 = params.md5.trim().toLowerCase();
  mockSettledPayments.set(normalizedMd5, {
    md5: normalizedMd5,
    amount: params.amount,
    currency: params.currency,
    transactionHash: `mock_tx_${normalizedMd5.slice(0, 12)}`,
    fromAccountId: params.fromAccountId || 'customer@aba',
    paidAtIso: new Date().toISOString(),
  });
}

export function clearMockBakongPayments(): void {
  mockSettledPayments.clear();
}

function formatTlv(tag: string, value: string): string {
  const len = Buffer.byteLength(value, 'utf8');
  return `${tag}${String(len).padStart(2, '0')}${value}`;
}

/**
 * CRC-16/CCITT-FALSE (poly 0x1021, init 0xFFFF) required by EMVCo / Bakong KHQR Tag 63.
 */
export function computeEmvCrc16(payloadWithTag63Prefix: string): string {
  let crc = 0xffff;
  const bytes = Buffer.from(payloadWithTag63Prefix, 'utf8');
  for (let i = 0; i < bytes.length; i += 1) {
    crc ^= bytes[i] << 8;
    for (let bit = 0; bit < 8; bit += 1) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

export function computeKhqrMd5(khqrString: string): string {
  return crypto.createHash('md5').update(khqrString, 'utf8').digest('hex').toLowerCase();
}

function sanitizeEmvAscii(raw: string, maxLen: number, fallback: string): string {
  const cleaned = String(raw || '')
    .replace(/[^\x20-\x7E]/g, '')
    .trim()
    .slice(0, maxLen);
  return cleaned || fallback;
}

/**
 * Generates an EMVCo / NBC Cambodia dynamic Bakong KHQR string, its 32-char lowercase MD5,
 * and a scannable PNG QR buffer.
 */
export async function generateDynamicBakongKhqr(params: {
  amount: number;
  currency: LedgerCurrency;
  billNumber: string;
  bakongAccountId?: string;
  merchantName?: string;
  merchantCity?: string;
  ttlMs?: number;
  nowMs?: number;
  nonce?: string;
}): Promise<BakongKhqrPayload> {
  if (!Number.isFinite(params.amount) || params.amount <= 0) {
    throw new RangeError('KHQR amount must be a positive finite number.');
  }

  const nowMs = params.nowMs ?? Date.now();
  const ttlMs = params.ttlMs ?? KHQR_TTL_MS;
  const expiresMs = nowMs + ttlMs;

  const accountId = sanitizeEmvAscii(
    params.bakongAccountId || process.env.BAKONG_ACCOUNT_ID || 'merchant@aclb',
    32,
    'merchant@aclb'
  );
  const merchantName = sanitizeEmvAscii(
    params.merchantName || process.env.BAKONG_MERCHANT_NAME || 'Generic POS Ledger',
    25,
    'Generic POS Ledger'
  );
  const merchantCity = sanitizeEmvAscii(
    params.merchantCity || process.env.BAKONG_MERCHANT_CITY || 'Phnom Penh',
    15,
    'Phnom Penh'
  );

  // Add short nonce suffix when regenerating on the same ticket so every QR has a unique MD5.
  const billRef = sanitizeEmvAscii(
    params.nonce ? `${params.billNumber}-${params.nonce}` : params.billNumber,
    25,
    'PM-0000'
  );

  const currencyCode = params.currency === 'USD' ? '840' : '116';
  const amountStr =
    params.currency === 'USD'
      ? Number(params.amount).toFixed(2)
      : String(Math.round(params.amount));

  // Tag 29: Individual Bakong account info
  const merchantAccountInfo = formatTlv('29', formatTlv('00', accountId));
  // Tag 62: Additional data field (01 = bill number)
  const additionalData = formatTlv('62', formatTlv('01', billRef));
  // Tag 99: Bakong timestamp (00 = created ms, 01 = expiration ms)
  const timestampTag = formatTlv(
    '99',
    `${formatTlv('00', String(nowMs))}${formatTlv('01', String(expiresMs))}`
  );

  const body =
    formatTlv('00', '01') + // Payload Format Indicator
    formatTlv('01', '12') + // Point of Initiation Method: 12 = Dynamic QR
    merchantAccountInfo +
    formatTlv('52', '5999') + // MCC
    formatTlv('53', currencyCode) +
    formatTlv('54', amountStr) +
    formatTlv('58', 'KH') +
    formatTlv('59', merchantName) +
    formatTlv('60', merchantCity) +
    additionalData +
    timestampTag +
    '6304';

  const crc = computeEmvCrc16(body);
  const khqrString = `${body}${crc}`;
  const md5 = computeKhqrMd5(khqrString);

  const pngBuffer = await QRCode.toBuffer(khqrString, {
    type: 'png',
    width: 512,
    margin: 2,
    errorCorrectionLevel: 'M',
  });

  return {
    khqrString,
    md5,
    amount: params.currency === 'USD' ? Number(amountStr) : Math.round(params.amount),
    currency: params.currency,
    billNumber: params.billNumber,
    expiresAtIso: new Date(expiresMs).toISOString(),
    pngBuffer,
  };
}

/**
 * SSRF protection for optional BAKONG_RELAY_URL (must be public HTTPS URL).
 */
export function validateBakongRelayUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('BAKONG_RELAY_URL is not a valid URL.');
  }

  if (parsed.protocol !== 'https:') {
    throw new Error('BAKONG_RELAY_URL must use https://.');
  }

  const host = parsed.hostname.toLowerCase();
  const isPrivateHost =
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host === '0.0.0.0' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host);

  if (isPrivateHost) {
    throw new Error('BAKONG_RELAY_URL cannot point to loopback, link-local, or private network addresses.');
  }

  return parsed;
}

export function getBakongModeStatus(): {
  mode: 'mock' | 'relay' | 'nbc_open_api' | 'unconfigured';
  mockMode: boolean;
  relayConfigured: boolean;
} {
  const mockMode = isBakongMockMode();
  const rawRelay = (process.env.BAKONG_RELAY_URL || '').trim();
  const token = (process.env.BAKONG_API_TOKEN || '').trim();

  if (mockMode) {
    return { mode: 'mock', mockMode: true, relayConfigured: Boolean(rawRelay) };
  }
  if (rawRelay) {
    return { mode: 'relay', mockMode: false, relayConfigured: true };
  }
  if (token) {
    return { mode: 'nbc_open_api', mockMode: false, relayConfigured: false };
  }
  return { mode: 'unconfigured', mockMode: false, relayConfigured: false };
}

function parseBakongCurrency(raw: unknown): LedgerCurrency | null {
  const val = String(raw || '').trim().toUpperCase();
  if (val === 'USD' || val === '840') return 'USD';
  if (val === 'KHR' || val === '116') return 'KHR';
  return null;
}

/**
 * Verifies a Bakong KHQR payment using its 32-char lowercase MD5 hash.
 * Supports:
 *   1. BAKONG_MOCK_MODE=true (for local/staging/automated tests)
 *   2. Optional BAKONG_RELAY_URL (Cambodia-IP HTTPS proxy from Vercel)
 *   3. Direct NBC Bakong Open API (`https://api-bakong.nbc.gov.kh/v1/check_transaction_by_md5`)
 */
export async function verifyTransactionByMd5(
  md5: string,
  options: {
    /** Optional fallback expected values used ONLY when mock auto-settle is explicitly requested. */
    mockAutoApprove?: { amount: number; currency: LedgerCurrency };
    fetchImpl?: typeof fetch;
  } = {}
): Promise<BakongVerificationResult> {
  const normalizedMd5 = String(md5 || '').trim().toLowerCase();
  if (!/^[a-f0-9]{32}$/.test(normalizedMd5)) {
    return {
      paid: false,
      status: 'ERROR',
      md5: normalizedMd5,
      amount: null,
      currency: null,
      source: isBakongMockMode() ? 'mock' : 'nbc_open_api',
      message: 'Invalid KHQR MD5 hash (expected 32 lowercase hex characters).',
    };
  }

  if (isBakongMockMode()) {
    const mockTx = mockSettledPayments.get(normalizedMd5);
    if (mockTx) {
      return {
        paid: true,
        status: 'PAID',
        md5: normalizedMd5,
        amount: mockTx.amount,
        currency: mockTx.currency,
        transactionHash: mockTx.transactionHash,
        fromAccountId: mockTx.fromAccountId,
        toAccountId: process.env.BAKONG_ACCOUNT_ID || 'merchant@aclb',
        paidAtIso: mockTx.paidAtIso,
        source: 'mock',
        message: 'Confirmed via BAKONG_MOCK_MODE.',
      };
    }

    if (options.mockAutoApprove) {
      return {
        paid: true,
        status: 'PAID',
        md5: normalizedMd5,
        amount: options.mockAutoApprove.amount,
        currency: options.mockAutoApprove.currency,
        transactionHash: `mock_auto_${normalizedMd5.slice(0, 12)}`,
        fromAccountId: 'mock_customer@aba',
        toAccountId: process.env.BAKONG_ACCOUNT_ID || 'merchant@aclb',
        paidAtIso: new Date().toISOString(),
        source: 'mock',
        message: 'Confirmed via BAKONG_MOCK_MODE auto-approve.',
      };
    }

    return {
      paid: false,
      status: 'PENDING',
      md5: normalizedMd5,
      amount: null,
      currency: null,
      source: 'mock',
      message: 'Awaiting mock Bakong payment confirmation.',
    };
  }

  const rawRelay = (process.env.BAKONG_RELAY_URL || '').trim();
  const token = (process.env.BAKONG_API_TOKEN || '').trim();
  let endpoint = NBC_BAKONG_CHECK_MD5_URL;
  let source: 'relay' | 'nbc_open_api' = 'nbc_open_api';

  if (rawRelay) {
    const validated = validateBakongRelayUrl(rawRelay);
    endpoint = validated.toString();
    source = 'relay';
  }

  if (!token && source === 'nbc_open_api') {
    return {
      paid: false,
      status: 'UNREACHABLE',
      md5: normalizedMd5,
      amount: null,
      currency: null,
      source,
      message: 'BAKONG_API_TOKEN is not configured (enable BAKONG_MOCK_MODE=true for staging).',
    };
  }

  const fetchFn = options.fetchImpl ?? fetch;
  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    const res = await fetchFn(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({ md5: normalizedMd5 }),
      signal: AbortSignal.timeout(12_000),
    });

    if (!res.ok) {
      return {
        paid: false,
        status: 'UNREACHABLE',
        md5: normalizedMd5,
        amount: null,
        currency: null,
        source,
        message: `Bakong verification HTTP ${res.status}.`,
      };
    }

    const json = (await res.json()) as {
      responseCode?: number;
      responseMessage?: string;
      data?: {
        hash?: string;
        fromAccountId?: string;
        toAccountId?: string;
        currency?: string;
        amount?: number | string;
        acknowledgedDateMs?: number;
        createdDateMs?: number;
      } | null;
    };

    if (json?.responseCode === 0 && json.data) {
      const amountNum = Number(json.data.amount);
      const currency = parseBakongCurrency(json.data.currency);
      const tsMs = json.data.acknowledgedDateMs || json.data.createdDateMs || Date.now();
      return {
        paid: Number.isFinite(amountNum) && amountNum > 0 && currency !== null,
        status: 'PAID',
        md5: normalizedMd5,
        amount: Number.isFinite(amountNum) ? amountNum : null,
        currency,
        transactionHash: json.data.hash,
        fromAccountId: json.data.fromAccountId,
        toAccountId: json.data.toAccountId,
        paidAtIso: new Date(tsMs).toISOString(),
        source,
        message: json.responseMessage || 'Transaction confirmed.',
      };
    }

    return {
      paid: false,
      status: 'PENDING',
      md5: normalizedMd5,
      amount: null,
      currency: null,
      source,
      message: json?.responseMessage || 'Transaction not yet settled.',
    };
  } catch (err) {
    return {
      paid: false,
      status: 'UNREACHABLE',
      md5: normalizedMd5,
      amount: null,
      currency: null,
      source,
      message: err instanceof Error ? err.message : 'Bakong API network error.',
    };
  }
}
