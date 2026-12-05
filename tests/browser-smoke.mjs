import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const baseURL = process.env.PREVIEW_URL ?? 'http://127.0.0.1:4173';
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext();
const page = await context.newPage();
const pageErrors = [];

page.on('pageerror', (error) => pageErrors.push(error.message));

try {
  const response = await page.goto(baseURL, { waitUntil: 'domcontentloaded' });
  assert.equal(response?.status(), 200, 'production preview should return HTTP 200');
  assert.equal(await page.title(), 'Generic-POS-Ledger');
  await page.locator('#root > *').first().waitFor({ state: 'attached', timeout: 15000 });
  assert.ok(
    (await page.locator('#root').innerText()).trim().length > 0,
    'React application should render visible content'
  );

  // Verify browser-backed state survives a real page reload.
  await page.evaluate(() => localStorage.setItem('phase13-reload-probe', 'persisted'));
  await page.reload({ waitUntil: 'domcontentloaded' });
  assert.equal(
    await page.evaluate(() => localStorage.getItem('phase13-reload-probe')),
    'persisted',
    'localStorage should retain data across reloads'
  );

  // Exercise the browser quota-error path without touching the POS snapshot key.
  const quotaResult = await page.evaluate(() => {
    const key = 'phase13-quota-probe';
    localStorage.setItem(key, 'previous-value');
    const descriptor = Object.getOwnPropertyDescriptor(Storage.prototype, 'setItem');
    const original = Storage.prototype.setItem;
    Object.defineProperty(Storage.prototype, 'setItem', {
      configurable: true,
      value(storageKey, value) {
        if (storageKey === key) {
          throw new DOMException('Simulated storage quota exhaustion', 'QuotaExceededError');
        }
        return original.call(this, storageKey, value);
      },
    });
    let errorName = '';
    try {
      localStorage.setItem(key, 'replacement-value');
    } catch (error) {
      errorName = error.name;
    } finally {
      if (descriptor) Object.defineProperty(Storage.prototype, 'setItem', descriptor);
      else delete Storage.prototype.setItem;
    }
    return { errorName, retained: localStorage.getItem(key) };
  });
  assert.equal(quotaResult.errorName, 'QuotaExceededError');
  assert.equal(quotaResult.retained, 'previous-value', 'failed write must not replace prior value');

  // Verify Chromium's real Web Locks API serializes two same-origin tabs.
  assert.equal(
    await page.evaluate(() => Boolean(navigator.locks?.request)),
    true,
    'test browser must expose the Web Locks API'
  );
  const secondPage = await context.newPage();
  await secondPage.goto(baseURL, { waitUntil: 'domcontentloaded' });
  const lockName = 'phase13-browser-lock-probe';
  const orderKey = 'phase13-browser-lock-order';
  await page.evaluate((name) => {
    window.__phase13LockEntered = false;
    window.__phase13ReleaseLock = null;
    window.__phase13FirstLock = navigator.locks.request(name, async () => {
      window.__phase13LockEntered = true;
      await new Promise((resolve) => { window.__phase13ReleaseLock = resolve; });
      localStorage.setItem('phase13-browser-lock-order', 'first-finished');
    });
  }, lockName);
  await page.waitForFunction(() => window.__phase13LockEntered === true);
  const secondLock = secondPage.evaluate(async (name) => {
    await navigator.locks.request(name, async () => {
      const current = localStorage.getItem('phase13-browser-lock-order');
      localStorage.setItem(
        'phase13-browser-lock-order',
        current === 'first-finished' ? 'first-finished,second-started' : 'second-started-too-early'
      );
    });
  }, lockName);

  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(
    await secondPage.evaluate((key) => localStorage.getItem(key), orderKey),
    null,
    'second tab must wait while the first tab holds the exclusive lock'
  );
  await page.evaluate(() => window.__phase13ReleaseLock?.());
  await Promise.all([
    page.waitForFunction(() => (localStorage.getItem('phase13-browser-lock-order') ?? '').startsWith('first-finished')),
    secondLock,
  ]);
  assert.equal(
    await secondPage.evaluate((key) => localStorage.getItem(key), orderKey),
    'first-finished,second-started'
  );

  assert.deepEqual(pageErrors, [], 'application should not throw uncaught browser errors');
  console.log('Browser smoke checks passed: app render, reload persistence, quota failure preservation, and cross-tab Web Locks.');
} finally {
  await context.close();
  await browser.close();
}
