import React from 'react';

interface AppErrorBoundaryState {
  hasError: boolean;
}

/**
 * Keeps a rendering failure inside the current application screen instead of
 * allowing it to unmount the shared application shell.
 *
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

  private handleRetry = (): void => {
    this.setState({ hasError: false });
  };

  render(): React.ReactNode {
    if (this.state.hasError) {
      return (
        <section
          role="alert"
          aria-live="assertive"
          className="ledger-card rounded-[18px] border border-amber-300 dark:border-amber-800 bg-white dark:bg-[#181e29] p-6"
        >
          <h2 className="text-base font-semibold text-[#111827] dark:text-white">
            This section could not be displayed
          </h2>
          <p className="mt-2 text-sm text-[#4b5563] dark:text-[#cbd5e1]">
            The rest of the application is still available. Your saved data has not
            been reset. You can retry this section.
          </p>
          <button
            type="button"
            onClick={this.handleRetry}
            className="apple-btn-press mt-4 min-h-[44px] rounded-[10px] bg-[#0066cc] px-4 py-2 text-sm font-semibold text-white hover:bg-[#0055b3] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0071e3]"
          >
            Try again
          </button>
        </section>
      );
    }

    return this.props.children;
  }
}
