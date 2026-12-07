import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { chromium } from 'playwright';

function resolveExecutablePath() {
  if (
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH &&
    fs.existsSync(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH)
  ) {
    return process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
  }
  const containerShell = '/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell';
  if (fs.existsSync(containerShell)) {
    return containerShell;
  }
  return undefined;
}

async function waitForServer(url, timeoutMs = 15000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // Wait for preview server to start
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for preview server at ${url}`);
}

let previewProc = null;
const baseURL = process.env.PREVIEW_URL ?? 'http://127.0.0.1:4173';

if (!process.env.PREVIEW_URL) {
  previewProc = spawn(
    process.execPath,
    [
      'node_modules/vite/bin/vite.js',
      'preview',
      '--host',
      '127.0.0.1',
      '--port',
      '4173',
      '--strictPort',
      '--bypass-lock',
    ],
    { stdio: 'ignore' }
  );
  await waitForServer(baseURL);
}

const executablePath = resolveExecutablePath();
const browser = await chromium.launch({
  headless: true,
  ...(executablePath ? { executablePath } : {}),
});
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await context.newPage();
const pageErrors = [];
page.on('pageerror', (error) => pageErrors.push(error.message));

try {
  const response = await page.goto(baseURL, { waitUntil: 'domcontentloaded' });
  assert.equal(response?.status(), 200, 'preview should return HTTP 200');
  assert.equal(await page.title(), 'POS & Lottery Ledger');

  // Verify Light Mode + Khmer (KM) defaults on initial load
  assert.equal(await page.locator('html.dark').count(), 0, 'light theme should be default');
  const nav = page.getByRole('navigation', { name: 'Primary Navigation' });
  await nav.getByRole('button', { name: /ការលក់ និងវិក្កយបត្រ/ }).waitFor({ state: 'visible' });
  await page.getByRole('button', { name: /រក្សាទុក និងចេញវិក្កយបត្រ/ }).waitFor({ state: 'visible' });

  // Switch to EN and verify all 6 primary navigation items
  await page.getByRole('button', { name: 'EN', exact: true }).click();
  for (const label of [
    'POS & Orders',
    'Allocation Monitor',
    'Margin & Scenario Simulator',
    'Results & Settle',
    'Cashflow & Ledger',
    'Customers & Settings',
  ]) {
    await nav
      .getByRole('button', { name: new RegExp(label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) })
      .waitFor({ state: 'visible' });
  }

  await page.getByRole('button', { name: /Save & Issue Invoice/i }).waitFor({ state: 'visible' });

  // Switch modules cleanly
  await nav.getByRole('button', { name: /Cashflow & Ledger/ }).click();
  await page
    .locator('main')
    .getByRole('heading', { name: /Cashflow & Daily Ledger/i })
    .waitFor({ state: 'visible' });

  // Verify header toggles
  await page.getByRole('button', { name: 'Switch to Dark Mode' }).click();
  assert.equal(await page.locator('html.dark').count(), 1, 'dark theme should be applied');
  await page.getByRole('button', { name: '125%', exact: true }).click();
  await page.getByRole('button', { name: /Contrast/ }).click();

  // Verify mobile navigation drawer
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Open navigation menu' }).click();
  await page.locator('#mobile-nav-dialog').waitFor({ state: 'visible' });
  await page.getByRole('button', { name: 'Close navigation menu' }).click();

  assert.deepEqual(pageErrors, [], 'application should not throw uncaught browser errors');
  console.log(
    'Browser smoke checks passed: Light/KM defaults, EN switch, navigation, POS controls, theme/display controls, and mobile navigation.'
  );
} finally {
  await context.close();
  await browser.close();
  if (previewProc) {
    previewProc.kill('SIGTERM');
  }
}
