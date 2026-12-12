import type { ServerResponse } from 'node:http';
import { z } from 'zod';
import { ALL_SESSIONS, type SessionId } from '../src/types/pos';
import { verifyAdminRequest } from '../src/lib/security/guards';
import type { DrawResultInput } from '../src/lib/telegram-khqr-types';
import { evaluateSessionWinners } from '../src/lib/workflows/ticket-workflow';
import { extractOrderedLoNumbers } from '../src/utils/telegramCaption';
import { getOfficialResults, todayPhnomPenh } from './officialResultsService';
import { readJsonBody, scrubSecrets, sendJson, type ApiRequest } from './intakeAuth';

const evaluateSchema = z.object({
  drawDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'drawDate must be YYYY-MM-DD')
    .optional(),
  sessionId: z.enum(ALL_SESSIONS as [SessionId, ...SessionId[]]),
  rateFactorT2: z.number().finite().positive().max(200).optional(),
  rateFactorT3: z.number().finite().positive().max(2000).optional(),
  result: z
    .object({
      posts: z.record(
        z.string(),
        z.object({
          twoD: z.string().optional(),
          threeD: z.string().optional(),
          t2: z.string().optional(),
          t3: z.string().optional(),
        })
      ),
      loNumbers: z.array(z.string()).optional(),
    })
    .optional(),
});

export default async function evaluateWinnersHandler(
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

  const body = await readJsonBody(req, 128_000);
  if (!body.ok) {
    sendJson(res, body.status, { ok: false, error: body.error });
    return;
  }

  const parsed = evaluateSchema.safeParse(body.data);
  if (!parsed.success) {
    sendJson(res, 400, {
      ok: false,
      error: parsed.error.issues[0]?.message || 'Invalid winner evaluation payload.',
    });
    return;
  }

  const drawDate = parsed.data.drawDate || todayPhnomPenh();
  const sessionId = parsed.data.sessionId;

  try {
    let resultData: DrawResultInput;

    if (parsed.data.result) {
      resultData = {
        posts: parsed.data.result.posts,
        loNumbers: parsed.data.result.loNumbers,
      };
    } else {
      const official = await getOfficialResults({
        date: drawDate,
        session: sessionId,
        refresh: false,
      });
      if (!official.record || official.status === 'UNAVAILABLE') {
        sendJson(res, 422, {
          ok: false,
          error: `Official results for ${drawDate} (${sessionId}) are not available yet. Pass explicit result data or retry after draw completion.`,
        });
        return;
      }
      resultData = {
        posts: official.record.posts as Record<string, { t2?: string; t3?: string }>,
        loNumbers: extractOrderedLoNumbers(official.record, sessionId),
      };
    }

    const summary = await evaluateSessionWinners({
      drawDate,
      sessionId,
      result: resultData,
      rateFactorT2: parsed.data.rateFactorT2,
      rateFactorT3: parsed.data.rateFactorT3,
      actorType: auth.method === 'internal_secret' ? 'SYSTEM_CRON' : 'POS_UI',
      actorId: auth.actor ?? null,
    });

    sendJson(res, 200, { ok: true, summary });
  } catch (err) {
    console.error(
      '[agents/evaluate-winners] error:',
      scrubSecrets(err instanceof Error ? err.message : String(err))
    );
    sendJson(res, 500, { ok: false, error: 'Failed to evaluate session winners.' });
  }
}
