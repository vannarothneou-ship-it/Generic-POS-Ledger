# Safe rollback to the Phase 5A checkpoint

## Active application

The rendered entry point is a neutral paused-workspace screen. The retail catalogue UI is no longer mounted, and the previous wagering-oriented application is not mounted.

## Preserved code and data

- The existing application source remains in Git history and is not deleted.
- Phase 5C domain types and validation, Phase 5D isolated persistence, and Phase 5E catalogue code remain in the repository but are not active.
- This rollback does not read, migrate, overwrite, or delete browser storage keys, legacy records, retail snapshots, backups, or ledger data.
- Existing authentication, backup, accounting, and ledger foundations remain in the codebase; they are not exposed through the paused screen.

## Safety boundary

Wagering-specific operational workflows remain disabled and are not restored. This rollback is therefore a safe pause at the Phase 5A product checkpoint, not a reactivation of the former wagering workspace.

## Verification

The browser smoke test checks the paused screen, absence of operational controls, absence of the retail catalogue UI, and unchanged localStorage across a reload. CI must pass unit tests, typecheck, production build, and browser smoke before merge.
