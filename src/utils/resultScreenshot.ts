import {
  ChannelMatrixMap,
  PostId,
  RegionCycleColumn,
  RegionId,
  SESSION_CONFIGS,
  SessionId,
} from '../types/pos';
import { getCycleTierSchema } from './settlementEngine';

function formatDMY(iso: string): string {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : iso;
}

function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Failed to render PNG screenshot'));
    }, 'image/png');
  });
}

/**
 * Copies a PNG blob to the system clipboard so the user can paste directly (Ctrl+V / Paste)
 * into Telegram or any chat app. Falls back to Web Share / PNG download if clipboard image write is unsupported.
 */
export async function copyPngBlobForTelegram(
  blob: Blob,
  filename: string
): Promise<'copied' | 'shared' | 'downloaded'> {
  if (
    typeof navigator !== 'undefined' &&
    navigator.clipboard &&
    typeof navigator.clipboard.write === 'function' &&
    typeof ClipboardItem !== 'undefined'
  ) {
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      return 'copied';
    } catch {
      // Fall through to share / download fallback
    }
  }

  try {
    const file = new File([blob], filename, { type: 'image/png' });
    if (
      typeof navigator !== 'undefined' &&
      typeof navigator.share === 'function' &&
      typeof navigator.canShare === 'function' &&
      navigator.canShare({ files: [file] })
    ) {
      await navigator.share({ files: [file], title: filename });
      return 'shared';
    }
  } catch {
    // Fall through to download
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 5_000);
  return 'downloaded';
}

/**
 * Renders a crisp 2x retina PNG screenshot of the Extracted Result Slip (A–Z / A–D)
 * ready to paste directly into Telegram.
 */
export async function copyResultSlipScreenshot(params: {
  selectedDate: string;
  selectedSession: SessionId;
  sessionPosts: PostId[];
  effectivePosts: ChannelMatrixMap;
  title?: string;
}): Promise<'copied' | 'shared' | 'downloaded'> {
  const { selectedDate, selectedSession, sessionPosts, effectivePosts } = params;
  const cfg = SESSION_CONFIGS[selectedSession];
  const scale = 2;
  const width = 420;
  const headerH = 54;
  const colHeaderH = 32;
  const rowH = 42;
  const pad = 16;
  const height = pad * 2 + headerH + colHeaderH + sessionPosts.length * rowH + 16;

  const canvas = document.createElement('canvas');
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable');
  ctx.scale(scale, scale);

  // Pure white editorial card background
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);

  // Outer border
  ctx.strokeStyle = '#1e293b';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(pad, pad, width - pad * 2, height - pad * 2);

  // Header band
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(pad, pad, width - pad * 2, headerH);
  ctx.fillStyle = '#ffffff';
  ctx.font = '700 16px Arial, sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(
    `${formatDMY(selectedDate)} · ${cfg.windowTimeLabel}`,
    pad + 14,
    pad + headerH / 2 - 7
  );
  ctx.fillStyle = '#cbd5e1';
  ctx.font = '500 11px Arial, sans-serif';
  ctx.fillText(params.title ?? cfg.sourceName, pad + 14, pad + headerH / 2 + 12);

  // Column header row
  const tableX = pad;
  const tableW = width - pad * 2;
  const col1W = 64;
  const col2W = (tableW - col1W) / 2;
  let y = pad + headerH;

  ctx.fillStyle = '#f1f5f9';
  ctx.fillRect(tableX, y, tableW, colHeaderH);
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 1;
  ctx.strokeRect(tableX, y, tableW, colHeaderH);

  ctx.fillStyle = '#334155';
  ctx.font = '700 12px Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('POST', tableX + col1W / 2, y + colHeaderH / 2);
  ctx.fillText('2D', tableX + col1W + col2W / 2, y + colHeaderH / 2);
  ctx.fillText('3D', tableX + col1W + col2W + col2W / 2, y + colHeaderH / 2);

  y += colHeaderH;

  // Post rows
  for (let i = 0; i < sessionPosts.length; i++) {
    const post = sessionPosts[i];
    const cell = effectivePosts[post];
    const d2 = cell?.twoDigit || '—';
    const d3 = cell?.threeDigit || '—';

    ctx.fillStyle = i % 2 === 0 ? '#ffffff' : '#f8fafc';
    ctx.fillRect(tableX, y, tableW, rowH);
    ctx.strokeStyle = '#cbd5e1';
    ctx.strokeRect(tableX, y, tableW, rowH);

    // Vertical dividers
    ctx.beginPath();
    ctx.moveTo(tableX + col1W, y);
    ctx.lineTo(tableX + col1W, y + rowH);
    ctx.moveTo(tableX + col1W + col2W, y);
    ctx.lineTo(tableX + col1W + col2W, y + rowH);
    ctx.stroke();

    // Post badge
    ctx.fillStyle = post === 'A' ? '#dc2626' : '#0f172a';
    ctx.font = '700 18px Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(post, tableX + col1W / 2, y + rowH / 2);

    // 2D digits
    ctx.fillStyle = post === 'A' ? '#dc2626' : '#0f172a';
    ctx.font = '700 22px Arial, sans-serif';
    ctx.fillText(d2, tableX + col1W + col2W / 2, y + rowH / 2);

    // 3D digits
    ctx.fillStyle = post === 'A' ? '#dc2626' : '#0f172a';
    ctx.font = '700 22px Arial, sans-serif';
    ctx.fillText(d3, tableX + col1W + col2W + col2W / 2, y + rowH / 2);

    y += rowH;
  }

  const blob = await canvasToPngBlob(canvas);
  return copyPngBlobForTelegram(blob, `result-slip-${selectedDate}-${selectedSession}.png`);
}

