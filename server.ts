import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { SessionId } from './src/types/pos.ts';
import {
  computeResultsCacheControl,
  getOfficialResults,
  isDateInAllowedRange,
  todayPhnomPenh,
} from './server/officialResultsService.ts';
import aiSummaryHandler from './server/aiSummaryHandler.ts';
import invoiceSealHandler from './server/invoiceSealHandler.ts';
import fxRateHandler from './server/fxRateHandler.ts';
import telegramClosingHandler from './server/telegramClosingHandler.ts';
import telegramResultBotHandler, {
  maybeAutoPostCompletedResult,
} from './server/telegramResultBotHandler.ts';
import telegramCustomerWebhookHandler from './server/telegramCustomerWebhookHandler.ts';
import telegramAdminWebhookHandler from './server/telegramAdminWebhookHandler.ts';
import bakongVerifyHandler from './server/bakongVerifyHandler.ts';
import evaluateWinnersHandler from './server/evaluateWinnersHandler.ts';
import adminMarkPaidHandler from './server/adminMarkPaidHandler.ts';
import adminBotHealthHandler from './server/adminBotHealthHandler.ts';
import { derivePostsFromRegions } from './src/utils/settlementEngine.ts';
import { buildApiError, officialResultsQuerySchema } from './src/utils/apiValidation.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

function isValidIsoDate(val: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(val)) return false;
  return Number.isFinite(Date.parse(`${val}T00:00:00Z`));
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive, nosnippet');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()');
    res.setHeader(
      'Content-Security-Policy-Report-Only',
      "default-src 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' blob:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob:; connect-src 'self' https://*.supabase.co wss://*.supabase.co https://cdn.jsdelivr.net https://tessdata.projectnaptha.com; worker-src 'self' blob:; frame-ancestors 'none'; base-uri 'self'; object-src 'none'"
    );
    next();
  });
  app.use(express.json({ limit: '5mb' }));

  app.get('/api/health', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true });
  });

  app.post('/api/ai-summary', async (req, res) => {
    await aiSummaryHandler(req, res);
  });

  app.post('/api/invoice-seal', async (req, res) => {
    await invoiceSealHandler(req, res);
  });

  app.get('/api/fx-rate', async (req, res) => {
    await fxRateHandler(req, res);
  });

  app.post('/api/telegram-closing', async (req, res) => {
    await telegramClosingHandler(req, res);
  });

  app.all('/api/telegram-result-bot', async (req, res) => {
    await telegramResultBotHandler(req, res);
  });

  app.post('/api/webhooks/telegram-customer', async (req, res) => {
    await telegramCustomerWebhookHandler(req, res);
  });

  app.post('/api/webhooks/telegram-admin', async (req, res) => {
    await telegramAdminWebhookHandler(req, res);
  });

  app.post('/api/telegram-customer', async (req, res) => {
    await telegramCustomerWebhookHandler(req, res);
  });

  app.post('/api/telegram-admin', async (req, res) => {
    await telegramAdminWebhookHandler(req, res);
  });

  app.post('/api/bakong/verify', async (req, res) => {
    await bakongVerifyHandler(req, res);
  });

  app.post('/api/agents/evaluate-winners', async (req, res) => {
    await evaluateWinnersHandler(req, res);
  });

  app.post('/api/admin/tickets/:id/mark-paid', async (req, res) => {
    await adminMarkPaidHandler(req, res);
  });

  app.all('/api/admin/bot-health', async (req, res) => {
    await adminBotHealthHandler(req, res);
  });

  app.get('/api/results', async (req, res) => {
    const rawDate =
      typeof req.query.date === 'string' && req.query.date.trim()
        ? req.query.date.trim()
        : todayPhnomPenh();
    const rawSession =
      typeof req.query.session === 'string' && req.query.session.trim()
        ? req.query.session.trim()
        : 'PM_1630';
    const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';

    const parsedQuery = officialResultsQuerySchema.safeParse({
      date: rawDate,
      session: rawSession,
    });
    if (!parsedQuery.success || !isValidIsoDate(rawDate)) {
      res.status(400).json(
        buildApiError(
          'INVALID_QUERY',
          'Invalid date or session parameter. Expected YYYY-MM-DD and a valid session id.'
        )
      );
      return;
    }
    if (!isDateInAllowedRange(rawDate)) {
      res.status(400).json(
        buildApiError(
          'INVALID_DATE_RANGE',
          'Date parameter is outside the allowed historical/future range.'
        )
      );
      return;
    }
    try {
      let payload = await getOfficialResults({
        date: rawDate,
        session: rawSession as SessionId,
        refresh: forceRefresh,
      });

      // Optional local dev upstream proxy — only when RESULTS_UPSTREAM_URL is explicitly configured
      const configuredUpstream = process.env.RESULTS_UPSTREAM_URL?.trim();
      if (payload.status === 'UNAVAILABLE' && !rawSession.startsWith('KH_OLD_') && configuredUpstream) {
        const upstreamBase = configuredUpstream.replace(/\/+$/, '');
        try {
          const qs = new URLSearchParams({
            date: rawDate,
            session: rawSession,
            ...(forceRefresh ? { refresh: '1' } : {}),
          });
          const upstreamRes = await fetch(`${upstreamBase}/api/results?${qs.toString()}`, {
            headers: { Accept: 'application/json' },
            signal: AbortSignal.timeout(10_000),
          });
          if (upstreamRes.ok) {
            const upstreamJson = (await upstreamRes.json()) as typeof payload;
            if (upstreamJson && upstreamJson.status !== 'UNAVAILABLE' && upstreamJson.record) {
              if (upstreamJson.record.regions) {
                upstreamJson.record.posts = derivePostsFromRegions(
                  upstreamJson.record.regions,
                  rawSession as SessionId,
                  {},
                  upstreamJson.record.activeMainRegionId ?? 'S1'
                );
              }
              payload = upstreamJson;
            }
          }
        } catch {
          // Keep original UNAVAILABLE payload if upstream proxy is also unreachable
        }
      }

      let cacheControl = computeResultsCacheControl(payload, rawDate);
      if (payload.status === 'LIVE' && payload.complete === true && payload.record) {
        const autoStatus = await Promise.race([
          maybeAutoPostCompletedResult({
            date: rawDate,
            session: rawSession as SessionId,
            payload,
          }),
          new Promise<'failed'>((resolve) => setTimeout(() => resolve('failed'), 3_500)),
        ]);
        payload.telegramAutoStatus = autoStatus;
        if (autoStatus === 'observing') {
          cacheControl = 'no-store';
        }
      }

      res.setHeader('Cache-Control', cacheControl);
      res.json(payload);
    } catch (error) {
      res.setHeader('Cache-Control', 'no-store');
      res.status(502).json({
        error:
          error instanceof Error
            ? `Official results feed unavailable: ${error.message}`
            : 'Official results feed unavailable.',
      });
    }
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/')) {
        next();
        return;
      }
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
