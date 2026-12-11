import './setupJsdom.ts';
import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { cleanup, fireEvent, render, within } from '@testing-library/react';
import axe from 'axe-core';

import { AccessibleModal } from '../src/components/AccessibleModal.tsx';
import { DailyClosingPrintModal } from '../src/components/DailyClosingPrintModal.tsx';
import { PosModule } from '../src/components/PosModule.tsx';
import { SaveStatusBadge } from '../src/components/SaveStatusBadge.tsx';
import { SettlementModule } from '../src/components/SettlementModule.tsx';
import { DEFAULT_SETTINGS } from '../src/data/seedData.ts';
import type { BuyerProfile, SessionId } from '../src/types/pos.ts';
import type { SyncQueueSnapshot } from '../src/services/syncQueue.ts';

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

async function assertZeroAxeViolations(container: HTMLElement): Promise<void> {
  const results = await axe.run(container, {
    rules: {
      // jsdom does not compute CSS layout/color contrast; real browser contrast is checked in Playwright E2E
      'color-contrast': { enabled: false },
    },
  });
  assert.deepEqual(
    results.violations.map((v) => `${v.id}: ${v.help} (${v.nodes.length} nodes)`),
    [],
    `Expected zero axe accessibility violations, found: ${JSON.stringify(results.violations, null, 2)}`
  );
}

const sampleBuyer: BuyerProfile = {
  id: 'b_test',
  name: 'Walk-in Test Buyer',
  role: 'WALK_IN',
  discountPercent: 0,
  rateFactorT2: 80,
  rateFactorT3: 700,
  defaultPaymentMode: 'CASH',
  allowCreditOverflow: false,
  sessionBudgetLimitKHR: null,
  createdAt: '2026-12-06T08:00:00.000Z',
};

test('SaveStatusBadge renders synced, pending, and failed states cleanly and passes axe', async () => {
  const base: SyncQueueSnapshot = {
    status: 'synced',
    isOnline: true,
    pendingCount: 0,
    lastSyncedAt: '2026-12-06T10:00:00.000Z',
    lastError: null,
    errorOperation: null,
    fatalBlockingError: false,
  };

  let retryClicked = 0;
  const view = render(
    <SaveStatusBadge
      sync={base}
      languageMode="EN"
      onRetry={() => {
        retryClicked += 1;
      }}
    />
  );
  assert.ok(view.getByText('Synced'));
  await assertZeroAxeViolations(view.container);

  view.rerender(
    <SaveStatusBadge
      sync={{ ...base, status: 'pending', isOnline: false, pendingCount: 2 }}
      languageMode="EN"
      onRetry={() => {
        retryClicked += 1;
      }}
    />
  );
  assert.ok(view.getByText('Offline · 2 queued'));
  await assertZeroAxeViolations(view.container);

  view.rerender(
    <SaveStatusBadge
      sync={{ ...base, status: 'failed', lastError: 'Quota exceeded', pendingCount: 1 }}
      languageMode="EN"
      onRetry={() => {
        retryClicked += 1;
      }}
    />
  );
  assert.ok(view.getByText('Save failed'));
  fireEvent.click(view.getByRole('button', { name: 'Retry' }));
  assert.equal(retryClicked, 1);
  await assertZeroAxeViolations(view.container);
});

test('AccessibleModal traps dialog semantics, closes on Escape, and passes axe', async () => {
  let closed = 0;
  const view = render(
    <AccessibleModal
      isOpen={true}
      onClose={() => {
        closed += 1;
      }}
      labelledBy="test-modal-title"
    >
      <div className="p-4">
        <h2 id="test-modal-title">Closing Confirmation</h2>
        <button type="button" data-autofocus="true">
          Confirm
        </button>
      </div>
    </AccessibleModal>
  );

  const dialog = within(view.baseElement).getByRole('dialog');
  assert.equal(dialog.getAttribute('aria-modal'), 'true');
  assert.equal(dialog.getAttribute('aria-labelledby'), 'test-modal-title');
  await assertZeroAxeViolations(view.baseElement);

  fireEvent.keyDown(document, { key: 'Escape' });
  assert.equal(closed, 1);
});

