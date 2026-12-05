import assert from 'node:assert/strict';
import test from 'node:test';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  createLedgerAuthAdapter,
  createSupabaseBrowserRuntime,
  type SupabaseBrowserRuntime,
} from '../src/services/supabaseBrowser.ts';
import { LedgerAuthController } from '../src/services/ledgerAuth.ts';

const ENV = {
  VITE_SUPABASE_URL: 'https://ledger.example.supabase.co',
  VITE_SUPABASE_ANON_KEY: 'public-anon-key',
};

function fakeClient(): SupabaseClient {
  return {} as SupabaseClient;
}

test('missing public configuration creates no client or auth boundary', () => {
  const runtime = createSupabaseBrowserRuntime({});
  assert.equal(runtime.configured, false);
  if (!runtime.configured) {
    assert.equal(runtime.reason, 'missing_url');
    assert.equal(runtime.client, null);
    assert.equal(runtime.authController, null);
    assert.equal(runtime.entityAccessClient, null);
  }
});

test('missing anon key creates no partially configured client', () => {
  const runtime = createSupabaseBrowserRuntime({ VITE_SUPABASE_URL: ENV.VITE_SUPABASE_URL });
  assert.equal(runtime.configured, false);
  if (!runtime.configured) assert.equal(runtime.reason, 'missing_anon_key');
});

test('configured runtime creates one client and the existing auth/entity boundaries', () => {
  let calls = 0;
  const runtime = createSupabaseBrowserRuntime(ENV, (url, key) => {
    calls += 1;
    assert.equal(url, ENV.VITE_SUPABASE_URL);
    assert.equal(key, ENV.VITE_SUPABASE_ANON_KEY);
    return fakeClient();
  });
  assert.equal(calls, 1);
  assert.equal(runtime.configured, true);
  if (runtime.configured) {
    assert.ok(runtime.client);
    assert.ok(runtime.authController);
    assert.ok(runtime.entityAccessClient);
    runtime.authController.dispose();
  }
});

test('client initialization errors fail closed', () => {
  const runtime: SupabaseBrowserRuntime = createSupabaseBrowserRuntime(
    ENV,
    () => { throw new Error('invalid client setup'); },
  );
  assert.equal(runtime.configured, false);
  if (!runtime.configured) {
    assert.equal(runtime.reason, 'client_initialization_failed');
    assert.equal(runtime.client, null);
  }
});

test('SDK auth adapter maps identity but never copies session tokens into controller state', async () => {
  const sdkSession = {
    user: { id: '11111111-1111-4111-8111-111111111111', email: 'owner@example.com' },
    expires_at: 1_800_000_000,
    access_token: 'access-token-must-not-leak',
    refresh_token: 'refresh-token-must-not-leak',
    token_type: 'bearer',
  };
  const authCallback: { current: ((event: string, session: typeof sdkSession | null) => void) | null } = { current: null };
  const sdk = {
    auth: {
      getSession: async () => ({ data: { session: sdkSession }, error: null }),
      signInWithPassword: async () => ({ data: { user: sdkSession.user, session: sdkSession }, error: null }),
      signOut: async () => ({ error: null }),
      onAuthStateChange: (callback: (event: string, session: typeof sdkSession | null) => void) => {
        authCallback.current = callback;
        return { data: { subscription: { unsubscribe() {} } } };
      },
    },
  } as unknown as SupabaseClient;
  const controller = new LedgerAuthController(createLedgerAuthAdapter(sdk));
  const state = await controller.start();
  assert.equal(state.status, 'signed_in');
  assert.deepEqual(state.user, { id: sdkSession.user.id, email: 'owner@example.com' });
  assert.equal(JSON.stringify(state).includes('access-token-must-not-leak'), false);
  assert.equal(JSON.stringify(state).includes('refresh-token-must-not-leak'), false);
  authCallback.current?.('SIGNED_OUT', null);
  assert.equal(controller.getSnapshot().status, 'signed_out');
  controller.dispose();
});
