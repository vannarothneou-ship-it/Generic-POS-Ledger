import test from 'node:test';
import assert from 'node:assert/strict';

import { createSeedDataset } from '../src/data/seedData.ts';
import {
  buildInvoiceVerificationPayload,
  verifyInvoiceQrPayload,
} from '../src/utils/invoiceSecurity.ts';

test('Invoice QR security: verifies authentic ticket and detects tampered amount, forged seal, and voided ticket', () => {
  const seed = createSeedDataset();
  const activeOrder = seed.orders.find((o) => o.status === 'ACTIVE');
  assert.ok(activeOrder);

  const signed = buildInvoiceVerificationPayload(activeOrder);
  assert.ok(signed.payload.startsWith('GPL1|'));
  assert.equal(signed.sealCode.length, 12);

  // 1. Authentic match against live ledger
  const okRes = verifyInvoiceQrPayload(signed.payload, seed.orders);
  assert.equal(okRes.status, 'AUTHENTIC');
  assert.equal(okRes.matchedOrder?.id, activeOrder.id);

  // 2. Tampered net total in QR payload -> detected as TAMPERED
  const tamperedAmountPayload = signed.payload.replace(
    `|${activeOrder.netTotalKHR}|`,
    `|${activeOrder.netTotalKHR + 50000}|`
  );
  const tamperedRes = verifyInvoiceQrPayload(tamperedAmountPayload, seed.orders);
  assert.equal(tamperedRes.status, 'TAMPERED');

  // 3. Forged seal -> detected as TAMPERED
  const forgedSeal = `${signed.payload.slice(0, -4)}FFFF`;
  const forgedRes = verifyInvoiceQrPayload(forgedSeal, seed.orders);
  assert.equal(forgedRes.status, 'TAMPERED');

  // 4. Voided ticket in ledger -> flagged as VOIDED (do not pay)
  const voidedLedger = seed.orders.map((o) =>
    o.id === activeOrder.id ? { ...o, status: 'VOIDED' as const } : o
  );
  const voidedRes = verifyInvoiceQrPayload(signed.payload, voidedLedger);
  assert.equal(voidedRes.status, 'VOIDED');

  // 5. Random non-system QR -> INVALID
  const invalidRes = verifyInvoiceQrPayload('https://fake-lottery.example/win', seed.orders);
  assert.equal(invalidRes.status, 'INVALID');

  // 6. 12-char Security Seal manual lookup (raw & with "Seal:" prefix, case-insensitive)
  const sealOk = verifyInvoiceQrPayload(signed.sealCode.toLowerCase(), seed.orders);
  assert.equal(sealOk.status, 'AUTHENTIC');
  assert.equal(sealOk.matchedOrder?.id, activeOrder.id);

  const sealPrefixed = verifyInvoiceQrPayload(`Seal: ${signed.sealCode}`, seed.orders);
  assert.equal(sealPrefixed.status, 'AUTHENTIC');
  assert.equal(sealPrefixed.matchedOrder?.id, activeOrder.id);

  // 7. Unknown/forged 12-char Seal -> TAMPERED
  const fakeSealRes = verifyInvoiceQrPayload('DEADBEEF1234', seed.orders);
  assert.equal(fakeSealRes.status, 'TAMPERED');

  // 8. Ticket ID lookup (with or without #)
  const idRes = verifyInvoiceQrPayload(`#${activeOrder.id}`, seed.orders);
  assert.equal(idRes.status, 'AUTHENTIC');
  assert.equal(idRes.parsed?.sealCode, signed.sealCode);

  // 9. Already claimed / paid ticket -> ALREADY_CLAIMED (blocks duplicate payout)
  const claimedLedger = seed.orders.map((o) =>
    o.id === activeOrder.id
      ? { ...o, settlementCleared: true, settlementClearedAt: '2026-12-09T07:00:00.000Z' }
      : o
  );
  const claimedRes = verifyInvoiceQrPayload(signed.payload, claimedLedger);
  assert.equal(claimedRes.status, 'ALREADY_CLAIMED');

  // 10. Unclaimed invoice older than 72 hours -> EXPIRED (invalid to claim)
  const fourDaysLaterMs = Date.parse(`${activeOrder.date}T16:30:00`) + 96 * 60 * 60 * 1000;
  const expiredRes = verifyInvoiceQrPayload(signed.payload, seed.orders, {
    nowMs: fourDaysLaterMs,
    claimWindowHours: 72,
  });
  assert.equal(expiredRes.status, 'EXPIRED');
  assert.ok((expiredRes.ageHours ?? 0) > 72);
});
