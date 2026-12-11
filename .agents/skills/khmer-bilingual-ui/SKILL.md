---
name: khmer-bilingual-ui
description: Bilingual Khmer/English typography, Arial numeric rules, and responsive touch-target guidelines for Generic-POS-Ledger.
---

# Khmer Bilingual UI Guidelines

## Goal
Ensure every UI change renders Khmer diacritics cleanly, keeps numeric columns strictly aligned, and works smoothly across Desktop, iPad + external numpad, and iPhone.

## Rules
1. **Use Shared `bi(en, km, lang)`:** Always import `bi` from `src/utils/formatters.ts` rather than duplicating bilingual helpers.
2. **Khmer Line Height:** Apply `km-label` or `line-height >= 1.5` on Khmer labels, pills, tabs, and buttons so subscripts and vowel marks never clip.
3. **Numeric Typography:** Use `.lottery-digits` / `.font-mono-digits` with `font-variant-numeric: tabular-nums` and configurable `--lottery-digit-weight` (default `500`, Arial on result tables, invoices, and entry panels).
4. **Theme Tokens Only:** Use CSS variables (`--bg-canvas`, `--bg-surface`, `--bg-subtle`, `--text-primary`, `--text-muted`, `--border-hairline`, `--border-strong`, `--accent-primary`) so Light, Dark, and High-Contrast modes stay WCAG-compliant.
5. **Touch & iOS Ergonomics:** Maintain `>= 44px` touch targets on tablet/mobile, `100dvh` for full-height rails, and `>= 16px` input font size on iOS to prevent auto-zoom.
6. **GPU-Only Motion:** Animate only `transform` and `opacity`, and respect `prefers-reduced-motion: reduce`.
