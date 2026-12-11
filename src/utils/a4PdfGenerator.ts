import type { ChannelMatrixMap, PostId, RegionCycleColumn, RegionId, SessionId } from '../types/pos';
import {
  ABCD_POSTS,
  isDaytimeVnSession,
  isKhmerSession,
  isSession12Lo,
  POST_LABELS,
  SESSION_CONFIGS,
} from '../types/pos';
import { EV_SEQUENCE_SLOTS } from './settlementEngine';

export interface A4SlipPdfOptions {
  selectedDate: string;
  selectedSession: SessionId;
  effectivePosts: ChannelMatrixMap;
  regionsForm: Partial<Record<RegionId, RegionCycleColumn>>;
  resolvedMainRegionId: RegionId;
  slipBottomPosts: PostId[];
}

function formatShortDate(isoDate: string): string {
  const parts = isoDate.split('-');
  if (parts.length === 3) {
    return `${parts[2]}-${parts[1]}-${parts[0].slice(-2)}`;
  }
  return isoDate;
}

/**
 * Wraps a JPEG byte buffer into a valid single-page PDF 1.4 of any page size
 * (default: A4 Landscape `297mm × 210mm` = `841.89 × 595.28 pt`). Zero external dependencies.
 */
export function buildSinglePagePdfFromJpeg(
  jpegBytes: Uint8Array,
  imgW: number,
  imgH: number,
  pageWpt: number = 841.89,
  pageHpt: number = 595.28
): Blob {
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [];
  let bytePos = 0;

  const pushStr = (s: string) => {
    const b = enc.encode(s);
    chunks.push(b);
    bytePos += b.length;
  };
  const pushBytes = (b: Uint8Array) => {
    chunks.push(b);
    bytePos += b.length;
  };
  const startObj = (id: number) => {
    offsets[id] = bytePos;
    pushStr(`${id} 0 obj\n`);
  };

  pushStr('%PDF-1.4\n%\xFF\xFF\xFF\xFF\n');

  // 1: Catalog
  startObj(1);
  pushStr('<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

  // 2: Pages
  startObj(2);
  pushStr('<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n');

  // 3: Page
  const pw = pageWpt.toFixed(2);
  const ph = pageHpt.toFixed(2);
  startObj(3);
  pushStr(
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pw} ${ph}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>\nendobj\n`
  );

  // 4: Image XObject (DCTDecode JPEG)
  startObj(4);
  pushStr(
    `<< /Type /XObject /Subtype /Image /Width ${imgW} /Height ${imgH} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBytes.length} >>\nstream\n`
  );
  pushBytes(jpegBytes);
  pushStr('\nendstream\nendobj\n');

  // 5: Content stream drawing image full-bleed across page
  const content = `q\n${pw} 0 0 ${ph} 0 0 cm\n/Im0 Do\nQ\n`;
  startObj(5);
  pushStr(`<< /Length ${content.length} >>\nstream\n${content}endstream\nendobj\n`);

  // xref
  const xrefPos = bytePos;
  pushStr('xref\n0 6\n0000000000 65535 f \n');
  for (let i = 1; i <= 5; i++) {
    pushStr(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  }
  pushStr(`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF`);

  const merged = new Uint8Array(bytePos);
  let cursor = 0;
  for (const c of chunks) {
    merged.set(c, cursor);
    cursor += c.length;
  }
  return new Blob([merged], { type: 'application/pdf' });
}

export function base64ToUint8Array(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

export interface A4SlipPrintMetrics {
  totalBodyRows: number;
  headerHeightPx: number;
  cellInnerPx: number;
  borderBudgetPx: number;
  estimatedTotalHeightPx: number;
  headerFontPx: number;
  postAValPx: number;
  postALabelPx: number;
  prizeFontPx: number;
  postLabelFontPx: number;
  tierLabelFontPx: number;
  evValPx: number;
  evPostALabelPx: number;
  evSeqLabelPx: number;
}

/**
 * Computes exact, border-aware row heights and 15%-reduced bold Arial font sizes
 * for Desktop A4 Landscape 4-Up printing across every VN session row count (21–27 rows).
 * Guarantees total rendered table height stays strictly <= 740px (195.8mm), fitting cleanly
 * inside the 198mm print box on 1 A4 Landscape page with zero bottom clipping.
 */
export function computeA4SlipPrintMetrics(totalBodyRows: number): A4SlipPrintMetrics {
  const safeRows = Math.max(1, Math.round(totalBodyRows));
  const targetHeightPx = 738;
  const headerHeightPx = safeRows >= 26 ? 24 : safeRows >= 23 ? 26 : 28;
  // Border-collapse table has (safeRows + 2) horizontal 1px borders + outer 1.5px border + subpixel safety
  const borderBudgetPx = safeRows + 5;
  const cellInnerPx =
    Math.floor(((targetHeightPx - headerHeightPx - borderBudgetPx) / safeRows) * 10) / 10;
  const estimatedTotalHeightPx = Math.round(
    (headerHeightPx + safeRows * cellInnerPx + borderBudgetPx) * 10
  ) / 10;

  // 15% smaller than previous enlarged sizes, leaving balanced white space above & below every digit
  const headerFontPx = safeRows >= 26 ? 17 : safeRows >= 23 ? 18 : 20;
  const postAValPx = Math.min(34, Math.max(22, Math.round(cellInnerPx * 0.96)));
  const postALabelPx = Math.min(44, Math.max(30, Math.round(cellInnerPx * 1.28)));
  const prizeFontPx = Math.min(33, Math.max(21, Math.round(cellInnerPx * 0.93)));
  const postLabelFontPx = Math.min(32, Math.max(20, Math.round(cellInnerPx * 0.89)));
  const tierLabelFontPx = Math.min(14, Math.max(10.5, Math.round(cellInnerPx * 0.42 * 2) / 2));
  const evValPx = Math.min(30, Math.max(22, Math.round(cellInnerPx * 0.93)));
  const evPostALabelPx = Math.min(42, Math.max(32, Math.round(cellInnerPx * 1.42)));
  const evSeqLabelPx = Math.min(12.5, Math.max(10, Math.round(cellInnerPx * 0.41 * 2) / 2));

  return {
    totalBodyRows: safeRows,
    headerHeightPx,
    cellInnerPx,
    borderBudgetPx,
    estimatedTotalHeightPx,
    headerFontPx,
    postAValPx,
    postALabelPx,
    prizeFontPx,
    postLabelFontPx,
    tierLabelFontPx,
    evValPx,
    evPostALabelPx,
    evSeqLabelPx,
  };
}

function drawCenteredText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  w: number,
  h: number,
  font: string,
  color: string = '#0f172a'
) {
  ctx.save();
  ctx.font = font;
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  const metrics = ctx.measureText(text);
  const hasBox =
    typeof metrics.actualBoundingBoxAscent === 'number' &&
    typeof metrics.actualBoundingBoxDescent === 'number' &&
    (metrics.actualBoundingBoxAscent > 0 || metrics.actualBoundingBoxDescent > 0);
  if (hasBox) {
    ctx.textBaseline = 'alphabetic';
    const opticalBaselineY =
      y + h / 2 + (metrics.actualBoundingBoxAscent - metrics.actualBoundingBoxDescent) / 2;
    ctx.fillText(text, x + w / 2, opticalBaselineY, w - 10);
  } else {
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x + w / 2, y + h / 2, w - 10);
  }
  ctx.restore();
}

function drawCell(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  bg?: string
) {
  if (bg) {
    ctx.fillStyle = bg;
    ctx.fillRect(x, y, w, h);
  }
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(x, y, w, h);
}

function drawSingleSlipColumn(
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  colW: number,
  colH: number,
  opts: A4SlipPdfOptions
) {
  const shortDate = formatShortDate(opts.selectedDate);
  const timeCompact = SESSION_CONFIGS[opts.selectedSession].windowTimeLabel.replace(/\s+/g, '');
  const headerText = `${shortDate}  ${timeCompact}`;
  const isKhmer = isKhmerSession(opts.selectedSession);
  const isDaytimeVn = isDaytimeVnSession(opts.selectedSession);
  const is12Lo = isSession12Lo(opts.selectedSession);
  const mainTiers = opts.regionsForm[opts.resolvedMainRegionId]?.tiers;

  if (isKhmer) {
      const headerH = 156;
      drawCell(ctx, x0, y0, colW, headerH, '#f8fafc');
      drawCenteredText(
        ctx,
        'លទ្ធផលឆ្នោតខ្មែរ',
        x0,
        y0 + 12,
        colW,
        70,
        '800 44px "Kantumruy Pro", Arial, sans-serif',
        '#0369a1'
      );
      drawCenteredText(
        ctx,
        headerText,
        x0,
        y0 + 84,
        colW,
        62,
        '800 42px Arial, sans-serif',
        '#0f172a'
      );

      const rowH = (colH - headerH) / 4;
      const c1 = colW * 0.19;
      const c2 = colW * 0.36;
      const c3 = colW - c1 - c2;

      ABCD_POSTS.forEach((post, idx) => {
        const ry = y0 + headerH + idx * rowH;
        const code = opts.effectivePosts[post];
        drawCell(ctx, x0, ry, c1, rowH);
        drawCell(ctx, x0 + c1, ry, c2, rowH);
        drawCell(ctx, x0 + c1 + c2, ry, c3, rowH);
        drawCenteredText(ctx, post, x0, ry, c1, rowH, '800 83px Arial, sans-serif', '#0369a1');
        drawCenteredText(
          ctx,
          code.twoDigit || '••',
          x0 + c1,
          ry,
          c2,
          rowH,
          '800 107px Arial, sans-serif'
        );
        drawCenteredText(
          ctx,
          code.threeDigit || '•••',
          x0 + c1 + c2,
          ry,
          c3,
          rowH,
          '800 107px Arial, sans-serif'
        );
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
      const totalRows = 1 + 2 + loCount + opts.slipBottomPosts.length;
      const headerH = Math.round(colH * 0.042);
      const bodyRowH = (colH - headerH) / (totalRows - 1);
      const leftW = colW * 0.18;
      const rightW = colW - leftW;

      // Balanced 15%-reduced Arial Bold sizes — centered optically inside every row
      const headerPx = Math.min(48, Math.round(headerH * 0.66));
      const postAPx = Math.min(100, Math.round(bodyRowH * 1.32));
      const postAValPx = Math.min(80, Math.round(bodyRowH * 0.98));
      const prizePx = Math.min(76, Math.round(bodyRowH * 0.95));
      const postValPx = postAValPx;
      const labelPx = Math.min(71, Math.round(bodyRowH * 0.89));
      const tierLabelPx = Math.min(31, Math.max(22, Math.round(bodyRowH * 0.42)));

      const prizeFont = `800 ${prizePx}px Arial, sans-serif`;
      const postFont = `800 ${postValPx}px Arial, sans-serif`;
      const labelFont = `800 ${labelPx}px Arial, sans-serif`;

      // Header
      drawCell(ctx, x0, y0, colW, headerH, '#f8fafc');
      drawCenteredText(ctx, headerText, x0, y0, colW, headerH, `800 ${headerPx}px Arial, sans-serif`);

      let cy = y0 + headerH;

      // Post A (2 rows)
      drawCell(ctx, x0, cy, leftW, bodyRowH * 2);
      drawCenteredText(ctx, 'A', x0, cy, leftW, bodyRowH * 2, `800 ${postAPx}px Arial, sans-serif`);
      drawCell(ctx, x0 + leftW, cy, rightW, bodyRowH);
      drawCenteredText(
        ctx,
        opts.effectivePosts.A.twoDigit || '••',
        x0 + leftW,
        cy,
        rightW,
        bodyRowH,
        `800 ${postAValPx}px Arial, sans-serif`
      );
      drawCell(ctx, x0 + leftW, cy + bodyRowH, rightW, bodyRowH);
      drawCenteredText(
        ctx,
        opts.effectivePosts.A.threeDigit || '•••',
        x0 + leftW,
        cy + bodyRowH,
        rightW,
        bodyRowH,
        `800 ${postAValPx}px Arial, sans-serif`
      );
      cy += bodyRowH * 2;

      // Prize groups
      for (const g of groups) {
        const gh = bodyRowH * g.vals.length;
        drawCell(ctx, x0, cy, leftW, gh);
        drawCenteredText(
          ctx,
          g.label,
          x0,
          cy,
          leftW,
          gh,
          `800 ${tierLabelPx}px Arial, sans-serif`,
          '#334155'
        );
        g.vals.forEach((v, idx) => {
          const ry = cy + idx * bodyRowH;
          drawCell(ctx, x0 + leftW, ry, rightW, bodyRowH);
          drawCenteredText(ctx, v || g.ph, x0 + leftW, ry, rightW, bodyRowH, prizeFont);
        });
        cy += gh;
      }

      // Bottom posts (B..Z)
      for (const post of opts.slipBottomPosts) {
        const code = opts.effectivePosts[post];
        const bg = post === 'F' || post === 'I' || post === 'N' ? '#f8fafc' : undefined;
        drawCell(ctx, x0, cy, leftW, bodyRowH, bg);
        drawCell(ctx, x0 + leftW, cy, rightW, bodyRowH, bg);
        drawCenteredText(ctx, POST_LABELS[post].short, x0, cy, leftW, bodyRowH, labelFont);
        drawCenteredText(
          ctx,
          `${code.twoDigit || '••'} - ${code.threeDigit || '•••'}`,
          x0 + leftW,
          cy,
          rightW,
          bodyRowH,
          postFont
        );
        cy += bodyRowH;
      }
    } else {
      // Evening VN (6:30 PM, 7:30 PM, 8:30 PM): A (4x2D / 3x3D), B, C, D, 19 -> 1
      const headerH = Math.round(colH * 0.042);
      const totalBodyRows = 4 + 3 + 19;
      const rowH = (colH - headerH) / totalBodyRows;
      const c1 = colW * 0.21;
      const c2 = colW * 0.37;
      const c3 = colW - c1 - c2;

      const evHeaderPx = Math.min(46, Math.round(headerH * 0.66));
      const evNumPx = Math.min(61, Math.round(rowH * 0.97));
      const evLabelPx = Math.min(29, Math.max(22, Math.round(rowH * 0.46)));

      drawCell(ctx, x0, y0, colW, headerH, '#f8fafc');
      drawCenteredText(ctx, headerText, x0, y0, colW, headerH, `800 ${evHeaderPx}px Arial, sans-serif`);

      let cy = y0 + headerH;

      // Post A
      drawCell(ctx, x0, cy, c1, rowH * 4);
      drawCenteredText(ctx, 'A', x0, cy, c1, rowH * 4, '800 87px Arial, sans-serif');
      for (let i = 0; i < 4; i++) {
        const ry = cy + i * rowH;
        const v2 = opts.effectivePosts.A.twoDigits?.[i] ?? (i === 0 ? opts.effectivePosts.A.twoDigit : '') ?? '';
        const v3 = i < 3 ? opts.effectivePosts.A.threeDigits?.[i] ?? (i === 0 ? opts.effectivePosts.A.threeDigit : '') ?? '' : '';
        drawCell(ctx, x0 + c1, ry, c2, rowH);
        drawCell(ctx, x0 + c1 + c2, ry, c3, rowH);
        drawCenteredText(ctx, v2 || '••', x0 + c1, ry, c2, rowH, `800 ${evNumPx}px Arial, sans-serif`);
        if (i < 3) {
          drawCenteredText(ctx, v3 || '•••', x0 + c1 + c2, ry, c3, rowH, `800 ${evNumPx}px Arial, sans-serif`);
        }
      }
      cy += rowH * 4;

      // B, C, D
      for (const post of ['B', 'C', 'D'] as const) {
        const code = opts.effectivePosts[post];
        drawCell(ctx, x0, cy, c1, rowH);
        drawCell(ctx, x0 + c1, cy, c2, rowH);
        drawCell(ctx, x0 + c1 + c2, cy, c3, rowH);
        drawCenteredText(ctx, post, x0, cy, c1, rowH, `800 ${evNumPx}px Arial, sans-serif`);
        drawCenteredText(ctx, code.twoDigit || '••', x0 + c1, cy, c2, rowH, `800 ${evNumPx}px Arial, sans-serif`);
        drawCenteredText(ctx, code.threeDigit || '•••', x0 + c1 + c2, cy, c3, rowH, `800 ${evNumPx}px Arial, sans-serif`);
        cy += rowH;
      }

      // 19 -> 1
      for (const slot of EV_SEQUENCE_SLOTS) {
        const val = opts.regionsForm.S1?.tiers?.[slot.tierKey]?.[slot.slotIndex] ?? '';
        drawCell(ctx, x0, cy, c1, rowH);
        drawCell(ctx, x0 + c1, cy, c2 + c3, rowH);
        drawCenteredText(
          ctx,
          `${slot.tierLabel}  ${slot.sequenceNumber}`,
          x0,
          cy,
          c1,
          rowH,
          `800 ${evLabelPx}px Arial, sans-serif`,
          '#334155'
        );
        drawCenteredText(
          ctx,
          val || '•'.repeat(slot.digits),
          x0 + c1,
          cy,
          c2 + c3,
          rowH,
          `800 ${evNumPx}px Arial, sans-serif`
        );
        cy += rowH;
      }
    }

  // Outer thick column border
  ctx.strokeStyle = '#1e293b';
  ctx.lineWidth = 3;
  ctx.strokeRect(x0, y0, colW, colH);
}

/**
 * Renders the full 4-Up A4 Landscape (297mm × 210mm @ 200 DPI, 4 columns side-by-side)
 * result sheet PNG ready to copy/paste into Telegram or print directly.
 */
export function renderSingleSlipPngBlob(opts: A4SlipPdfOptions): Promise<Blob> {
  const W = 2338; // 297mm @ 200 DPI
  const H = 1654; // 210mm @ 200 DPI
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return Promise.reject(new Error('Canvas 2D context unavailable'));

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, H);

  const marginX = 28;
  const marginY = 26;
  const gap = 18;
  const colW = (W - marginX * 2 - gap * 3) / 4;
  const colH = H - marginY * 2;

  for (let copy = 0; copy < 4; copy++) {
    const x0 = marginX + copy * (colW + gap);
    drawSingleSlipColumn(ctx, x0, marginY, colW, colH, opts);
  }

  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Failed to encode 4-Up A4 result sheet PNG'));
    }, 'image/png');
  });
}

/**
 * Option A (Telegram Mobile-Optimized): Renders 1 single large, crystal-clear Arial result table
 * PNG as a base64 string (without data URL prefix) ready for Telegram Bot `sendPhoto`.
 */
export function renderOptionASingleTablePngBase64(opts: A4SlipPdfOptions): Promise<string> {
  const isKhmer = isKhmerSession(opts.selectedSession);
  const W = 760;
  const H = isKhmer ? 920 : 1580;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return Promise.reject(new Error('Canvas 2D context unavailable'));

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, H);

  const pad = 28;
  drawSingleSlipColumn(ctx, pad, pad, W - pad * 2, H - pad * 2, opts);

  const dataUrl = canvas.toDataURL('image/png');
  const commaIdx = dataUrl.indexOf(',');
  return Promise.resolve(commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl);
}

/**
 * Option B (4-Up A4 Landscape): Renders 4 identical Arial result tables side-by-side
 * on a full 200-DPI A4 Landscape sheet as a base64 PNG for Telegram Bot `sendPhoto`.
 */
export function renderOptionB4UpPngBase64(opts: A4SlipPdfOptions): Promise<string> {
  const W = 2338;
  const H = 1654;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return Promise.reject(new Error('Canvas 2D context unavailable'));

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, H);

  const marginX = 28;
  const marginY = 26;
  const gap = 18;
  const colW = (W - marginX * 2 - gap * 3) / 4;
  const colH = H - marginY * 2;

  for (let copy = 0; copy < 4; copy++) {
    const x0 = marginX + copy * (colW + gap);
    drawSingleSlipColumn(ctx, x0, marginY, colW, colH, opts);
  }

  const dataUrl = canvas.toDataURL('image/png');
  const commaIdx = dataUrl.indexOf(',');
  return Promise.resolve(commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl);
}

/**
 * Renders a razor-sharp 200-DPI A4 Landscape 4-Up Result Sheet onto an HTML5 Canvas
 * and wraps it into a native A4 Landscape PDF (`297mm × 210mm`) so iPhone, iPad,
 * Android, and Desktop always produce identical desktop-grade landscape A4 output.
 */
export function generateA4LandscapeSlipPdf(opts: A4SlipPdfOptions): Blob {
  const W = 2338; // 297mm @ 200 DPI
  const H = 1654; // 210mm @ 200 DPI
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, H);

  const marginX = 28;
  const marginY = 26;
  const gap = 18;
  const colW = (W - marginX * 2 - gap * 3) / 4;
  const colH = H - marginY * 2;

  for (let copy = 0; copy < 4; copy++) {
    const x0 = marginX + copy * (colW + gap);
    drawSingleSlipColumn(ctx, x0, marginY, colW, colH, opts);
  }

  const dataUrl = canvas.toDataURL('image/jpeg', 0.94);
  const b64 = dataUrl.split(',')[1] ?? '';
  return buildSinglePagePdfFromJpeg(base64ToUint8Array(b64), W, H, 841.89, 595.28);
}

export function isTouchMobileOrTablet(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const isIos = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isAndroid = /Android/i.test(ua);
  return isIos || isAndroid;
}

/**
 * Delivers a true A4 Landscape PDF on iPhone, iPad, and Mobile (via native OS Share Sheet
 * where AirPrint prints exact A4 Landscape with 1 tap, or direct PDF download/preview).
 */
export async function shareOrDownloadA4Pdf(opts: A4SlipPdfOptions): Promise<void> {
  const blob = generateA4LandscapeSlipPdf(opts);
  const timeSlug = SESSION_CONFIGS[opts.selectedSession].windowTimeLabel.replace(/[^0-9A-Za-z]+/g, '');
  const filename = `Result_${formatShortDate(opts.selectedDate)}_${timeSlug}_A4.pdf`;
  const file = new File([blob], filename, { type: 'application/pdf' });

  const nav = navigator as Navigator & {
    canShare?: (data: ShareData) => boolean;
  };
  if (typeof nav.share === 'function' && (!nav.canShare || nav.canShare({ files: [file] }))) {
    try {
      await nav.share({
        files: [file],
        title: filename,
      });
      return;
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return; // user dismissed share sheet
      }
    }
  }

  // Fallback: open PDF directly or download
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.target = '_blank';
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
