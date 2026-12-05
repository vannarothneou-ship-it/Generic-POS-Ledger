# Generic-POS-Ledger

**Generic-POS-Ledger** is a dual-session commercial wholesale batch-order POS, invoicing, multi-channel allocation monitor, scenario & margin simulator, and double-entry cashflow ledger web application for managing daily 2-digit and 3-digit SKU codes across channels (**ហូ (HO), A, B, C, D, F, S**) in **KHR** and **USD** (default `1 USD = 4,000 KHR`). Built with bilingual English/Khmer labels and a TypeScript + Supabase-ready data architecture.

---

## Key Features

### 1. Institutional Financial Terminal UI & Accessibility
- **Structured Financial Ledger UI:** Flat dark-mode financial terminal (`#0B0D10` canvas, `#12151A` cards, `#171B22` recessed inputs, crisp `1px` borders, `#C9A86A` primary accent) paired with a high-clarity light mode.
- **Readable Numeric Typography:** Uses `Barlow Condensed` for code cells and reference figures, `IBM Plex Mono` for shorthand entry, and `Inter` (`tabular-nums lining-nums`) for currency amounts alongside `Noto Sans Khmer` for Khmer labels.
- **Display Scale, Language & Contrast Controls:** Top-header switcher for `EN | ខ្មែរ | BOTH`, Display Size (`Standard 100%`, `Large 125%`, `Extra Large 150%`, `Senior 175%`), Light/Dark theme, and **High-Contrast Mode** persisted in `localStorage`.

### 2. Dual-Session Architecture (4:30 PM & 6:30 PM)
- **Afternoon Session (`វគ្គរសៀល ៤:៣០`):** Cutoff at `4:15 PM`, settlement at `4:30 PM` (`Cycle-A Standard (Region 01-03)`).
- **Evening Session (`វគ្គល្ងាច ៦:៣០`):** Cutoff at `6:15 PM`, settlement at `6:30 PM` (`Cycle-B Standard (Zone 01)`).
- **Strict Session Isolation:** Switching sessions isolates active orders, cutoff locks (`OPEN` / `OVERRIDE` / `LOCKED`), allocation monitors, Monte Carlo simulations, reference code sheets, and session P&L.
- **Combined Daily Roll-Up & Balance Carry-Over:** Toggle across individual sessions or **Daily Combined**, and carry forward eligible afternoon balances into the `6:30 PM` session.

### 3. Numpad + iPad Fast Batch POS & Revisions
- **Numpad-First Workflow:** Designed for rapid entry with pinned channels, inherited unit rates, numpad shortcuts (`*` / `/` for variant expansion `x`, `-` exact separator, `000` helper, `Enter` to commit), disabled iOS auto-correction, and one-tap channel keycaps (`ហូ, A, B, C, D, F, S`, `ABCD`, `All`).
- **Compact & Spaced Shorthand Parser:** Supports lines such as:
  ```text
  213x100B
  11-500A
  888-500BCD
  988x200CD
  542
  68-500S
  ```
- **Revisions & Audit Trail:** Edit or void active orders before cutoff with immutable revision version badges (`v2`, `v3`) and audit notes.
