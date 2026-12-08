import './setupJsdom.ts';
import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { cleanup, render } from '@testing-library/react';
import axe from 'axe-core';

import { DashboardSummary } from '../src/components/DashboardSummary.tsx';
import { DEFAULT_SETTINGS } from '../src/data/seedData.ts';

afterEach(() => cleanup());

test('DashboardSummary renders five labelled figures with no accessibility violations', async () => {
  const { container, getByText } = render(
    <DashboardSummary
      orders={[]}
      windowResults={{}}
      selectedDate="2026-12-07"
      selectedSession="PM_1630"
      settings={{ ...DEFAULT_SETTINGS, languageMode: 'EN' }}
    />
  );
  assert.ok(getByText('Net sales'));
  assert.ok(getByText('Cash collected'));
  assert.ok(getByText('Credit issued'));
  assert.ok(getByText('Prize settlement'));
  assert.ok(getByText('Net margin'));
  assert.equal(container.querySelectorAll('dt').length, 5);
  assert.ok(getByText('Pending'), 'unconfirmed sessions show Pending, not a fake zero payout');
  const results = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } });
  assert.deepEqual(results.violations.map((v) => v.id), []);
});
