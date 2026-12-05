# Generic-POS-Pro

**Generic-POS-Pro** is a dual-session POS, simplified invoicing, code exposure monitor, pre-settlement risk & profit simulator, and cashflow ledger web application for managing daily 2-digit and 3-digit code entries across channels/posts (**ហូ (Ho), A, B, C, D, F, Lo**) in **KHR** and **USD** (default `1 USD = 4,000 KHR`). Built with bilingual English/Khmer labels and a TypeScript + Supabase-ready data architecture.

---

## Key Features

### 1. Visual Direction, Typography & Accessibility
- **Structured Financial Ledger UI:** Clean, high-clarity interface with crisp borders, generous spacing, and zero cluttered widgets or heavy effects.
- **Readable Numeric Typography:** Uses `Barlow Semi Condensed` (`500–600`) for bold, high-contrast 2D/3D code cells, result figures, and badge digits, paired with `Inter` / `Poppins` (`tabular-nums lining-nums`) for currency amounts and `Noto Sans Khmer` for Khmer text.
- **Display Scale & Contrast Controls:** Top-header and settings switcher (`Standard 100%`, `Large 125%`, `Extra Large 150%`, `Senior 175%`) plus a **High-Contrast Mode** toggle persisted in `localStorage` via root `rem` / CSS custom properties and `>= 44px–48px` touch/click targets.

### 2. Dual-Session Architecture (4:30 PM & 6:30 PM)
- **Afternoon Session (`ពេលរសៀល`):** Cutoff at `4:15 PM`, settlement at `4:30 PM`.
- **Evening Session (`ពេលយប់`):** Cutoff at `6:15 PM`, settlement at `6:30 PM`.
- **Strict Session Isolation:** Switching sessions isolates active orders, cutoff locks (`OPEN` / `LOCKED` + Operator Override), exposure boards, Monte Carlo simulations, reference result codes, and session P&L.
- **Combined Daily Roll-Up & Balance Carry-Over:** Toggle between individual sessions or **Full Day Combined**, and roll over eligible afternoon balances/credit into the `6:30 PM` session.

### 3. Numpad + iPad Fast Batch POS & Revisions
- **Numpad-First Workflow:** Designed for an iPad paired with a physical numeric keypad—featuring sticky active channel selection, sticky last amount inheritance, numpad shortcuts (`*` / `/` for permutation `x`, `-` as separator, `000` for triple zeros, `Enter` to commit), disabled iOS auto-correction/capitalization (`autoCapitalize="off"`, `autoCorrect="off"`, `spellCheck={false}`), and large one-tap channel chips (`ហូ, A, B, C, D, F, Lo`, `ABCD`, `All`).
- **Compact & Spaced Shorthand Parser:** Supports lines such as:
  ```text
  213x100B
  11-500A
  888-500BCD
  988x200CD
  542
