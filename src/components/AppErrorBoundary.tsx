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
          className="ledger-card rounded-[6px] border border-[#D97706]/50 bg-white dark:bg-[#12151A] p-6"
        >
          <h2 className="text-base font-semibold text-[#111827] dark:text-[#F3F4F6]">
            This section could not be displayed
          </h2>
          <p className="mt-2 text-sm text-[#4b5563] dark:text-[#D1D5DB]">
            The rest of the application is still available. Your saved data has not
            been reset. You can retry this section.
          </p>
          <button
            type="button"
            onClick={this.handleRetry}
            className="apple-btn-primary mt-4 min-h-[40px] px-4 py-2 text-sm font-semibold"
          >
            Try again
          </button>
        </section>
      );
    }

    return this.props.children;
  }
}
