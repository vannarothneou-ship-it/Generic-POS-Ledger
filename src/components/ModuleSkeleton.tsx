import React from 'react';

/**
 * Layout-preserving skeleton loader for lazy-loaded workspace modules.
 * Prevents Cumulative Layout Shift (CLS) while switching tabs.
 */
export const ModuleSkeleton: React.FC = () => (
  <div
    role="status"
    aria-live="polite"
    aria-label="Loading module"
    className="space-y-4 motion-view-enter"
  >
    <div className="ledger-card rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-3">
      <div className="h-5 w-48 rounded-lg bg-slate-200/75 dark:bg-slate-800 motion-sync-pulse" />
      <div className="h-3.5 w-72 max-w-full rounded-md bg-slate-100 dark:bg-slate-800/70 motion-sync-pulse" />
    </div>
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <div className="ledger-card h-56 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-3">
        <div className="h-4 w-36 rounded-md bg-slate-200/75 dark:bg-slate-800 motion-sync-pulse" />
        <div className="grid grid-cols-2 gap-3 pt-2">
          <div className="h-24 rounded-xl bg-slate-100 dark:bg-slate-800/70 motion-sync-pulse" />
          <div className="h-24 rounded-xl bg-slate-100 dark:bg-slate-800/70 motion-sync-pulse" />
        </div>
      </div>
      <div className="ledger-card h-56 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 space-y-3">
        <div className="h-4 w-44 rounded-md bg-slate-200/75 dark:bg-slate-800 motion-sync-pulse" />
        <div className="h-32 rounded-xl bg-slate-100 dark:bg-slate-800/70 motion-sync-pulse" />
      </div>
    </div>
  </div>
);
