import { deflateSync, inflateSync } from 'node:zlib';
import {
  ABCD_POSTS,
  getSessionPosts,
  isDaytimeVnSession,
  isKhmerSession,
  isSession12Lo,
  POST_LABELS,
  SESSION_CONFIGS,
  type PostId,
  type SessionId,
  type WindowReferenceRecord,
} from '../src/types/pos.ts';
import { EV_SEQUENCE_SLOTS } from '../src/utils/settlementEngine.ts';
import type { TelegramImageLayout } from '../src/utils/telegramCaption.ts';
import {
  KHMER_HEADER_MASK,
  SLIP_FONT_METRICS,
  SLIP_GLYPHS,
  type SlipVectorGlyph,
} from './slipFontData.ts';

type Rgb = readonly [number, number, number];

const COLOR_WHITE: Rgb = [255, 255, 255];
const COLOR_HEADER_BG: Rgb = [248, 250, 252]; // #f8fafc
const COLOR_BORDER_INNER: Rgb = [51, 65, 85]; // #334155
const COLOR_BORDER_OUTER: Rgb = [30, 41, 59]; // #1e293b
const COLOR_TEXT_PRIMARY: Rgb = [15, 23, 42]; // #0f172a
const COLOR_TEXT_MUTED: Rgb = [51, 65, 85]; // #334155
const COLOR_KHMER_BLUE: Rgb = [3, 105, 161]; // #0369a1

interface RasterGlyphBitmap {
  w: number;
  h: number;
  ox: number;
  oy: number;
  alpha: Uint8Array;
}

interface EdgeSeg {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  dir: number;
}

// ── PNG Encoder (100% Pure Node via node:zlib, zero native deps) ─────────────

const CRC_TABLE = (() => {
  const tbl = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    tbl[n] = c >>> 0;
  }
  return tbl;
})();

