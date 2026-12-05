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
  await page.getByRole('heading', { name: 'Products & inventory' }).waitFor({ state: 'visible', timeout: 15000 });
  assert.ok((await page.locator('#root').innerText()).trim().length > 0, 'retail application should render visible content');

  const initialLegacySnapshot = await page.evaluate(() => localStorage.getItem('generic_pos_pro_v2'));
  await page.waitForFunction(() => {
    const raw = localStorage.getItem('generic_pos_retail_v1');
    if (!raw) return false;
    const envelope = JSON.parse(raw);
    return envelope.schemaVersion === 1 && Array.isArray(envelope.state?.products);
  }, null, { timeout: 15000 });

  await page.getByRole('button', { name: 'Add product' }).first().click();
  await page.getByLabel('Product name').fill('Browser Smoke Notebook');
  await page.getByLabel('SKU').fill('SMOKE-001');
  await page.getByLabel('Barcode').fill('990000000001');
  await page.getByLabel('Category').fill('Stationery');
  await page.getByRole('textbox', { name: 'Unit', exact: true }).fill('pcs');
  await page.getByLabel('Unit price (KHR)').fill('5000');
  await page.getByRole('button', { name: 'Save product' }).click();
  await page.getByText('Browser Smoke Notebook', { exact: true }).waitFor({ state: 'visible' });

  await page.waitForFunction(() => {
    const envelope = JSON.parse(localStorage.getItem('generic_pos_retail_v1') ?? 'null');
    return envelope?.state?.products?.some((product) => product.sku === 'SMOKE-001');
  }, null, { timeout: 15000 });

  await page.getByRole('button', { name: 'Adjust stock' }).click();
  await page.getByLabel(/Quantity change/).fill('12');
  await page.getByLabel('Reason / note').fill('Browser smoke opening count');
  await page.getByRole('button', { name: 'Save adjustment' }).click();
  await page.waitForFunction(() => {
    const envelope = JSON.parse(localStorage.getItem('generic_pos_retail_v1') ?? 'null');
    return envelope?.state?.inventory?.some((balance) => balance.quantityOnHand === 12);
  }, null, { timeout: 15000 });

  const savedState = await page.evaluate(() => JSON.parse(localStorage.getItem('generic_pos_retail_v1') ?? 'null'));
  assert.ok(savedState?.state?.stockMovements?.some((movement) => movement.quantityDelta === 12), 'stock movement should be persisted');
  assert.equal(await page.evaluate(() => localStorage.getItem('generic_pos_pro_v2')), initialLegacySnapshot, 'retail operations must not modify legacy data');

  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByText('Browser Smoke Notebook', { exact: true }).waitFor({ state: 'visible', timeout: 15000 });
  assert.equal(await page.evaluate(() => {
    const envelope = JSON.parse(localStorage.getItem('generic_pos_retail_v1') ?? 'null');
    const product = envelope?.state?.products?.find((item) => item.sku === 'SMOKE-001');
    return envelope?.state?.inventory?.find((balance) => balance.productId === product?.id)?.quantityOnHand ?? null;
  }), 12, 'inventory should survive a full page reload');

  await page.evaluate(() => localStorage.setItem('phase05e-reload-probe', 'persisted'));
  await page.reload({ waitUntil: 'domcontentloaded' });
  assert.equal(await page.evaluate(() => localStorage.getItem('phase05e-reload-probe')), 'persisted');

  assert.equal(Boolean(await page.evaluate(() => navigator.locks?.request)), true, 'test browser must expose Web Locks');
  const secondPage = await context.newPage();
  await secondPage.goto(baseURL, { waitUntil: 'domcontentloaded' });
  const lockName = 'phase05e-browser-lock-probe';
  const orderKey = 'phase05e-browser-lock-order';
  await page.evaluate((name) => {
    window.__phase05eLockEntered = false;
    window.__phase05eReleaseLock = null;
    window.__phase05eFirstLock = navigator.locks.request(name, async () => {
      window.__phase05eLockEntered = true;
      await new Promise((resolve) => { window.__phase05eReleaseLock = resolve; });
      localStorage.setItem('phase05e-browser-lock-order', 'first-finished');
    });
  }, lockName);
  await page.waitForFunction(() => window.__phase05eLockEntered === true);
  const secondLock = secondPage.evaluate(async (name) => {
    await navigator.locks.request(name, async () => {
      const current = localStorage.getItem('phase05e-browser-lock-order');
      localStorage.setItem('phase05e-browser-lock-order', current === 'first-finished' ? 'first-finished,second-started' : 'second-started-too-early');
    });
  }, lockName);
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(await secondPage.evaluate((key) => localStorage.getItem(key), orderKey), null);
  await page.evaluate(() => window.__phase05eReleaseLock?.());
  await Promise.all([
    page.waitForFunction(() => (localStorage.getItem('phase05e-browser-lock-order') ?? '').startsWith('first-finished')),
    secondLock,
  ]);
  assert.equal(await secondPage.evaluate((key) => localStorage.getItem(key), orderKey), 'first-finished,second-started');

  assert.deepEqual(pageErrors, [], 'application should not throw uncaught browser errors');
  console.log('Browser smoke checks passed: retail app render, product creation, stock adjustment, isolated persistence, reload, and Web Locks.');
} finally {
  await context.close();
  await browser.close();
}
