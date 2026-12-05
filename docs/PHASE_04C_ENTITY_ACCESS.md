# Phase 4C — authenticated ledger entity access boundary

## Scope

This phase adds a client-injected service for:
- Verifying the current Supabase Auth user with `auth.getUser()`.
- Listing only the user's entity memberships through the existing RLS-protected
  `ledger_entity_members` and `ledger_entities` tables.
- Creating an entity through the existing `ledger_create_entity` RPC, which
  atomically creates the creator's OWNER membership.
- Reading the created entity back through RLS before treating creation as
  verified.
- Resolving a selected entity only while it remains in the current membership
  list.

The caller cannot pass an arbitrary user ID to widen membership access. RLS is
the authorization boundary; client-side filtering is not treated as security.

## Integration boundary

The repository currently has no Supabase JavaScript client dependency,
configured Supabase URL/anon key, or application auth provider. This service
therefore accepts an already-authenticated client by interface injection. It
does not implement token storage/refresh, add credentials, or change the POS
application's local-storage session.

Do not place a service-role key in browser code. A later integration batch must
select and review the supported Supabase client package, environment-variable
handling, redirect/session lifecycle, logout behavior, and account recovery
before adding an app-level sign-in UI.

## Database contract

No migration is added. The implementation relies on existing schema:
- `ledger_entity_members(entity_id, user_id, member_role, created_at)`
- `ledger_entities(id, name, functional_currency, created_at)`
- `ledger_create_entity(p_name text)`

Existing RLS policies expose only the signed-in user's membership rows and
entities where that user is a member. The creation RPC assigns OWNER membership
atomically. Existing migrations remain immutable.

## Safety boundaries

- This does not connect the POS localStorage data to an entity.
- This does not create or post journals, configure accounts, or enable gateway
  feature flags.
- No user-supplied identity is used for authorization.
- Membership and entity payloads are validated and malformed responses fail
  closed.
- Entity creation is not considered verified until read-back confirms OWNER
  membership.
- No accounting recognition or FX policy is changed; those remain
  **NEEDS ACCOUNTANT APPROVAL**.

## Verification

Unit tests cover authentication requirements, membership roles, RLS-filtered
entity visibility, malformed responses, RPC errors, create-and-read-back, and
selected-entity invalidation. CI remains responsible for test, typecheck,
production build, and browser smoke verification.
