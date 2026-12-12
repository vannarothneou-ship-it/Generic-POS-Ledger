import type { SessionId, WindowReferenceRecord } from '../types/pos';
import type {
  BotHealthSnapshot,
  TicketRecord,
  WinnerEvaluationSummary,
} from '../lib/telegram-khqr-types';
import { extractOrderedLoNumbers } from '../utils/telegramCaption';
import { supabaseBrowserRuntime } from './supabaseBrowser';

async function getAdminAuthHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  try {
    const client = supabaseBrowserRuntime.client;
    if (client) {
      const { data } = await client.auth.getSession();
      const accessToken = data.session?.access_token;
      if (accessToken) {
        headers.Authorization = `Bearer ${accessToken}`;
      }
    }
  } catch {
    // Unauthenticated; server will respond 401 cleanly
  }
  return headers;
}

async function parseApiResponse<T>(res: Response): Promise<T> {
  const json = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(json?.error || `Request failed with HTTP ${res.status}`);
  }
  return json;
}

export async function fetchBotHealthSnapshot(): Promise<BotHealthSnapshot> {
  const headers = await getAdminAuthHeaders();
  const res = await fetch('/api/admin/bot-health', {
    method: 'GET',
    headers,
  });
  return parseApiResponse<BotHealthSnapshot>(res);
}

export async function runBotHealthAction(
  payload:
    | { action: 'verify_ticket'; ticketId: string; mockAutoApprove?: boolean }
    | { action: 'regenerate_qr'; ticketId: string }
    | { action: 'notify_winner'; ticketId?: string; drawDate?: string; sessionId?: SessionId }
    | { action: 'shift_closing'; drawDate?: string }
    | {
        action: 'set_flag';
        flag: 'botIntakeEnabled' | 'autoPayoutAlertsEnabled' | 'bakongMockMode';
        enabled: boolean;
      }
): Promise<{ ok: boolean; snapshot: BotHealthSnapshot; result?: Record<string, unknown> }> {
  const headers = await getAdminAuthHeaders();
  const res = await fetch('/api/admin/bot-health', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  return parseApiResponse<{
    ok: boolean;
    snapshot: BotHealthSnapshot;
    result?: Record<string, unknown>;
  }>(res);
}

export async function triggerManualMarkTicketPaid(
  ticketId: string,
  reason: string
): Promise<{ ok: boolean; ticket?: TicketRecord; message: string }> {
  const headers = await getAdminAuthHeaders();
  const res = await fetch(`/api/admin/tickets/${encodeURIComponent(ticketId)}/mark-paid`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ reason }),
  });
  return parseApiResponse<{ ok: boolean; ticket?: TicketRecord; message: string }>(res);
}

export async function triggerWinnerEvaluation(params: {
  drawDate: string;
  sessionId: SessionId;
  windowResult?: WindowReferenceRecord | null;
  rateFactorT2?: number;
  rateFactorT3?: number;
}): Promise<{ ok: boolean; summary: WinnerEvaluationSummary }> {
  const headers = await getAdminAuthHeaders();
  const res = await fetch('/api/agents/evaluate-winners', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      drawDate: params.drawDate,
      sessionId: params.sessionId,
      rateFactorT2: params.rateFactorT2,
      rateFactorT3: params.rateFactorT3,
      ...(params.windowResult
        ? {
            result: {
              posts: params.windowResult.posts,
              loNumbers: extractOrderedLoNumbers(params.windowResult, params.sessionId),
            },
          }
        : {}),
    }),
  });
  return parseApiResponse<{ ok: boolean; summary: WinnerEvaluationSummary }>(res);
}
