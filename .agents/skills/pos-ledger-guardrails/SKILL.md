---
name: pos-ledger-guardrails
description: Core financial, parsing, and session invariants for Generic-POS-Ledger that must never be broken.
---

# POS Ledger Guardrails

## Goal
Protect financial accuracy, zero-padded lottery numbers, session/post rules, and database integrity during any edit to `Generic-POS-Ledger`.

## Non-Negotiable Invariants
1. **Integer KHR Arithmetic:** Store and compute all KHR monetary totals (`unitRateKHR`, `lineGrossKHR`, `grossTotalKHR`, `netTotalKHR`, `paidAmountKHR`) as safe integers. Never use floating-point KHR values.
2. **FX Rate Snapshots:** Every USD order line must snapshot `exchangeRateKHRPerUSD` at issue time so historical totals never drift when the live rate changes.
3. **Preserve Leading Zeros:** Always store and render lottery numbers (e.g. `"0536"`, `"07"`) as strings — never coerce to `Number`.
4. **Session & Post Rules:**
   - VN Daytime (`VN_0930`–`VN_1730`, `PM_1630`): posts vary by session config (`SESSION_CONFIGS`).
   - VN Evening (`EV_1830`, `VN_1915`, `VN_2030`): Post A has 4× 2D & 3× 3D; no F/I/N/K/P/O/Z.
   - Khmer (`KH_NEW_*`): Posts A–D only; Lo disabled.
5. **RPC-Only Cloud Writes:** Never issue direct `.insert()`, `.update()`, or `.delete()` calls against `batch_orders`, `batch_order_lines`, or `order_revisions` from the browser; always use `pos_*` RPCs.
6. **Zero-Regression Test Gate:** Run `npm run build:api`, `npm run typecheck`, `npm test`, and `npm run build` before finishing any change.
