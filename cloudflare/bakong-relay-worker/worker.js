/**
 * Hardened Bakong KHQR Relay Worker
 *
 * Routes MD5 verification calls from Vercel through a Cambodia-reachable HTTPS endpoint
 * to NBC Bakong Open API (`https://api-bakong.nbc.gov.kh/v1/check_transaction_by_md5`).
 *
 * Required Wrangler Secrets:
 *   - RELAY_AUTH_TOKEN : shared secret matching BAKONG_API_TOKEN (or dedicated relay bearer)
 *   - NBC_BAKONG_TOKEN : live NBC Bakong Open API bearer token
 */

const NBC_CHECK_MD5_URL = 'https://api-bakong.nbc.gov.kh/v1/check_transaction_by_md5';
const MD5_REGEX = /^[a-f0-9]{32}$/;

async function timingSafeEqualText(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false;
  const enc = new TextEncoder();
  const [ha, hb] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(a)),
    crypto.subtle.digest('SHA-256', enc.encode(b)),
  ]);
  const va = new Uint8Array(ha);
  const vb = new Uint8Array(hb);
  let diff = a.length ^ b.length;
  for (let i = 0; i < va.length; i += 1) {
    diff |= va[i] ^ vb[i];
  }
  return diff === 0;
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

export default {
  async fetch(request, env) {
    if (request.method !== 'POST') {
      return jsonResponse({ responseCode: 1, responseMessage: 'Method not allowed' }, 405);
    }

    const expectedRelaySecret = (env.RELAY_AUTH_TOKEN || '').trim();
    const nbcToken = (env.NBC_BAKONG_TOKEN || '').trim();
    if (!expectedRelaySecret || !nbcToken) {
      return jsonResponse({ responseCode: 1, responseMessage: 'Relay secrets not configured' }, 503);
    }

    const authHeader = request.headers.get('Authorization') || '';
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    const providedToken = match ? match[1].trim() : '';

    if (!(await timingSafeEqualText(providedToken, expectedRelaySecret))) {
      return jsonResponse({ responseCode: 1, responseMessage: 'Unauthorized relay token' }, 401);
    }

    let body;
    try {
      body = await request.json();
    } catch {
      return jsonResponse({ responseCode: 1, responseMessage: 'Malformed JSON body' }, 400);
    }

    const md5 = String(body?.md5 || '').trim().toLowerCase();
    if (!MD5_REGEX.test(md5)) {
      return jsonResponse({ responseCode: 1, responseMessage: 'Invalid 32-char lowercase MD5' }, 400);
    }

    try {
      const upstream = await fetch(NBC_CHECK_MD5_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: `Bearer ${nbcToken}`,
        },
        body: JSON.stringify({ md5 }),
      });

      const payload = await upstream.text();
      return new Response(payload, {
        status: upstream.status,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    } catch {
      return jsonResponse({ responseCode: 1, responseMessage: 'NBC Bakong upstream unreachable' }, 502);
    }
  },
};
