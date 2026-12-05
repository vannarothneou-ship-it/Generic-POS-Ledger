import test, { afterEach, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import {
  checkoutDraftKey,
  clearCheckoutDraft,
  isCheckoutDraft,
  loadCheckoutDraft,
  saveCheckoutDraft,
} from '../src/services/checkoutDraft.ts';

const KEY = checkoutDraftKey('2026-12-05', 'PM_1630');

let descriptor: PropertyDescriptor | undefined;
let stored: string | null;

function installStorage(fail = false): void {
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      localStorage: {
        getItem: (key: string) => key === KEY ? stored : null,
        setItem: (key: string, value: string) => {
          if (fail) throw new Error('quota exceeded');
          if (key === KEY) stored = value;
        },
        removeItem: (key: string) => {
          if (key === KEY) stored = null;
        },
      },
    },
  });
}

beforeEach(() => {
  descriptor = Object.getOwnPropertyDescriptor(globalThis, 'window');
  stored = null;
});

afterEach(() => {
  if (descriptor) Object.defineProperty(globalThis, 'window', descriptor);
  else Reflect.deleteProperty(globalThis, 'window');
});

const validDraft = {
  version: 1 as const,
  selectedBuyerId: 'buyer-1',
  selectedPosts: ['A', 'B'] as Array<'A' | 'B'>,
  targetMode: 'CHANNEL' as const,
  inputCurrency: 'KHR' as const,
  rawText: '123x 500',
  paymentMode: 'CASH' as const,
  savedAt: '2026-12-05T02:00:00.000Z',
};

test('Checkout draft: saves and restores a valid unfinished draft', () => {
  installStorage();
  assert.equal(saveCheckoutDraft(KEY, validDraft), true);
  assert.deepEqual(loadCheckoutDraft(KEY), validDraft);
});

test('Checkout draft: rejects malformed or oversized data', () => {
  assert.equal(isCheckoutDraft({ ...validDraft, selectedPosts: ['UNKNOWN'] }), false);
  assert.equal(isCheckoutDraft({ ...validDraft, rawText: 'x'.repeat(100_001) }), false);
  assert.equal(isCheckoutDraft({ ...validDraft, savedAt: 'not-a-date' }), false);
  assert.equal(isCheckoutDraft({ ...validDraft, version: 99 }), false);
});

test('Checkout draft: malformed JSON is ignored without crashing startup', () => {
  installStorage();
  stored = '{bad json';
  assert.equal(loadCheckoutDraft(KEY), null);
  assert.equal(stored, '{bad json');
});

test('Checkout draft: storage quota failures are reported, not thrown', () => {
  installStorage(true);
  assert.equal(saveCheckoutDraft(KEY, validDraft), false);
});

test('Checkout draft: clear removes only the scoped draft', () => {
  installStorage();
  assert.equal(saveCheckoutDraft(KEY, validDraft), true);
  assert.equal(clearCheckoutDraft(KEY), true);
  assert.equal(loadCheckoutDraft(KEY), null);
  assert.equal(checkoutDraftKey('2026-12-05', 'EV_1830'), 'generic_pos_checkout_draft_v1:2026-12-05:EV_1830');
});

test('Checkout draft: preserves rollover source linkage across refresh', () => {
  installStorage();
  const rolloverDraft = {
    ...validDraft,
    rolloverFromOrderId: 'PM-0042',
  };
  assert.equal(saveCheckoutDraft(KEY, rolloverDraft), true);
  assert.equal(loadCheckoutDraft(KEY)?.rolloverFromOrderId, 'PM-0042');
});

test('Checkout draft: accepts a submitted marker for post-refresh duplicate protection', () => {
  assert.equal(isCheckoutDraft({ ...validDraft, submittedOrderId: 'PM-0009', submittedOrderCreatedAt: '2026-12-05T02:01:00.000Z' }), true);
});
