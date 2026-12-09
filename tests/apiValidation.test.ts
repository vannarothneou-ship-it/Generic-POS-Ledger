import test from 'node:test';
import assert from 'node:assert/strict';

import {
  aiSummaryRequestSchema,
  buildApiError,
  officialResultsQuerySchema,
} from '../src/utils/apiValidation.ts';

test('API validation: validates AI summary and official results queries and builds standard error envelopes', () => {
  const validSummary = aiSummaryRequestSchema.safeParse({
    lang: 'KM',
    selectedDate: '2026-12-09',
    selectedSession: 'PM_1630',
    risk: {
      concentrationScore: 85,
      overThresholdCount: 4,
      maxSingleLiabilityKHR: 2_400_000,
      topRecommendationsCount: 4,
    },
  });
  assert.equal(validSummary.success, true);

  const invalidSummary = aiSummaryRequestSchema.safeParse({
    lang: 'FR',
    selectedDate: 'not-a-date',
    selectedSession: 'INVALID',
  });
  assert.equal(invalidSummary.success, false);

  const validQuery = officialResultsQuerySchema.safeParse({
    date: '2026-12-09',
    session: 'EV_1830',
  });
  assert.equal(validQuery.success, true);

  const badQuery = officialResultsQuerySchema.safeParse({
    date: '12/09/2026',
    session: 'PM_1630',
  });
  assert.equal(badQuery.success, false);

  const err = buildApiError('INVALID_QUERY', 'Bad request');
  assert.deepEqual(err, {
    ok: false,
    error: { code: 'INVALID_QUERY', message: 'Bad request' },
  });
});
