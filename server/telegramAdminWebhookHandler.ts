import type { ServerResponse } from 'node:http';
import { verifyTelegramWebhook } from '../src/lib/security/guards';
import type { TelegramUpdate } from '../src/lib/telegram/client';
import { handleAdminTelegramUpdate } from '../src/lib/workflows/ticket-workflow';
import { readJsonBody, scrubSecrets, sendJson, type ApiRequest } from './intakeAuth';

export default async function telegramAdminWebhookHandler(
  req: ApiRequest,
  res: ServerResponse
): Promise<void> {
  if (req.method !== 'POST') {
    sendJson(res, 405, { ok: false, error: 'Method not allowed. Use POST.' });
    return;
  }

  const webhookCheck = await verifyTelegramWebhook(req, 'ADMIN');
  if (!webhookCheck.ok) {
    sendJson(res, webhookCheck.status, { ok: false, error: webhookCheck.error });
    return;
  }

  const parsed = await readJsonBody(req, 512_000);
  if (!parsed.ok) {
    sendJson(res, parsed.status, { ok: false, error: parsed.error });
    return;
  }

  const update = parsed.data as unknown as TelegramUpdate;
  if (typeof update?.update_id !== 'number' || !Number.isSafeInteger(update.update_id)) {
    sendJson(res, 400, {
      ok: false,
      error: 'Invalid Telegram update payload (missing numeric update_id).',
    });
    return;
  }

  try {
    const result = await handleAdminTelegramUpdate(update);
    sendJson(res, result.authorized ? 200 : 403, {
      ok: result.authorized,
      duplicate: result.duplicate,
      authorized: result.authorized,
      action: result.action,
    });
  } catch (err) {
    console.error(
      '[telegram-admin] webhook error:',
      scrubSecrets(err instanceof Error ? err.message : String(err))
    );
    sendJson(res, 200, {
      ok: false,
      error: 'Processed with internal error (logged safely).',
    });
  }
}
