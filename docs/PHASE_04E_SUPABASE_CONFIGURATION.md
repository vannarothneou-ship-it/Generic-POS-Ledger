# Phase 4E — Supabase browser configuration boundary

## Scope

This phase adds a small, testable configuration boundary for the browser-side
Supabase client that a later integration phase will instantiate. It does not
create a client or enable authentication by itself.

## Configuration

Set these values in the deployment environment (Vercel Preview and Production
as appropriate) and locally in an untracked `.env.local` file:

- `VITE_SUPABASE_URL`: the Supabase project URL.
- `VITE_SUPABASE_ANON_KEY`: the public anon/publishable key intended for browser
  clients.

A `.env.example` file documents the names without containing real values.
Vite exposes `VITE_*` variables to browser bundles, so never put a service-role
key, database password, JWT signing secret, or other privileged credential in
these variables.

## Validation behavior

`resolveSupabaseBrowserConfig`:
- reports missing URL/key as explicit non-secret states;
- accepts HTTPS URLs, plus HTTP only for localhost development;
- rejects URL user-info, query strings, and fragments;
- returns only normalized origin and the public anon key.

The caller must keep authentication disabled when configuration is incomplete.
Do not silently substitute demo credentials or fall back to unauthenticated
ledger access.

## Deliberate deferrals

- Installing `@supabase/supabase-js` and generating its lockfile through npm.
- Creating the singleton browser client and wiring `LedgerAuthController`.
- Sign-in/sign-out UI, auth route guards, entity picker, password recovery,
  invitations, MFA, and session-expiry UX.
- Any posting, source-event mapping, or POS data migration.

These require a reproducible package installation and a configured Supabase
project. The repository integration environment currently has no checked-in
project URL or key, and this phase does not invent either.

## Verification

Run the repository CI workflow on this branch. Expected tests cover missing
configuration, valid HTTPS/local development URLs, and rejected URL forms.
The helper is pure and does not make network requests.
