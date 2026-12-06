import { SESSION_CONFIGS, SessionId } from '../types/pos';
import type { OfficialResultsApiResponse } from '../utils/officialResultsParser';

export async function fetchOfficialDrawResults(
  date: string,
  session: SessionId,
  options: { refresh?: boolean } = {}
): Promise<OfficialResultsApiResponse> {
  const params = new URLSearchParams({
    date,
    session,
    ...(options.refresh ? { refresh: '1' } : {}),
  });

  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 8000);

  try {
    const res = await fetch(`/api/results?${params.toString()}`, {
      method: 'GET',
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });

    if (!res.ok) {
      const cfg = SESSION_CONFIGS[session];
      return {
        status: 'UNAVAILABLE',
        drawDate: date,
        session,
        fetchedAt: new Date().toISOString(),
        sourceLabel: cfg.sourceName,
        provider: 'Official Feed API',
        cached: false,
        warning: `Server returned HTTP ${res.status}. Enter numbers manually or use Paste S1.`,
      };
    }

    return (await res.json()) as OfficialResultsApiResponse;
  } catch (error) {
    const cfg = SESSION_CONFIGS[session];
    return {
      status: 'UNAVAILABLE',
      drawDate: date,
      session,
      fetchedAt: new Date().toISOString(),
      sourceLabel: cfg.sourceName,
      provider: 'Official Feed API',
      cached: false,
      warning:
        error instanceof Error && error.name === 'AbortError'
          ? 'Request timed out while contacting /api/results. Enter numbers manually or use Paste S1.'
          : 'Official feed unavailable offline. Enter numbers manually or use Paste S1.',
    };
  } finally {
    window.clearTimeout(timeout);
  }
}
