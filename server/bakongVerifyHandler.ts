import type { ServerResponse } from 'node:http';
import { z } from 'zod';
import { isBakongMockMode } from '../src/lib/bakong/client';
import { checkRateLimit, verifyAdminRequest } from '../src/lib/security/guards';
import { verifyTicketPayment } from '../src/lib/workflows/ticket-workflow';
import { readJsonBody, scrubSecrets, sendJson, type ApiRequest } from './intakeAuth';

const verifySchema = z
  .object({
    ticketId: z.string().trim().min(4).max(80).optional(),
    md5: z
      .string()
      .trim()
      .regex(/^[a-fA-F0-9]{32}$/, 'md5 must be 32 hex characters')
      .optional(),
    mockAutoApprove: z.boolean().optional(),
  })
  .refine((v) => Boolean(v.ticketId || v.md5), {
    message: 'Provide either ticketId or md5.',
  });

export default async function bakongVerifyHandler(
  req: ApiRequest,
  res: ServerResponse
): Promise<void> {
  if (req.method !== 'POST') {
    sendJson(res, 405, { ok: false, error: 'Method not allowed. Use POST.' });
    return;
  }

  const body = await readJsonBody(req, 64_000);
  if (!body.ok) {
    sendJson(res, body.status, { ok: false, error: body.error });
    return;
  }

  const parsed = verifySchema.safeParse(body.data);
  if (!parsed.success) {
    sendJson(res, 400, {
      ok: false,
      error: parsed.error.issues[0]?.message || 'Invalid verification payload.',
    });
    return;
  }

  // Enforce 20 requests / 60s rate limit per ticket/md5
  const rateKey = `khqr_verify:${parsed.data.ticketId || parsed.data.md5}`;
  const allowed = await checkRateLimit(rateKey, 20, 60, {
    actorType: 'BAKONG_API',
    actorId: req.socket?.remoteAddress || null,
    ticketId: parsed.data.ticketId ?? null,
  });
  if (!allowed) {
    sendJson(res, 429, {
      ok: false,
      error: 'Rate limit exceeded for KHQR payment verification. Please wait 60 seconds.',
    });
    return;
  }

  let allowMockAutoApprove = false;
  if (parsed.data.mockAutoApprove) {
    if (!isBakongMockMode()) {
      sendJson(res, 403, {
        ok: false,
        error: 'mockAutoApprove is disabled outside BAKONG_MOCK_MODE.',
      });
      return;
    }
    const auth = await verifyAdminRequest(req);
    if (!auth.authorized) {
      sendJson(res, auth.status, { ok: false, error: auth.error });
      return;
    }
    allowMockAutoApprove = true;
  }

  try {
    const result = await verifyTicketPayment({
      ticketId: parsed.data.ticketId,
      md5: parsed.data.md5,
      mockAutoApprove: allowMockAutoApprove,
      actorType: 'BAKONG_API',
    });
    const statusCode =
      result.status === 'NOT_FOUND'
        ? 404
        : result.status === 'MISMATCH'
          ? 409
          : result.status === 'EXPIRED'
            ? 410
            : 200;
    sendJson(res, statusCode, result);
  } catch (err) {
    console.error(
      '[bakong/verify] error:',
      scrubSecrets(err instanceof Error ? err.message : String(err))
    );
    sendJson(res, 500, { ok: false, error: 'Internal payment verification error.' });
  }
}
