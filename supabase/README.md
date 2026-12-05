# Supabase / PostgreSQL ledger foundation

The ledger database migration is an isolated KHR-functional-currency foundation. It is not connected to the existing POS localStorage repository.

## Canonical migration

Apply only:

\`migrations/20261205070000_phase_13_khr_ledger_foundation.sql\`

Do not apply historical experimental copies of the Phase 13 schema. This repository does not yet include a Supabase project configuration or a configured target project.

## Local PostgreSQL verification

The automated integration harness runs on PostgreSQL 16 in GitHub Actions:

1. \`tests/bootstrap_auth.sql\` creates a minimal test-only Auth compatibility layer.
2. The canonical migration is applied.
3. \`tests/phase_13_ledger_integration.sql\` verifies the database invariants.

The Auth shim is only for isolated SQL testing. It is not a substitute for Supabase Auth, JWT verification, RLS testing in a real Supabase project, or production configuration.

## Operational boundary

- KHR is the functional currency.
- USD source values are stored as integer cents with immutable exchange-rate evidence.
- Posted journal debit and credit totals must balance in whole KHR.
- Authenticated users have entity-scoped read access and no direct table-write privileges.
- Journal posting is restricted to the database RPC and OWNER / ACCOUNTANT memberships.
- No client credentials, service-role keys, POS data migration, account seeds, or live checkout integration are included.

See [Phase 13 database foundation](../docs/PHASE_13_KHR_LEDGER_DATABASE.md) and [Phase 14 PostgreSQL tests](../docs/PHASE_14_POSTGRESQL_TESTING.md) before considering staging deployment.
