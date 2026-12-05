# Phase 2 persistence decision

## Current decision

Keep the existing single-key localStorage repository for this phase. Do not migrate live application records to IndexedDB yet.

## Evidence and trade-offs

- The repository currently commits one complete application snapshot with a single setItem operation. This gives a simple, atomic replacement boundary for the current data model.
- Revision checks and Web Locks already protect against common stale-tab writes where supported.
- The repository has explicit backup/restore validation and regression tests around failed writes.
- IndexedDB would require a separate transactional schema, versioned object stores, migration/recovery behavior, and a dual-read/rollback strategy. Switching storage engines in the same phase as backup-format and financial-data changes would increase recovery risk.
- localStorage has a relatively small browser-managed quota and synchronous serialization cost. This phase now distinguishes quota exhaustion from generic write failures and keeps the prior value intact on failed writes.

## Revisit IndexedDB when

1. Measured snapshot size or write latency becomes material on supported operator devices.
2. The application needs larger attachments, offline queues, or independently indexed records.
3. A migration can be introduced with export-before-migrate, read-back verification, rollback, and cross-tab coordination.
4. Browser coverage can exercise interrupted upgrades and quota/transaction failures.

## Operational guidance

When quota exhaustion is reported, stop writes, export a backup if the existing snapshot remains readable, and free browser storage before retrying. Do not automatically clear data or silently fall back to a different store.
