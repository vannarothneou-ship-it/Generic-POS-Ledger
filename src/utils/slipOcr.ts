export type SlipOcrEngine = 'gemini-vision' | 'local-tesseract';

export interface SlipOcrResult {
  shorthandText: string;
  rawText: string;
  engine: SlipOcrEngine;
  lineCount: number;
}

export interface SlipOcrOptions {
  geminiApiKey?: string;
  onProgress?: (pct: number, statusLabel: string) => void;
}

const GEMINI_KEY_STORAGE = 'pos_ocr_gemini_key_v1';

export function getSavedGeminiOcrKey(): string {
  try {
    return typeof window !== 'undefined' ? (window.localStorage.getItem(GEMINI_KEY_STORAGE) ?? '') : '';
  } catch {
    return '';
  }
}

export function saveGeminiOcrKey(key: string): void {
  try {
    if (typeof window === 'undefined') return;
    const trimmed = key.trim();
    if (trimmed) {
      window.localStorage.setItem(GEMINI_KEY_STORAGE, trimmed);
    } else {
      window.localStorage.removeItem(GEMINI_KEY_STORAGE);
    }
  } catch {
    // ignore storage errors
  }
}

/**
 * Normalizes messy OCR text (printed or handwritten) into clean POS shorthand lines
 * compatible with `parseShorthandBatch` (e.g. `213x100B`, `11-500A`, `68-2000 lo`).
 */
export function normalizeOcrTextToShorthand(rawText: string): string {
  const rawLines = rawText
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  const cleanedLines: string[] = [];

  for (const original of rawLines) {
    let line = original
      // Normalize Unicode symbols & punctuation
      .replace(/[×✕✖*]/g, 'x')
      .replace(/[—–_=:]/g, '-')
      .replace(/[〜～]/g, '~')
      .replace(/[៛]/g, '')
      .replace(/\b(khr|riel|រៀល)\b/gi, '')
      .replace(/ឡូ/g, ' lo ')
      // Convert common OCR letter-for-digit confusions adjacent to digits
      .replace(/(?<=\d)[Oo](?=[\d\s\-x~,.]|$)/g, '0')
      .replace(/(?:^|(?<=[\s\-~]))[Oo](?=\d)/g, '0')
      .replace(/(?<=\d)[lI|](?=\d)/g, '1')
      .replace(/(?:^|(?<=[\s\-~]))[lI|](?=\d{1,2}\b)/g, '1')
      // Normalize "5k" -> "5000"
      .replace(/\b(\d+)\s*k\b/gi, (_, num) => `${Number(num) * 1000}`)
      // Remove thousands commas inside amounts (e.g. 5,000 -> 5000)
      .replace(/(\d),(\d{3})\b/g, '$1$2')
      .replace(/\s+/g, ' ')
      .trim();

    // Must contain at least one 2-digit or 3-digit lottery number to be considered a bet line
    if (!/\b\d{2,3}\b/.test(line)) continue;

    // Detect LO mode keyword
    const isLo = /\blo\b/i.test(line);
    if (isLo) {
      line = line.replace(/\blo\b/gi, '').replace(/\s+/g, ' ').trim();
    }

    // Normalize leading number / range / permutation + amount + optional posts
    // Pattern: <code: 12 | 213 | 213x | 10~19> <sep: - or space or x> <amount: $5 or 500> <optional posts: A B C D F I N>
    const match = line.match(
      /^(\d{2,3}(?:\s*~\s*\d{2,3})?\s*[xX]?)\s*(?:[-–]\s*|\s+)(\$?\d+(?:\.\d+)?\$?)(?:\s*([A-Za-z\s]+))?$/
    );

    if (match) {
      const code = match[1].replace(/\s+/g, '').replace(/X/g, 'x');
      let amount = match[2].trim();
      if (amount.startsWith('$')) {
        amount = `${amount.slice(1)}$`;
      }
      const rawPosts = (match[3] ?? '').replace(/[^A-Za-z]/g, '').toUpperCase();
      const validPosts = rawPosts
        .split('')
        .filter((ch) => 'ABCDFNI'.includes(ch))
        .join('');

      if (isLo) {
        cleanedLines.push(`${code}-${amount} lo`);
      } else if (validPosts) {
        cleanedLines.push(`${code}-${amount}${validPosts}`);
      } else {
        cleanedLines.push(`${code}-${amount}`);
      }
      continue;
    }

    // Compact pattern already like "213x100B" or "888-500BCD" or bare "542"
    const compactMatch = line.match(
      /^(\d{2,3}(?:~\d{2,3})?x?)(?:(-?)(\d+(?:\.\d+)?\$?)([ABCDFNI]{1,7})?)?$/i
    );
    if (compactMatch) {
      const code = compactMatch[1].replace(/X/g, 'x');
      const amt = compactMatch[3] ?? '';
      const posts = (compactMatch[4] ?? '').toUpperCase();
      if (amt) {
        const sep = code.endsWith('x') ? '' : '-';
        cleanedLines.push(isLo ? `${code}-${amt} lo` : `${code}${sep}${amt}${posts}`);
      } else {
        cleanedLines.push(isLo ? `${code} lo` : code);
      }
      continue;
    }

    // Fallback: keep cleaned line if it looks like a sequence of digits + bet
    cleanedLines.push(isLo ? `${line} lo` : line);
  }

  return cleanedLines.join('\n');
}

