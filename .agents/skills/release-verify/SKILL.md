---
name: release-verify
description: Exact verification gate (API bundle parity, TypeScript, unit/a11y tests, and production build) before merging or deploying Generic-POS-Ledger.
---

# Release Verification Gate

## Goal
Verify that every commit is type-safe, tested, bundle-synced, and free of API drift before merging into `main`.

## Checklist
1. **Rebuild API Bundles:** Run `npm run build:api` whenever any file in `server/` or `scripts/build-api.mjs` changes, and confirm `api/*.js` matches source.
2. **Typecheck:** Run `npm run typecheck` (`tsc --noEmit`) — must exit with 0 errors.
3. **Test Suite:** Run `npm test` — all unit, parser, settlement, backup, security, and accessibility tests must pass.
4. **Production Build:** Run `npm run build` — verify clean Vite build with no warnings or missing assets.
5. **Security Sanity:** Never commit `.env*` secrets, raw API keys, or unreferenced assets in `public/assets/aistudio/`.
