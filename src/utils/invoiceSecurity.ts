import { SESSION_CONFIGS, type BatchOrder, type OrderLine, type SessionId } from '../types/pos';

const OFFLINE_PAYLOAD_PREFIX = 'GPL1';
const SERVER_PAYLOAD_PREFIX = 'GPL2';
/**
 * Non-secret local checksum tag for offline integrity detection only (GPL1).
 * Real anti-forgery verification uses server-side HMAC-SHA256 (GPL2 via /api/invoice-seal).
 */
const LOCAL_CHECKSUM_TAG = 'GPL-LOCAL-CHECKSUM-V1';

/** Default maximum claim window (hours) after draw time before an unclaimed ticket expires. */
export const DEFAULT_CLAIM_WINDOW_HOURS = 72;

function mixHash32(input: string, seed: number): number {
  let h = seed >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b) >>> 0;
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35) >>> 0;
  h ^= h >>> 16;
  return h >>> 0;
}

function computeLocalChecksumHex(canonicalInput: string): string {
  const tagged = `${LOCAL_CHECKSUM_TAG}|${canonicalInput}`;
  const partA = mixHash32(tagged, 0x811c9dc5).toString(16).padStart(8, '0');
  const partB = mixHash32(`${canonicalInput}|${LOCAL_CHECKSUM_TAG}`, 0x9e3779b1)
    .toString(16)
    .padStart(8, '0');
  return `${partA}${partB}`.slice(0, 12).toUpperCase();
}

export function buildLinesFingerprint(lines: OrderLine[]): string {
  const canonical = lines
    .map((line) => {
      const nums = [...line.expandedNumbers].sort().join(',');
      const posts = [...line.posts].sort().join('');
      return `${line.allocationMode}:${posts}:${nums}:${line.unitRateKHR}:${line.lineGrossKHR}`;
    })
    .join(';');
  return mixHash32(canonical, 0x243f6a88).toString(16).padStart(8, '0').toUpperCase();
}

/**
 * Computes how many hours have elapsed since the ticket's draw time (or creation time).
 * Returns 0 if the draw time is in the future.
 */
export function computeInvoiceAgeHours(order: BatchOrder, nowMs = Date.now()): number {
  const drawTimeSuffix = order.session === 'EV_1830' ? 'T18:30:00' : 'T16:30:00';
  const drawDateMs = Date.parse(`${order.date}${drawTimeSuffix}`);
  const createdMs = Date.parse(order.createdAt);
  const referenceMs = Number.isFinite(drawDateMs)
    ? drawDateMs
    : Number.isFinite(createdMs)
      ? createdMs
      : nowMs;
  const diffMs = nowMs - referenceMs;
  if (!Number.isFinite(diffMs) || diffMs <= 0) return 0;
  return diffMs / (1000 * 60 * 60);
}

export interface SignedInvoiceQr {
  payload: string;
  sealCode: string;
  linesFingerprint: string;
  isServerSigned: boolean;
}

/**
 * Builds the canonical GPL2 body string used for server-side HMAC-SHA256 signing.
 */
export function buildServerSealBody(order: BatchOrder): { body: string; linesFingerprint: string } {
  const linesFingerprint = buildLinesFingerprint(order.lines);
  const body = [
    SERVER_PAYLOAD_PREFIX,
    order.id,
    order.date,
    order.session,
    String(order.version),
    String(order.netTotalKHR),
    linesFingerprint,
  ].join('|');
  return { body, linesFingerprint };
}

/**
 * Generates a compact QR verification payload for an issued invoice.
 * - If the order carries a server-issued HMAC-SHA256 `serverSealCode`, emits GPL2|...|seal16.
 * - Otherwise emits GPL1|...|checksum12 (offline integrity check only; verified against local ledger).
 */
