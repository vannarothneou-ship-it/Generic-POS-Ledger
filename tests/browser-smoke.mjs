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
  assert.equal(response?.status(), 200, 'preview should return HTTP 200');
  assert.equal(await page.title(), 'Generic-POS-Ledger');

  const nav = page.getByRole('navigation', { name: 'Primary Navigation' });
  for (const label of [
    'POS & Orders',
    'Allocation Monitor',
    'Margin & Scenario Simulator',
    'Reconcile & Settle',
    'Cashflow & Ledger',
    'Customers & Settings',
  ]) {
    await nav
      .getByRole('button', { name: new RegExp(label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) })
      .waitFor({ state: 'visible' });
  }

  // Verify the restored POS module mounts and renders interactive controls
  await page.getByRole('button', { name: /Save & Issue Invoice/i }).waitFor({ state: 'visible' });

  // Switch modules cleanly
  await nav.getByRole('button', { name: /Cashflow & Ledger/ }).click();
  await page.locator('main').getByRole('heading', { name: 'Cashflow & Ledger' }).waitFor({ state: 'visible' });

  // Verify header toggles
  await page.getByRole('button', { name: 'Switch to Dark Mode' }).click();
  assert.equal(await page.locator('html.dark').count(), 1, 'dark theme should be applied');
  await page.getByRole('button', { name: 'EN', exact: true }).click();
  await page.getByRole('button', { name: '125%', exact: true }).click();
  await page.getByRole('button', { name: /Contrast/ }).click();

  // Verify mobile navigation drawer
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Open navigation menu' }).click();
  await page.getByRole('dialog', { name: 'Primary Navigation' }).waitFor({ state: 'visible' });
  await page.getByRole('button', { name: 'Close navigation menu' }).click();

  assert.deepEqual(pageErrors, [], 'application should not throw uncaught browser errors');
  console.log('Browser smoke checks passed: restored App shell, navigation, POS controls, theme/display controls, and mobile navigation.');
} finally {
  await context.close();
  await browser.close();
}
