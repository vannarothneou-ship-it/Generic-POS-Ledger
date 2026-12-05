# Phase 14 — PostgreSQL Integration & Adversarial Tests

**Status:** Automated PostgreSQL 16 migration and integration test harness added. The harness uses an isolated Auth compatibility shim and does not connect to a real Supabase project.

## Added files

- \`.github/workflows/ledger-postgres.yml\` — starts a disposable PostgreSQL 16 service in GitHub Actions, applies the test bootstrap and ledger migration, then runs the SQL integration suite.
- \`supabase/tests/bootstrap_auth.sql\` — creates minimal \`anon\`, \`authenticated\`, \`auth.users\`, and \`auth.uid()\` objects needed to exercise the migration in plain PostgreSQL.
- \`supabase/tests/phase_13_ledger_integration.sql\` — tests posting, USD conversion, KHR balancing, RLS isolation, role authorization, idempotency, source-event uniqueness, transaction rollback, currency totals, and posted-record immutability.

## Additional hardening

The Phase 13 migration now explicitly revokes table privileges from \`PUBLIC\`, \`anon\`, and \`authenticated\`, then grants authenticated users SELECT only. Posting remains available through the narrowly granted RPC; no direct client insert/update/delete privileges are granted.

## What the integration suite checks

1. A member can read its own entity while another entity remains invisible.
2. Authenticated clients have SELECT but no direct journal INSERT privilege.
3. An OWNER can post a balanced USD-source / KHR-functional journal with captured FX evidence.
4. Repeating the same request and idempotency key returns the original journal.
5. Reusing the key with a different request fingerprint is rejected.
6. Reposting an already-used source event under a new key is rejected.
7. An unbalanced journal is rejected and leaves neither a journal header nor currency-total changes.
8. USD cents × captured rate must equal the posted KHR side.
9. OPERATOR cannot post.
10. Two overlapping requests with the same idempotency key serialize and return the same journal ID, leaving exactly one journal.
11. Posted journal headers and lines reject mutation at the database trigger layer.

## Execution boundary

The GitHub Actions job runs against plain PostgreSQL 16 with a minimal Auth shim. This validates SQL migration behavior and database invariants, but it does **not** replace a disposable Supabase staging test. Actual Supabase Auth claims, platform grants/default privileges, project configuration, backup/restore, and production RLS behavior must still be verified before deployment.

No production Supabase credentials are required or included. The POS application remains on its existing localStorage repository; no live checkout or payment workflow is switched to this ledger.
