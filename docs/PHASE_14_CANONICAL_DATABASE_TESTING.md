# Phase 14 — canonical PostgreSQL integration verification

This phase validates the **existing Phase 13A and Phase 13B migrations** as they
are merged into `main`. It does not introduce a second ledger schema.

## CI execution

The GitHub Actions workflow starts an isolated local Supabase stack, then:

1. Runs `supabase db reset --local`, applying every migration in timestamp order.
2. Runs the existing pgTAP hardening suite with `supabase test db --local`.
3. Opens two independent PostgreSQL sessions with the same idempotency key and
   verifies both receive the same journal ID while only one journal is persisted.
4. Stops the disposable stack.

The concurrency fixture and trigger are test-only objects created in the disposable
CI database. They are not migrations and are not deployed to any Supabase project.

## Scope and limitations

- The workflow uses Supabase's local Auth, PostgreSQL, and pgTAP services rather
  than a hand-built Auth compatibility shim.
- This verifies the migration chain and database behavior in a local Supabase
  environment; it is not a live production Supabase project test.
- The POS remains disconnected from the ledger. No checkout, payment, or local
  storage records are posted by this phase.
- No migration is applied to a production project, and no production credentials
  are required.
- Accounting policy approval and a reviewed production rollout remain separate
  release gates.
