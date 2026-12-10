import type { BatchOrder, CurrencyDisplay, LanguageMode } from '../types/pos';
import { SESSION_CONFIGS } from '../types/pos';
import { base64ToUint8Array, buildSinglePagePdfFromJpeg } from './a4PdfGenerator';
import { bi, formatDateFriendly, formatKHR, formatTimeShort, formatUSD } from './formatters';
import { formatReceiptUnitRate, groupOrderLinesForReceipt } from './invoiceFormatter';

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

/**
 * Renders a crisp 2x Retina PNG screenshot of the issued invoice (including grouped bold Arial
 * numbers, totals, payment badge, and anti-fraud QR code + seal) ready to paste into Telegram/Chat.
 */
export async function renderInvoicePngBlob(params: {
  order: BatchOrder;
  exchangeRate: number;
  currencyDisplay: CurrencyDisplay;
  languageMode: LanguageMode;
  qrDataUrl?: string;
  sealCode?: string;
}): Promise<Blob> {
  const { order, exchangeRate, currencyDisplay, languageMode, qrDataUrl, sealCode } = params;
  const sessionCfg = SESSION_CONFIGS[order.session];
  const groups = groupOrderLinesForReceipt(order.lines);
  const customer = order.buyerName.split('·')[0]?.trim() || order.buyerName;

  const scale = 2;
  const width = 440;
  const padX = 24;

  // Pre-calculate dynamic height
  let contentH = 24; // top padding
  contentH += 56; // header + customer/date
  for (const g of groups) {
    contentH += 34; // group header + top gap
    contentH += g.lines.length * 32; // lines
    contentH += 12; // divider spacing
  }
  contentH += 16; // total top divider
  if (order.discountPercent > 0) contentH += 44; // gross + discount
  contentH += 64; // total row + USD
  if (qrDataUrl && sealCode) contentH += 116; // QR footer
  contentH += 20; // bottom padding

  const canvas = document.createElement('canvas');
  canvas.width = width * scale;
  canvas.height = contentH * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');
  ctx.scale(scale, scale);

  // Clean white card background
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, contentH);

  const fontKh = "'Kantumruy Pro', 'Noto Sans Khmer', Arial, sans-serif";
  const fontNum = "Arial, 'Helvetica Neue', sans-serif";

  let y = 24;

  // Header: Invoice #ID · Session
  ctx.fillStyle = '#0f172a';
  ctx.font = `700 18px ${fontKh}`;
  ctx.textAlign = 'left';
  ctx.fillText(
    `${bi('Invoice', 'វិក្កយបត្រ', languageMode)} #${order.id} · ${sessionCfg.windowTimeLabel}`,
    padX,
    y + 16
  );

  // Customer · Date · Time
  ctx.fillStyle = '#64748b';
  ctx.font = `500 12.5px ${fontKh}`;
  ctx.fillText(
    `${customer} · ${formatDateFriendly(order.date, languageMode)}, ${formatTimeShort(order.createdAt, languageMode)}`,
    padX,
    y + 38
  );

  y += 54;
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(padX, y);
  ctx.lineTo(width - padX, y);
  ctx.stroke();

  // Grouped Lines
  for (let gIdx = 0; gIdx < groups.length; gIdx++) {
    const group = groups[gIdx];
    y += 24;
    ctx.fillStyle = '#334155';
    ctx.font = `700 15px ${fontNum}`;
    ctx.textAlign = 'left';
    ctx.fillText(group.headerLabel, padX, y);
    y += 10;

    for (const line of group.lines) {
      y += 28;
      ctx.fillStyle = '#0f172a';
      ctx.font = `700 20px ${fontNum}`;
      ctx.textAlign = 'left';
      ctx.fillText(`${line.normalizedCode} - ${formatReceiptUnitRate(line)}`, padX, y);

      ctx.textAlign = 'right';
      ctx.fillText(formatKHR(line.lineGrossKHR), width - padX, y);
    }

    y += 12;
    if (gIdx < groups.length - 1) {
      ctx.strokeStyle = '#e2e8f0';
      ctx.beginPath();
      ctx.moveTo(padX, y);
      ctx.lineTo(width - padX, y);
      ctx.stroke();
    }
  }

  // Total divider
  y += 6;
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1.25;
  ctx.beginPath();
  ctx.moveTo(padX, y);
  ctx.lineTo(width - padX, y);
  ctx.stroke();
  y += 14;

  // Gross & Discount
  if (order.discountPercent > 0) {
    ctx.font = `500 12.5px ${fontKh}`;
    ctx.fillStyle = '#64748b';
    ctx.textAlign = 'left';
    ctx.fillText(bi('Gross', 'សរុបដើម', languageMode), padX, y + 10);
    ctx.font = `600 13px ${fontNum}`;
    ctx.fillStyle = '#0f172a';
    ctx.textAlign = 'right';
    ctx.fillText(formatKHR(order.grossTotalKHR), width - padX, y + 10);
    y += 20;

    ctx.font = `500 12.5px ${fontKh}`;
    ctx.fillStyle = '#0f766e';
    ctx.textAlign = 'left';
    ctx.fillText(
      `${bi('Discount', 'កាត់ទឹក', languageMode)} (${order.discountPercent}%)`,
      padX,
      y + 10
    );
    ctx.font = `600 13px ${fontNum}`;
    ctx.textAlign = 'right';
    ctx.fillText(`-${formatKHR(order.discountAmountKHR)}`, width - padX, y + 10);
    y += 22;
  }

  // Grand Total Row
  const statusLabel =
    order.status === 'VOIDED'
      ? bi('VOIDED', 'បានលុប', languageMode)
      : order.paymentMode === 'CASH'
        ? bi('PAID · CASH', 'បង់រួច · សាច់ប្រាក់', languageMode)
        : bi('CREDIT', 'ជំពាក់', languageMode);

  ctx.fillStyle = '#334155';
  ctx.font = `700 14px ${fontKh}`;
  ctx.textAlign = 'left';
  ctx.fillText(bi('Total', 'សរុប', languageMode), padX, y + 22);

  // Payment badge
  const badgeX = padX + 52;
  ctx.fillStyle = order.status === 'VOIDED' ? '#fee2e2' : order.paymentMode === 'CASH' ? '#ecfdf5' : '#fffbeb';
  ctx.strokeStyle = order.status === 'VOIDED' ? '#fca5a5' : order.paymentMode === 'CASH' ? '#6ee7b7' : '#fcd34d';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(badgeX, y + 5, 118, 24, 12);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = order.status === 'VOIDED' ? '#b91c1c' : order.paymentMode === 'CASH' ? '#047857' : '#b45309';
  ctx.font = `700 11px ${fontKh}`;
  ctx.textAlign = 'center';
  ctx.fillText(statusLabel, badgeX + 59, y + 21);

  // Grand Total KHR + USD
  const primaryTotal =
    currencyDisplay === 'USD'
      ? formatUSD(order.netTotalKHR, exchangeRate)
      : formatKHR(order.netTotalKHR);
  const secondaryTotal =
    currencyDisplay === 'USD'
      ? formatKHR(order.netTotalKHR)
      : formatUSD(order.netTotalKHR, exchangeRate);

  ctx.fillStyle = '#0f172a';
  ctx.font = `800 24px ${fontNum}`;
  ctx.textAlign = 'right';
  ctx.fillText(primaryTotal, width - padX, y + 24);

  if (currencyDisplay !== 'KHR') {
    ctx.fillStyle = '#64748b';
    ctx.font = `600 13px ${fontNum}`;
    ctx.fillText(`(${secondaryTotal})`, width - padX, y + 44);
  }

  y += 62;

  // Anti-Fraud QR Code Footer
  if (qrDataUrl && sealCode) {
    ctx.setLineDash([4, 3]);
    ctx.strokeStyle = '#cbd5e1';
    ctx.beginPath();
    ctx.moveTo(padX, y);
    ctx.lineTo(width - padX, y);
    ctx.stroke();
    ctx.setLineDash([]);

    y += 14;
    ctx.fillStyle = '#047857';
    ctx.font = `700 12px ${fontKh}`;
    ctx.textAlign = 'left';
    ctx.fillText(bi('Official Security QR', 'កូដ QR សុវត្ថិភាពផ្លូវការ', languageMode), padX, y + 16);

    ctx.fillStyle = '#334155';
    ctx.font = `700 12px ${fontNum}`;
    ctx.fillText(`Seal: ${sealCode}`, padX, y + 36);

    ctx.fillStyle = '#64748b';
    ctx.font = `500 10.5px ${fontKh}`;
    ctx.fillText(
      bi('Scan in POS to verify authenticity', 'ស្កេនក្នុងប្រព័ន្ធដើម្បីផ្ទៀងផ្ទាត់វិក្កយបត្រពិត', languageMode),
      padX,
      y + 56
    );

    try {
      const qrImg = await loadImage(qrDataUrl);
      const qrSize = 86;
      ctx.drawImage(qrImg, width - padX - qrSize, y, qrSize, qrSize);
    } catch {
      // ignore QR draw failure
    }
  }

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Failed to encode invoice PNG'));
    }, 'image/png');
  });
}

