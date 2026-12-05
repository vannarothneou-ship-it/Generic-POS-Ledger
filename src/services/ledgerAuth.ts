const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface LedgerAuthUser {
  id: string;
  email?: string;
}

export interface LedgerAuthSession {
  user: LedgerAuthUser;
  expires_at?: number;
}

export type LedgerAuthState =
  | { status: 'initializing'; user: null; expiresAt: null; error: null }
  | { status: 'signed_out'; user: null; expiresAt: null; error: null }
  | { status: 'signed_in'; user: LedgerAuthUser; expiresAt: number | null; error: null }
  | { status: 'error'; user: null; expiresAt: null; error: string };

export interface LedgerAuthError {
  message: string;
}

export interface LedgerAuthClient {
  auth: {
    getSession(): Promise<{
      data: { session: LedgerAuthSession | null };
      error: LedgerAuthError | null;
    }>;
    signInWithPassword(credentials: {
      email: string;
      password: string;
    }): Promise<{
      data: { user: LedgerAuthUser | null; session: LedgerAuthSession | null };
      error: LedgerAuthError | null;
    }>;
    signOut(): Promise<{ error: LedgerAuthError | null }>;
    onAuthStateChange(
      callback: (event: string, session: LedgerAuthSession | null) => void
    ): {
      data: {
        subscription: {
          unsubscribe(): void;
        };
      };
    };
  };
}

export type LedgerAuthListener = (state: LedgerAuthState) => void;

function signedInState(session: LedgerAuthSession): LedgerAuthState {
  if (!session.user || typeof session.user.id !== 'string' || !UUID_PATTERN.test(session.user.id)) {
    return {
      status: 'error',
      user: null,
      expiresAt: null,
      error: 'The authentication provider returned an invalid user identity.',
    };
  }
  return {
    status: 'signed_in',
    user: {
      id: session.user.id,
      ...(typeof session.user.email === 'string' ? { email: session.user.email } : {}),
    },
    expiresAt: Number.isFinite(session.expires_at) ? session.expires_at ?? null : null,
    error: null,
  };
}

function errorMessage(error: LedgerAuthError | null, fallback: string): string {
  return error?.message?.trim() || fallback;
}

/**
 * Owns only the UI-facing authentication lifecycle. The Supabase SDK remains
 * responsible for secure session persistence, token refresh, and auth events.
 * Access tokens and refresh tokens are never copied into application state.
 */
export class LedgerAuthController {
  private state: LedgerAuthState = {
    status: 'initializing',
    user: null,
    expiresAt: null,
    error: null,
  };
  private readonly listeners = new Set<LedgerAuthListener>();
  private subscription: { unsubscribe(): void } | null = null;
  private started = false;
  private disposed = false;

  constructor(private readonly client: LedgerAuthClient) {}

  getSnapshot = (): LedgerAuthState => this.state;

  subscribe = (listener: LedgerAuthListener): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private publish(next: LedgerAuthState): void {
    if (this.disposed) return;
    this.state = next;
    for (const listener of this.listeners) listener(next);
  }

  async start(): Promise<LedgerAuthState> {
    if (this.disposed) return this.state;
    if (this.started) return this.state;
    this.started = true;

    this.subscription = this.client.auth.onAuthStateChange((_event, session) => {
      this.publish(session ? signedInState(session) : {
        status: 'signed_out',
        user: null,
        expiresAt: null,
        error: null,
      });
    }).data.subscription;

    try {
      const { data, error } = await this.client.auth.getSession();
      if (error) {
        this.publish({
          status: 'error',
          user: null,
          expiresAt: null,
          error: errorMessage(error, 'Unable to restore the sign-in session.'),
        });
      } else if (data.session) {
        this.publish(signedInState(data.session));
      } else {
        this.publish({ status: 'signed_out', user: null, expiresAt: null, error: null });
      }
    } catch {
      this.publish({
        status: 'error',
        user: null,
        expiresAt: null,
        error: 'Unable to restore the sign-in session.',
      });
    }
    return this.state;
  }

  async signIn(email: string, password: string): Promise<LedgerAuthState> {
    if (this.disposed) return this.state;
    const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail) ||
        typeof password !== 'string' || password.length === 0) {
      const invalid: LedgerAuthState = {
        status: 'error',
        user: null,
        expiresAt: null,
        error: 'Enter a valid email address and password.',
      };
      this.publish(invalid);
      return invalid;
    }

    try {
      const { data, error } = await this.client.auth.signInWithPassword({
        email: normalizedEmail,
        password,
      });
      if (error || !data.session) {
        const failed: LedgerAuthState = {
          status: 'error',
          user: null,
          expiresAt: null,
          error: errorMessage(error, 'Sign-in did not return an active session.'),
        };
        this.publish(failed);
        return failed;
      }
      const next = signedInState(data.session);
      this.publish(next);
      return next;
    } catch {
      const failed: LedgerAuthState = {
        status: 'error',
        user: null,
        expiresAt: null,
        error: 'Sign-in could not be completed. Check your connection and try again.',
      };
      this.publish(failed);
      return failed;
    }
  }

  async signOut(): Promise<LedgerAuthState> {
    if (this.disposed) return this.state;
    try {
      const { error } = await this.client.auth.signOut();
      if (error) {
        const failed: LedgerAuthState = {
          status: 'error',
          user: null,
          expiresAt: null,
          error: errorMessage(error, 'Unable to sign out.'),
        };
        this.publish(failed);
        return failed;
      }
      const next: LedgerAuthState = {
        status: 'signed_out',
        user: null,
        expiresAt: null,
        error: null,
      };
      this.publish(next);
      return next;
    } catch {
      const failed: LedgerAuthState = {
        status: 'error',
        user: null,
        expiresAt: null,
        error: 'Sign-out could not be completed. Check your connection and try again.',
      };
      this.publish(failed);
      return failed;
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.subscription?.unsubscribe();
    this.subscription = null;
    this.listeners.clear();
  }
}