async function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('Failed to read image'));
    reader.readAsDataURL(blob);
  });
}

/**
 * Enhances a handwritten paper slip photo (upscale + grayscale + contrast stretch)
 * before feeding it to Tesseract.js for significantly better digit recognition.
 */
async function preprocessSlipImageForOcr(blob: Blob): Promise<Blob> {
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Unable to decode image'));
      el.src = url;
    });

    const natW = img.naturalWidth || img.width;
    const natH = img.naturalHeight || img.height;
    const targetMax = 1500;
    const scale = natW < 900 ? Math.min(2, targetMax / Math.max(natW, natH)) : Math.min(1, targetMax / Math.max(natW, natH));
    const w = Math.max(1, Math.round(natW * scale));
    const h = Math.max(1, Math.round(natH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return blob;

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);

    const imgData = ctx.getImageData(0, 0, w, h);
    const data = imgData.data;

    // Find min/max luminance for adaptive contrast stretching
    let minLum = 255;
    let maxLum = 0;
    for (let i = 0; i < data.length; i += 4) {
      const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      if (lum < minLum) minLum = lum;
      if (lum > maxLum) maxLum = lum;
    }
    const range = Math.max(1, maxLum - minLum);

    for (let i = 0; i < data.length; i += 4) {
      const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      const norm = ((lum - minLum) / range) * 255;
      // Gentle S-curve contrast boost to darken ink and whiten paper background
      const boosted = norm < 155 ? Math.max(0, norm * 0.72) : Math.min(255, norm * 1.15);
      data[i] = boosted;
      data[i + 1] = boosted;
      data[i + 2] = boosted;
    }
    ctx.putImageData(imgData, 0, 0);

    const processed = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/png', 0.95)
    );
    return processed ?? blob;
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function runGeminiVisionOcr(blob: Blob, apiKey: string): Promise<SlipOcrResult> {
  const dataUrl = await blobToDataUrl(blob);
  const commaIdx = dataUrl.indexOf(',');
  const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
  const mimeType = blob.type && blob.type.startsWith('image/') ? blob.type : 'image/jpeg';

  const prompt = [
    'You are an expert OCR reader for Cambodian/Vietnamese handwritten lottery slips.',
    'Extract EVERY bet line from this image and convert it strictly into POS shorthand format, ONE bet per line:',
    '- Normal bet: <number>-<amount><posts>  e.g. 11-500A, 888-500BCD, 68-2000',
    '- Permutation/reverse (x / ត្រឡប់ / đảo): <number>x<amount><posts>  e.g. 213x100B, 988x200CD',
    '- Range/sequence (អូស / kéo): <start>~<end>-<amount><posts>  e.g. 10~19-1000ABCD',
    '- Lo (ឡូ / bao lô): <number>-<amount> lo  e.g. 68-1000 lo',
    '- USD amounts end with $  e.g. 88-5$ABCD',
    '- Convert shorthand "k" to thousands (e.g. 5k -> 5000).',
    '- Valid posts are only letters from: A, B, C, D, F, I, N. Omit posts if not written.',
    '- Output ONLY the clean shorthand lines, NO explanations, NO markdown code fences, NO headers.',
  ].join('\n');

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey.trim())}`;
  const resp = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [
        {
          parts: [
            { text: prompt },
            { inline_data: { mime_type: mimeType, data: base64 } },
          ],
        },
      ],
      generationConfig: {
        temperature: 0.1,
        maxOutputTokens: 1024,
      },
    }),
  });

  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new Error(`Gemini Vision API error (${resp.status}): ${errText.slice(0, 160)}`);
  }

  const json = (await resp.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  const rawText =
    json.candidates?.[0]?.content?.parts
      ?.map((p) => p.text ?? '')
      .join('\n')
      .replace(/```[a-z]*\n?/gi, '')
      .replace(/```/g, '')
      .trim() ?? '';

  const shorthandText = normalizeOcrTextToShorthand(rawText);
  const lines = shorthandText.split('\n').filter(Boolean);
  return {
    shorthandText,
    rawText,
    engine: 'gemini-vision',
    lineCount: lines.length,
  };
}

async function runLocalTesseractOcr(
  blob: Blob,
  onProgress?: (pct: number, statusLabel: string) => void
): Promise<SlipOcrResult> {
  onProgress?.(10, 'Enhancing paper contrast...');
  const processedBlob = await preprocessSlipImageForOcr(blob);

  onProgress?.(25, 'Loading OCR engine...');
  const { createWorker } = await import('tesseract.js');
  const worker = await createWorker('eng', 1, {
    logger: (m) => {
      if (m.status === 'recognizing text' && typeof m.progress === 'number') {
        onProgress?.(Math.min(95, 35 + Math.round(m.progress * 60)), 'Reading numbers...');
      }
    },
  });

  try {
    await worker.setParameters({
      tessedit_char_whitelist: '0123456789xX-~$.:,= ABCDFNIloLOkK\n',
    });
    const { data } = await worker.recognize(processedBlob);
    const rawText = (data.text ?? '').trim();
    const shorthandText = normalizeOcrTextToShorthand(rawText);
    const lines = shorthandText.split('\n').filter(Boolean);
    onProgress?.(100, 'Done');
    return {
      shorthandText,
      rawText,
      engine: 'local-tesseract',
      lineCount: lines.length,
    };
  } finally {
    await worker.terminate();
  }
}

/**
 * Extracts lottery shorthand lines from a handwritten or printed slip image.
 * Uses Gemini Vision when an API key is configured for top handwriting accuracy,
 * and falls back automatically to offline browser Tesseract.js OCR.
 */
export async function extractSlipShorthandFromImage(
  blob: Blob,
  options: SlipOcrOptions = {}
): Promise<SlipOcrResult> {
  const apiKey = (options.geminiApiKey ?? getSavedGeminiOcrKey()).trim();
  if (apiKey) {
    options.onProgress?.(35, 'Reading handwriting with AI Vision...');
    try {
      const res = await runGeminiVisionOcr(blob, apiKey);
      options.onProgress?.(100, 'Done');
      return res;
    } catch (err) {
      // Fall back to local OCR if Gemini fails (e.g. offline or invalid key)
      console.warn('Gemini Vision OCR failed, falling back to local OCR:', err);
      options.onProgress?.(20, 'AI unavailable — switching to offline OCR...');
    }
  }
  return runLocalTesseractOcr(blob, options.onProgress);
}