/**
 * Renders a crisp 2x retina PNG screenshot of the Official Multi-Province Draw Board
 * (តារាងលទ្ធផលផ្លូវការ) ready to paste directly into Telegram.
 */
export async function copyOfficialBoardScreenshot(params: {
  selectedDate: string;
  selectedSession: SessionId;
  regionsForm: Partial<Record<RegionId, RegionCycleColumn>>;
  stationIds: RegionId[];
  getStationDisplayName: (id: RegionId, index: number) => string;
}): Promise<'copied' | 'shared' | 'downloaded'> {
  const { selectedDate, selectedSession, regionsForm, stationIds, getStationDisplayName } = params;
  const cfg = SESSION_CONFIGS[selectedSession];
  const tiers = getCycleTierSchema(selectedSession);
  const scale = 2;
  const pad = 16;
  const labelColW = 62;
  const stationColW = stationIds.length <= 1 ? 340 : 185;
  const width = pad * 2 + labelColW + stationIds.length * stationColW;
  const headerH = 52;
  const colHeaderH = 34;

  // Compute row heights dynamically based on number count per tier
  const rowHeights = tiers.map((t) => {
    if (t.count <= 2) return 38;
    if (t.count <= 4) return 54;
    return 72;
  });
  const totalRowsH = rowHeights.reduce((a, b) => a + b, 0);
  const height = pad * 2 + headerH + colHeaderH + totalRowsH;

  const canvas = document.createElement('canvas');
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas unavailable');
  ctx.scale(scale, scale);

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);

  const tableX = pad;
  const tableW = width - pad * 2;
  ctx.strokeStyle = '#1e293b';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(tableX, pad, tableW, height - pad * 2);

  // Header band
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(tableX, pad, tableW, headerH);
  ctx.fillStyle = '#ffffff';
  ctx.font = '700 16px Arial, sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(
    `${formatDMY(selectedDate)} · ${cfg.windowTimeLabel} · ${cfg.sourceName}`,
    tableX + 14,
    pad + headerH / 2
  );

  // Station header row
  let y = pad + headerH;
  ctx.fillStyle = '#f1f5f9';
  ctx.fillRect(tableX, y, tableW, colHeaderH);
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 1;
  ctx.strokeRect(tableX, y, tableW, colHeaderH);

  ctx.fillStyle = '#334155';
  ctx.font = '700 12px Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('PRIZE', tableX + labelColW / 2, y + colHeaderH / 2);

  stationIds.forEach((sId, idx) => {
    const cx = tableX + labelColW + idx * stationColW;
    ctx.beginPath();
    ctx.moveTo(cx, y);
    ctx.lineTo(cx, y + colHeaderH);
    ctx.stroke();
    ctx.fillText(getStationDisplayName(sId, idx), cx + stationColW / 2, y + colHeaderH / 2);
  });

  y += colHeaderH;

  // Tier rows
  tiers.forEach((tier, rIdx) => {
    const rh = rowHeights[rIdx];
    const isHighlight = tier.key === 'primary' || tier.key === 'tier8';
    ctx.fillStyle = isHighlight ? '#fef2f2' : rIdx % 2 === 0 ? '#ffffff' : '#f8fafc';
    ctx.fillRect(tableX, y, tableW, rh);
    ctx.strokeStyle = '#cbd5e1';
    ctx.strokeRect(tableX, y, tableW, rh);

    ctx.fillStyle = isHighlight ? '#dc2626' : '#475569';
    ctx.font = '700 12px Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(tier.label, tableX + labelColW / 2, y + rh / 2);

    stationIds.forEach((sId, idx) => {
      const cx = tableX + labelColW + idx * stationColW;
      ctx.beginPath();
      ctx.moveTo(cx, y);
      ctx.lineTo(cx, y + rh);
      ctx.stroke();

      const vals = (regionsForm[sId]?.tiers?.[tier.key] ?? []).filter(Boolean);
      const displayVals = vals.length > 0 ? vals : ['—'];
      ctx.fillStyle = isHighlight ? '#dc2626' : '#0f172a';
      ctx.font = isHighlight ? '700 20px Arial, sans-serif' : '600 16px Arial, sans-serif';

      if (displayVals.length <= 2) {
        ctx.fillText(displayVals.join('   '), cx + stationColW / 2, y + rh / 2);
      } else {
        const half = Math.ceil(displayVals.length / 2);
        const line1 = displayVals.slice(0, half).join('  ');
        const line2 = displayVals.slice(half).join('  ');
        ctx.fillText(line1, cx + stationColW / 2, y + rh * 0.32);
        ctx.fillText(line2, cx + stationColW / 2, y + rh * 0.72);
      }
    });

    y += rh;
  });

  const blob = await canvasToPngBlob(canvas);
  return copyPngBlobForTelegram(blob, `official-results-${selectedDate}-${selectedSession}.png`);
}
