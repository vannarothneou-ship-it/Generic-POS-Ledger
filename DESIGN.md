# Generic-POS-Ledger — Design System & Infographic Spec (`DESIGN.md`)

## 1. Visual Identity & Surface Hierarchy
- **Theme:** Clean Blue/Slate Institutional Light (`#F8FAFC` canvas, `#FFFFFF` 16–20px cards, `#F1F5F9` inset wells, `#0265DC` primary action blue) with paired Dark Mode (`#0B0E14` canvas, `#131822` cards, `#D4B170` warm gold accent) and High-Contrast accessibility mode.
- **Decoupled Semantic Status Palette (always paired with icons/labels):**
  - **Safe / Positive Inflow / Settled:** `#10B981` (tint `#ECFDF5`)
  - **Warning / Approaching Limit / Credit:** `#F59E0B` (tint `#FFFBEB`)
  - **Critical / Over-Limit / Loss / Voided:** `#EF4444` (tint `#FEF2F2`)
  - **Commission / Split Allocation:** `#7C3AED` (tint `#F5F3FF`)
  - **Cash Collected / Settlement:** `#0D9488` (tint `#F0FDFA`)
  - **Alert Callout Accent:** `#A31C18`

## 2. Scoped Typography & Bilingual Khmer Rules
- **Lottery & Counter Numerals (`.lottery-digits` — Arial, configurable `400 / 500 / 600` via Settings):**
  - Applied **exclusively** to:
    1. Official Draw Results Table (`OfficialDrawBoard`, `ExtractedResultSlip`)
    2. 4-Up A4 Landscape Print Slip
    3. Official Invoices & QR Security Verifier (`InvoiceModal`, `QrVerifyModal`)
    4. POS Batch Entry, Ticket Breakdown & Slip OCR Scanner (`PosEntryPanel`, `PosBreakdownPanel`, `SlipOcrModal`)
  - Zero-padded strings (e.g. `"0536"`) are preserved as strings end-to-end.
- **Analytics, Financial & Dashboard Numerals (`.font-mono-digits`, `.tabular-nums`):**
  - Uses the unified **App System Font** (`Inter`, `Kantumruy Pro`, `Noto Sans Khmer`) with `font-variant-numeric: tabular-nums lining-nums`.
- **Khmer Legibility (`.km-label`, `:lang(km)`):**
  - Strict `line-height: 1.55` minimum and `letter-spacing: 0` so Khmer diacritics and subscripts never clip.

## 3. Chart & Infographic System
- **Cashflow & Ledger (`CashflowModule`, `MoneyFlowSankey`):**
  - Balanced 3-stage Cash Flow Sankey (`Gross → Commission / Net Sales → Payouts / Net Profit`) + Settlement Split Mini-Bar.
  - Synchronized 2-Pane Financial Trend Chart (Stacked 4:30/6:30 Revenue vs. Payouts + Diverging Zero-Baseline Profit/Loss).
  - Compact 7-day SVG Mini Sparklines on top KPI cards, 100% Debt Aging stacked bar, and 8px Sales by Channel bars.
- **Risk & Allocation (`ExposureModule`):**
  - Circular SVG Capacity Ring (`%` peak cap utilization) + `Needs Attention` alert callout.
  - Inline SVG Allocation Sankey (`Gross → House Net Keep / Commission / Suggested Lay-off`).
  - GPU `scaleX` Post Risk Fill bars + 1-click Copy Layoff approval tray.
- **AI Central Intelligence (`AiIntelligenceModule`):**
  - Semi-circular SVG Risk Gauge (`0–100`), Payout vs. 100% Breakeven Meter, 100% Stacked Channel Share Bar, and unified tabbed 2D/3D Frequency Bars.

## 4. Compositor-Only Motion & Ergonomics
- Strictly animate GPU-composited properties (`transform`, `opacity`); progress bars use `.motion-bar-scale` (`transform: scaleX(...)`, `transform-origin: left`).
- Timing: `150ms–240ms cubic-bezier(0.22, 1, 0.36, 1)`; live draw rolling reels configurable (`Slow` / `Normal` / `Off`).
- Touch targets `≥ 44px` on tablet/mobile; Portrait Tablet (`768px–1023px`) stacks 2-column POS & Settlement grids cleanly (`lg:grid-cols-12`).
- Strict `@media (prefers-reduced-motion: reduce)` compliance.
