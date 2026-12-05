# Documentation index

This folder contains the product's architecture decisions and engineering notes.

## Architecture decisions

- [KHR functional-currency ledger](./LEDGER_ARCHITECTURE_KHR.md) — the current accounting design decision: KHR functional currency, USD source-currency evidence, immutable journals, posting controls, and rollout gates.
- [Phase 12 double-entry ledger architecture](./phase-12-double-entry-ledger-architecture.md) — the earlier general-ledger model, candidate account/event mappings, reconciliation invariants, and staged implementation plan.

The KHR-specific decision is the more current reference for functional currency and monetary representation. Where the documents overlap, use the KHR-specific decision and treat all proposed account mappings and recognition rules as subject to owner/accountant approval.

## Repository and operations

See the [project README](../README.md) for application setup, workflow, and operational context. See [the Supabase ledger guide](../supabase/README.md) for the isolated database foundation, migration boundary, test commands, and production-readiness caveats.

- [Phase 2 persistence decision](./PHASE_02_PERSISTENCE_DECISION.md) — IndexedDB evaluation and storage migration criteria.
- [Phase 4A ledger gateway foundation](./PHASE_04A_LEDGER_GATEWAYS.md)
- [Phase 4B KHR/FX journal model](./PHASE_04B_KHR_FX_JOURNAL_MODEL.md)
- [Phase 4C — authenticated ledger entity access](./PHASE_04C_ENTITY_ACCESS.md)
- [Phase 4D — Supabase authentication session lifecycle](./PHASE_04D_AUTH_SESSION_LIFECYCLE.md)
- [Phase 4E — Supabase browser configuration boundary](./PHASE_04E_SUPABASE_CONFIGURATION.md)
- [Phase 4F — Supabase browser client integration](./PHASE_04F_SUPABASE_BROWSER_CLIENT.md)
- [Phase 4G — optional authentication and entity-selection UI](./PHASE_04G_AUTH_ENTITY_UI.md)
- [Phase 4H — read-only POS source inventory and coverage preflight](./PHASE_04H_POS_SOURCE_INVENTORY.md)
- [Phase 4I — read-only POS ↔ cloud ledger source coverage](./PHASE_04I_READONLY_LEDGER_COVERAGE.md)
- [Phase 4J — journal source identity RLS tests](./PHASE_04J_JOURNAL_RLS_TESTS.md)
- [Phase 5C — retail domain foundation](./PHASE_05C_RETAIL_DOMAIN_FOUNDATION.md)
- [Phase 5D — isolated retail persistence](./PHASE_05D_RETAIL_PERSISTENCE.md)
- [Phase 5E — product catalogue and inventory](./PHASE_05E_PRODUCT_CATALOGUE_INVENTORY.md)
- [Restore original application shell](./RESTORE_ORIGINAL_SHELL.md) — original compact navigation and visual system restored while operational modules remain paused.

## Rollback notes

- [Safe rollback to Phase 5A](./SAFE_ROLLBACK_PHASE_05A.md) — paused active workspace, preserved data, and disabled wagering-specific operations.
