# Design System: iOS-inspired dashboard

How this app adapts Apple's Human Interface Guidelines (iOS 26 / Liquid Glass era) and
modern dashboard patterns to a dense, money-handling POS. Tokens live in `src/index.css`;
this file is the rulebook. `docs/UI_DESIGN_TOKENS.md` still lists the legacy accent and
status colors that remain valid.

## Principles adopted from the HIG

1. **Two layers.** Navigation and controls float above content. Only the navigation layer
   (top bar, phone tab bar) uses glass (`.glass-bar`: blur + translucency). Cards, tables,
   forms and receipts stay on opaque surfaces so numbers never sit on a blurred background.
2. **Grouped, inset content.** Light mode uses an off-white grouped canvas (`#f2f2f7`)
   with white cards; dark mode uses true black with elevated `#1c1c1e` / `#2c2c2e` surfaces.
3. **Tab bar rules.** Phones get a floating tab bar: at most 5 items, always labelled,
   never hidden on scroll. Destinations beyond four go under "More".
4. **Sheets, not pop-ups.** On phones modals are bottom sheets with a grabber; from 640px
   up they are centered dialogs. Escape, backdrop tap and focus trap all still work.
5. **Concentric, larger radii.** Controls 10px, small chips 8px, panels 16px, sheets 20px,
   tab bar 26px. Nested shapes always use a smaller radius than their parent.
6. **Tinted selection.** The selected sidebar/tab item is an accent-tinted pill with
   accent text, not a solid fill. Solid fill is reserved for the one primary action.
7. **Feedback.** Press scale 0.97 with an ease-out curve (`--ease-ios`). Sheet and tab
   animations are removed under `prefers-reduced-motion`.
8. **Safe areas.** `viewport-fit=cover`; top bar and tab bar add `env(safe-area-inset-*)`.

## Dashboard pattern

`DashboardSummary` sits under the session header on POS and Results. One hero figure
(net sales) and four quiet supporting figures (cash, credit, prize settlement, net margin).
Before results are confirmed, settlement and margin read **Pending / -** instead of a
misleading zero. It uses `selectCashflowSummary`, the same selector as the Cashflow tab,
so the numbers cannot drift apart. Phones scroll it as a snap rail; tablets and desktops
show a grid.

## Deliberate deviations from stock iOS

- **Accent blue is `#0066cc`, not system `#007AFF`.** `#007AFF` with white text is about
  4.0:1, below WCAG AA for small text. `#0066cc` is about 5.6:1.
- **Dark mode keeps the brand gold `#C9A86A`** as its accent instead of system blue.
- **Glass is suppressed** for `prefers-reduced-transparency`, high-contrast mode, and
  browsers without `backdrop-filter`; the bar falls back to the opaque surface.
- **Density stays high.** This is an operator tool used all day; row heights and number
  sizes are not inflated to iOS list defaults.
- **The top bar scrolls away on phones** (only sticky from 768px) so the language, scale
  and theme controls do not take a fifth of the screen.

## Compatibility layer

Many components still hard-code `rounded-[6px]` / `rounded-[5px]`. A small unlayered block
at the end of `index.css` maps those onto `--radius-control` / `--radius-small`. New code
should use the tokens directly, and the layer can be deleted once no `rounded-[5px|6px]`
remains.

## Do / Don't

- Do put glass only on bars that float over scrolling content.
- Do keep monetary figures tabular (`.kpi-value`, `.font-mono-digits`).
- Don't stack glass on glass, or put text-heavy content on a translucent surface.
- Don't add a sixth tab; move it into "More".
- Don't rely on color alone for status: keep the icon or text label.
