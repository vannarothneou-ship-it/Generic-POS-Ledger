set request.jwt.claim.sub = '11111111-1111-4111-8111-111111111111';

select public.ledger_post_journal(
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  date '2026-12-05', 'POS_SALE', 'sale-concurrent', 'SALE_POSTED',
  'idem-concurrent', 'fingerprint-concurrent', 'Concurrent idempotency test',
  jsonb_build_array(
    jsonb_build_object(
      'account_id', '10000000-0000-4000-8000-000000000001',
      'debit_khr', 40000, 'credit_khr', 0,
      'source_currency', 'USD', 'source_amount_minor', 1000,
      'fx_rate_khr_per_usd', 4000, 'fx_rate_source', 'test-fixture',
      'fx_rate_at', '2026-12-05T00:00:00Z'
    ),
    jsonb_build_object(
      'account_id', '20000000-0000-4000-8000-000000000002',
      'debit_khr', 0, 'credit_khr', 40000,
      'source_currency', 'KHR', 'source_amount_minor', 40000
    )
  )
);