/**
 * Renders the invoice as a crisp native PDF receipt and opens the OS Share Sheet
 * (AirPrint Print, Save to Files, Telegram) on iPhone/iPad/Android, or downloads on desktop.
 */
export async function shareOrDownloadInvoicePdf(
  opts: Parameters<typeof renderInvoicePngBlob>[0]
): Promise<void> {
  const pngBlob = await renderInvoicePngBlob(opts);
  const imgUrl = URL.createObjectURL(pngBlob);
  try {
    const img = await loadImage(imgUrl);
    const c = document.createElement('canvas');
    c.width = img.width;
    c.height = img.height;
    const ctx = c.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(img, 0, 0);
    const jpegDataUrl = c.toDataURL('image/jpeg', 0.95);
    const b64 = jpegDataUrl.split(',')[1] ?? '';
    const pageW = 226.77; // 80mm thermal width in pt
    const pageH = Math.max(220, (img.height / img.width) * pageW);
    const pdfBlob = buildSinglePagePdfFromJpeg(
      base64ToUint8Array(b64),
      img.width,
      img.height,
      pageW,
      pageH
    );

    const filename = `Invoice_${opts.order.id}.pdf`;
    const file = new File([pdfBlob], filename, { type: 'application/pdf' });
    const nav = navigator as Navigator & {
      canShare?: (data: ShareData) => boolean;
    };
    if (typeof nav.share === 'function' && (!nav.canShare || nav.canShare({ files: [file] }))) {
      try {
        await nav.share({ files: [file], title: filename });
        return;
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
      }
    }

    const pdfUrl = URL.createObjectURL(pdfBlob);
    const a = document.createElement('a');
    a.href = pdfUrl;
    a.download = filename;
    a.target = '_blank';
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(pdfUrl), 60_000);
  } finally {
    URL.revokeObjectURL(imgUrl);
  }
}

/**
 * Generates an invoice PNG screenshot and copies it directly to the system clipboard
 * so the operator can press Ctrl+V into Telegram, Messenger, or any chat app.
 * Falls back to PNG file download if clipboard image write is unsupported.
 */
export async function copyInvoiceScreenshotToClipboard(params: {
  order: BatchOrder;
  exchangeRate: number;
  currencyDisplay: CurrencyDisplay;
  languageMode: LanguageMode;
  qrDataUrl?: string;
  sealCode?: string;
}): Promise<'copied' | 'downloaded'> {
  const blob = await renderInvoicePngBlob(params);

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
      // Fall through to file download if clipboard image permission denied
    }
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `invoice-${params.order.id}.png`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return 'downloaded';
}
