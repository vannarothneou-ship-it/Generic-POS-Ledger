export interface SupabaseBrowserConfig {
  url: string;
  anonKey: string;
}

export type SupabaseBrowserConfigResult =
  | { configured: true; config: SupabaseBrowserConfig }
  | { configured: false; reason: 'missing_url' | 'missing_anon_key' | 'invalid_url' };

/**
 * Validates only public browser configuration. Never read or accept a service
 * role key here; privileged Supabase credentials must remain server-side.
 */
export function resolveSupabaseBrowserConfig(
  env: Record<string, unknown>
): SupabaseBrowserConfigResult {
  const rawUrl = typeof env.VITE_SUPABASE_URL === 'string'
    ? env.VITE_SUPABASE_URL.trim()
    : '';
  const anonKey = typeof env.VITE_SUPABASE_ANON_KEY === 'string'
    ? env.VITE_SUPABASE_ANON_KEY.trim()
    : '';

  if (!rawUrl) return { configured: false, reason: 'missing_url' };
  if (!anonKey) return { configured: false, reason: 'missing_anon_key' };

  try {
    const parsed = new URL(rawUrl);
    const localHttp = parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');
    if (parsed.protocol !== 'https:' && !localHttp) {
      return { configured: false, reason: 'invalid_url' };
    }
    if (parsed.username || parsed.password || parsed.search || parsed.hash) {
      return { configured: false, reason: 'invalid_url' };
    }
    return {
      configured: true,
      config: { url: parsed.origin, anonKey },
    };
  } catch {
    return { configured: false, reason: 'invalid_url' };
  }
}
