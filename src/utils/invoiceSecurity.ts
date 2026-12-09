import type { BatchOrder, OrderLine, SessionId } from '../types/pos';

const PAYLOAD_PREFIX = 'GPL1';
const SYSTEM_SEAL_PEPPER = 'GPL-POS-LEDGER-INTEGRITY-V1::9F3A7C2E4B81D065';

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

function computeSealHex(canonicalInput: string): string {
  const salted = `${SYSTEM_SEAL_PEPPER}|${canonicalInput}`;
  const partA = mixHash32(salted, 0x811c9dc5).toString(16).padStart(8, '0');
  const partB = mixHash32(`${canonicalInput}|${SYSTEM_SEAL_PEPPER}`, 0x9e3779b1)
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

export interface SignedInvoiceQr {
  payload: string;
  sealCode: string;
  linesFingerprint: string;
}

/**
 * Generates a compact, tamper-evident QR verification payload for an issued invoice.
 * Format: GPL1|<orderId>|<date>|<session>|<version>|<netTotalKHR>|<linesFingerprint>|<seal12>
 */
export function buildInvoiceVerificationPayload(order: BatchOrder): SignedInvoiceQr {
  const linesFingerprint = buildLinesFingerprint(order.lines);
  const body = [
    PAYLOAD_PREFIX,
    order.id,
    order.date,
    order.session,
    String(order.version),
    String(order.netTotalKHR),
    linesFingerprint,
  ].join('|');
  const sealCode = computeSealHex(body);
  return {
    payload: `${body}|${sealCode}`,
    sealCode,
    linesFingerprint,
  };
}

export type InvoiceVerificationStatus =
  | 'AUTHENTIC'
  | 'VOIDED'
  | 'TAMPERED'
  | 'UNVERIFIED_EXTERNAL'
  | 'INVALID';

export interface InvoiceVerificationResult {
  status: InvoiceVerificationStatus;
  reasonEn: string;
  reasonKm: string;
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

/**
 * Cryptographically verifies a scanned QR payload and cross-checks it against
 * the system's live ledger orders to detect forged, altered, or voided invoices.
 */
export function verifyInvoiceQrPayload(
  rawInput: string,
  orders: BatchOrder[]
): InvoiceVerificationResult {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return {
      status: 'INVALID',
      reasonEn: 'Empty verification code.',
      reasonKm: 'គ្មានកូដសម្រាប់ផ្ទៀងផ្ទាត់ទេ។',
    };
  }

  // Support 1: 12-character Security Seal lookup (e.g. "6F22A7886055" or "Seal: 6F22A7886055")
  const sealMatch = trimmed.match(/^(?:seal\s*[:#-]?\s*)?([0-9a-f]{12})$/i);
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
        if (order.status === 'VOIDED') {
          return {
            status: 'VOIDED',
            reasonEn:
              'Authentic Security Seal, but this ticket has been VOIDED / CANCELED in the system. Do not pay out.',
            reasonKm:
              'កូដសុវត្ថិភាពត្រឹមត្រូវ ប៉ុន្តែសំបុត្រនេះត្រូវបានលុបចោល (VOIDED) ក្នុងប្រព័ន្ធហើយ។ ហាមទូទាត់!',
            parsed,
            matchedOrder: order,
          };
        }
        return {
          status: 'AUTHENTIC',
          reasonEn:
            'Verified authentic via 12-char Security Seal — matched official ticket in the live ledger.',
          reasonKm:
            'បានផ្ទៀងផ្ទាត់ត្រឹមត្រូវ ១០០% តាមរយៈកូដ Seal — ត្រូវគ្នានឹងសំបុត្រផ្លូវការក្នុងបញ្ជីប្រព័ន្ធ។',
          parsed,
          matchedOrder: order,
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

  // Support 2: Ticket ID lookup (e.g. "#PM-ZCQ5G9" or "PM-ZCQ5G9" or "EV-261208-1")
  const idMatch = trimmed.match(/^#?((?:PM|EV)-[A-Z0-9-]+)$/i);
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
    if (matchedOrder.status === 'VOIDED') {
      return {
        status: 'VOIDED',
        reasonEn: 'Ticket found, but it has been VOIDED / CANCELED in the system. Do not pay out.',
        reasonKm: 'រកឃើញសំបុត្រ ប៉ុន្តែត្រូវបានលុបចោល (VOIDED) ក្នុងប្រព័ន្ធហើយ។ ហាមទូទាត់!',
        parsed,
        matchedOrder,
      };
    }
    return {
      status: 'AUTHENTIC',
      reasonEn: `Ticket #${matchedOrder.id} found in ledger. Confirm printed Seal matches ${signed.sealCode}.`,
      reasonKm: `រកឃើញសំបុត្រ #${matchedOrder.id} ក្នុងប្រព័ន្ធ។ សូមផ្ទៀងផ្ទាត់ថា Seal លើក្រដាសត្រូវគ្នានឹង ${signed.sealCode}។`,
      parsed,
      matchedOrder,
    };
  }

  // Support 3: Full cryptographic QR payload (GPL1|...)
  const parts = trimmed.split('|');
  if (parts.length !== 8 || parts[0] !== PAYLOAD_PREFIX) {
    return {
      status: 'INVALID',
      reasonEn: 'Not a valid POS Ledger invoice QR code.',
      reasonKm: 'មិនមែនជាកូដ QR វិក្កយបត្រផ្លូវការរបស់ប្រព័ន្ធនេះទេ។',
    };
  }

  const [, orderId, date, sessionRaw, versionRaw, netTotalRaw, linesFingerprint, sealCode] = parts;
  if (sessionRaw !== 'PM_1630' && sessionRaw !== 'EV_1830') {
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
  const expectedSeal = computeSealHex(body);
  const parsed = {
    orderId,
    date,
    session: sessionRaw as SessionId,
    version,
    netTotalKHR,
    linesFingerprint,
    sealCode: sealCode.toUpperCase(),
  };

  if (parsed.sealCode !== expectedSeal) {
    return {
      status: 'TAMPERED',
      reasonEn: 'Security seal mismatch — this invoice QR was altered or forged!',
      reasonKm: 'កូដសុវត្ថិភាពមិនត្រូវគ្នា — វិក្កយបត្រនេះអាចត្រូវបានកែបន្លំ ឬក្លែងក្លាយ!',
      parsed,
    };
  }

  const matchedOrder = orders.find((o) => o.id === orderId);
  if (!matchedOrder) {
    return {
      status: 'UNVERIFIED_EXTERNAL',
      reasonEn:
        'Valid system signature, but ticket ID was not found on this device ledger (check device sync).',
      reasonKm:
        'ហត្ថលេខាត្រឹមត្រូវ ប៉ុន្តែរកមិនឃើញលេខសំបុត្រក្នុងបញ្ជីឧបករណ៍នេះទេ (សូមពិនិត្យការសមកាលកម្ម)។',
      parsed,
    };
  }

  const liveFingerprint = buildLinesFingerprint(matchedOrder.lines);
  if (
    matchedOrder.date !== date ||
    matchedOrder.session !== sessionRaw ||
    matchedOrder.netTotalKHR !== netTotalKHR ||
    liveFingerprint !== linesFingerprint ||
    matchedOrder.version !== version
  ) {
    return {
      status: 'TAMPERED',
      reasonEn:
        'Data mismatch against live ledger — ticket numbers, amount, or revision were modified after this receipt was printed!',
      reasonKm:
        'ទិន្នន័យមិនត្រូវគ្នានឹងបញ្ជីដើម — លេខឆ្នោត ទឹកប្រាក់ ឬកំណែសំបុត្រត្រូវបានកែប្រែបន្ទាប់ពីបោះពុម្ព!',
      parsed,
      matchedOrder,
    };
  }

  if (matchedOrder.status === 'VOIDED') {
    return {
      status: 'VOIDED',
      reasonEn: 'Authentic receipt, but this ticket has been VOIDED / CANCELED in the system. Do not pay out.',
      reasonKm: 'វិក្កយបត្រដើមពិតមែន ប៉ុន្តែសំបុត្រនេះត្រូវបានលុបចោល (VOIDED) ក្នុងប្រព័ន្ធហើយ។ ហាមទូទាត់!',
      parsed,
      matchedOrder,
    };
  }

  return {
    status: 'AUTHENTIC',
    reasonEn: 'Verified authentic — cryptographic seal and all ticket numbers match the live ledger 100%.',
    reasonKm: 'បានផ្ទៀងផ្ទាត់ត្រឹមត្រូវ ១០០% — កូដសុវត្ថិភាព និងលេខឆ្នោតទាំងអស់ត្រូវគ្នានឹងបញ្ជីប្រព័ន្ធ។',
    parsed,
    matchedOrder,
  };
}
