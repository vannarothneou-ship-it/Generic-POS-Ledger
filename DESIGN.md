# Generic-POS-Ledger — Editorial Design System (`DESIGN.md`)

## 1. Visual Identity & Surface Hierarchy
- **Aesthetic Direction:** Warm, tactile editorial finance — alabaster & stone paper canvases framing pure-white Bento cards with generous `20px–24px` corners, subtle `1px` hairlines, and soft diffuse elevation.
- **Light Editorial Tokens (`:root`):**
  - `--bg-canvas`: `#ECEEE9` (warm secondary `#F3F2EE`)
  - `--bg-surface`: `#FFFFFF` (Bento cards, radius `20px–24px`)
  - `--bg-subtle`: `#F6F7F4` (inset wells, inputs, summary tiles)
  - `--border-hairline`: `rgba(17, 18, 20, 0.08)`
  - `--border-strong`: `rgba(17, 18, 20, 0.16)`
  - `--text-primary`: `#111214` (Obsidian ink)
  - `--text-secondary`: `#4B5563`
  - `--text-muted`: `#6B7280`
  - `--accent-primary`: `#111214` (Obsidian focus, active indicators, primary CTAs)
  - `--editorial-gradient`: `linear-gradient(135deg, #F4A58A 0%, #F7D6D0 52%, #DCE3F5 100%)` *(reserved strictly for top insight banners, exposure spotlight headers, and hero chart arcs)*
- **Obsidian Dark Tokens (`html.dark`):**
  - `--bg-canvas`: `#0C0D0F`
  - `--bg-surface`: `#15171B`
  - `--bg-subtle`: `#1D2026`
  - `--border-hairline`: `rgba(255, 255, 255, 0.08)`
  - `--text-primary`: `#F5F4F0` (Warm alabaster bone)
  - `--accent-primary`: `#F5F4F0` (with `#111214` ink on active buttons)

## 2. Semantic Status Palette (Always Paired with Icons/Text)
- **Safe / Inflow / Settled:** `#10B981` (tint `#ECFDF5`)
- **Warning / Approaching Limit / Partial:** `#F59E0B` (tint `#FFFBEB`)
- **Critical / Over-Limit / Outflow / Voided:** `#EF4444` (tint `#FEF2F2`)
- **Allocation / Commission Split:** `#7C3AED` (tint `#F5F3FF`)
- **Alert Callout Accent:** `#A31C18`

## 3. Typography & Bilingual Khmer Rules
- **Numeric System (`Arial` at Weight 500 — `.lottery-digits`, `.font-mono-digits`):**
  - `font-family: 'Arial', 'Helvetica Neue', Arial, sans-serif`
  - `font-weight: 500` (headings/totals may step up to `600–700`)
  - `font-variant-numeric: tabular-nums lining-nums`
  - `letter-spacing: 0.01em`, `line-height: 1.35`
  - Zero-padded strings (e.g. `"0536"`) are preserved end-to-end as strings.
- **Bilingual UI & Khmer Legibility (`.km-label`, `:lang(km)`):**
  - `Inter`, `Kantumruy Pro`, `Noto Sans Khmer`
  - Minimum `line-height: 1.55` and `letter-spacing: 0` so Khmer diacritics and subscripts never clip.

## 4. Navigation Chrome & Ergonomics
- **Default Landing Screen:** POS Entry (`pos`), default FX **`1 USD = 4,050 KHR`** (editable in Settings; existing custom rates preserved).
- **Desktop / iPad Left Icon Rail:** Fixed `64px` floating pure-white pill rail with `44px × 44px` obsidian (`#111214`) active indicator and hover/focus tooltips.
- **Top Floating Pill Bar:** Elevated pill bar with live `1 USD = 4,050 KHR` status badge, date/session switcher, `Cmd+K` jump, QR verify, and display/theme controls.
- **Mobile (`< 768px`):** Compact floating bottom pill dock (`≤ 15%` viewport height) with centered `+` quick-entry CTA and `≥ 44px` touch targets.

## 5. Compositor-Only Motion Rules
- Strictly animate GPU-composited properties (`transform`, `opacity`).
- Progress bars and utilization meters use `transform: scaleX(ratio)` with `transform-origin: left` (never `width` transitions).
- Timing: `150ms–240ms cubic-bezier(0.22, 1, 0.36, 1)`.
- Strict `@media (prefers-reduced-motion: reduce)` compliance.
