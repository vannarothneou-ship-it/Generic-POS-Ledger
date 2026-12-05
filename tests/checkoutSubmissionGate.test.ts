import assert from 'node:assert/strict';
import test from 'node:test';
import { CheckoutSubmissionGate } from '../src/services/checkoutSubmissionGate.ts';

test('checkout submission gate rejects a second submit while the first is active', () => {
  const gate = new CheckoutSubmissionGate();

  assert.equal(gate.tryAcquire(), true);
  assert.equal(gate.tryAcquire(), false);
});

test('checkout submission gate can be released after a failed save or a new checkout edit', () => {
  const gate = new CheckoutSubmissionGate();

  assert.equal(gate.tryAcquire(), true);
  gate.release();
  assert.equal(gate.tryAcquire(), true);
});