export function buildInvoiceVerificationPayload(order: BatchOrder): SignedInvoiceQr {
  const linesFingerprint = buildLinesFingerprint(order.lines);
  if (order.serverSealCode && /^[0-9A-F]{16}$/i.test(order.serverSealCode)) {
    const sealCode = order.serverSealCode.toUpperCase();
    const body = [
      SERVER_PAYLOAD_PREFIX,
      order.id,
      order.date,
      order.session,
      String(order.version),
      String(order.netTotalKHR),
      linesFingerprint,
    ].join('|');
    return {
      payload: `${body}|${sealCode}`,
      sealCode,
      linesFingerprint,
      isServerSigned: true,
    };
  }
  const body = [
    OFFLINE_PAYLOAD_PREFIX,
    order.id,
    order.date,
    order.session,
    String(order.version),
    String(order.netTotalKHR),
    linesFingerprint,
  ].join('|');
  const sealCode = computeLocalChecksumHex(body);
  return {
    payload: `${body}|${sealCode}`,
    sealCode,
    linesFingerprint,
    isServerSigned: false,
  };
}

/**
 * Requests a server-side HMAC-SHA256 seal from /api/invoice-seal.
 * Returns null if offline or if INVOICE_SEAL_SECRET is not configured on the server.
 */
export async function requestServerInvoiceSeal(
  order: BatchOrder
): Promise<{ sealCode: string; payload: string } | null> {
  try {
    const { body } = buildServerSealBody(order);
    const resp = await fetch('/api/invoice-seal', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'sign', body }),
    });
    if (!resp.ok) return null;
    const json = (await resp.json()) as { ok?: boolean; sealCode?: string; payload?: string };
    if (json.ok && typeof json.sealCode === 'string' && typeof json.payload === 'string') {
      return { sealCode: json.sealCode, payload: json.payload };
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Verifies a GPL2 HMAC-SHA256 invoice QR payload against /api/invoice-seal.
 * Returns true/false when verified by server, or null when offline / server unconfigured.
 */
export async function verifyServerInvoiceSeal(payload: string): Promise<boolean | null> {
  if (!payload.startsWith(`${SERVER_PAYLOAD_PREFIX}|`)) return null;
  try {
    const resp = await fetch('/api/invoice-seal', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'verify', payload }),
    });
    if (!resp.ok) return null;
    const json = (await resp.json()) as { ok?: boolean; valid?: boolean };
    if (json.ok && typeof json.valid === 'boolean') {
      return json.valid;
    }
    return null;
  } catch {
    return null;
  }
}

export type InvoiceVerificationStatus =
  | 'AUTHENTIC'
  | 'ALREADY_CLAIMED'
  | 'EXPIRED'
  | 'VOIDED'
  | 'TAMPERED'
  | 'UNVERIFIED_EXTERNAL'
  | 'INVALID';

export interface InvoiceVerificationResult {
  status: InvoiceVerificationStatus;
  verificationTier?: 'SERVER_HMAC' | 'OFFLINE_LOCAL';
  reasonEn: string;
  reasonKm: string;
  ageHours?: number;
  claimWindowHours?: number;
  parsed?: {
    orderId: string;
    date: string;
    session: SessionId;
    version: number;
    netTotalKHR: number;
    linesFingerprint: string;
    sealCode: string;
  };
  matchedOrder?: BatchOrder;
}

export interface VerifyInvoiceOptions {
  nowMs?: number;
  claimWindowHours?: number;
  /** Result from verifyServerInvoiceSeal() when checking a GPL2 payload online. */
  serverHmacValid?: boolean | null;
}

