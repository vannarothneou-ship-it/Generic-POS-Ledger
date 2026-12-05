set request.jwt.claim.sub = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

select public.ledger_post_journal(
  'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  'CI-CONCURRENT-001',
  date '2026-12-05',
  'CI_TEST',
  'concurrent-source-001',
  'POSTED',
  'ci:concurrent:one',
  'ci-fingerprint-one',
  'Concurrent idempotency verification',
  jsonb_build_array(
    jsonb_build_object(
      'account_id', 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      'debit_khr', 40000, 'credit_khr', 0,
      'source_currency', 'KHR', 'source_amount_minor', 40000
    ),
    jsonb_build_object(
      'account_id', 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
      'debit_khr', 0, 'credit_khr', 40000,
      'source_currency', 'KHR', 'source_amount_minor', 40000
    )
  )
);
