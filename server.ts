import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { SessionId } from './src/types/pos.ts';
import {
  parseOfficialRssFeed,
  type OfficialResultsApiResponse,
} from './src/utils/officialResultsParser.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const FETCH_TIMEOUT_MS = 6000;
const LIVE_CACHE_TTL_MS = 5 * 60 * 1000;
const NEGATIVE_CACHE_TTL_MS = 30 * 1000;

const ALLOWED_FEED_HOSTS = new Set(['xskt.com.vn', 'www.xskt.com.vn']);

const OFFICIAL_FEED_SOURCES: Record<
  SessionId,
  { url: string; provider: string; label: string }
> = {
  PM_1630: {
    url: 'https://xskt.com.vn/rss-feed/mien-nam-xsmn.rss',
    provider: 'XSKT Official RSS (XSMN)',
    label: 'XSMN · 4:30 PM Southern',
  },
  EV_1830: {
    url: 'https://xskt.com.vn/rss-feed/mien-bac-xsmb.rss',
    provider: 'XSKT Official RSS (XSMB)',
    label: 'XSMB · 6:30 PM Northern',
  },
};

interface CacheEntry {
  expiresAt: number;
  payload: OfficialResultsApiResponse;
}

const resultsCache = new Map<string, CacheEntry>();

function getTodayCambodiaISO(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Phnom_Penh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function isValidIsoDate(val: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(val)) return false;
  const parsed = Date.parse(`${val}T00:00:00Z`);
  return Number.isFinite(parsed);
}

async function fetchAllowlistedFeed(urlString: string): Promise<string> {
  const parsedUrl = new URL(urlString);
  if (parsedUrl.protocol !== 'https:' || !ALLOWED_FEED_HOSTS.has(parsedUrl.hostname)) {
    throw new Error('Blocked request to non-allowlisted official feed host.');
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(parsedUrl.toString(), {
      method: 'GET',
      signal: controller.signal,
      headers: {
        'User-Agent': 'Generic-POS-Ledger/1.0 (+https://localhost)',
        Accept: 'application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8',
      },
    });
    if (!response.ok) {
      throw new Error(`Official feed returned HTTP ${response.status}.`);
    }
    return await response.text();
  } finally {
    clearTimeout(timeout);
  }
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.get('/api/results', async (req, res) => {
    const rawDate =
      typeof req.query.date === 'string' && req.query.date.trim()
        ? req.query.date.trim()
        : getTodayCambodiaISO();
    const rawSession =
      typeof req.query.session === 'string' && req.query.session.trim()
        ? req.query.session.trim()
        : 'PM_1630';
    const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';

    if (!isValidIsoDate(rawDate)) {
      res.status(400).json({ error: 'Invalid date parameter. Expected YYYY-MM-DD.' });
      return;
    }
    if (rawSession !== 'PM_1630' && rawSession !== 'EV_1830') {
      res.status(400).json({ error: 'Invalid session parameter. Expected PM_1630 or EV_1830.' });
      return;
    }

    const session: SessionId = rawSession;
    const cacheKey = `${rawDate}_${session}`;
    const now = Date.now();

    if (!forceRefresh) {
      const hit = resultsCache.get(cacheKey);
      if (hit && hit.expiresAt > now) {
        const cachedPayload: OfficialResultsApiResponse = hit.payload.record
          ? {
              ...hit.payload,
              status: 'CACHED',
              cached: true,
              record: {
                ...hit.payload.record,
                officialSourceMeta: hit.payload.record.officialSourceMeta
                  ? {
                      ...hit.payload.record.officialSourceMeta,
                      feedStatus: 'CACHED',
                      cached: true,
                    }
                  : {
                      provider: hit.payload.provider,
                      feedStatus: 'CACHED',
                      cached: true,
                      regionLabel: hit.payload.regionLabel,
                    },
              },
            }
          : {
              ...hit.payload,
              cached: true,
            };
        res.json(cachedPayload);
        return;
      }
    }

    const source = OFFICIAL_FEED_SOURCES[session];
    const fetchedAt = new Date().toISOString();

    try {
      const xml = await fetchAllowlistedFeed(source.url);
      const parsed = parseOfficialRssFeed(xml, rawDate, session, source.provider);

      if (!parsed || parsed.parsedCount === 0) {
        const unavailablePayload: OfficialResultsApiResponse = {
          status: 'UNAVAILABLE',
          drawDate: rawDate,
          session,
          fetchedAt,
          sourceLabel: source.label,
          provider: source.provider,
          cached: false,
          warning: `Official ${source.label} results for ${rawDate} are not published in the feed yet. You can enter numbers manually or use Paste S1.`,
        };
        resultsCache.set(cacheKey, {
          expiresAt: now + NEGATIVE_CACHE_TTL_MS,
          payload: unavailablePayload,
        });
        res.json(unavailablePayload);
        return;
      }

      const livePayload: OfficialResultsApiResponse = {
        status: 'LIVE',
        drawDate: rawDate,
        session,
        fetchedAt,
        sourceLabel: `${source.provider} · ${parsed.regionLabel}`,
        provider: source.provider,
        cached: false,
        regionLabel: parsed.regionLabel,
        parsedCount: parsed.parsedCount,
        totalSlots: parsed.totalSlots,
        ...(parsed.warnings.length > 0 ? { warning: parsed.warnings[0] } : {}),
        record: parsed.record,
      };

      resultsCache.set(cacheKey, {
        expiresAt: now + LIVE_CACHE_TTL_MS,
        payload: livePayload,
      });
      res.json(livePayload);
    } catch (error) {
      const msg =
        error instanceof Error && error.name === 'AbortError'
          ? 'Official results feed timed out.'
          : error instanceof Error
            ? error.message
            : 'Unable to reach official results feed.';

      const unavailablePayload: OfficialResultsApiResponse = {
        status: 'UNAVAILABLE',
        drawDate: rawDate,
        session,
        fetchedAt,
        sourceLabel: source.label,
        provider: source.provider,
        cached: false,
        warning: `${msg} Use manual grid entry or Paste S1 fallback.`,
      };
      res.json(unavailablePayload);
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
