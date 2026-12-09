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
});
