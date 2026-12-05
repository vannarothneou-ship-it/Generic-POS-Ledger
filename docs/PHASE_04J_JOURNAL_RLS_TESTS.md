# Phase 4J — journal source identity RLS tests

## Scope

Extend the existing pgTAP hardening suite to cover the exact database boundary used by Phase 4I's read-only source coverage query.

The new assertions verify:
- an authenticated member can select `source_type` and `source_id` from journal headers in their own entity;
- the same member sees zero journal headers from another entity;
- an `OPERATOR` member can read journal header identities but remains unable to post journals;
- the `anon` role has no SELECT grant on journal headers.

## Implementation

- Add four pgTAP assertions to the existing ledger posting hardening test.
- Increase the pgTAP plan from 10 to 14.
- Update the Supabase README to describe the new test coverage and retain the remaining integration-test caveats.
- No migration changes; existing RLS policies and grants are not broadened.

## Safety boundaries

This phase tests the current database policy; it does not change it. It does not create or post journals beyond the existing test fixture, change accounting calculations, or connect POS transactions to ledger posting. No production database is accessed.

The source identity query remains authenticated and entity-scoped. Account mappings, revenue recognition, settlement treatment, tax, FX source, and opening balances remain **NEEDS ACCOUNTANT APPROVAL**.

## Verification

The required CI evidence is:
- `supabase db reset --local`
- `supabase test db --local`
- `npm ci`
- `npm test`
- `npm run lint`
- `npm run build`
- production-preview Chromium smoke test

Live project RLS validation still requires separate member, operator, non-member, and anonymous test accounts against the configured Supabase project.
