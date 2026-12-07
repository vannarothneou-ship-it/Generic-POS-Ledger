import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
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
      // Wait for Vite preview server
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for preview server at ${url}`);
}

async function assertNoSeriousA11yViolations(page, label) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  const severe = results.violations.filter(
    (v) => v.impact === 'critical' || v.impact === 'serious'
  );
  if (severe.length > 0) {
    const summary = severe
      .map(
        (v) =>
          `[${v.impact}] ${v.id}: ${v.help} (${v.nodes.map((n) => n.target.join(' ')).join(', ')})`
      )
      .join('\n');
    assert.fail(`Accessibility violations in ${label}:\n${summary}`);
  }
}

const screenshotsDir = path.resolve('docs/screenshots');
fs.mkdirSync(screenshotsDir, { recursive: true });

let previewProc = null;
const baseURL = process.env.PREVIEW_URL ?? 'http://127.0.0.1:4175';

if (!process.env.PREVIEW_URL) {
  previewProc = spawn(
    process.execPath,
    [
      'node_modules/vite/bin/vite.js',
      'preview',
      '--host',
      '127.0.0.1',
      '--port',
      '4175',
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
page.on('pageerror', (err) => pageErrors.push(err.message));

try {
  // 1. Initial Light Mode + Khmer (KM) Default Verification
  await page.goto(baseURL, { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => window.localStorage.clear());
  await page.reload({ waitUntil: 'domcontentloaded' });

  assert.equal(await page.locator('html.dark').count(), 0, 'Light mode must be default');
  const nav = page.getByRole('navigation', { name: 'Primary Navigation' });
  await nav.getByRole('button', { name: /ការលក់ និងវិក្កយបត្រ/ }).waitFor({ state: 'visible' });
  await page.getByTestId('save-status-badge').waitFor({ state: 'visible' });
  assert.match(
    (await page.getByTestId('save-status-badge').textContent()) ?? '',
    /បានរក្សាទុក/,
    'Khmer Synced badge should appear by default'
  );

  // Switch to EN for deterministic assertions, then verify Synced badge
  await page.getByRole('button', { name: 'EN', exact: true }).click();
  assert.match(
    (await page.getByTestId('save-status-badge').textContent()) ?? '',
    /Synced/,
    'English Synced badge should appear after switching to EN'
  );

  const todayISO = await page.locator('#session-date-picker').inputValue();
  assert.ok(todayISO.length === 10, 'Session date picker should default to ISO date');

  // 2. POS Batch Entry: Parse preview, Per-line error alert, Clear, Undo, Issue & Focus Return
  const textarea = page.locator('#shorthand-batch-input');
  await textarea.fill('21-500\nbad!!line');

  const previewRegion = page.getByLabel('Inline line-by-line parse preview');
  await previewRegion.waitFor({ state: 'visible' });
  assert.match((await previewRegion.textContent()) ?? '', /21/, 'Preview should show parsed 21 line');
  const lineAlert = previewRegion.getByRole('alert');
  await lineAlert.waitFor({ state: 'visible' });
  assert.match((await lineAlert.textContent()) ?? '', /bad!!line/);

  const issueBtn = page.getByRole('button', { name: /Save & Issue Invoice/i });
  assert.equal(
    await issueBtn.isDisabled(),
    true,
    'Save & Issue Invoice must remain disabled while a raw line has an error'
  );

  // Test Clear -> Undo restores batch
  await page.getByRole('button', { name: 'Clear', exact: true }).click();
  assert.equal(await textarea.inputValue(), '');
  await page.getByRole('button', { name: 'Undo last batch edit' }).click();
  assert.equal(await textarea.inputValue(), '21-500\nbad!!line');

  // Enter valid dual-line batch (channel + Lo) on Credit so it can be revised before cutoff, and capture POS screenshot
  await page.getByRole('button', { name: 'Credit', exact: true }).first().click();
  await textarea.fill('21-500A\n68-500 lo');
  assert.equal(await issueBtn.isDisabled(), false, 'Valid batch should enable Save & Issue');
  await page.screenshot({ path: path.join(screenshotsDir, 'pos-workspace.png'), fullPage: false });

  await issueBtn.click();
  const printableInvoice = page.locator('#printable-invoice');
  await printableInvoice.waitFor({ state: 'visible' });
  assert.match((await printableInvoice.textContent()) ?? '', /Total/);
  await page.getByRole('button', { name: 'Close invoice modal' }).click();
  await printableInvoice.waitFor({ state: 'hidden' });

  // Focus must return to #shorthand-batch-input after closing invoice modal
  const activeIdAfterClose = await page.evaluate(() => document.activeElement?.id ?? '');
  assert.equal(
    activeIdAfterClose,
    'shorthand-batch-input',
    'Closing invoice modal must return focus to batch shorthand input'
  );

  // 3. Revise ticket before cutoff
  const ledgerSearch = page.getByLabel('Search tickets by ID, buyer, or number');
  await ledgerSearch.fill('21');
  const editTicketBtn = page.getByRole('button', { name: /^Edit$/ }).first();
  await editTicketBtn.click();

  await page.locator('#edit-revision-reason').fill('Adjusted stake before cutoff');
  await textarea.fill('21-1000A\n68-500 lo');
  await page.getByRole('button', { name: /Save Revision & Issue Invoice/i }).click();
  await printableInvoice.waitFor({ state: 'visible' });
  await page.getByRole('button', { name: 'Close invoice modal' }).click();
  await printableInvoice.waitFor({ state: 'hidden' });

  await ledgerSearch.fill('');
  await page.getByRole('button', { name: /^v2$/ }).first().waitFor({ state: 'visible' });

  // 4. Cutoff lock verification
  await page.locator('#session-date-picker').fill('2025-01-01');
  const overrideBtn = page.getByRole('button', { name: /Override:/ });
  await overrideBtn.click(); // ON -> OFF
  assert.match((await overrideBtn.textContent()) ?? '', /OFF/);
  await page.getByText('LOCKED', { exact: true }).waitFor({ state: 'visible' });
  await textarea.fill('21-500A');
  assert.equal(
    await page.getByRole('button', { name: /Save & Issue Invoice/i }).isDisabled(),
    true,
    'Cutoff lock must disable Save & Issue Invoice'
  );
  await overrideBtn.click(); // OFF -> ON
  assert.match((await overrideBtn.textContent()) ?? '', /ON/);
  assert.equal(
    await page.getByRole('button', { name: /Save & Issue Invoice/i }).isDisabled(),
    false,
    'Re-enabling Override must unlock Save & Issue Invoice'
  );
  await page.locator('#session-date-picker').fill(todayISO);

  // 5. Session Switching & Post Isolation (4:30 PM vs 6:30 PM)
  const sessionGroup = page.getByRole('group', { name: 'Window Session Selector' });
  await page.getByRole('button', { name: 'All (7)', exact: true }).waitFor({ state: 'visible' });
  await page.getByRole('button', { name: 'FIN', exact: true }).waitFor({ state: 'visible' });
  await page.locator('button[title="Post F"]').first().waitFor({ state: 'visible' });
  await page.locator('button[title="Post I"]').first().waitFor({ state: 'visible' });
  await page.locator('button[title="Post N"]').first().waitFor({ state: 'visible' });

  await sessionGroup.getByRole('button', { name: /6:30 PM/ }).click();
  assert.equal(
    await page.getByRole('button', { name: 'All (7)', exact: true }).count(),
    0,
    '6:30 PM must not show All (7) preset'
  );
  assert.equal(
    await page.locator('button[title="Post F"], button[title="Post I"], button[title="Post N"]').count(),
    0,
    '6:30 PM must exclude F, I, N posts'
  );
  // Switch back to 4:30 PM
  await sessionGroup.getByRole('button', { name: /4:30 PM/ }).click();

  // 6. Results & Settlement + Cashflow & Daily Closing Consistency + Screenshots
  await nav.getByRole('button', { name: /Results & Settle/ }).click();
  await page.getByText(/Official XSMN Multi-Province Board/i).waitFor({ state: 'visible' });
  await page.screenshot({ path: path.join(screenshotsDir, 'results-settle.png'), fullPage: false });

  const settleNetSalesText = await page
    .locator('div', { hasText: /^Net Billed Sales$/ })
    .locator('..')
    .locator('.text-2xl')
    .textContent();
  const settlePayoutText = await page
    .locator('div', { hasText: /^Total Payout Due$/ })
    .locator('..')
    .locator('.text-2xl')
    .textContent();

  await nav.getByRole('button', { name: /Cashflow & Ledger/ }).click();
  await page.getByRole('heading', { name: /Cashflow & Daily Ledger/i }).waitFor({ state: 'visible' });

  // Match 4:30 PM session totals against Results & Settle
  await page.getByRole('button', { name: '4:30 PM Afternoon', exact: true }).click();
  const cashflowPmNetText = await page
    .locator('div', { hasText: /^Net Collected · ប្រាក់សុទ្ធ$/ })
    .locator('..')
    .locator('.text-2xl')
    .textContent();
  const cashflowPmSettleText = await page
    .locator('div', { hasText: /^Total Settlement Rebates$/ })
    .locator('..')
    .locator('.text-2xl')
    .textContent();

  assert.equal(
    cashflowPmNetText?.trim(),
    settleNetSalesText?.trim(),
    'Cashflow 4:30 PM Net Collected must equal Results & Settle Net Billed Sales'
  );
  assert.equal(
    cashflowPmSettleText?.trim(),
    settlePayoutText?.trim(),
    'Cashflow 4:30 PM Settlement must equal Results & Settle Payout Due'
  );

  // Switch back to Daily Combined and open Daily Closing Print Modal
  await page.getByRole('button', { name: 'Daily Combined (4:30 + 6:30)', exact: true }).click();
  const combinedGrossText = await page
    .locator('div', { hasText: /^Gross Sales · លក់សរុប$/ })
    .locator('..')
    .locator('.text-2xl')
    .textContent();
  const combinedNetText = await page
    .locator('div', { hasText: /^Net Collected · ប្រាក់សុទ្ធ$/ })
    .locator('..')
    .locator('.text-2xl')
    .textContent();

  await page.getByRole('button', { name: /Daily Closing \/ Print PDF/i }).click();
  const closingReport = page.locator('#printable-closing-report');
  await closingReport.waitFor({ state: 'visible' });
  const closingContent = (await closingReport.textContent()) ?? '';
  assert.ok(
    closingContent.includes(combinedGrossText?.trim() ?? ''),
    'Closing report Gross Sales must match on-screen Cashflow KPI'
  );
  assert.ok(
    closingContent.includes(combinedNetText?.trim() ?? ''),
    'Closing report Net Collected must match on-screen Cashflow KPI'
  );
  await page.screenshot({ path: path.join(screenshotsDir, 'cashflow-closing.png'), fullPage: false });
  await page.getByRole('button', { name: 'Close daily closing report' }).click();
  await closingReport.waitFor({ state: 'hidden' });

  // 7. Language Switching, Display Scale Overflow Checks, Theme/Contrast & Automated axe-core Audit
  await nav.getByRole('button', { name: /POS & Orders/ }).click();
  await page.locator('#shorthand-batch-input').waitFor({ state: 'visible' });

  // Accessibility check in Light Mode (EN)
  await assertNoSeriousA11yViolations(page, 'POS Light Mode EN');

  // Switch to Khmer (ខ្មែរ) and BOTH, then scale to 150% and 175% checking zero horizontal overflow
  await page.getByRole('button', { name: 'ខ្មែរ', exact: true }).click();
  await nav.getByRole('button', { name: /ការលក់ និងវិក្កយបត្រ/ }).waitFor({ state: 'visible' });

  await page.getByRole('button', { name: 'BOTH', exact: true }).click();
  await page.getByRole('button', { name: '150%', exact: true }).click();
  const overflow150 = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth
  );
  assert.ok(overflow150 <= 2, `150% scale caused horizontal overflow of ${overflow150}px`);

  await page.getByRole('button', { name: '175%', exact: true }).click();
  const overflow175 = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth
  );
  assert.ok(overflow175 <= 2, `175% scale caused horizontal overflow of ${overflow175}px`);
  await page.getByRole('button', { name: '100%', exact: true }).click();
  await page.getByRole('button', { name: 'EN', exact: true }).click();

  // Switch to Dark Mode and audit a11y
  await page.getByRole('button', { name: 'Switch to Dark Mode' }).click();
  assert.equal(await page.locator('html.dark').count(), 1);
  await assertNoSeriousA11yViolations(page, 'POS Dark Mode');

  // Enable High Contrast and audit a11y
  await page.getByRole('button', { name: /Contrast/ }).click();
  await assertNoSeriousA11yViolations(page, 'POS High Contrast Dark Mode');

  // Switch back to Light High Contrast and audit a11y
  await page.getByRole('button', { name: 'Switch to Light Mode' }).click();
  await assertNoSeriousA11yViolations(page, 'POS High Contrast Light Mode');

  assert.deepEqual(pageErrors, [], 'Application must not throw uncaught browser errors');
  console.log('Full Playwright E2E + axe-core + screenshot capture passed.');
} finally {
  await context.close();
  await browser.close();
  if (previewProc) {
    previewProc.kill('SIGTERM');
  }
}
