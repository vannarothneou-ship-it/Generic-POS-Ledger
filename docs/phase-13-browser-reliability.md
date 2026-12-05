# Phase 13 — Browser reliability test plan

This checklist complements the automated Chromium smoke test. It covers operator-facing flows that cannot be safely certified by a headless smoke test alone.

## Test setup

- Use a non-production deployment or a dedicated test browser profile.
- Export a backup before testing destructive restore/reset behavior.
- Use two tabs in the same browser profile for multi-tab checks.
- Record browser/version, device, date, and the result of each scenario.
- Never use live customer or financial records for failure injection.

## Manual acceptance matrix

| Scenario | Procedure | Expected result |
| --- | --- | --- |
| Initial launch | Open the app in a clean test profile and wait for the dashboard. | App renders without a blank screen or uncaught error; first-run data initializes once. |
| Refresh during checkout | Start a draft order, enter multiple lines, refresh before committing, then reopen the checkout flow. | The supported draft recovery behavior is consistent; no duplicate committed order appears. |
| Successful backup restore | Export a backup, make a harmless test change, restore the exported file, and confirm the prompt. | Restored data appears; revision advances; the app returns to a coherent default date/session state. |
| Cancel restore | Select a valid backup and cancel the destructive confirmation. | Existing data remains unchanged. |
| Invalid backup | Attempt to restore malformed JSON and a structurally invalid backup. | Restore is rejected with visible feedback; existing data remains unchanged. |
| Oversized backup | Select a file larger than the UI's configured size limit. | Import is blocked before parsing; existing data remains unchanged. |
| Storage write failure | In a disposable profile, simulate a QuotaExceededError for the snapshot write. | A visible save/restore error is shown; the previous snapshot remains available. |
| Two-tab conflict | Open the same app in two tabs, make a save in tab A, then attempt a stale save in tab B. | Tab B receives a conflict/reload message and does not overwrite tab A's newer data. |
| Interrupted restore | Start a restore in a disposable profile and close/reload the tab during the operation. | On next launch, storage contains either the previous complete snapshot or the restored complete snapshot, never a partial JSON value. |
| Recovery after reload | Restore a known test backup, reload, and revisit the affected records. | Restored records remain consistent after reload. |
| Mobile/tablet layout | Repeat launch, checkout draft, and restore confirmation at phone and tablet widths. | Controls remain reachable; file selection and confirmation are usable; no clipped critical actions. |

## Evidence and release gate

- Attach screenshots or a short recording for UI scenarios.
- Record the browser and device used.
- Mark failures with reproduction steps and sanitized test data.
- Do not treat the automated smoke test as proof that checkout recovery, backup UI, or real quota exhaustion passed.
- Release gate: all data-preservation scenarios (restore rejection, failed write, stale-tab conflict, and interrupted restore) must pass in at least one supported desktop browser before production use. Complete a separate mobile/tablet pass for the operator devices in scope.

## Automated coverage boundary

The CI Chromium smoke test verifies production preview startup, visible React rendering, reload persistence, preservation of an existing localStorage value when a write throws a quota error, and actual same-origin Web Locks serialization across two pages. It does not submit a real POS order or click through the backup import UI; those remain in the manual matrix above.
