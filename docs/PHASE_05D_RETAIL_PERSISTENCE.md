# Phase 5D — isolated retail persistence

## Scope

This phase introduces a versioned local persistence boundary for the new retail domain. It does not convert the previous application data model.

## Storage separation

- Legacy application storage remains at `generic_pos_pro_v2` and is not read, rewritten, renamed, or deleted by the retail repository.
- Retail state uses the independent key `generic_pos_retail_v1`.
- A first retail load returns an empty retail state. It does not copy, infer, or reinterpret legacy orders, buyers, payments, windows, or settlements as retail records.
- Existing legacy backup import/export remains unchanged. Retail backups use the separate `generic-pos-retail-backup` envelope at version 1.

## Validation and concurrency

- Retail state is validated before save and after load/restore.
- Product SKUs and entity IDs are checked for uniqueness.
- Inventory, stock movements, sale lines, and payments must reference existing retail products/sales.
- Payment currency must match its sale; aggregate payments cannot exceed the sale total.
- Only one open register session per register is accepted.
- A revision counter rejects stale-tab writes instead of silently overwriting newer state.
- Backup restore validates the complete envelope before writing and advances the revision.

## Rollback and recovery

- This phase adds a new key and does not mutate legacy storage. Rolling back the code leaves the legacy key untouched.
- Before clearing browser storage or removing this feature, export a retail backup using the retail backup serializer.
- A malformed retail snapshot is preserved and reported; it is never auto-reset or overwritten during load.
- No automatic conversion from legacy data is provided. Any future import must be a separately reviewed, explicit mapping with source backup retention and reconciliation.

## Explicitly out of scope

No UI wiring, product catalogue screens, checkout, tax/VAT policy, inventory valuation, COGS, refunds, accounting postings, Supabase schema changes, or edits to applied migrations. Tax and accounting treatment require owner/accountant approval before operational use.