function crc32(buf: Uint8Array, offset = 0, length = buf.length - offset): number {
  let c = 0xffffffff;
  const end = offset + length;
  for (let i = offset; i < end; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type: string, data: Uint8Array): Buffer {
  const out = Buffer.allocUnsafe(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 4, 'ascii');
  if (data.length > 0) {
    out.set(data, 8);
  }
  const crc = crc32(out, 4, 4 + data.length);
  out.writeUInt32BE(crc, 8 + data.length);
  return out;
}

function encodeRgbPng(width: number, height: number, rgb: Uint8Array): Buffer {
  const stride = width * 3;
  const filtered = Buffer.allocUnsafe(height * (stride + 1));

  // Sub filter (type 1): uniform white/gray/text runs compress very tightly & fast
  for (let y = 0; y < height; y++) {
    const srcRow = y * stride;
    const dstRow = y * (stride + 1);
    filtered[dstRow] = 1; // Filter type = Sub
    filtered[dstRow + 1] = rgb[srcRow];
    filtered[dstRow + 2] = rgb[srcRow + 1];
    filtered[dstRow + 3] = rgb[srcRow + 2];
    for (let i = 3; i < stride; i++) {
      filtered[dstRow + 1 + i] = (rgb[srcRow + i] - rgb[srcRow + i - 3]) & 0xff;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const compressed = deflateSync(filtered, { level: 6 });
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return Buffer.concat([
    sig,
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', compressed),
    makePngChunk('IEND', Buffer.alloc(0)),
  ]);
}

// ── TrueType Quadratic Bezier Contour Flattener & Anti-Aliased Rasterizer ────

function flattenGlyphToEdges(
  glyph: SlipVectorGlyph,
  scaleX: number,
  scaleY: number
): EdgeSeg[] {
  const edges: EdgeSeg[] = [];

  const addSeg = (ax: number, ay: number, bx: number, by: number) => {
    if (Math.abs(ay - by) < 1e-6) return;
    if (ay < by) {
      edges.push({ x0: ax, y0: ay, x1: bx, y1: by, dir: 1 });
    } else {
      edges.push({ x0: bx, y0: by, x1: ax, y1: ay, dir: -1 });
    }
  };

  const addQuad = (
    p0x: number,
    p0y: number,
    cx: number,
    cy: number,
    p1x: number,
    p1y: number
  ) => {
    const dist =
      Math.hypot(cx - p0x, cy - p0y) + Math.hypot(p1x - cx, p1y - cy);
    const steps = Math.max(4, Math.min(14, Math.ceil(dist / 3)));
    let prevX = p0x;
    let prevY = p0y;
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const mt = 1 - t;
      const nx = mt * mt * p0x + 2 * mt * t * cx + t * t * p1x;
      const ny = mt * mt * p0y + 2 * mt * t * cy + t * t * p1y;
      addSeg(prevX, prevY, nx, ny);
      prevX = nx;
      prevY = ny;
    }
  };

  for (const contour of glyph.c) {
    const n = contour.length;
    if (n < 2) continue;

    // Expand implicit on-curve midpoints between consecutive off-curve control points
    const pts: Array<{ x: number; y: number; on: boolean }> = [];
    for (let i = 0; i < n; i++) {
      const curr = contour[i];
      const next = contour[(i + 1) % n];
      const cx = curr[0] * scaleX;
      const cy = -curr[1] * scaleY; // Flip font Y-up to canvas Y-down
      const on = curr[2] === 1;
      pts.push({ x: cx, y: cy, on });
      if (!on && next[2] === 0) {
        const nx = next[0] * scaleX;
        const ny = -next[1] * scaleY;
        pts.push({ x: (cx + nx) * 0.5, y: (cy + ny) * 0.5, on: true });
      }
    }

    // Rotate so we start at an on-curve point
    let startIdx = pts.findIndex((p) => p.on);
    if (startIdx < 0) {
      // Pure off-curve closed contour (e.g. bullet circle): insert midpoint before 0
      const pLast = pts[pts.length - 1];
      const pFirst = pts[0];
      pts.unshift({
        x: (pLast.x + pFirst.x) * 0.5,
        y: (pLast.y + pFirst.y) * 0.5,
        on: true,
      });
      startIdx = 0;
    }

    const total = pts.length;
    let idx = 0;
    let curr = pts[startIdx];
    while (idx < total) {
      const next = pts[(startIdx + idx + 1) % total];
      if (next.on) {
        addSeg(curr.x, curr.y, next.x, next.y);
        curr = next;
        idx += 1;
      } else {
        const after = pts[(startIdx + idx + 2) % total];
        addQuad(curr.x, curr.y, next.x, next.y, after.x, after.y);
        curr = after;
        idx += 2;
      }
    }
  }

  return edges;
}

const glyphBitmapCache = new Map<string, RasterGlyphBitmap>();
const MAX_GLYPH_CACHE = 800;

function rasterizeGlyph(
  ch: string,
  scaleX: number,
  scaleY: number
): RasterGlyphBitmap | null {
  const glyph = SLIP_GLYPHS[ch];
  if (!glyph || glyph.c.length === 0) return null;

  const qSx = Math.round(scaleX * 10_000);
  const qSy = Math.round(scaleY * 10_000);
  const key = `${ch}:${qSx}:${qSy}`;
  const cached = glyphBitmapCache.get(key);
  if (cached) return cached;

  const edges = flattenGlyphToEdges(glyph, scaleX, scaleY);
  if (edges.length === 0) return null;

  const minX = Math.floor(glyph.b[0] * scaleX) - 1;
  const maxX = Math.ceil(glyph.b[2] * scaleX) + 1;
  const minY = Math.floor(-glyph.b[3] * scaleY) - 1;
  const maxY = Math.ceil(-glyph.b[1] * scaleY) + 1;
  const w = Math.max(1, maxX - minX + 1);
  const h = Math.max(1, maxY - minY + 1);

  const alpha = new Uint8Array(w * h);
  const SUPERSAMPLE_Y = 4;
  const invSamples = 1 / SUPERSAMPLE_Y;
  const rowCov = new Float32Array(w);
  const crossings: Array<{ x: number; dir: number }> = [];

  for (let py = 0; py < h; py++) {
    rowCov.fill(0);
    const worldYBase = minY + py;

    for (let s = 0; s < SUPERSAMPLE_Y; s++) {
      const sy = worldYBase + (s + 0.5) * invSamples;
      crossings.length = 0;

      for (let i = 0; i < edges.length; i++) {
        const e = edges[i];
        if (sy >= e.y0 && sy < e.y1) {
          const t = (sy - e.y0) / (e.y1 - e.y0);
          crossings.push({ x: e.x0 + t * (e.x1 - e.x0), dir: e.dir });
        }
      }

      if (crossings.length < 2) continue;
      crossings.sort((a, b) => a.x - b.x);

      let winding = 0;
      let spanStart = 0;
      for (let i = 0; i < crossings.length; i++) {
        const prevW = winding;
        winding += crossings[i].dir;
        if (prevW === 0 && winding !== 0) {
          spanStart = crossings[i].x;
        } else if (prevW !== 0 && winding === 0) {
          const spanEnd = crossings[i].x;
          if (spanEnd <= spanStart) continue;
          const lx0 = spanStart - minX;
          const lx1 = spanEnd - minX;
          const ix0 = Math.max(0, Math.floor(lx0));
          const ix1 = Math.min(w - 1, Math.floor(lx1));
          for (let px = ix0; px <= ix1; px++) {
            const cov = Math.min(px + 1, lx1) - Math.max(px, lx0);
            if (cov > 0) {
              rowCov[px] += cov * invSamples;
            }
          }
        }
      }
    }

    const rowOff = py * w;
    for (let px = 0; px < w; px++) {
      const v = rowCov[px];
      if (v > 0) {
        alpha[rowOff + px] = v >= 1 ? 255 : Math.round(v * 255);
      }
    }
  }

  const result: RasterGlyphBitmap = { w, h, ox: minX, oy: minY, alpha };
  if (glyphBitmapCache.size >= MAX_GLYPH_CACHE) {
    glyphBitmapCache.clear();
  }
  glyphBitmapCache.set(key, result);
  return result;
}

// ── Lazy-decoded Khmer Header Alpha Mask ("លទ្ធផលឆ្នោតខ្មែរ") ───────────────

let decodedKhmerHeaderAlpha: Uint8Array | null = null;
function getKhmerHeaderAlpha(): Uint8Array {
  if (!decodedKhmerHeaderAlpha) {
    decodedKhmerHeaderAlpha = new Uint8Array(
      inflateSync(Buffer.from(KHMER_HEADER_MASK.deflatedBase64, 'base64'))
    );
  }
  return decodedKhmerHeaderAlpha;
}

// ── Pure-JS 2D Surface Matching Canvas Primitives ────────────────────────────

class RasterSurface {
  readonly width: number;
  readonly height: number;
  readonly rgb: Uint8Array;

  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.rgb = new Uint8Array(width * height * 3);
    this.rgb.fill(255);
  }

  fillRect(x: number, y: number, w: number, h: number, color: Rgb): void {
    const x0 = Math.max(0, Math.round(x));
    const y0 = Math.max(0, Math.round(y));
    const x1 = Math.min(this.width, Math.round(x + w));
    const y1 = Math.min(this.height, Math.round(y + h));
    if (x1 <= x0 || y1 <= y0) return;

    const [r, g, b] = color;
    const stride = this.width * 3;
    for (let py = y0; py < y1; py++) {
      let off = py * stride + x0 * 3;
      const end = py * stride + x1 * 3;
      while (off < end) {
        this.rgb[off] = r;
        this.rgb[off + 1] = g;
        this.rgb[off + 2] = b;
        off += 3;
      }
    }
  }

  strokeRect(x: number, y: number, w: number, h: number, lineWidth: number, color: Rgb): void {
    const lw = Math.max(1, Math.round(lineWidth));
    const half = Math.floor(lw / 2);
    // Top, Bottom, Left, Right borders
    this.fillRect(x - half, y - half, w + lw, lw, color);
    this.fillRect(x - half, y + h - half, w + lw, lw, color);
    this.fillRect(x - half, y - half, lw, h + lw, color);
    this.fillRect(x + w - half, y - half, lw, h + lw, color);
  }

  drawCell(x: number, y: number, w: number, h: number, bg?: Rgb): void {
    if (bg) {
      this.fillRect(x, y, w, h, bg);
    }
    this.strokeRect(x, y, w, h, 2, COLOR_BORDER_INNER);
  }

  private blendPixel(px: number, py: number, alpha: number, color: Rgb): void {
    if (px < 0 || px >= this.width || py < 0 || py >= this.height || alpha <= 0) return;
    const off = (py * this.width + px) * 3;
    if (alpha >= 255) {
      this.rgb[off] = color[0];
      this.rgb[off + 1] = color[1];
      this.rgb[off + 2] = color[2];
      return;
    }
    const a = alpha / 255;
    const inv = 1 - a;
    this.rgb[off] = Math.round(this.rgb[off] * inv + color[0] * a);
    this.rgb[off + 1] = Math.round(this.rgb[off + 1] * inv + color[1] * a);
    this.rgb[off + 2] = Math.round(this.rgb[off + 2] * inv + color[2] * a);
  }

  drawCenteredText(
    text: string,
    x: number,
    y: number,
    w: number,
    h: number,
    fontPx: number,
    color: Rgb = COLOR_TEXT_PRIMARY
  ): void {
    if (!text) return;
    const baseScale = fontPx / SLIP_FONT_METRICS.unitsPerEm;
    let totalAdv = 0;
    let minY = Infinity;
    let maxY = -Infinity;

    for (const ch of text) {
      const g = SLIP_GLYPHS[ch] ?? SLIP_GLYPHS[' '];
      totalAdv += g.a;
      if (g.c.length > 0) {
        if (g.b[1] < minY) minY = g.b[1];
        if (g.b[3] > maxY) maxY = g.b[3];
      }
    }

    const rawWidth = totalAdv * baseScale;
    const maxAllowedW = Math.max(12, w - 10);
    const squeezeX = rawWidth > maxAllowedW ? maxAllowedW / rawWidth : 1;
    const scaleX = baseScale * squeezeX;
    const scaleY = baseScale;

    const drawnW = totalAdv * scaleX;
    const startX = x + (w - drawnW) / 2;

    // Exact optical vertical centering matching Canvas actualBoundingBoxAscent/Descent
    const ascent = Number.isFinite(maxY) ? maxY * scaleY : fontPx * 0.72;
    const descent = Number.isFinite(minY) ? -minY * scaleY : 0;
    const baselineY = y + h / 2 + (ascent - descent) / 2;

    let cursorX = startX;
    for (const ch of text) {
      const g = SLIP_GLYPHS[ch] ?? SLIP_GLYPHS[' '];
      const bmp = rasterizeGlyph(ch, scaleX, scaleY);
      if (bmp) {
        const destX0 = Math.round(cursorX) + bmp.ox;
        const destY0 = Math.round(baselineY) + bmp.oy;
        for (let gy = 0; gy < bmp.h; gy++) {
          const py = destY0 + gy;
          if (py < 0 || py >= this.height) continue;
          const rowOff = gy * bmp.w;
          for (let gx = 0; gx < bmp.w; gx++) {
            const a = bmp.alpha[rowOff + gx];
            if (a > 0) {
              this.blendPixel(destX0 + gx, py, a, color);
            }
          }
        }
      }
      cursorX += g.a * scaleX;
    }
  }

  drawKhmerHeaderTitle(x: number, y: number, w: number, h: number, color: Rgb): void {
    const mask = getKhmerHeaderAlpha();
    const mw = KHMER_HEADER_MASK.width;
    const mh = KHMER_HEADER_MASK.height;
    const scale = Math.min((w - 12) / mw, h / mh);
    const dstW = Math.max(1, Math.round(mw * scale));
    const dstH = Math.max(1, Math.round(mh * scale));
    const ox = Math.round(x + (w - dstW) / 2);
    const oy = Math.round(y + (h - dstH) / 2);

    for (let dy = 0; dy < dstH; dy++) {
      const sy = ((dy + 0.5) * mh) / dstH - 0.5;
      const iy0 = Math.max(0, Math.min(mh - 1, Math.floor(sy)));
      const iy1 = Math.max(0, Math.min(mh - 1, iy0 + 1));
      const fy = Math.max(0, sy - iy0);
      for (let dx = 0; dx < dstW; dx++) {
        const sx = ((dx + 0.5) * mw) / dstW - 0.5;
        const ix0 = Math.max(0, Math.min(mw - 1, Math.floor(sx)));
        const ix1 = Math.max(0, Math.min(mw - 1, ix0 + 1));
        const fx = Math.max(0, sx - ix0);

        const a00 = mask[iy0 * mw + ix0];
        const a10 = mask[iy0 * mw + ix1];
        const a01 = mask[iy1 * mw + ix0];
        const a11 = mask[iy1 * mw + ix1];
        const top = a00 + (a10 - a00) * fx;
        const bot = a01 + (a11 - a01) * fx;
        const a = Math.round(top + (bot - top) * fy);
        if (a > 0) {
          this.blendPixel(ox + dx, oy + dy, a, color);
        }
      }
    }
  }

  copyRect(srcX: number, srcY: number, w: number, h: number, dstX: number, dstY: number): void {
    const sx = Math.max(0, Math.round(srcX));
    const sy = Math.max(0, Math.round(srcY));
    const dx = Math.max(0, Math.round(dstX));
    const dy = Math.max(0, Math.round(dstY));
    const cw = Math.min(Math.round(w), this.width - sx, this.width - dx);
    const ch = Math.min(Math.round(h), this.height - sy, this.height - dy);
    if (cw <= 0 || ch <= 0) return;

    const stride = this.width * 3;
    const rowBytes = cw * 3;
    for (let row = 0; row < ch; row++) {
      const sOff = (sy + row) * stride + sx * 3;
      const dOff = (dy + row) * stride + dx * 3;
      this.rgb.copyWithin(dOff, sOff, sOff + rowBytes);
    }
  }

  toPngBuffer(): Buffer {
    return encodeRgbPng(this.width, this.height, this.rgb);
  }
}

// ── Slip Layout Renderer (Exact Parity with src/utils/a4PdfGenerator.ts) ─────

function formatShortDate(isoDate: string): string {
  const parts = isoDate.split('-');
  if (parts.length === 3) {
    return `${parts[2]}-${parts[1]}-${parts[0].slice(-2)}`;
  }
  return isoDate;
}

function resolveSlipBottomPosts(session: SessionId, record: WindowReferenceRecord): PostId[] {
  if (session === 'PM_1630') {
    const base = getSessionPosts('PM_1630').filter((p) => p !== 'A');
    const extras: PostId[] = ['N', 'K', 'P', 'O', 'Z'].filter((p) => {
      const c = record.posts?.[p as PostId];
      return Boolean(c?.twoDigit || c?.threeDigit);
    }) as PostId[];
    return extras.length > 0 ? [...base, ...extras] : base;
  }
  return getSessionPosts(session).filter((p) => p !== 'A');
}

function drawSingleSlipColumn(
  surface: RasterSurface,
  x0: number,
  y0: number,
  colW: number,
  colH: number,
  dateISO: string,
  session: SessionId,
  record: WindowReferenceRecord
): void {
  const shortDate = formatShortDate(dateISO);
  const timeCompact = SESSION_CONFIGS[session].windowTimeLabel.replace(/\s+/g, '');
  const headerText = `${shortDate}  ${timeCompact}`;
  const isKhmer = isKhmerSession(session);
  const isDaytimeVn = isDaytimeVnSession(session);
  const is12Lo = isSession12Lo(session);
  const mainRegionId = record.activeMainRegionId || 'S1';
  const mainTiers = record.regions?.[mainRegionId]?.tiers ?? record.regions?.S1?.tiers;
  const slipBottomPosts = resolveSlipBottomPosts(session, record);

  if (isKhmer) {
    const headerH = 156;
    surface.drawCell(x0, y0, colW, headerH, COLOR_HEADER_BG);
    surface.drawKhmerHeaderTitle(x0, y0 + 12, colW, 70, COLOR_KHMER_BLUE);
    surface.drawCenteredText(headerText, x0, y0 + 84, colW, 62, 42, COLOR_TEXT_PRIMARY);

    const rowH = (colH - headerH) / 4;
    const c1 = colW * 0.19;
    const c2 = colW * 0.36;
    const c3 = colW - c1 - c2;

    ABCD_POSTS.forEach((post, idx) => {
      const ry = y0 + headerH + idx * rowH;
      const code = record.posts?.[post];
      surface.drawCell(x0, ry, c1, rowH);
      surface.drawCell(x0 + c1, ry, c2, rowH);
      surface.drawCell(x0 + c1 + c2, ry, c3, rowH);
      surface.drawCenteredText(post, x0, ry, c1, rowH, 83, COLOR_KHMER_BLUE);
      surface.drawCenteredText(code?.twoDigit || '••', x0 + c1, ry, c2, rowH, 107);
      surface.drawCenteredText(code?.threeDigit || '•••', x0 + c1 + c2, ry, c3, rowH, 107);
    });
  } else if (isDaytimeVn) {
    const groups = is12Lo
      ? [
          { label: '200N', vals: [mainTiers?.tier6?.[0] ?? '', mainTiers?.tier6?.[1] ?? ''], ph: '••••' },
          { label: '500N', vals: [mainTiers?.tier6?.[2] ?? '', mainTiers?.tier5?.[0] ?? ''], ph: '••••' },
          { label: '1,5Tr', vals: Array.from({ length: 7 }, (_, i) => mainTiers?.tier4?.[i] ?? ''), ph: '•••••' },
          { label: '5Tr', vals: [mainTiers?.tier3?.[0] ?? ''], ph: '•••••' },
        ]
      : [
          { label: '200N', vals: [mainTiers?.tier6?.[0] ?? '', mainTiers?.tier6?.[1] ?? ''], ph: '••••' },
          { label: '500N', vals: [mainTiers?.tier6?.[2] ?? '', mainTiers?.tier5?.[0] ?? ''], ph: '••••' },
          { label: '1,5Tr', vals: Array.from({ length: 7 }, (_, i) => mainTiers?.tier4?.[i] ?? ''), ph: '•••••' },
          { label: '5Tr', vals: [mainTiers?.tier3?.[0] ?? '', mainTiers?.tier3?.[1] ?? ''], ph: '•••••' },
          { label: '8Tr', vals: [mainTiers?.tier2?.[0] ?? ''], ph: '•••••' },
          { label: '12Tr', vals: [mainTiers?.tier1?.[0] ?? ''], ph: '•••••' },
        ];

    const loCount = groups.reduce((s, g) => s + g.vals.length, 0);
    const totalRows = 1 + 2 + loCount + slipBottomPosts.length;
    const headerH = Math.round(colH * 0.042);
    const bodyRowH = (colH - headerH) / (totalRows - 1);
    const leftW = colW * 0.18;
    const rightW = colW - leftW;

    const headerPx = Math.min(48, Math.round(headerH * 0.66));
    const postAPx = Math.min(100, Math.round(bodyRowH * 1.32));
    const postAValPx = Math.min(80, Math.round(bodyRowH * 0.98));
    const prizePx = Math.min(76, Math.round(bodyRowH * 0.95));
    const postValPx = postAValPx;
    const labelPx = Math.min(71, Math.round(bodyRowH * 0.89));
    const tierLabelPx = Math.min(31, Math.max(22, Math.round(bodyRowH * 0.42)));

    // Header
    surface.drawCell(x0, y0, colW, headerH, COLOR_HEADER_BG);
    surface.drawCenteredText(headerText, x0, y0, colW, headerH, headerPx);

    let cy = y0 + headerH;

    // Post A (2 rows)
    surface.drawCell(x0, cy, leftW, bodyRowH * 2);
    surface.drawCenteredText('A', x0, cy, leftW, bodyRowH * 2, postAPx);
    surface.drawCell(x0 + leftW, cy, rightW, bodyRowH);
    surface.drawCenteredText(
      record.posts?.A?.twoDigit || '••',
      x0 + leftW,
      cy,
      rightW,
      bodyRowH,
      postAValPx
    );
    surface.drawCell(x0 + leftW, cy + bodyRowH, rightW, bodyRowH);
    surface.drawCenteredText(
      record.posts?.A?.threeDigit || '•••',
      x0 + leftW,
      cy + bodyRowH,
      rightW,
      bodyRowH,
      postAValPx
    );
    cy += bodyRowH * 2;

    // Prize groups
    for (const g of groups) {
      const gh = bodyRowH * g.vals.length;
      surface.drawCell(x0, cy, leftW, gh);
      surface.drawCenteredText(g.label, x0, cy, leftW, gh, tierLabelPx, COLOR_TEXT_MUTED);
      g.vals.forEach((v, idx) => {
        const ry = cy + idx * bodyRowH;
        surface.drawCell(x0 + leftW, ry, rightW, bodyRowH);
        surface.drawCenteredText(v || g.ph, x0 + leftW, ry, rightW, bodyRowH, prizePx);
      });
      cy += gh;
    }

    // Bottom posts (B..Z)
    for (const post of slipBottomPosts) {
      const code = record.posts?.[post];
      const bg = post === 'F' || post === 'I' || post === 'N' ? COLOR_HEADER_BG : undefined;
      surface.drawCell(x0, cy, leftW, bodyRowH, bg);
      surface.drawCell(x0 + leftW, cy, rightW, bodyRowH, bg);
      surface.drawCenteredText(POST_LABELS[post].short, x0, cy, leftW, bodyRowH, labelPx);
      surface.drawCenteredText(
        `${code?.twoDigit || '••'} - ${code?.threeDigit || '•••'}`,
        x0 + leftW,
        cy,
        rightW,
        bodyRowH,
        postValPx
      );
      cy += bodyRowH;
    }
  } else {
    // Evening VN (6:30 PM, 7:30 PM, 8:30 PM): A (4x2D / 3x3D), B, C, D, G.1 19 -> G.5 1
    const headerH = Math.round(colH * 0.042);
    const totalBodyRows = 4 + 3 + 19;
    const rowH = (colH - headerH) / totalBodyRows;
    const c1 = colW * 0.21;
    const c2 = colW * 0.37;
    const c3 = colW - c1 - c2;

    const evHeaderPx = Math.min(46, Math.round(headerH * 0.66));
    const evNumPx = Math.min(61, Math.round(rowH * 0.97));
    const evLabelPx = Math.min(29, Math.max(22, Math.round(rowH * 0.46)));

    surface.drawCell(x0, y0, colW, headerH, COLOR_HEADER_BG);
    surface.drawCenteredText(headerText, x0, y0, colW, headerH, evHeaderPx);

    let cy = y0 + headerH;

    // Post A (4 rows)
    surface.drawCell(x0, cy, c1, rowH * 4);
    surface.drawCenteredText('A', x0, cy, c1, rowH * 4, 87);
    for (let i = 0; i < 4; i++) {
      const ry = cy + i * rowH;
      const v2 =
        record.posts?.A?.twoDigits?.[i] ?? (i === 0 ? record.posts?.A?.twoDigit : '') ?? '';
      const v3 =
        i < 3
          ? record.posts?.A?.threeDigits?.[i] ?? (i === 0 ? record.posts?.A?.threeDigit : '') ?? ''
          : '';
      surface.drawCell(x0 + c1, ry, c2, rowH);
      surface.drawCell(x0 + c1 + c2, ry, c3, rowH);
      surface.drawCenteredText(v2 || '••', x0 + c1, ry, c2, rowH, evNumPx);
      if (i < 3) {
        surface.drawCenteredText(v3 || '•••', x0 + c1 + c2, ry, c3, rowH, evNumPx);
      }
    }
    cy += rowH * 4;

    // B, C, D
    for (const post of ['B', 'C', 'D'] as const) {
      const code = record.posts?.[post];
      surface.drawCell(x0, cy, c1, rowH);
      surface.drawCell(x0 + c1, cy, c2, rowH);
      surface.drawCell(x0 + c1 + c2, cy, c3, rowH);
      surface.drawCenteredText(post, x0, cy, c1, rowH, evNumPx);
      surface.drawCenteredText(code?.twoDigit || '••', x0 + c1, cy, c2, rowH, evNumPx);
      surface.drawCenteredText(code?.threeDigit || '•••', x0 + c1 + c2, cy, c3, rowH, evNumPx);
      cy += rowH;
    }

    // 19 -> 1 sequence
    for (const slot of EV_SEQUENCE_SLOTS) {
      const val = record.regions?.S1?.tiers?.[slot.tierKey]?.[slot.slotIndex] ?? '';
      surface.drawCell(x0, cy, c1, rowH);
      surface.drawCell(x0 + c1, cy, c2 + c3, rowH);
      surface.drawCenteredText(
        `${slot.tierLabel}  ${slot.sequenceNumber}`,
        x0,
        cy,
        c1,
        rowH,
        evLabelPx,
        COLOR_TEXT_MUTED
      );
      surface.drawCenteredText(
        val || '•'.repeat(slot.digits),
        x0 + c1,
        cy,
        c2 + c3,
        rowH,
        evNumPx
      );
      cy += rowH;
    }
  }

  // Thick outer border matching a4PdfGenerator.ts
  surface.strokeRect(x0, y0, colW, colH, 3, COLOR_BORDER_OUTER);
}

/**
 * Pure-Node server-side PNG renderer for automated Telegram delivery.
 * Produces crisp 200-DPI 4-Up A4 Landscape (2338×1654) or 1-Table (760×1580 / 760×920)
 * PNGs identical to the browser A4 slip — with zero native dependencies.
 */
export function renderServerResultSlipPng(params: {
  dateISO: string;
  session: SessionId;
  record: WindowReferenceRecord;
  layout?: TelegramImageLayout;
}): Buffer {
  const layout = params.layout === 'single' ? 'single' : '4up';

  if (layout === 'single') {
    const isKhmer = isKhmerSession(params.session);
    const W = 760;
    const H = isKhmer ? 920 : 1580;
    const pad = 28;
    const surface = new RasterSurface(W, H);
    surface.fillRect(0, 0, W, H, COLOR_WHITE);
    drawSingleSlipColumn(
      surface,
      pad,
      pad,
      W - pad * 2,
      H - pad * 2,
      params.dateISO,
      params.session,
      params.record
    );
    return surface.toPngBuffer();
  }

  // 4-Up A4 Landscape (297mm × 210mm @ 200 DPI)
  const W = 2338;
  const H = 1654;
  const marginX = 28;
  const marginY = 26;
  const gap = 18;
  const colW = (W - marginX * 2 - gap * 3) / 4;
  const colH = H - marginY * 2;

  const surface = new RasterSurface(W, H);
  surface.fillRect(0, 0, W, H, COLOR_WHITE);

  // Render column 0 once, then fast-copy it 3 times side-by-side!
  drawSingleSlipColumn(
    surface,
    marginX,
    marginY,
    colW,
    colH,
    params.dateISO,
    params.session,
    params.record
  );

  const copyPad = 3;
  const srcX = marginX - copyPad;
  const srcY = marginY - copyPad;
  const copyW = Math.ceil(colW) + copyPad * 2 + 2;
  const copyH = Math.ceil(colH) + copyPad * 2 + 2;
  for (let copy = 1; copy < 4; copy++) {
    const dstX = Math.round(marginX + copy * (colW + gap)) - copyPad;
    surface.copyRect(srcX, srcY, copyW, copyH, dstX, srcY);
  }

  return surface.toPngBuffer();
}