function evaluateMatchedOrderStatus(
  order: BatchOrder,
  parsed: NonNullable<InvoiceVerificationResult['parsed']>,
  successEn: string,
  successKm: string,
  options?: VerifyInvoiceOptions
): InvoiceVerificationResult {
  const nowMs = options?.nowMs ?? Date.now();
  const claimWindowHours = options?.claimWindowHours ?? DEFAULT_CLAIM_WINDOW_HOURS;
  const ageHours = computeInvoiceAgeHours(order, nowMs);

  if (order.status === 'VOIDED') {
    return {
      status: 'VOIDED',
      reasonEn:
        'Authentic receipt, but this ticket has been VOIDED / CANCELED in the system. Do not pay out.',
      reasonKm:
        'វិក្កយបត្រដើមពិតមែន ប៉ុន្តែសំបុត្រនេះត្រូវបានលុបចោល (VOIDED) ក្នុងប្រព័ន្ធហើយ។ ហាមទូទាត់!',
      ageHours,
      claimWindowHours,
      parsed,
      matchedOrder: order,
    };
  }

  if (order.settlementCleared || order.settlementClearedAt) {
    return {
      status: 'ALREADY_CLAIMED',
      reasonEn:
        'Authentic ticket, but this invoice has ALREADY been marked Claimed / Paid in the system. Do NOT pay twice!',
      reasonKm:
        'វិក្កយបត្រដើមពិតមែន ប៉ុន្តែត្រូវបានបញ្ជាក់ថា បើករង្វាន់ / ទូទាត់រួចរាល់ហើយ! ហាមសងម្តងទៀត!',
      ageHours,
      claimWindowHours,
      parsed,
      matchedOrder: order,
    };
  }

  if (ageHours > claimWindowHours) {
    const roundedHours = Math.floor(ageHours);
    const days = Math.floor(roundedHours / 24);
    return {
      status: 'EXPIRED',
      reasonEn: `Authentic ticket, but it is ${roundedHours}h (${days}d) past draw time — exceeds the ${claimWindowHours}-hour claim limit. Invalid to claim.`,
      reasonKm: `វិក្កយបត្រដើមពិតមែន ប៉ុន្តែហួសកំណត់ ${claimWindowHours} ម៉ោងហើយ (${roundedHours} ម៉ោង / ${days} ថ្ងៃ) — ផុតកំណត់មិនអាចបើករង្វាន់បានទេ!`,
      ageHours,
      claimWindowHours,
      parsed,
      matchedOrder: order,
    };
  }

  return {
    status: 'AUTHENTIC',
    reasonEn: successEn,
    reasonKm: successKm,
    ageHours,
    claimWindowHours,
    parsed,
    matchedOrder: order,
  };
}

/**
 * Cryptographically verifies a scanned QR payload, 12-char Seal code, or Ticket ID
 * and cross-checks it against the system's live ledger orders to detect forged,
 * altered, voided, already-claimed, or expired (>72h) invoices.
 */
