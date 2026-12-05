# Phase 5E — product catalogue and inventory

## Delivered scope

- Adds a retail-first application entry point for product catalogue and inventory, replacing the legacy wagering workspace in the rendered app.
- Supports product create, edit, archive/restore, SKU and barcode uniqueness, categories, units, KHR whole-riel and USD-cent unit prices.
- Supports location-scoped integer stock adjustments, movement history, and non-negative on-hand validation.
- Uses the isolated `generic_pos_retail_v1` persistence repository introduced in Phase 5D.

## Data safety

- The legacy `generic_pos_pro_v2` data and legacy backup implementation are not read, converted, overwritten, or deleted.
- No legacy wagering modules are mounted by the retail entry point.
- No retail sale, payment, tax, accounting posting, or Supabase schema behavior is added in this phase.
- Inventory adjustments are explicit manual adjustments; receiving, sales deduction, returns, and valuation remain later work.

## Operational limitations

- The initial stock location is a single local location identifier (`main`).
- Quantities are whole units; fractional units and batch/serial/expiry tracking are not supported.
- Reorder level defaults to zero and is not yet editable in the UI.
- Retail persistence remains browser-local and is not shared between devices.
- Tax/VAT and accounting treatment remain blocked pending owner/accountant approval.

## Verification

See the Phase 5E pull request CI for the exact test, typecheck, production build, and browser smoke results.
