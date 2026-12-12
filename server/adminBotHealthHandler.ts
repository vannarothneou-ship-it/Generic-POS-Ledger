import type { ServerResponse } from 'node:http';
import { z } from 'zod';
import { ALL_SESSIONS, type SessionId } from '../src/types/pos';
import {
  setSystemFlagOverride,
  verifyAdminRequest,
} from '../src/lib/security/guards';
import { appendAuditLog } from '../src/lib/workflows/ticket-store';
import {
  getBotHealthSnapshot,
  notifyApprovedWinners,
  regenerateTicketKhqr,
  sendAdminShiftClosingSummary,
  verifyTicketPayment,
} from '../src/lib/workflows/ticket-workflow';
import { readJsonBody, scrubSecrets, sendJson, type ApiRequest } from './intakeAuth';

const actionSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('verify_ticket'),
    ticketId: z.string().trim().min(4).max(80),
    mockAutoApprove: z.boolean().optional(),
  }),
  z.object({
    action: z.literal('regenerate_qr'),
    ticketId: z.string().trim().min(4).max(80),
  }),
  z.object({
    action: z.literal('notify_winner'),
    ticketId: z.string().trim().min(4).max(80).optional(),
    drawDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    sessionId: z.enum(ALL_SESSIONS as [SessionId, ...SessionId[]]).optional(),
  }),
  z.object({
    action: z.literal('shift_closing'),
    drawDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  }),
  z.object({
    action: z.literal('set_flag'),
    flag: z.enum(['botIntakeEnabled', 'autoPayoutAlertsEnabled', 'bakongMockMode']),
    enabled: z.boolean(),
  }),
  z.object({
    action: z.literal('set_mock_mode'),
    enabled: z.boolean(),
  }),
]);

export default async function adminBotHealthHandler(
  req: ApiRequest,
  res: ServerResponse
): Promise<void> {
  if (req.method !== 'GET' && req.method !== 'POST') {
    sendJson(res, 405, { ok: false, error: 'Method not allowed. Use GET or POST.' });
    return;
  }

  const auth = await verifyAdminRequest(req);
  if (!auth.authorized) {
    sendJson(res, auth.status, { ok: false, error: auth.error });
    return;
  }

  try {
    if (req.method === 'GET') {
      const snapshot = await getBotHealthSnapshot();
      sendJson(res, 200, snapshot);
      return;
    }

    const body = await readJsonBody(req, 64_000);
    if (!body.ok) {
      sendJson(res, body.status, { ok: false, error: body.error });
      return;
    }

    const parsed = actionSchema.safeParse(body.data);
    if (!parsed.success) {
      sendJson(res, 400, {
        ok: false,
        error: parsed.error.issues[0]?.message || 'Invalid admin bot-health action.',
      });
      return;
    }

    const cmd = parsed.data;

    if (cmd.action === 'verify_ticket') {
      const result = await verifyTicketPayment({
        ticketId: cmd.ticketId,
        mockAutoApprove: cmd.mockAutoApprove,
        actorType: 'POS_UI',
        actorId: auth.actor ?? null,
      });
      const snapshot = await getBotHealthSnapshot();
      sendJson(res, 200, { ok: result.ok, result, snapshot });
      return;
    }

    if (cmd.action === 'regenerate_qr') {
      const result = await regenerateTicketKhqr({
        ticketId: cmd.ticketId,
        sendToCustomer: true,
        actorType: 'POS_UI',
        actorId: auth.actor ?? null,
      });
      const snapshot = await getBotHealthSnapshot();
      sendJson(res, result.ok ? 200 : 400, { ok: result.ok, result, snapshot });
      return;
    }

    if (cmd.action === 'notify_winner') {
      const result = await notifyApprovedWinners({
        ticketId: cmd.ticketId,
        drawDate: cmd.drawDate,
        sessionId: cmd.sessionId,
        actorType: 'POS_UI',
        actorId: auth.actor ?? null,
      });
      const snapshot = await getBotHealthSnapshot();
      sendJson(res, 200, { ok: true, result, snapshot });
      return;
    }

    if (cmd.action === 'shift_closing') {
      const result = await sendAdminShiftClosingSummary(cmd.drawDate);
      const snapshot = await getBotHealthSnapshot();
      sendJson(res, 200, { ok: result.ok, result, snapshot });
      return;
    }

    if (cmd.action === 'set_flag' || cmd.action === 'set_mock_mode') {
      const flag = cmd.action === 'set_mock_mode' ? 'bakongMockMode' : cmd.flag;
      const enabled = cmd.enabled;

      if (flag === 'bakongMockMode' && enabled) {
        const envMockAllowed =
          process.env.NODE_ENV !== 'production' ||
          (process.env.BAKONG_MOCK_MODE || '').trim().toLowerCase() === 'true';
        if (!envMockAllowed) {
          sendJson(res, 403, {
            ok: false,
            error:
              'Enabling Bakong mock mode at runtime is blocked in production unless BAKONG_MOCK_MODE=true is set on the server.',
          });
          return;
        }
      }

      setSystemFlagOverride(flag, enabled);
      await appendAuditLog({
        eventType: 'KILL_SWITCH_TOGGLED',
        actorType: 'POS_UI',
        actorId: auth.actor ?? null,
        afterState: { [flag]: enabled },
        metadata: { flag, enabled },
      });

      const snapshot = await getBotHealthSnapshot();
      sendJson(res, 200, { ok: true, snapshot });
    }
  } catch (err) {
    console.error(
      '[admin/bot-health] error:',
      scrubSecrets(err instanceof Error ? err.message : String(err))
    );
    sendJson(res, 500, { ok: false, error: 'Failed to process admin bot-health request.' });
  }
}