export function verifyInvoiceQrPayload(
  rawInput: string,
  orders: BatchOrder[],
  options?: VerifyInvoiceOptions
): InvoiceVerificationResult {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return {
      status: 'INVALID',
      reasonEn: 'Empty verification code.',
      reasonKm: 'គ្មានកូដសម្រាប់ផ្ទៀងផ្ទាត់ទេ។',
    };
  }

  // Support 1: 12-char offline checksum or 16-char server HMAC Seal lookup
  const sealMatch = trimmed.match(/^(?:seal\s*[:#-]?\s*)?([0-9a-f]{12}|[0-9a-f]{16})$/i);
  if (sealMatch) {
    const targetSeal = sealMatch[1].toUpperCase();
    for (const order of orders) {
      const signed = buildInvoiceVerificationPayload(order);
      if (signed.sealCode === targetSeal) {
        const parsed = {
          orderId: order.id,
          date: order.date,
          session: order.session,
          version: order.version,
          netTotalKHR: order.netTotalKHR,
          linesFingerprint: signed.linesFingerprint,
          sealCode: signed.sealCode,
        };
        const tier: 'SERVER_HMAC' | 'OFFLINE_LOCAL' = signed.isServerSigned
          ? 'SERVER_HMAC'
          : 'OFFLINE_LOCAL';
        return {
          ...evaluateMatchedOrderStatus(
            order,
            parsed,
            signed.isServerSigned
              ? 'Verified via server HMAC-SHA256 seal — valid and within the claim window.'
              : 'Matched local device ledger (offline checksum — not server HMAC-verified).',
            signed.isServerSigned
              ? 'បានផ្ទៀងផ្ទាត់ត្រឹមត្រូវ ១០០% តាមរយៈ HMAC-SHA256 Server Seal — មានសុពលភាព។'
              : 'ត្រូវគ្នានឹងបញ្ជីក្នុងម៉ាស៊ីន (ផ្ទៀងផ្ទាត់ក្រៅអ៊ីនធឺណិត — មិនមែន Server HMAC)។',
            options
          ),
          verificationTier: tier,
        };
      }
    }
    return {
      status: 'TAMPERED',
      reasonEn:
        'Security Seal not found in the live ledger — this invoice may be forged, modified after printing, or from another unsynced device.',
      reasonKm:
        'រកមិនឃើញកូដ Seal នេះក្នុងបញ្ជីប្រព័ន្ធទេ — វិក្កយបត្រនេះអាចត្រូវបានកែបន្លំ ឬក្លែងក្លាយ!',
    };
  }

  // Support 2: Ticket ID lookup (e.g. "#PM-ZCQ5G9", "EV-261208-1", "#VN0930-261211-3", "#KH0845-261211-1")
  const idMatch = trimmed.match(/^#?((?:PM|EV|VN\d+|KH\d+)-[A-Z0-9-]+)$/i);
  if (idMatch) {
    const candidateId = idMatch[1].toUpperCase();
    const matchedOrder = orders.find((o) => o.id.toUpperCase() === candidateId);
    if (!matchedOrder) {
      return {
        status: 'INVALID',
        reasonEn: `Ticket #${candidateId} was not found in this device ledger.`,
        reasonKm: `រកមិនឃើញលេខសំបុត្រ #${candidateId} ក្នុងបញ្ជីប្រព័ន្ធនេះទេ។`,
      };
    }
    const signed = buildInvoiceVerificationPayload(matchedOrder);
    const parsed = {
      orderId: matchedOrder.id,
      date: matchedOrder.date,
      session: matchedOrder.session,
      version: matchedOrder.version,
      netTotalKHR: matchedOrder.netTotalKHR,
      linesFingerprint: signed.linesFingerprint,
      sealCode: signed.sealCode,
    };
    return {
      ...evaluateMatchedOrderStatus(
        matchedOrder,
        parsed,
        `Ticket #${matchedOrder.id} found in local ledger. Confirm printed Seal matches ${signed.sealCode}.`,
        `រកឃើញសំបុត្រ #${matchedOrder.id} ក្នុងបញ្ជី។ សូមផ្ទៀងផ្ទាត់ថា Seal លើក្រដាសត្រូវគ្នានឹង ${signed.sealCode}។`,
        options
      ),
      verificationTier: signed.isServerSigned ? 'SERVER_HMAC' : 'OFFLINE_LOCAL',
    };
  }

  // Support 3: Full QR payload (GPL2 server-signed HMAC-SHA256 or GPL1 offline checksum)
  const parts = trimmed.split('|');
  const isServerPayload = parts[0] === SERVER_PAYLOAD_PREFIX;
  const isOfflinePayload = parts[0] === OFFLINE_PAYLOAD_PREFIX;
  if (parts.length !== 8 || (!isServerPayload && !isOfflinePayload)) {
    return {
      status: 'INVALID',
      reasonEn: 'Not a valid POS Ledger invoice QR code.',
      reasonKm: 'មិនមែនជាកូដ QR វិក្កយបត្រផ្លូវការរបស់ប្រព័ន្ធនេះទេ។',
    };
  }

  const [, orderId, date, sessionRaw, versionRaw, netTotalRaw, linesFingerprint, sealCode] = parts;
  if (!Object.prototype.hasOwnProperty.call(SESSION_CONFIGS, sessionRaw)) {
    return {
      status: 'INVALID',
      reasonEn: 'Invalid session code inside QR payload.',
      reasonKm: 'កូដវគ្គក្នុង QR មិនត្រឹមត្រូវទេ។',
    };
  }

  const version = Number(versionRaw);
  const netTotalKHR = Number(netTotalRaw);
  if (!Number.isInteger(version) || version < 1 || !Number.isFinite(netTotalKHR) || netTotalKHR < 0) {
    return {
      status: 'INVALID',
      reasonEn: 'Malformed numeric fields in QR payload.',
      reasonKm: 'ទិន្នន័យលេខក្នុង QR មិនត្រឹមត្រូវទេ។',
    };
  }

  const body = parts.slice(0, 7).join('|');
  const parsed = {
    orderId,
    date,
    session: sessionRaw as SessionId,
    version,
    netTotalKHR,
    linesFingerprint,
    sealCode: sealCode.toUpperCase(),
  };

  if (isServerPayload) {
    if (options?.serverHmacValid === false) {
      return {
        status: 'TAMPERED',
        verificationTier: 'SERVER_HMAC',
        reasonEn: 'Server HMAC-SHA256 seal mismatch — this invoice QR was altered or forged!',
        reasonKm: 'កូដ HMAC-SHA256 មិនត្រូវគ្នា — វិក្កយបត្រនេះត្រូវបានកែបន្លំ ឬក្លែងក្លាយ!',
        parsed,
      };
    }
  } else {
    const expectedLocalChecksum = computeLocalChecksumHex(body);
    if (parsed.sealCode !== expectedLocalChecksum) {
      return {
        status: 'TAMPERED',
        verificationTier: 'OFFLINE_LOCAL',
        reasonEn: 'Offline checksum mismatch — this invoice QR was altered or corrupted!',
        reasonKm: 'កូដសុវត្ថិភាពមិនត្រូវគ្នា — វិក្កយបត្រនេះអាចត្រូវបានកែបន្លំ ឬខូចទ្រង់ទ្រាយ!',
        parsed,
      };
    }
  }

  const matchedOrder = orders.find((o) => o.id === orderId);
  if (!matchedOrder) {
    return {
      status: 'UNVERIFIED_EXTERNAL',
      verificationTier: isServerPayload && options?.serverHmacValid === true ? 'SERVER_HMAC' : 'OFFLINE_LOCAL',
      reasonEn:
        isServerPayload && options?.serverHmacValid === true
          ? 'Valid server HMAC-SHA256 seal, but ticket ID was not found on this device ledger (check device sync).'
          : 'Ticket ID was not found on this device ledger — unverified offline. Sync Cloud before paying out.',
      reasonKm:
        isServerPayload && options?.serverHmacValid === true
          ? 'ហត្ថលេខា Server HMAC ត្រឹមត្រូវ ប៉ុន្តែរកមិនឃើញលេខសំបុត្រក្នុងម៉ាស៊ីននេះទេ (សូមសមកាលកម្ម Cloud)។'
          : 'រកមិនឃើញលេខសំបុត្រក្នុងបញ្ជីម៉ាស៊ីននេះទេ — មិនទាន់ផ្ទៀងផ្ទាត់។ សូមសមកាលកម្ម Cloud មុនពេលទូទាត់!',
      parsed,
    };
  }

  const liveFingerprint = buildLinesFingerprint(matchedOrder.lines);
  if (
    matchedOrder.date !== date ||
    matchedOrder.session !== sessionRaw ||
    matchedOrder.netTotalKHR !== netTotalKHR ||
    liveFingerprint !== linesFingerprint ||
    matchedOrder.version !== version ||
    (isServerPayload && matchedOrder.serverSealCode && matchedOrder.serverSealCode.toUpperCase() !== parsed.sealCode)
  ) {
    return {
      status: 'TAMPERED',
      verificationTier: isServerPayload ? 'SERVER_HMAC' : 'OFFLINE_LOCAL',
      reasonEn:
        'Data mismatch against live ledger — ticket numbers, amount, or revision were modified after this receipt was printed!',
      reasonKm:
        'ទិន្នន័យមិនត្រូវគ្នានឹងបញ្ជីដើម — លេខឆ្នោត ទឹកប្រាក់ ឬកំណែសំបុត្រត្រូវបានកែប្រែបន្ទាប់ពីបោះពុម្ព!',
      parsed,
      matchedOrder,
    };
  }

  const serverVerified = isServerPayload && options?.serverHmacValid === true;
  return {
    ...evaluateMatchedOrderStatus(
      matchedOrder,
      parsed,
      serverVerified
        ? 'Verified authentic (Server HMAC-SHA256) — cryptographic seal and all ticket numbers match the live ledger 100%.'
        : 'Matched local device ledger (offline checksum — not server HMAC-verified). Confirm sync before high-value payouts.',
      serverVerified
        ? 'បានផ្ទៀងផ្ទាត់ត្រឹមត្រូវ ១០០% (Server HMAC-SHA256) — កូដសុវត្ថិភាព និងលេខឆ្នោតទាំងអស់ត្រូវគ្នានឹងបញ្ជីប្រព័ន្ធ។'
        : 'ត្រូវគ្នានឹងបញ្ជីក្នុងម៉ាស៊ីន (ផ្ទៀងផ្ទាត់ក្រៅអ៊ីនធឺណិត — មិនមែន Server HMAC)។',
      options
    ),
    verificationTier: serverVerified ? 'SERVER_HMAC' : 'OFFLINE_LOCAL',
  };
}
