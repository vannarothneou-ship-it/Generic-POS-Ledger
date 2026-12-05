# Phase 4F — Supabase browser client integration

## Scope

- Add the official `@supabase/supabase-js` browser SDK and its generated npm lockfile changes.
- Build an opt-in singleton from the validated public `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` configuration introduced in Phase 4E.
- Adapt the SDK auth methods and auth-state subscription to the existing `LedgerAuthController` contract. Application state receives user identity and expiry only; access and refresh tokens remain inside the SDK.
- Expose a narrow entity-access client to the existing RLS-backed `ledgerEntityAccess` service.
- Fail closed when configuration is missing/invalid or client construction fails.

## Safety boundaries

- Only the public anon/publishable key is accepted in browser configuration. Never put service-role keys, database passwords, or signing secrets in `VITE_` variables.
- This runtime is a foundation, not an enforced sign-in rollout. The existing POS remains usable with its current local repository; no auth route guard, login UI, local-record migration, ledger posting, checkout, settlement, or financial behavior is switched on.
- Entity authorization remains enforced by Supabase RLS and the existing entity-access service. Do not treat the browser adapter or a selected entity ID as authorization.
- No real project URL or key is committed. Configure local `.env.local` and Vercel environment values separately.

## Verification

Run `npm ci`, `npm test`, `npm run typecheck`, `npm run build`, and the production-preview Chromium smoke test. A configured live Supabase project is not required for unit/build verification; live auth and RLS verification remain a separate deployment gate.

## Follow-up gate

Before enabling authentication in the POS, configure the public project URL/key in each environment, confirm Supabase Auth settings and redirect URLs, run a controlled sign-in/sign-out test, verify membership and RLS behavior with non-owner roles, and define recovery/invitation/MFA policy. No accounting recognition or account mapping policy is selected here; those remain **NEEDS ACCOUNTANT APPROVAL**.
