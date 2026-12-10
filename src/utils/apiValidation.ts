import { z } from 'zod';
import { ALL_SESSIONS } from '../types/pos.ts';

const sessionIdSchema = z.enum(ALL_SESSIONS as [string, ...string[]]);

export const aiSummaryRequestSchema = z.object({
  lang: z.enum(['EN', 'KM', 'BILINGUAL']).default('KM'),
  selectedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  selectedSession: sessionIdSchema.optional(),
  insights: z
    .object({
      windowDays: z.number().int().min(1).max(365),
      totalNetSalesKHR: z.number().finite(),
      totalSettlementKHR: z.number().finite(),
      totalMarginKHR: z.number().finite(),
      payoutRatioPct: z.number().finite(),
      reserveHealthKHR: z.number().finite(),
      channelShares: z
        .array(
          z.object({
            channel: z.string().min(1).max(32),
            grossKHR: z.number().finite(),
            sharePct: z.number().finite(),
          })
        )
        .max(12)
        .optional(),
    })
    .optional(),
  risk: z
    .object({
      concentrationScore: z.number().min(0).max(100),
      overThresholdCount: z.number().int().min(0),
      maxSingleLiabilityKHR: z.number().finite().min(0),
      topRecommendationsCount: z.number().int().min(0),
    })
    .optional(),
});

export const officialResultsQuerySchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  session: sessionIdSchema,
  force: z.enum(['0', '1', 'true', 'false']).optional(),
});

export interface ApiErrorEnvelope {
  ok: false;
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}

export function buildApiError(
  code: string,
  message: string,
  details?: unknown
): ApiErrorEnvelope {
  return {
    ok: false,
    error: details !== undefined ? { code, message, details } : { code, message },
  };
}
