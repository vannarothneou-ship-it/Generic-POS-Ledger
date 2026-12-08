> **Superseded in part:** radii, surfaces, navigation and motion now follow [`docs/DESIGN.md`](./DESIGN.md). Status and accent color tables below remain valid.

# Generic POS & Ledger UI Tokens

A restrained, functional system for counter entry and financial review. The current product is a batch-order POS; these tokens preserve its existing information architecture.

## Surface ramp

| Token | Light | Dark | Use |
|---|---|---|---|
| `--bg-canvas` | `#f4f6f9` | `#0B0D10` | App canvas |
| `--bg-surface` | `#ffffff` | `#12151A` | Panels and tables |
| `--bg-subtle` | `#fafbfc` | `#171B22` | Recessed controls |
| `--surface-raised` | `#ffffff` | `#171B22` | Raised surface |
| `--surface-inset` | `#eef1f5` | `#0e1116` | Inset field surface |

## Borders and shape

- Hairline: `--border-hairline` (1px structural separators)
- Strong: `--border-strong` (emphasis and high-contrast mode)
- Control radius: `--radius-control` (5px)
- Panel radius: `--radius-panel` (6px)
- Avoid decorative shadows and oversized radii; elevation is communicated by surface and border.

## Typography

| Token | Size | Intended use |
|---|---:|---|
| `--type-xs` | 11px | Metadata, helper labels |
| `--type-sm` | 12px | Compact labels, table metadata |
| `--type-body` | 13px | Dense operational body text |
| `--type-section` | 15px | Panel and section headings |
| `--type-display` | 24px | Primary totals and KPI figures |

- UI: Inter with Noto Sans Khmer fallback.
- Identifiers and figures: IBM Plex Mono with Noto Sans Khmer fallback.
- Currency, quantities, timestamps, SKUs and balances use tabular lining figures.
- Right-aligned table cells automatically receive tabular numerals.

## Accent and focus

- Light accent: `#0066cc`
- Dark accent: `#C9A86A`
- Focus: 2px visible outline using `--focus-ring`; never communicate focus by color change alone.

## Semantic status

| State | Token family | Meaning |
|---|---|---|
| Balanced / surplus | `--status-success-*` | Confirmed or positive |
| Attention / pending | `--status-warning-*` | Needs operator attention |
| Unbalanced / void / reversal | `--status-danger-*` | Exception or historical correction |
| Neutral / informational | `--status-neutral-*` | Context without implied outcome |

Status badges use a readable label, restrained fill, and 1px border. Color is supplementary, not the only signal.

## POS interaction rules

- POS buttons, text inputs and selects have a 44px minimum height.
- `F2` focuses the batch shorthand editor from other workspace controls; `Esc` blurs it without clearing the draft; `Ctrl/⌘ + Enter` submits when the editor is focused.
- Keyboard shortcut labels remain visible; shortcut metadata is exposed to assistive technology.
- Invalid shorthand lines use an assertive live region so parser feedback is announced without requiring visual re-scanning.
- Keep the active order total and primary save/issue action in the visible sticky breakdown footer.
- Do not introduce catalog, barcode or stock interactions until those workflows exist in the product model.
