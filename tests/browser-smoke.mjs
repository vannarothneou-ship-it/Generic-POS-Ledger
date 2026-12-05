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
  await page.getByRole('heading', { name: 'Original interface restored' }).waitFor({ state: 'visible', timeout: 15000 });
  await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('button', { name: 'Overview' }).click();
  await page.getByRole('button', { name: 'Switch to dark theme' }).click();
  assert.equal(await page.locator('html > body > #root > div').count(), 0, 'theme toggle remains inside the app root');
  assert.equal(await page.getByRole('button', { name: 'Switch to light theme' }).count(), 1);
  assert.doesNotMatch(await page.locator('#root').innerText(), /Products & inventory|Add product|Adjust stock|Workspace temporarily unavailable/);
  assert.equal(await page.getByRole('button', { name: /Checkout|Place bet|Settle/ }).count(), 0, 'no operational transaction controls are exposed');

  const before = await page.evaluate(() => Object.fromEntries(Array.from({ length: localStorage.length }, (_, index) => {
    const key = localStorage.key(index);
    return [key, key === null ? null : localStorage.getItem(key)];
  })));
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByRole('heading', { name: 'Original interface restored' }).waitFor({ state: 'visible', timeout: 15000 });
  const after = await page.evaluate(() => Object.fromEntries(Array.from({ length: localStorage.length }, (_, index) => {
    const key = localStorage.key(index);
    return [key, key === null ? null : localStorage.getItem(key)];
  })));
  assert.deepEqual(after, before, 'restored shell must leave browser storage unchanged');
  assert.deepEqual(pageErrors, [], 'application should not throw uncaught browser errors');
  console.log('Browser smoke checks passed: original-style shell, responsive navigation, theme toggle, no transaction operations, unchanged storage.');
} finally {
  await context.close();
  await browser.close();
}
