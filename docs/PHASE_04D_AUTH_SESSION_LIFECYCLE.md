# Phase 4D — Supabase authentication session lifecycle

## Scope

Adds a UI-facing controller around an already configured Supabase Auth client:
- Restore the existing SDK session.
- Sign in with email/password after basic input validation.
- Sign out through the SDK.
- Track sign-in/sign-out/refresh events through the SDK subscription.
- Publish a small state snapshot containing user ID, optional email, and expiry.
- Unsubscribe and stop publishing after disposal.

## Security boundary

The controller never reads, stores, logs, or exposes access/refresh tokens. The
Supabase SDK remains responsible for session persistence, refresh, and secure
auth lifecycle. Passwords are passed directly to the SDK and are not retained
by the controller. RLS remains the authority for entity access.

This is an integration contract, not a complete sign-in screen. The repository
still has no installed Supabase SDK, configured project URL/public anon key, or
app-level auth provider. No fake environment defaults or service-role keys are
introduced. The application remains on its existing local POS session.

## Deliberate deferrals

- Supabase SDK dependency and lockfile update, pending dependency installation
  and lockfile generation in a proper Node environment.
- App sign-in UI, redirect/deep-link handling, password recovery, MFA, and
  account invitation UX.
- Entity selection UI and mapping of POS data to a ledger entity.
- Role-based posting permissions and any live journal posting.
- Accountant approval for account mapping, recognition events, and FX policy.

## Verification

Unit tests cover session restoration, signed-out and error states, credential
validation, sign-in failure, auth event subscriptions, sign-out, and disposal.
CI must pass tests, typecheck, production build, and browser smoke tests.
