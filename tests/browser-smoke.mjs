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
  await page.getByRole('heading', { name: 'Workspace temporarily unavailable' }).waitFor({
    state: 'visible',
    timeout: 15000,
  });

  const content = await page.locator('#root').innerText();
  assert.match(content, /Wagering-specific operations are disabled/);
  assert.match(content, /Existing local records, retail data, backups, and ledger foundations/);
  assert.doesNotMatch(content, /Products & inventory|Add product|Adjust stock/);
  assert.equal(await page.getByRole('button').count(), 0, 'paused workspace must not expose operational controls');

  const storageBeforeReload = await page.evaluate(() => {
    const snapshot: Record<string, string | null> = {};
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (key) snapshot[key] = localStorage.getItem(key);
    }
    return snapshot;
  });

  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByRole('heading', { name: 'Workspace temporarily unavailable' }).waitFor({
    state: 'visible',
    timeout: 15000,
  });
  const storageAfterReload = await page.evaluate(() => {
    const snapshot: Record<string, string | null> = {};
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (key) snapshot[key] = localStorage.getItem(key);
    }
    return snapshot;
  });
  assert.deepEqual(storageAfterReload, storageBeforeReload, 'rollback screen must leave all browser storage untouched');
  assert.deepEqual(pageErrors, [], 'application should not throw uncaught browser errors');
  console.log('Browser smoke checks passed: safe paused workspace, no operational controls, and unchanged browser storage.');
} finally {
  await context.close();
  await browser.close();
}
