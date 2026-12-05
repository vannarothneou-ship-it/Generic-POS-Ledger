# Phase 5C — Retail domain foundation

## Scope

This phase introduces an isolated, framework-independent retail domain foundation. It does not replace the current application model or connect to checkout, local persistence, Supabase, inventory operations, or accounting posting.

## Added files

- `src/retail/types.ts`: product, inventory balance, stock movement, sale, sale line, payment, and register session types.
- `src/retail/validation.ts`: fail-closed validation and deterministic integer-minor-unit sale calculations.
- `tests/retailDomain.test.ts`: domain validation and arithmetic tests.

## Financial representation

- KHR values are whole riel.
- USD values are integer cents.
- Quantity is a whole-unit integer in this initial model.
- Multiplication and aggregate totals must remain safe integers.
- Tax is an explicit amount supplied by an approved caller. This module does not choose a VAT rate or tax treatment.

## Safety and migration boundaries

- Existing POS types, parser, records, repository, backup formats, Supabase integration, SQL migrations, and accounting journal behavior are unchanged.
- No legacy record is converted or deleted.
- The retail model is intentionally not wired into the current wagering-specific application.
- Tax/VAT treatment, inventory valuation, COGS recognition, refunds, and revenue-account mappings require accountant approval before operational integration.

## Verification

Run `npm ci && npm test && npm run lint && npm run build`.
