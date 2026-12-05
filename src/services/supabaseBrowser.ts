import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { AuthenticatedLedgerClient } from './ledgerEntityAccess.ts';
import {
  LedgerAuthController,
  type LedgerAuthClient,
  type LedgerAuthSession,
} from './ledgerAuth.ts';
import { resolveSupabaseBrowserConfig } from './supabaseConfig.ts';

export type SupabaseBrowserRuntime =
  | {
      configured: false;
      reason: 'missing_url' | 'missing_anon_key' | 'invalid_url' | 'client_initialization_failed';
      client: null;
      authController: null;
      entityAccessClient: null;
    }
  | {
      configured: true;
      reason: null;
      client: SupabaseClient;
      authController: LedgerAuthController;
      entityAccessClient: AuthenticatedLedgerClient;
    };

function toLedgerSession(session: {
  user: { id: string; email?: string | null };
  expires_at?: number;
} | null): LedgerAuthSession | null {
  if (!session) return null;
  return {
    user: {
      id: session.user.id,
      ...(typeof session.user.email === 'string' ? { email: session.user.email } : {}),
    },
    ...(typeof session.expires_at === 'number' ? { expires_at: session.expires_at } : {}),
  };
}

/** Adapts the official SDK to the narrow, token-free auth controller contract. */
export function createLedgerAuthAdapter(client: SupabaseClient): LedgerAuthClient {
  return {
    auth: {
      getSession: async () => {
        const { data, error } = await client.auth.getSession();
        return {
          data: { session: toLedgerSession(data.session) },
          error: error ? { message: error.message } : null,
        };
      },
      signInWithPassword: async (credentials) => {
        const { data, error } = await client.auth.signInWithPassword(credentials);
        return {
          data: {
            user: data.user ? {
              id: data.user.id,
              ...(typeof data.user.email === 'string' ? { email: data.user.email } : {}),
            } : null,
            session: toLedgerSession(data.session),
          },
          error: error ? { message: error.message } : null,
        };
      },
      signOut: async () => {
        const { error } = await client.auth.signOut();
        return { error: error ? { message: error.message } : null };
      },
      onAuthStateChange: (callback) => {
        const { data } = client.auth.onAuthStateChange((event, session) => {
          callback(event, toLedgerSession(session));
        });
        return {
          data: {
            subscription: {
              unsubscribe: () => data.subscription.unsubscribe(),
            },
          },
        };
      },
    },
  };
}

/**
 * Builds an opt-in browser runtime. Missing public configuration fails closed:
 * no client, auth controller, or entity-access adapter is created.
 */
export function createSupabaseBrowserRuntime(
  env: Record<string, unknown>,
  clientFactory: (url: string, anonKey: string) => SupabaseClient = createClient,
): SupabaseBrowserRuntime {
  const resolved = resolveSupabaseBrowserConfig(env);
  if (!resolved.configured) {
    return {
      configured: false,
      reason: resolved.reason,
      client: null,
      authController: null,
      entityAccessClient: null,
    };
  }

  try {
    const client = clientFactory(resolved.config.url, resolved.config.anonKey);
    const authController = new LedgerAuthController(createLedgerAuthAdapter(client));
    // The access service intentionally exposes a small structural subset of
    // the SDK's query/RPC surface; authorization remains enforced by Supabase RLS.
    const entityAccessClient = client as unknown as AuthenticatedLedgerClient;
    return {
      configured: true,
      reason: null,
      client,
      authController,
      entityAccessClient,
    };
  } catch {
    return {
      configured: false,
      reason: 'client_initialization_failed',
      client: null,
      authController: null,
      entityAccessClient: null,
    };
  }
}

const viteEnv = (import.meta as ImportMeta & { env?: Record<string, unknown> }).env ?? {};

/** Singleton for browser consumers; remains unconfigured until public VITE_ values exist. */
export const supabaseBrowserRuntime = createSupabaseBrowserRuntime(viteEnv);
