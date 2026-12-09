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
  const nav = page.getByRole('navigation', { name: /ម៉ឺនុយចម្បង|Primary Navigation/ });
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

  // 2. POS Batch Entry: Per-line error alert (without old L1..L5 box), Clear, Undo, + Add Batch, Issue & Focus Return
  const textarea = page.locator('#shorthand-batch-input');
  await textarea.fill('21-500\nbad!!line');

  assert.equal(
    await page.getByLabel('Inline line-by-line parse preview').count(),
    0,
    'Old L1..L5 inline parse preview box must be removed'
  );
  const lineAlert = page.getByRole('alert').first();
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

  // Enter valid dual-line batch (channel + Lo) on Credit, stage via + Add Batch, and capture POS screenshot
  await page.getByRole('button', { name: 'Credit', exact: true }).first().click();
  await textarea.fill('21-500A\n68-500 lo');
  await page.getByRole('button', { name: /Add batch to ticket summary/i }).click();
  assert.equal(await textarea.inputValue(), '', '+ Add Batch must clear textarea for the next batch');
  assert.equal(await issueBtn.isDisabled(), false, 'Staged batch should enable Save & Issue');
  await page.evaluate(() => window.scrollTo(0, 0));
  const breakdownClipMetrics = await page.evaluate(() => {
    const region = document.querySelector('[aria-label="Live ticket breakdown table"]');
    const currBtn = document.querySelector('button[aria-label="Switch currency for 68"]');
    if (!region || !currBtn) return null;
    const r = region.getBoundingClientRect();
    const b = currBtn.getBoundingClientRect();
    return { scrollOverflow: region.scrollWidth - region.clientWidth, rightGap: r.right - b.right };
  });
  assert.ok(breakdownClipMetrics, 'Breakdown region and Bet currency button must be rendered');
  assert.ok(
    breakdownClipMetrics.scrollOverflow <= 2 && breakdownClipMetrics.rightGap >= -1,
    `Live Ticket Breakdown clipped on 1440px desktop: overflow=${breakdownClipMetrics.scrollOverflow}px, rightGap=${breakdownClipMetrics.rightGap}px`
  );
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
  await page.getByRole('button', { name: /^v2\b/ }).first().waitFor({ state: 'visible' });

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

  // 6. Results & Settle + Cashflow & Daily Closing Consistency + All-Tab Axe-Core Audit + Screenshots
  await nav.getByRole('button', { name: /Results & Settle/ }).click();
  await page.getByText(/Official XSMN Multi-Province Board/i).waitFor({ state: 'visible' });
  await page.getByText(/Extracted Result Slip/i).waitFor({ state: 'visible' });
  await assertNoSeriousA11yViolations(page, 'Settlement Light Mode EN');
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

  await nav.getByRole('button', { name: /Limits & Split/ }).click();
  await page.getByText(/00–99 2D Exposure Heatmap/i).waitFor({ state: 'visible' });
  await page.screenshot({ path: path.join(screenshotsDir, 'exposure-limits.png'), fullPage: false });
  await assertNoSeriousA11yViolations(page, 'Exposure Light Mode EN');

  await nav.getByRole('button', { name: /Margin Simulator/ }).click();
  await page.getByText(/Profit & Lay-off Simulator/i).waitFor({ state: 'visible' });
  await assertNoSeriousA11yViolations(page, 'Simulator Light Mode EN');

  await nav.getByRole('button', { name: /Customers & Settings/ }).click();
  await page.locator('#settings-host-name').waitFor({ state: 'visible' });
  await assertNoSeriousA11yViolations(page, 'Customers & Settings Light Mode EN');

  await nav.getByRole('button', { name: /Cashflow & Ledger/ }).click();
  await page.getByRole('heading', { name: /Cashflow & Daily Ledger/i }).waitFor({ state: 'visible' });
  await assertNoSeriousA11yViolations(page, 'Cashflow Light Mode EN');

  // Match 4:30 PM session totals against Results & Settle
  await page.getByRole('main').getByRole('button', { name: '4:30 PM Afternoon', exact: true }).click();
  const cashflowPmNetText = await page
    .locator('div', { hasText: /^Net Collected$/ })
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
    .locator('div', { hasText: /^Gross Sales$/ })
    .locator('..')
    .locator('.text-2xl')
    .textContent();
  const combinedNetText = await page
    .locator('div', { hasText: /^Net Collected$/ })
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

  // 7. Void-with-reason confirmation check on POS ledger (via ••• overflow menu)
  await nav.getByRole('button', { name: /POS & Orders/ }).click();
  await page.locator('#shorthand-batch-input').waitFor({ state: 'visible' });
  await page.getByRole('button', { name: /More actions for ticket/ }).first().click();
  await page.getByRole('menuitem', { name: /^Void$/ }).click();
  const confirmVoidBtn = page.getByRole('button', { name: 'Confirm Void', exact: true });
  assert.equal(
    await confirmVoidBtn.isDisabled(),
    true,
    'Confirm Void must be disabled until a reason is entered'
  );
  await page.getByLabel(/Void reason/i).fill('Duplicate entry test');
  assert.equal(await confirmVoidBtn.isDisabled(), false);
  await confirmVoidBtn.click();
  await page.getByText('Voided', { exact: true }).first().waitFor({ state: 'visible' });

  // 8. Language Switching, Display Scale Overflow Checks, Theme/Contrast & Automated axe-core Audit
  // Accessibility check in Light Mode (EN)
  await assertNoSeriousA11yViolations(page, 'POS Light Mode EN');

  // Switch to Khmer (ខ្មែរ), verify bilingual localization on POS, Cashflow, and Settings, then scale to 150%/175%
  await page.getByRole('button', { name: 'ខ្មែរ', exact: true }).click();
  await nav.getByRole('button', { name: /ការលក់ និងវិក្កយបត្រ/ }).waitFor({ state: 'visible' });

  await nav.getByRole('button', { name: /លទ្ធផល និងទូទាត់/ }).click();
  await page.getByText(/តារាងលទ្ធផលផ្លូវការ/).waitFor({ state: 'visible' });
  await page.getByText('ក្រដាសលទ្ធផលដកស្រង់ពីផ្លូវការ', { exact: true }).waitFor({ state: 'visible' });
  await assertNoSeriousA11yViolations(page, 'Settlement Khmer Mode');

  await nav.getByRole('button', { name: /ដែនកំណត់ & បែងចែក/ }).click();
  await page.getByText('តារាងពណ៌ហានិភ័យ ២ ខ្ទង់ (00–99)', { exact: true }).waitFor({ state: 'visible' });
  await assertNoSeriousA11yViolations(page, 'Exposure Khmer Mode');

  await nav.getByRole('button', { name: /វិភាគប្រាក់ចំណេញ/ }).click();
  await page.getByText('ការវិភាគប្រាក់ចំណេញ និងបញ្ជូនបន្ត (១០,០០០ ដង)', { exact: true }).waitFor({ state: 'visible' });
  await assertNoSeriousA11yViolations(page, 'Simulator Khmer Mode');

  await nav.getByRole('button', { name: /ហិរញ្ញវត្ថុ និងជំពាក់/ }).click();
  await page.getByRole('heading', { name: 'របាយការណ៍ហិរញ្ញវត្ថុ និងជំពាក់' }).waitFor({ state: 'visible' });
  await page.getByText('ប្រាក់ត្រូវសងសរុប', { exact: true }).waitFor({ state: 'visible' });
  await assertNoSeriousA11yViolations(page, 'Cashflow Khmer Mode');

  await nav.getByRole('button', { name: /អតិថិជន និងកំណត់/ }).click();
  await page.getByText('ការកំណត់អេក្រង់ និងប្រព័ន្ធប្រតិបត្តិករ', { exact: true }).waitFor({ state: 'visible' });
  await page.getByRole('button', { name: 'ទាញយកទិន្នន័យបម្រុង', exact: true }).waitFor({ state: 'visible' });
  await assertNoSeriousA11yViolations(page, 'Settings Khmer Mode');

  await nav.getByRole('button', { name: /ការលក់ និងវិក្កយបត្រ/ }).click();
  await page.locator('#shorthand-batch-input').waitFor({ state: 'visible' });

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

  // Disable High Contrast before responsive checks
  await page.getByRole('button', { name: /Contrast/ }).click();

  // 9. iPad (768x1024) & Mobile (390x844) Overflow + >=44px Touch Target Checks
  for (const vp of [
    { name: 'iPad', width: 768, height: 1024 },
    { name: 'Phone', width: 390, height: 844 },
  ]) {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await page.waitForTimeout(100);
    const vpMetrics = await page.evaluate(() => {
      const overflow = document.documentElement.scrollWidth - window.innerWidth;
      const smallButtons = Array.from(document.querySelectorAll('header button, main button'))
        .filter((el) => {
          const style = window.getComputedStyle(el);
          if (style.display === 'none' || style.visibility === 'hidden') return false;
          if (el.classList.contains('heatmap-cell-btn')) return false;
          const rect = el.getBoundingClientRect();
          if (rect.width === 0 || rect.height === 0) return false;
          return rect.height < 43.5;
        })
        .map((el) => `${el.textContent?.trim() || el.getAttribute('aria-label') || 'button'}:${Math.round(el.getBoundingClientRect().height)}px`);
      return { overflow, smallButtons };
    });
    assert.ok(
      vpMetrics.overflow <= 2,
      `${vp.name} (${vp.width}x${vp.height}) horizontal overflow: ${vpMetrics.overflow}px`
    );
    assert.deepEqual(
      vpMetrics.smallButtons,
      [],
      `${vp.name} buttons under 44px height: ${vpMetrics.smallButtons.join(', ')}`
    );

    // Verify Results & Settle and Cashflow & Ledger fit cleanly without horizontal page overflow
    for (const tabLabel of [/Results & Settle/, /Cashflow & Ledger/, /POS & Orders/]) {
      if (vp.width < 768) {
        await page.getByRole('button', { name: 'Open navigation menu' }).click();
        await page.locator('#mobile-nav-dialog').getByRole('button', { name: tabLabel }).click();
      } else {
        await nav.getByRole('button', { name: tabLabel }).click();
      }
      await page.waitForTimeout(80);
      const tabOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth
      );
      assert.ok(
        tabOverflow <= 2,
        `${vp.name} (${vp.width}x${vp.height}) ${tabLabel} horizontal overflow: ${tabOverflow}px`
      );
    }
  }

  assert.deepEqual(pageErrors, [], 'Application must not throw uncaught browser errors');
  console.log('Full Playwright E2E + axe-core + responsive touch + screenshot capture passed.');
} finally {
  await context.close();
  await browser.close();
  if (previewProc) {
    previewProc.kill('SIGTERM');
  }
}
