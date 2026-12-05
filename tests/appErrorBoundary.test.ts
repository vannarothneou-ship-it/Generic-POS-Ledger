import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { AppErrorBoundary } from '../src/components/AppErrorBoundary.tsx';

test('Error boundary derives a contained fallback state after a render failure', () => {
  assert.deepEqual(
    AppErrorBoundary.getDerivedStateFromError(new Error('internal implementation detail')),
    { hasError: true }
  );
});

test('Error boundary fallback is accessible and does not expose exception details', () => {
  class FallbackBoundary extends AppErrorBoundary {
    state = { hasError: true };
  }

  const markup = renderToStaticMarkup(
    React.createElement(FallbackBoundary, null, React.createElement('p', null, 'child content'))
  );

  assert.match(markup, /role="alert"/);
  assert.match(markup, /aria-live="assertive"/);
  assert.match(markup, /This section could not be displayed/);
  assert.match(markup, /Try again/);
  assert.doesNotMatch(markup, /internal implementation detail/);
  assert.doesNotMatch(markup, /child content/);
});
