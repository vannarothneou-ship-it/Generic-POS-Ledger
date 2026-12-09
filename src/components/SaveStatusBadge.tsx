import React from 'react';
import { CheckCircle2, CloudOff, Loader2, TriangleAlert } from 'lucide-react';
import type { SyncQueueSnapshot } from '../services/syncQueue';
import type { LanguageMode } from '../types/pos';
import { bi } from '../utils/formatters';

interface SaveStatusBadgeProps {
  sync: SyncQueueSnapshot;
  languageMode: LanguageMode;
  onRetry: () => void;
}

export function SaveStatusBadge({ sync, languageMode, onRetry }: SaveStatusBadgeProps) {
  const lang = languageMode;
  const base =
    'km-label inline-flex min-h-[36px] items-center gap-1.5 rounded-[6px] border px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap';

  if (sync.status === 'failed') {
    return (
      <div className="inline-flex items-center gap-1.5">
        <span
          role="status"
          data-testid="save-status-badge"
          className={`${base} border-[var(--status-warning-border)] bg-[var(--bg-surface)] text-[var(--text-primary)]`}
          title={sync.lastError ?? undefined}
        >
          <TriangleAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          {bi('Save failed', 'រក្សាទុកមិនបាន', lang)}
        </span>
        {!sync.fatalBlockingError && (
          <button
            type="button"
            onClick={onRetry}
            className="apple-btn-press km-label min-h-[36px] rounded-[6px] border border-[var(--border-strong)] px-2.5 py-1 text-[11px] font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
          >
            {bi('Retry', 'ព្យាយាមម្តងទៀត', lang)}
          </button>
        )}
      </div>
    );
  }

  if (!sync.isOnline && sync.status === 'synced') {
    return (
      <span
        role="status"
        data-testid="save-status-badge"
        className={`${base} border-amber-200 bg-amber-50/90 text-amber-800 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200`}
      >
        <CloudOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        {bi('Offline · Saved', 'ក្រៅបណ្តាញ · រក្សាទុក', lang)}
      </span>
    );
  }

  if (sync.status === 'pending') {
    const offline = !sync.isOnline;
    const label = offline
      ? `${bi('Offline', 'ក្រៅបណ្តាញ', lang)} · ${sync.pendingCount} ${bi('queued', 'កំពុងរង់ចាំ', lang)}`
      : bi('Syncing…', 'កំពុងសមកាលកម្ម…', lang);
    return (
      <span
        role="status"
        data-testid="save-status-badge"
        className={`${base} ${
          offline
            ? 'border-amber-200 bg-amber-50/90 text-amber-800 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200'
            : 'border-blue-200 bg-blue-50/80 text-[#2563EB] dark:border-blue-800 dark:bg-blue-950/40 dark:text-blue-300 motion-sync-pulse'
        }`}
      >
        {offline ? (
          <CloudOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        ) : (
          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
        )}
        {label}
      </span>
    );
  }

  const syncedTitle = sync.lastSyncedAt
    ? `${bi('Last saved', 'រក្សាទុកចុងក្រោយ', lang)}: ${new Date(sync.lastSyncedAt).toLocaleTimeString()}`
    : undefined;

  return (
    <span
      role="status"
      data-testid="save-status-badge"
      title={syncedTitle}
      className={`${base} border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)]`}
    >
      <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#0F766E] dark:text-[#6ee7b7]" aria-hidden="true" />
      {bi('Synced', 'បានរក្សាទុក', lang)}
    </span>
  );
}
