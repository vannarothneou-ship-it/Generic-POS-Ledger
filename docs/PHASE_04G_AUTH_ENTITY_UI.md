# Phase 4G — optional authentication and entity-selection UI

## Scope

- Add an optional Ledger Account panel inside Settings.
- Provide email/password sign-in and sign-out through the Phase 4F auth controller.
- List the current user's RLS-visible ledger memberships and show each entity's member role.
- Allow an authenticated user to create a ledger entity through the existing `ledger_create_entity` RPC; creation is accepted only after the service verifies OWNER membership by reading the entity back through RLS.
- Allow selecting an entity from the currently verified membership list. The selection is in-memory UI state only and is not used to authorize any database operation.

## Enablement

The panel is disabled by default. To expose it, set:

```env
VITE_LEDGER_ACCESS_ENABLED=true
VITE_SUPABASE_URL=https://<your-project>.supabase.co
VITE_SUPABASE_ANON_KEY=<public-anon-or-publishable-key>
```

Configure these values in local `.env.local` or the intended Vercel environment. Do not commit real values and never use a service-role key in browser configuration. Before enabling the panel in a deployed environment, configure Supabase Auth's allowed redirect URLs and test sign-in/sign-out with a non-production account.

## Compatibility and security boundaries

- The default remains `VITE_LEDGER_ACCESS_ENABLED=false`; the existing local POS remains unchanged.
- Missing or invalid Supabase configuration displays a safe configuration message when the panel is explicitly enabled. No demo credentials or fallback account are used.
- Password input is cleared after each sign-in attempt. The UI does not store passwords or read/write access or refresh tokens; Supabase SDK owns its session lifecycle.
- Entity lists are fetched from the authenticated user's RLS-filtered membership rows. The UI never accepts a user ID to broaden access.
- Entity creation uses the existing RPC and is not treated as successful until OWNER membership is verified through read-back.
- Entity selection is not persisted, is not attached to POS orders, and does not route any POS data into the cloud ledger.
- No login route guard, invitation flow, password recovery, MFA, role-based POS permissions, local-data migration, checkout integration, financial posting, or settlement changes are included.

## Verification and rollout gate

Run `npm ci`, `npm test`, `npm run lint`, `npm run build`, and the production-preview Chromium smoke test. A live Supabase test must separately confirm allowed redirect URLs, session restoration, sign-out, membership filtering, entity creation/read-back, and non-member denial under RLS.

Do not enable ledger posting or map POS event types to accounts in this phase. Recognition timing and account mappings remain **NEEDS ACCOUNTANT APPROVAL**.