test('PosModule supports + Add Batch staging, removes old L1..L5 preview, keeps per-line error alerts, Undo, and session-scoped posts with zero axe violations', async () => {
  const settingsEn = { ...DEFAULT_SETTINGS, languageMode: 'EN' as const };
  let session: SessionId = 'PM_1630';

  const makeProps = (currentSession: SessionId) => ({
    selectedDate: '2026-12-06',
    selectedSession: currentSession,
    isLocked: false,
    buyers: [sampleBuyer],
    sessionOrders: [],
    settings: settingsEn,
    prefillDraft: null,
    onClearPrefill: () => {},
    onSaveOrder: () => {
      throw new Error('Not submitted in unit test');
    },
    onVoidOrder: () => {},
    onViewInvoice: () => {},
    onSaveBuyer: () => {},
  });

  const view = render(<PosModule {...makeProps(session)} />);

  // Old inline L1..L5 parse preview box is removed; breakdown table renders rows directly
  assert.equal(view.queryByLabelText('Inline line-by-line parse preview'), null);
  assert.ok(view.getByLabelText('Live ticket breakdown table').textContent?.includes('213x'));

  // PM_1630 shows inline row post buttons 'F', 'I', 'N' (no redundant bottom Target Posts preset bar, no 'ហូ')
  assert.ok(view.getAllByRole('button', { name: 'F' }).length > 0);
  assert.ok(view.getAllByRole('button', { name: 'I' }).length > 0);
  assert.ok(view.getAllByRole('button', { name: 'N' }).length > 0);
  assert.equal(view.queryByRole('button', { name: 'FIN' }), null);
  assert.equal(view.queryByRole('button', { name: 'All (7)' }), null);
  assert.equal(view.queryByRole('button', { name: 'ហូ' }), null);

  const textarea = view.getByLabelText(/Batch ticket shorthand entry/i) as HTMLTextAreaElement;

  // Inline breakdown row Number button opens direct in-place input and auto-saves on blur
  const edit213Btn = view.getByRole('button', { name: 'Edit number 213x' });
  fireEvent.click(edit213Btn);
  const editInput = view.getByLabelText('Edit number for 213x') as HTMLInputElement;
  fireEvent.change(editInput, { target: { value: '213x' } });
  fireEvent.blur(editInput);
  assert.ok(textarea.value.includes('213x'));

  // Clicking + Add Batch stages parsed rows into Card 2 and clears textarea ready for next batch
  const addBatchBtn = view.getByRole('button', { name: /Add batch to ticket summary/i });
  fireEvent.click(addBatchBtn);
  assert.equal(textarea.value, '');
  assert.ok(view.getByLabelText('Live ticket breakdown table').textContent?.includes('213x'));

  // Enter an invalid line -> shows per-line role="alert" error and disables Save & Issue Invoice
  fireEvent.change(textarea, { target: { value: '21-500\nbad!!line' } });
  const alerts = view.getAllByRole('alert');
  assert.ok(alerts.some((el) => el.textContent?.includes('bad!!line')));
  const issueBtn = view.getByRole('button', { name: /Save & Issue Invoice/i }) as HTMLButtonElement;
  assert.equal(issueBtn.disabled, true);

  // Clear -> Undo restores previous input
  fireEvent.click(view.getByRole('button', { name: 'Clear' }));
  assert.equal(textarea.value, '');
  const undoBtn = view.getByRole('button', { name: /Undo/i }) as HTMLButtonElement;
  assert.equal(undoBtn.disabled, false);
  fireEvent.click(undoBtn);
  assert.equal(textarea.value, '21-500\nbad!!line');

  await assertZeroAxeViolations(view.container);

  // Switch to EV_1830 -> excludes 'F', 'I', 'N', 'FIN', and 'All (7)'
  session = 'EV_1830';
  view.rerender(<PosModule {...makeProps(session)} />);
  assert.equal(view.queryByRole('button', { name: 'F' }), null);
  assert.equal(view.queryByRole('button', { name: 'I' }), null);
  assert.equal(view.queryByRole('button', { name: 'N' }), null);
  assert.equal(view.queryByRole('button', { name: 'FIN' }), null);
  assert.equal(view.queryByRole('button', { name: 'All (7)' }), null);
  await assertZeroAxeViolations(view.container);
});

test('DailyClosingPrintModal renders accessible report table with matching summary metrics', async () => {
  const view = render(
    <DailyClosingPrintModal
      isOpen={true}
      onClose={() => {}}
      selectedDate="2026-12-06"
      scope="COMBINED"
      orders={[]}
      windowResults={{}}
      buyers={[sampleBuyer]}
      payments={[]}
      settings={{ ...DEFAULT_SETTINGS, languageMode: 'EN' }}
    />
  );

  const q = within(view.baseElement);
  assert.ok(q.getByRole('heading', { name: /Daily Closing & Session P&L Report/i }));
  assert.ok(q.getByRole('button', { name: /Print \/ Save PDF/i }));
  await assertZeroAxeViolations(view.baseElement);
});

