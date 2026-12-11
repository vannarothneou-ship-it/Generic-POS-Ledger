import React from 'react';

interface AppErrorBoundaryState {
  hasError: boolean;
}

const CHUNK_ERROR_RE =
  /Failed to fetch dynamically imported module|Importing a module script failed|Loading chunk|dynamically imported module/i;

/**
 * Keeps a rendering failure inside the current application screen instead of
 * allowing it to unmount the shared application shell.
 *
 * Automatically reloads once when a stale deployment chunk fails to load.
 * Resetting this boundary retries the screen; it never clears or rewrites data.
 */
export class AppErrorBoundary extends React.Component<
  React.PropsWithChildren,
  AppErrorBoundaryState
> {
  state: AppErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(_error: unknown): AppErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: unknown): void {
    const msg = error instanceof Error ? error.message : String(error ?? '');
    if (CHUNK_ERROR_RE.test(msg) && typeof window !== 'undefined') {
      try {
        const key = 'pos_chunk_reload_once_v1';
        if (!window.sessionStorage.getItem(key)) {
          window.sessionStorage.setItem(key, String(Date.now()));
          window.location.reload();
        }
      } catch {
        // ignore storage errors
      }
    }
  }

  private handleRetry = (): void => {
    this.setState({ hasError: false });
  };

  render(): React.ReactNode {
    if (this.state.hasError) {
      return (
        <section
          role="alert"
          aria-live="assertive"
          className="ledger-card rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6"
        >
          <h2 className="km-label text-base font-semibold text-[var(--text-primary)]">
            This section could not be displayed
          </h2>
          <p className="km-label mt-2 text-sm text-[var(--text-secondary)]">
            The rest of the application is still available. Your saved data has not
            been reset. You can retry this section or reload the app.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={this.handleRetry}
              className="apple-btn-primary min-h-[40px] px-4 py-2 text-sm font-semibold"
            >
              Try again
            </button>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="apple-btn-press min-h-[40px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-4 py-2 text-sm font-semibold text-[var(--text-primary)]"
            >
              Reload
            </button>
          </div>
        </section>
      );
    }

    return this.props.children;
  }
}
