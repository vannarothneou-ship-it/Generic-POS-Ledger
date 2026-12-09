// Optional serverless Gemini REST API executive summary endpoint.
// Enforces strict input validation and fails gracefully to local deterministic mode
// when GEMINI_API_KEY is unset.
const VALID_LANGS = new Set(['EN', 'KM', 'BILINGUAL']);
const VALID_SESSIONS = new Set(['PM_1630', 'EV_1830']);

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  if (req.method !== 'POST') {
    res.status(405).json({
      ok: false,
      error: { code: 'METHOD_NOT_ALLOWED', message: 'Only POST is allowed.' },
    });
    return;
  }

  if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
    res.status(400).json({
      ok: false,
      error: { code: 'INVALID_BODY', message: 'Expected a JSON object payload.' },
    });
    return;
  }

  const body = req.body;
  const lang = typeof body.lang === 'string' && VALID_LANGS.has(body.lang) ? body.lang : 'KM';
  if (body.selectedSession !== undefined && !VALID_SESSIONS.has(body.selectedSession)) {
    res.status(400).json({
      ok: false,
      error: { code: 'INVALID_SESSION', message: 'Expected PM_1630 or EV_1830.' },
    });
    return;
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    res.status(200).json({ ok: true, source: 'local', summary: '' });
    return;
  }

  const serializedMetrics = JSON.stringify({
    insights: body.insights ?? null,
    risk: body.risk ?? null,
  });
  if (serializedMetrics.length > 16_000) {
    res.status(413).json({
      ok: false,
      error: { code: 'PAYLOAD_TOO_LARGE', message: 'Metrics payload exceeds 16 KB limit.' },
    });
    return;
  }

  const prompt = [
    'You are a concise financial risk analyst for a KHR/USD POS & Lottery Ledger.',
    'Summarize these anonymized operator metrics in 2-3 clear sentences.',
    'Do NOT predict future draw numbers; focus only on margin, payout ratio, reserve health, and risk concentration.',
    `Language mode: ${lang} (if BILINGUAL, give 1 short EN sentence + 1 short Khmer sentence).`,
    `Metrics JSON: ${serializedMetrics}`,
  ].join('\n');

  try {
    const resp = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.2, maxOutputTokens: 220 },
        }),
      }
    );
    if (!resp.ok) {
      res.status(200).json({ ok: true, source: 'local', summary: '' });
      return;
    }
    const json = await resp.json();
    const text = json?.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
    res.status(200).json({ ok: true, source: text ? 'gemini' : 'local', summary: text.trim() });
  } catch {
    res.status(200).json({ ok: true, source: 'local', summary: '' });
  }
}
