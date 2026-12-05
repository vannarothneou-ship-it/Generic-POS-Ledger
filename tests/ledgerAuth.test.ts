import assert from 'node:assert/strict';
import test from 'node:test';
import {
  LedgerAuthController,
  type LedgerAuthClient,
  type LedgerAuthSession,
} from '../src/services/ledgerAuth.ts';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const SESSION: LedgerAuthSession = {
  user: { id: USER_ID, email: 'owner@example.com' },
  expires_at: 1_800_000_000,
};

function makeClient(options: {
  session?: LedgerAuthSession | null;
  getSessionError?: { message: string } | null;
  signInError?: { message: string } | null;
  signInSession?: LedgerAuthSession | null;
  signOutError?: { message: string } | null;
} = {}) {
  let authListener: ((event: string, session: LedgerAuthSession | null) => void) | null = null;
  let unsubscribed = false;
  const calls: { signIn?: { email: string; password: string }; signOut: number } = { signOut: 0 };
  const client: LedgerAuthClient = {
    auth: {
      getSession: async () => ({
        data: { session: options.session ?? null },
        error: options.getSessionError ?? null,
      }),
      signInWithPassword: async (credentials) => {
        calls.signIn = credentials;
        return {
          data: { user: options.signInSession?.user ?? null, session: options.signInSession ?? null },
          error: options.signInError ?? null,
        };
      },
      signOut: async () => {
        calls.signOut += 1;
        return { error: options.signOutError ?? null };
      },
      onAuthStateChange: (callback) => {
        authListener = callback;
        return { data: { subscription: { unsubscribe: () => { unsubscribed = true; } } } };
      },
    },
  };
  return {
    client,
    calls,
    emit: (session: LedgerAuthSession | null) => authListener?.('SIGNED_IN', session),
    isUnsubscribed: () => unsubscribed,
  };
}

test('restores signed-in session without exposing tokens in state', async () => {
  const mock = makeClient({ session: SESSION });
  const controller = new LedgerAuthController(mock.client);
  const state = await controller.start();
  assert.equal(state.status, 'signed_in');
  if (state.status === 'signed_in') {
    assert.equal(state.user.id, USER_ID);
    assert.equal(state.user.email, 'owner@example.com');
    assert.equal(state.expiresAt, SESSION.expires_at);
    assert.equal('access_token' in state, false);
    assert.equal('refresh_token' in state, false);
  }
});

test('restores signed-out state and reports session restoration errors', async () => {
  assert.equal((await new LedgerAuthController(makeClient().client).start()).status, 'signed_out');
  const failed = await new LedgerAuthController(
    makeClient({ getSessionError: { message: 'session unavailable' } }).client
  ).start();
  assert.equal(failed.status, 'error');
  if (failed.status === 'error') assert.equal(failed.error, 'session unavailable');
});

test('validates credentials before calling the provider and normalizes email', async () => {
  const mock = makeClient({ signInSession: SESSION });
  const controller = new LedgerAuthController(mock.client);
  const invalid = await controller.signIn('not-an-email', 'secret');
  assert.equal(invalid.status, 'error');
  assert.equal(mock.calls.signIn, undefined);

  const signedIn = await controller.signIn(' OWNER@EXAMPLE.COM ', 'secret');
  assert.equal(signedIn.status, 'signed_in');
  assert.deepEqual(mock.calls.signIn, { email: 'owner@example.com', password: 'secret' });
});

test('fails closed when sign-in returns an error or no active session', async () => {
  const rejected = await new LedgerAuthController(
    makeClient({ signInError: { message: 'Invalid login credentials' } }).client
  ).signIn('owner@example.com', 'secret');
  assert.equal(rejected.status, 'error');

  const noSession = await new LedgerAuthController(makeClient().client)
    .signIn('owner@example.com', 'secret');
  assert.equal(noSession.status, 'error');
});

test('tracks provider auth events and notifies subscribers', async () => {
  const mock = makeClient();
  const controller = new LedgerAuthController(mock.client);
  const seen: string[] = [];
  controller.subscribe((state) => seen.push(state.status));
  await controller.start();
  mock.emit(SESSION);
  mock.emit(null);
  assert.deepEqual(seen, ['signed_out', 'signed_in', 'signed_out']);
});

test('signs out through provider and handles provider failure', async () => {
  const mock = makeClient({ session: SESSION });
  const controller = new LedgerAuthController(mock.client);
  await controller.start();
  const state = await controller.signOut();
  assert.equal(state.status, 'signed_out');
  assert.equal(mock.calls.signOut, 1);

  const failed = await new LedgerAuthController(
    makeClient({ signOutError: { message: 'network error' } }).client
  ).signOut();
  assert.equal(failed.status, 'error');
});

test('dispose unsubscribes and prevents subsequent state changes', async () => {
  const mock = makeClient();
  const controller = new LedgerAuthController(mock.client);
  await controller.start();
  controller.dispose();
  assert.equal(mock.isUnsubscribed(), true);
  mock.emit(SESSION);
  assert.equal(controller.getSnapshot().status, 'signed_out');
});