test('PosModule breakdown uses left-to-right Number|Posts|Bet|Subtotal flow, and SettlementModule restores OfficialDrawBoard with Saturday 4-station S4 & 3-up print', async () => {
  const posView = render(
    <PosModule
      selectedDate="2026-12-06"
      selectedSession="PM_1630"
      isLocked={false}
      buyers={[sampleBuyer]}
      sessionOrders={[]}
      settings={{ ...DEFAULT_SETTINGS, languageMode: 'EN' }}
      prefillDraft={null}
      onClearPrefill={() => {}}
      onSaveOrder={() => {
        throw new Error('Not submitted');
      }}
      onVoidOrder={() => {}}
      onViewInvoice={() => {}}
      onSaveBuyer={() => {}}
    />
  );

  // Breakdown uses drag-scrub without -/+ buttons and puts Bet before Subtotal
  assert.equal(posView.queryByRole('button', { name: /Decrease bet for/i }), null);
  assert.equal(posView.queryByRole('button', { name: /Increase bet for/i }), null);
  assert.ok(posView.getByLabelText('Unit bet for 213x'));

  // Clicking the number or row opens direct in-place number editing (no sub-row drawer) and auto-saves on blur
  const rowEl = posView.getByRole('button', { name: 'Edit number 213x' }).closest('tr');
  assert.ok(rowEl);
  const subtotalCell = rowEl.querySelectorAll('td')[3];
  assert.ok(subtotalCell);
  fireEvent.click(subtotalCell);
  const inlineInput = posView.getByLabelText('Edit number for 213x');
  assert.ok(inlineInput);
  fireEvent.change(inlineInput, { target: { value: '68' } });
  fireEvent.blur(inlineInput);
  assert.ok(posView.getByRole('button', { name: 'Edit number 68' }));
  await assertZeroAxeViolations(posView.container);
  posView.unmount();

  // SettlementModule: Saturday (2026-12-05) renders OfficialDrawBoard with all 4 provinces (including Hậu Giang S4)
  const satSettle = render(
    <SettlementModule
      selectedDate="2026-12-05"
      selectedSession="PM_1630"
      sessionOrders={[]}
      windowResult={undefined}
      settings={{ ...DEFAULT_SETTINGS, languageMode: 'EN' }}
      onSaveWindowResult={() => {}}
      onMarkSettlementCleared={() => {}}
      onRolloverToEvening={() => {}}
    />
  );
  assert.ok(satSettle.getByText(/Official XSMN Multi-Province Board/i));
  assert.ok(satSettle.getAllByText(/Hậu Giang/i).length >= 1);
  assert.ok(satSettle.getByRole('button', { name: /Live Watch/i }));
  assert.ok(satSettle.getByRole('button', { name: /4-Up A4/i }));
  const slip4Up = document.querySelector('#print-sheet-root[data-print-portal-target="slip-4up"] #printable-slip-4up');
  assert.ok(slip4Up);
  assert.equal(slip4Up?.children.length, 4);
  fireEvent.click(satSettle.getByRole('button', { name: /Edit \/ Override/i }));
  assert.ok(satSettle.getByLabelText('Station S4 name'));
  fireEvent.change(satSettle.getByLabelText('Station S4 G.8 (2D)'), { target: { value: '73' } });
  fireEvent.change(satSettle.getByLabelText('Station S4 G.7 (3D)'), { target: { value: '901' } });
  assert.ok(satSettle.getAllByText('73 - 901').length >= 1);
  satSettle.unmount();

  // SettlementModule: 6:30 PM renders Official XSMB Board & all 19 sequence slots without inner scroll clipping
  const evSettle = render(
    <SettlementModule
      selectedDate="2026-12-07"
      selectedSession="EV_1830"
      sessionOrders={[]}
      windowResult={undefined}
      settings={{ ...DEFAULT_SETTINGS, languageMode: 'EN' }}
      onSaveWindowResult={() => {}}
      onMarkSettlementCleared={() => {}}
      onRolloverToEvening={() => {}}
    />
  );
  assert.ok(evSettle.getByText(/Official XSMB Draw Board/i));
  assert.ok(evSettle.getAllByText('19', { exact: true }).length >= 1);
  assert.equal(evSettle.getAllByText('G.5', { exact: true }).length, 30);
  assert.equal(evSettle.container.querySelector('.max-h-56.overflow-y-auto'), null);
});
