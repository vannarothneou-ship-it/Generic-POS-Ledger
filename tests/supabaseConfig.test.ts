import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveSupabaseBrowserConfig } from '../src/services/supabaseConfig.ts';

test('reports missing URL without exposing configuration values', () => {
  assert.deepEqual(resolveSupabaseBrowserConfig({ VITE_SUPABASE_ANON_KEY: 'public-key' }), {
    configured: false,
    reason: 'missing_url',
  });
});

test('reports missing public anon key', () => {
  assert.deepEqual(resolveSupabaseBrowserConfig({ VITE_SUPABASE_URL: 'https://example.supabase.co' }), {
    configured: false,
    reason: 'missing_anon_key',
  });
});

test('accepts HTTPS project URLs and returns normalized origin', () => {
  assert.deepEqual(resolveSupabaseBrowserConfig({
    VITE_SUPABASE_URL: 'https://example.supabase.co/',
    VITE_SUPABASE_ANON_KEY: 'public-anon-key',
  }), {
    configured: true,
    config: { url: 'https://example.supabase.co', anonKey: 'public-anon-key' },
  });
});

test('allows local HTTP development URLs only', () => {
  assert.equal(resolveSupabaseBrowserConfig({
    VITE_SUPABASE_URL: 'http://localhost:54321',
    VITE_SUPABASE_ANON_KEY: 'local-anon-key',
  }).configured, true);
  assert.deepEqual(resolveSupabaseBrowserConfig({
    VITE_SUPABASE_URL: 'http://example.com',
    VITE_SUPABASE_ANON_KEY: 'public-anon-key',
  }), { configured: false, reason: 'invalid_url' });
});

test('rejects URL credentials, query strings, and fragments', () => {
  for (const url of [
    'https://user:pass@example.supabase.co',
    'https://example.supabase.co?token=x',
    'https://example.supabase.co#fragment',
  ]) {
    assert.deepEqual(resolveSupabaseBrowserConfig({
      VITE_SUPABASE_URL: url,
      VITE_SUPABASE_ANON_KEY: 'public-anon-key',
    }), { configured: false, reason: 'invalid_url' });
  }
});
