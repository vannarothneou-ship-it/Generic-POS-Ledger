# Generic-POS-Ledger

**Generic-POS-Ledger** is a dual-session numpad-first wholesale batch-order POS, invoicing, XSMN/XSMB draw settlement, allocation & exposure monitor, Monte Carlo scenario simulator, and cashflow ledger web application for managing daily 2-digit and 3-digit tickets across posts (**A, B, C, D, F, I, N** on `4:30 PM`; **A, B, C, D** on `6:30 PM`) and **Lo (`ឡូ`)** in **KHR** and **USD** (default `1 USD = 4,000 KHR`). Built with React 19, Vite, TypeScript, Tailwind CSS, bilingual English/Khmer UI (`ខ្មែរ` / `EN` / `BOTH`), and Express + Vercel serverless endpoints for live official draw feeds.

---

## Key Features

### 1. Adaptive Ledger UI & Accessibility
- **Light, Dark & High-Contrast Themes:** Clean light ledger default paired with dark financial-terminal mode and an accessible High-Contrast mode persisted in `localStorage`.
- **Typography & Display Scale:** Uses `Inter` UI typography, `JetBrains Mono` (`tabular-nums lining-nums`) for shorthand input and financial figures, and `Noto Sans Khmer` with generous line-height (`1.55`) across `75%`, `100%`, `125%`, `150%`, and `175%` scales.
- **Bilingual Support:** Instant header switcher for `ខ្មែរ` (default), `EN`, and `BOTH` across navigation, entry controls, invoices, settlement boards, and daily closing reports.

### 2. Dual-Session Architecture (4:30 PM & 6:30 PM)
- **Afternoon Session (`4:30 PM` / XSMN Southern Draw):** Supports posts **A, B, C, D, F, I, N** + **Lo** (`18× 2D / 17× 3D` per province), cutoff at `4:15 PM`, settlement at `4:30 PM`.
- **Evening Session (`6:30 PM` / XSMB Northern Draw):** Supports posts **A, B, C, D** + **Lo** (`27× 2D / 23× 3D` S1 pool), cutoff at `6:15 PM`, settlement at `6:30 PM`.
- **Strict Session Isolation & Balance Carry-Over:** Cutoff lock (`OPEN` / `OVERRIDE` / `LOCKED`), isolated exposure caps, separate result feeds, and one-click `4:30 PM → 6:30 PM` rollover.

### 3. Numpad + iPad Fast Batch POS & Revisions
- **Fast Shorthand Workflow:** Pinned posts, inherited unit bets, `*` / `/` auto-expanding permutations (`x`), `000` / `~` / `-` / `$` quick tokens, inline per-line parse preview, per-line error alerts, 30-step undo (`Ctrl/⌘ + Z`), and double-submit guard.
- **Direct Table Adjustments:** Drag across row post chips (`A–N`) to sweep-toggle posts, drag left/right on the unit bet field to step amounts, or swipe/tap rows to edit shorthand inline.
- **Revisions & Void Audit Trail:** Edit or void active tickets before cutoff with immutable revision versions (`v2`, `v3`) and required audit notes.

### 4. Live Official Results (`/api/results`), Reconciliation & Print PDF
- **Official Draw Boards & 3-Up Slips:** Live/cached fetching of official XSMN & XSMB results via `/api/results` (auto-polling during live draw windows), interactive post highlighting, and 3-up A4 slip printing.
- **Shared Selector Totals & Daily Closing Report:** Dashboard summary KPIs, Cashflow ledger, and Daily Closing & Session P&L print/PDF modal all compute from the same shared selector (`src/utils/ledgerSelectors.ts`).
- **Offline Queue & Sync Status:** Header badge (`Synced` / `Pending` / `Failed`) tracks local persistence and remote sync retries cleanly, paired with versioned JSON backup export/restore.

---

## Screenshots

| POS Batch Workspace | Results & Settlement | Cashflow & Daily Closing |
| --- | --- | --- |
| ![POS Workspace](docs/screenshots/pos-workspace.png) | ![Results & Settle](docs/screenshots/results-settle.png) | ![Cashflow & Daily Closing](docs/screenshots/cashflow-closing.png) |

---

## Development & Verification

```bash
# Install dependencies
npm install

# Run Express dev server with Vite middleware & /api/results + /api/health
npm run dev

# Type-check & lint
npm run typecheck
npm run lint

# Build client & Vercel API bundle
npm run build
npm run build:api

# Run unit & component accessibility suite (Node test runner + jsdom + axe-core)
npm test

# Run full Playwright E2E + axe-core audit + screenshot refresh
npm run test:e2e
```

---

## Production Deployment (GitHub → Vercel)

1. Push your latest commit (including the freshly built `api/results.js`) to the `main` branch of your GitHub repository.
2. Vercel reads `vercel.json` and runs `npm run build:api && npm run build`, serving the static SPA from `dist/` and serverless functions from `api/`.
3. After deployment completes, verify live endpoints:
   - `GET /api/health` → returns `{ "ok": true, "service": "generic-pos-ledger" }`
   - `GET /api/results?date=YYYY-MM-DD&session=PM_1630` (or `EV_1830`) → returns parsed official draw results with `Cache-Control: no-store`.
4. Daily records persist locally in browser storage (`localStorage`) with versioned JSON export/restore under **Customers & Settings**.

