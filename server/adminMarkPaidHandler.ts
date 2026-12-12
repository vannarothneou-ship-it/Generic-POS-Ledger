import type { ServerResponse } from 'node:http';
import { verifyAdminRequest } from '../src/lib/security/guards';
import { manualMarkTicketPaid } from '../src/lib/workflows/ticket-workflow';
import { readJsonBody, scrubSecrets, sendJson, type ApiRequest } from './intakeAuth';

function extractTicketId(req: ApiRequest): string {
  if (req.params?.id) return req.params.id.trim();
  const q = req.query?.id;
  if (typeof q === 'string' && q.trim()) return q.trim();
  if (Array.isArray(q) && typeof q[0] === 'string') return q[0].trim();

  const urlPath = (req.url || '').split('?')[0];
  const match = urlPath.match(/\/tickets\/([^/]+)\/mark-paid\/?$/);
  return match ? decodeURIComponent(match[1]) : '';
}

export default async function adminMarkPaidHandler(
  req: ApiRequest,
  res: ServerResponse
): Promise<void> {
  if (req.method !== 'POST') {
    sendJson(res, 405, { ok: false, error: 'Method not allowed. Use POST.' });
    return;
  }

  const auth = await verifyAdminRequest(req);
  if (!auth.authorized) {
    sendJson(res, auth.status, { ok: false, error: auth.error });
    return;
  }

  const ticketId = extractTicketId(req);
  if (!ticketId || ticketId.length > 80) {
    sendJson(res, 400, { ok: false, error: 'Missing or invalid ticket id.' });
    return;
  }

  const body = await readJsonBody(req, 32_000);
  if (!body.ok) {
    sendJson(res, body.status, { ok: false, error: body.error });
    return;
  }

  const reason =
    typeof body.data.reason === 'string'
      ? body.data.reason.trim().slice(0, 200)
      : typeof body.data.note === 'string'
        ? body.data.note.trim().slice(0, 200)
        : '';

  if (reason.length < 3) {
    sendJson(res, 400, {
      ok: false,
      error: 'A reason note (min 3 characters) is required for manual payment override.',
    });
    return;
  }

  try {
    const result = await manualMarkTicketPaid({
      ticketId,
      actorType: 'POS_UI',
      actorLabel: auth.actor || 'admin',
      reason,
    });
    if (!result.ok) {
      sendJson(res, result.message.includes('not found') ? 404 : 409, result);
      return;
    }
    sendJson(res, 200, result);
  } catch (err) {
    console.error(
      '[admin/tickets/mark-paid] error:',
      scrubSecrets(err instanceof Error ? err.message : String(err))
    );
    sendJson(res, 500, { ok: false, error: 'Failed to mark ticket paid.' });
  }
}
