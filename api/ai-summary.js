// Optional serverless Gemini REST API executive summary endpoint.
// Fails gracefully to local deterministic mode when GEMINI_API_KEY is unset.
export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }

  const apiKey = process.env.GEMINI_API_KEY;
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  if (!apiKey) {
    res.status(200).json({ source: 'local', summary: '' });
    return;
  }

  const prompt = [
    'You are a concise financial risk analyst for a KHR/USD POS & Lottery Ledger.',
    'Summarize these anonymized operator metrics in 2-3 clear sentences.',
    'Do NOT predict future draw numbers; focus only on margin, payout ratio, reserve health, and risk concentration.',
    `Language mode: ${body.lang || 'EN'} (if BILINGUAL, give 1 short EN sentence + 1 short Khmer sentence).`,
    `Metrics JSON: ${JSON.stringify({ insights: body.insights, risk: body.risk })}`,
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
      res.status(200).json({ source: 'local', summary: '' });
      return;
    }
    const json = await resp.json();
    const text = json?.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
    res.status(200).json({ source: text ? 'gemini' : 'local', summary: text.trim() });
  } catch {
    res.status(200).json({ source: 'local', summary: '' });
  }
}
