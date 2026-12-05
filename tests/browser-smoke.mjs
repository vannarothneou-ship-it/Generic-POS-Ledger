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

  // Exercise a real POS checkout and verify the committed order survives reload.
  await page.waitForFunction(() => {
    const raw = localStorage.getItem('generic_pos_pro_v2');
    if (!raw) return false;
    const snapshot = JSON.parse(raw);
    return Array.isArray(snapshot.orders);
  }, null, { timeout: 15000 });
  const initialOrderIds = await page.evaluate(() => {
    const snapshot = JSON.parse(localStorage.getItem('generic_pos_pro_v2') ?? '{}');
    return Array.isArray(snapshot.orders) ? snapshot.orders.map((order) => order.id) : [];
  });
  const saveOrderButton = page.getByRole('button', { name: /Save & Issue Invoice/ });
  await saveOrderButton.waitFor({ state: 'visible', timeout: 10000 });
  assert.equal(await saveOrderButton.isEnabled(), true, 'default valid checkout should be submittable');
  await saveOrderButton.click();
  await page.waitForFunction((knownIds) => {
    const snapshot = JSON.parse(localStorage.getItem('generic_pos_pro_v2') ?? '{}');
    return Array.isArray(snapshot.orders) && snapshot.orders.some((order) => !knownIds.includes(order.id));
  }, initialOrderIds, { timeout: 15000 });
  const committedOrder = await page.evaluate((knownIds) => {
    const snapshot = JSON.parse(localStorage.getItem('generic_pos_pro_v2') ?? '{}');
    return snapshot.orders.find((order) => !knownIds.includes(order.id)) ?? null;
  }, initialOrderIds);
  assert.ok(committedOrder?.id, 'checkout should persist a new order record');
  assert.equal(committedOrder.status, 'ACTIVE');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByText(committedOrder.id, { exact: true }).first().waitFor({ state: 'attached', timeout: 15000 });
  assert.equal(
    await page.evaluate((id) => {
      const snapshot = JSON.parse(localStorage.getItem('generic_pos_pro_v2') ?? '{}');
      return snapshot.orders.some((order) => order.id === id);
    }, committedOrder.id),
    true,
    'committed checkout order should remain after a full page reload'
  );

  // In a separate browser profile, fail only the main POS snapshot write.
  // The submitted draft marker must survive so the operator can reconcile
  // the uncertain result instead of unknowingly submitting a duplicate.
  const recoveryContext = await browser.newContext();
  const recoveryPage = await recoveryContext.newPage();
  const recoveryErrors = [];
  recoveryPage.on('pageerror', (error) => recoveryErrors.push(error.message));
  try {
    await recoveryPage.goto(baseURL, { waitUntil: 'domcontentloaded' });
    await recoveryPage.getByRole('button', { name: /Save & Issue Invoice/ }).waitFor({ state: 'visible', timeout: 15000 });
    await recoveryPage.waitForFunction(() => localStorage.getItem('generic_pos_pro_v2') !== null);
    const recoveryButton = recoveryPage.getByRole('button', { name: /Save & Issue Invoice/ });
    assert.equal(await recoveryButton.isEnabled(), true, 'recovery scenario checkout should be valid');

    await recoveryPage.evaluate(() => {
      const original = Storage.prototype.setItem;
      Object.defineProperty(Storage.prototype, 'setItem', {
        configurable: true,
        value(key, value) {
          if (key === 'generic_pos_pro_v2') {
            throw new DOMException('Simulated interrupted POS snapshot write', 'QuotaExceededError');
          }
          return original.call(this, key, value);
        },
      });
    });
    await recoveryButton.click();
    await recoveryPage.getByRole('heading', { name: 'Saved data needs attention' }).waitFor({ state: 'visible', timeout: 15000 });

    const submittedMarker = await recoveryPage.evaluate(() => {
      const key = Object.keys(localStorage).find((candidate) => candidate.startsWith('generic_pos_checkout_draft_v1:'));
      if (!key) return null;
      return JSON.parse(localStorage.getItem(key) ?? 'null');
    });
    assert.ok(submittedMarker?.submittedOrderId, 'failed save should retain a submitted-order recovery marker');
    assert.equal(
      await recoveryPage.evaluate((id) => {
        const snapshot = JSON.parse(localStorage.getItem('generic_pos_pro_v2') ?? '{}');
        return Array.isArray(snapshot.orders) && snapshot.orders.some((order) => order.id === id);
      }, submittedMarker.submittedOrderId),
      false,
      'failed snapshot write must not create a phantom persisted order'
    );

    // Reload clears the one-page Storage prototype fault. The saved marker
    // should be presented as an uncertain checkout, not silently discarded.
    await recoveryPage.reload({ waitUntil: 'domcontentloaded' });
    await recoveryPage.getByText(
      /Recovered a checkout whose previous save could not be confirmed/,
      { exact: false }
    ).waitFor({ state: 'visible', timeout: 15000 });
    await recoveryPage.waitForFunction((previousSavedAt) => {
      const key = Object.keys(localStorage).find((candidate) => candidate.startsWith('generic_pos_checkout_draft_v1:'));
      if (!key) return false;
      const marker = JSON.parse(localStorage.getItem(key) ?? 'null');
      return Boolean(marker && marker.savedAt !== previousSavedAt);
    }, submittedMarker.savedAt, { timeout: 15000 });
    const recoveredMarker = await recoveryPage.evaluate(() => {
      const key = Object.keys(localStorage).find((candidate) => candidate.startsWith('generic_pos_checkout_draft_v1:'));
      if (!key) return null;
      return JSON.parse(localStorage.getItem(key) ?? 'null');
    });
    assert.equal(
      recoveredMarker?.submittedOrderId,
      submittedMarker.submittedOrderId,
      'autosaving the recovered draft must preserve its uncertain-submission marker'
    );
    assert.equal(
      recoveredMarker?.submittedOrderCreatedAt,
      submittedMarker.submittedOrderCreatedAt,
      'the marker creation timestamp must remain paired with its order ID'
    );
    assert.equal(
      await recoveryPage.evaluate((id) => {
        const snapshot = JSON.parse(localStorage.getItem('generic_pos_pro_v2') ?? '{}');
        return Array.isArray(snapshot.orders) && snapshot.orders.some((order) => order.id === id);
      }, submittedMarker.submittedOrderId),
      false,
      'recovery must not fabricate a successful order after an interrupted write'
    );
    assert.deepEqual(recoveryErrors, [], 'interrupted-save recovery should not throw browser runtime errors');
  } finally {
    await recoveryContext.close();
  }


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
    page.waitForFunction(() => localStorage.getItem('phase13-browser-lock-order') === 'first-finished'),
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
