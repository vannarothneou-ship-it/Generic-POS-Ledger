# Documentation Index

This folder contains architecture decisions, design tokens, accessibility guidelines, and verification screenshots for **POS & Lottery Ledger**.

## Active Specifications

- [Design System & Typography](./DESIGN.md) — adaptive light/dark ledger surface hierarchy, typography scale, and responsive layout patterns.
- [UI Design Tokens](./UI_DESIGN_TOKENS.md) — CSS variable tokens for light, dark, and high-contrast themes.
- [Accessibility Guide](./ACCESSIBILITY.md) — keyboard navigation, WCAG AA contrast, focus restoration, and `>= 44px` touch target rules.
- [KHR Functional-Currency Ledger](./LEDGER_ARCHITECTURE_KHR.md) — KHR functional currency, USD source-currency evidence, immutable journals, and posting controls.
- [Double-Entry Ledger Architecture](./phase-12-double-entry-ledger-architecture.md) — general-ledger model, account/event mappings, and reconciliation invariants.
- [Browser Reliability](./phase-13-browser-reliability.md) — offline persistence, atomic local storage saves, and error recovery gates.
- [Canonical Database Testing](./PHASE_14_CANONICAL_DATABASE_TESTING.md) — canonical schema & ledger reconciliation verification notes.

## Repository & Operations

See the [project README](../README.md) for application setup, workflow, and verification scripts, and [the Supabase ledger guide](../supabase/README.md) for optional cloud database migrations and RLS tests.
