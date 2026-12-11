import React from 'react';
import { Camera, CheckCircle2, Clock, DownloadCloud, Printer, RefreshCw, RotateCcw, Send, Sparkles } from 'lucide-react';
import { postResultOptionAToTelegram } from '../../services/telegramResultBot';
import { copyPngBlobForTelegram } from '../../utils/resultScreenshot';
import { emitAppToast } from '../ToastHost';
import {
  ABCD_POSTS,
  ChannelMatrixMap,
  LanguageMode,
  PostId,
  SessionId,
  SESSION_CONFIGS,
} from '../../types/pos';
import { bi, formatDdMmYyyy } from '../../utils/formatters';
import { triggerPrint } from '../../utils/printEngine';
import {
  isTouchMobileOrTablet,
  renderSingleSlipPngBlob,
  shareOrDownloadA4Pdf,
} from '../../utils/a4PdfGenerator';
import { PrintPortal } from '../PrintPortal';

interface KhmerLotteryBoardProps {
  selectedDate: string;
  selectedSession: SessionId;
  derivedPosts: ChannelMatrixMap;
  isConfirmed: boolean;
  lang: LanguageMode;
  onChangePostDigit: (post: PostId, field: 'twoDigit' | 'threeDigit', raw: string) => void;
  onConfirmAndSettle: () => void;
  onResetBoard: () => void;
  onFetchLive?: () => void;
  isFetching?: boolean;
}

const SAMPLE_KH_RESULTS: Partial<Record<SessionId, Record<'A' | 'B' | 'C' | 'D', [string, string]>>> = {
  KH_NEW_0845: { A: ['52', '181'], B: ['09', '117'], C: ['60', '713'], D: ['56', '865'] },
  KH_NEW_1035: { A: ['85', '097'], B: ['67', '252'], C: ['51', '752'], D: ['31', '840'] },
  KH_NEW_1300: { A: ['17', '023'], B: ['30', '096'], C: ['07', '307'], D: ['39', '601'] },
  KH_NEW_1545: { A: ['67', '486'], B: ['68', '699'], C: ['87', '284'], D: ['85', '835'] },
  KH_NEW_1800: { A: ['92', '919'], B: ['81', '481'], C: ['31', '292'], D: ['05', '566'] },
  KH_NEW_1945: { A: ['23', '017'], B: ['38', '353'], C: ['16', '080'], D: ['74', '075'] },
};

export const KhmerLotteryBoard: React.FC<KhmerLotteryBoardProps> = ({
  selectedDate,
  selectedSession,
  derivedPosts,
  isConfirmed,
  lang,
  onChangePostDigit,
  onConfirmAndSettle,
  onResetBoard,
  onFetchLive,
  isFetching = false,
}) => {
  const cfg = SESSION_CONFIGS[selectedSession];
  const isOld = cfg.khVariant !== 'NEW';
  const dateLabel = formatDdMmYyyy(selectedDate);

  const handleLoadSample = () => {
    const sample = SAMPLE_KH_RESULTS[selectedSession] ?? SAMPLE_KH_RESULTS.KH_NEW_0845!;
    for (const p of ABCD_POSTS) {
      const [d2, d3] = sample[p as 'A' | 'B' | 'C' | 'D'];
      onChangePostDigit(p, 'twoDigit', d2);
      onChangePostDigit(p, 'threeDigit', d3);
    }
  };

  const renderPrintColumn = (copyIdx: number) => (
    <div key={copyIdx} className="slip-4up-col bg-white text-black">
      <table className="slip-4up-table">
        <colgroup>
          <col style={{ width: '19%' }} />
          <col style={{ width: '36%' }} />
          <col style={{ width: '45%' }} />
        </colgroup>
        <tbody>
          <tr style={{ backgroundColor: '#f8fafc' }}>
            <td colSpan={3}>
              <div
                className="slip-4up-cell flex-col gap-1"
                style={{ height: '66px', maxHeight: '66px', flexDirection: 'column', padding: '0 4px' }}
              >
                <div
                  className="leading-tight"
                  style={{ fontSize: '18px', fontWeight: 800, color: isOld ? '#b91c1c' : '#0369a1' }}
                >
                  {isOld ? 'លទ្ធផលឆ្នោតខ្មែរចាស់' : 'លទ្ធផលឆ្នោតខ្មែរថ្មី'}
                </div>
                <div
                  className="lottery-digits leading-none text-[#0f172a]"
                  style={{ fontSize: '17px', fontWeight: 800 }}
                >
                  {(() => {
                    const p = selectedDate.split('-');
                    const d = p.length === 3 ? `${p[2]}-${p[1]}-${p[0].slice(-2)}` : dateLabel;
                    return `${d} ${cfg.windowTimeLabel.replace(/\s+/g, '')}`;
                  })()}
                </div>
              </div>
            </td>
          </tr>
          {ABCD_POSTS.map((post) => {
            const c = derivedPosts[post];
            return (
              <tr key={post}>
                <td>
                  <div className="slip-4up-cell" style={{ height: '165px', maxHeight: '165px' }}>
                    <span
                      className="lottery-digits"
                      style={{
                        fontSize: '32px',
                        fontWeight: 800,
                        lineHeight: 1,
                        color: isOld ? '#b91c1c' : '#0369a1',
                      }}
                    >
                      {post}
                    </span>
                  </div>
                </td>
                <td>
                  <div className="slip-4up-cell" style={{ height: '165px', maxHeight: '165px' }}>
                    <span
                      className="lottery-digits tracking-wide text-[#0f172a]"
                      style={{ fontSize: '39px', fontWeight: 800, lineHeight: 1 }}
                    >
                      {c.twoDigit || '••'}
                    </span>
                  </div>
                </td>
                <td>
                  <div className="slip-4up-cell" style={{ height: '165px', maxHeight: '165px' }}>
                    <span
                      className="lottery-digits tracking-wide text-[#0f172a]"
                      style={{ fontSize: '39px', fontWeight: 800, lineHeight: 1 }}
                    >
                      {c.threeDigit || '•••'}
                    </span>
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );

  return (
    <section className="ledger-card rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4 sm:p-5 space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] pb-3.5">
        <div className="flex items-center gap-3">
          <div
            className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-white font-extrabold text-sm shadow-xs ${
              isOld ? 'bg-rose-600' : 'bg-sky-600'
            }`}
          >
            KH
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="apple-display km-label text-base sm:text-lg font-bold text-[var(--text-primary)]">
                {isOld
                  ? bi('Khmer Lottery (Old)', 'លទ្ធផលឆ្នោតខ្មែរចាស់', lang)
                  : bi('Khmer Lottery (New)', 'លទ្ធផលឆ្នោតខ្មែរថ្មី', lang)}
              </h2>
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-bold tabular-nums ${
                  isOld
                    ? 'bg-rose-50 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300'
                    : 'bg-sky-50 text-sky-700 dark:bg-sky-950/50 dark:text-sky-300'
                }`}
              >
                <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                {cfg.windowTimeLabel} · {dateLabel}
              </span>
            </div>
            <p className="km-label text-xs text-[var(--text-muted)]">
              {bi(
                'Enter or tap A, B, C, D (2D & 3D) directly — matches Khmer tickets automatically.',
                'វាយបញ្ចូល ឬកែលេខប៉ុស្តិ៍ A, B, C, D (២ លេខ និង ៣ លេខ) ផ្ទាល់ — ផ្ទៀងផ្ទាត់សំបុត្រដោយស្វ័យប្រវត្តិ។',
                lang
              )}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={async () => {
              try {
                const blob = await renderSingleSlipPngBlob({
                  selectedDate,
                  selectedSession,
                  effectivePosts: derivedPosts,
                  regionsForm: {},
                  resolvedMainRegionId: 'S1',
                  slipBottomPosts: [...ABCD_POSTS],
                });
                const outcome = await copyPngBlobForTelegram(
                  blob,
                  `khmer-result-${selectedDate}-${selectedSession}.png`
                );
                emitAppToast(
                  outcome === 'copied'
                    ? bi('Khmer result image copied! Paste into Telegram.', 'បានចម្លងរូបភាពលទ្ធផលខ្មែរ! អាច Paste ចូល Telegram បានភ្លាម។', lang)
                    : bi('Saved Khmer result PNG.', 'បានរក្សាទុករូបភាព PNG លទ្ធផលខ្មែរ។', lang),
                  'success'
                );
              } catch {
                emitAppToast(bi('Screenshot failed.', 'មិនអាចថតរូបភាពបានទេ។', lang), 'error');
              }
            }}
            className="apple-btn-secondary-pill km-label h-9 inline-flex items-center gap-1.5 px-3 text-xs font-semibold"
          >
            <Camera className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{bi('Copy Image', 'ចម្លងរូប', lang)}</span>
          </button>
          <button
            type="button"
            onClick={async () => {
              try {
                const res = await postResultOptionAToTelegram({
                  slipOpts: {
                    selectedDate,
                    selectedSession,
                    effectivePosts: derivedPosts,
                    regionsForm: {},
                    resolvedMainRegionId: 'S1',
                    slipBottomPosts: [...ABCD_POSTS],
                  },
                  posts: derivedPosts,
                });
                if (res.ok) {
                  emitAppToast(
                    bi(
                      `Posted Khmer result to ${res.channelId ?? '@vnresult168'}!`,
                      `បានផ្សាយលទ្ធផលខ្មែរទៅ ${res.channelId ?? '@vnresult168'} រួចរាល់!`,
                      lang
                    ),
                    'success'
                  );
                } else {
                  emitAppToast(res.error || bi('Telegram post failed.', 'ផ្សាយទៅ Telegram បរាជ័យ។', lang), 'error');
                }
              } catch {
                emitAppToast(bi('Telegram post failed.', 'ផ្សាយទៅ Telegram បរាជ័យ។', lang), 'error');
              }
            }}
            className="apple-btn-press km-label h-9 inline-flex items-center gap-1.5 rounded-xl border border-sky-300 dark:border-sky-700/60 bg-sky-50/80 dark:bg-sky-950/40 px-3 text-xs font-semibold text-sky-700 dark:text-sky-300 hover:border-sky-500"
          >
            <Send className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Telegram</span>
          </button>
          {onFetchLive && (
            <button
              type="button"
              disabled={isFetching}
              onClick={onFetchLive}
              className="apple-btn-press km-label h-9 inline-flex items-center gap-1.5 rounded-xl border border-blue-200 dark:border-blue-800/60 bg-blue-50/70 dark:bg-blue-950/30 px-3 text-xs font-semibold text-[#0265DC] dark:text-blue-300 hover:bg-blue-100/70 disabled:opacity-60"
            >
              {isFetching ? (
                <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <DownloadCloud className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{bi('Fetch Live KH', 'ទាញលទ្ធផលខ្មែរផ្ទាល់', lang)}</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleLoadSample}
            className="apple-btn-press km-label h-9 inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 text-xs font-semibold text-[var(--text-primary)] hover:border-[#0265DC]"
          >
            <Sparkles className="h-3.5 w-3.5 text-[#0265DC]" aria-hidden="true" />
            <span>{bi('Sample', 'ទិន្នន័យគំរូ', lang)}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              if (isTouchMobileOrTablet()) {
                void shareOrDownloadA4Pdf({
                  selectedDate,
                  selectedSession,
                  effectivePosts: derivedPosts,
                  regionsForm: {},
                  resolvedMainRegionId: 'S1',
                  slipBottomPosts: ['B', 'C', 'D'],
                });
              } else {
                void triggerPrint('slip-4up', 'a4');
              }
            }}
            className="apple-btn-press km-label h-9 inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 text-xs font-semibold text-[var(--text-primary)] hover:border-[#0265DC]"
          >
            <Printer className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{bi('Print 4-Up A4', 'បោះពុម្ព A4 (4)', lang)}</span>
          </button>

          <button
            type="button"
            onClick={onResetBoard}
            title={bi('Clear results', 'សម្អាតលទ្ធផល', lang)}
            className="apple-btn-press inline-flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-rose-600"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={onConfirmAndSettle}
            className={`apple-btn-press km-label h-9 inline-flex items-center gap-1.5 rounded-xl px-4 text-xs font-bold text-white shadow-xs ${
              isConfirmed
                ? 'bg-emerald-600 hover:bg-emerald-700'
                : isOld
                  ? 'bg-rose-600 hover:bg-rose-700'
                  : 'bg-sky-600 hover:bg-sky-700'
            }`}
          >
            <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
            <span>
              {isConfirmed
                ? bi('Confirmed', 'បានបញ្ជាក់រួច', lang)
                : bi('Confirm & Settle', 'បញ្ជាក់លទ្ធផល', lang)}
            </span>
          </button>
        </div>
      </div>

      {/* Crisp A / B / C / D Input Board (Matching Official Khmer Lottery Style) */}
      <div
        className={`rounded-2xl border-2 p-3 sm:p-4 space-y-2.5 ${
          isOld
            ? 'border-rose-200 bg-rose-50/40 dark:border-rose-900/60 dark:bg-rose-950/20'
            : 'border-sky-200 bg-sky-50/40 dark:border-sky-900/60 dark:bg-sky-950/20'
        }`}
      >
        <div className="grid grid-cols-12 gap-2.5 px-1 text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
          <div className="col-span-2 text-center">{bi('Post', 'ប៉ុស្តិ៍', lang)}</div>
          <div className="col-span-5 text-center">{bi('2-Digit (2D)', '២ លេខ (2D)', lang)}</div>
          <div className="col-span-5 text-center">{bi('3-Digit (3D)', '៣ លេខ (3D)', lang)}</div>
        </div>

        {ABCD_POSTS.map((post) => {
          const codes = derivedPosts[post];
          return (
            <div key={post} className="grid grid-cols-12 items-center gap-2.5">
              <div
                className={`col-span-2 flex h-14 items-center justify-center rounded-xl text-2xl font-extrabold text-white shadow-xs ${
                  isOld ? 'bg-rose-600' : 'bg-sky-600'
                }`}
              >
                {post}
              </div>
              <div className="col-span-5">
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={2}
                  value={codes.twoDigit}
                  onChange={(e) =>
                    onChangePostDigit(post, 'twoDigit', e.target.value.replace(/\D/g, '').slice(0, 2))
                  }
                  placeholder="00"
                  aria-label={`${post} 2D`}
                  className={`lottery-digits h-14 w-full rounded-xl border border-[var(--border-hairline)] bg-white dark:bg-[var(--bg-surface)] text-center text-3xl sm:text-4xl font-bold tracking-widest focus:outline-none focus:ring-2 ${
                    isOld
                      ? 'text-blue-700 dark:text-blue-300 focus:border-rose-500 focus:ring-rose-500/20'
                      : 'text-slate-900 dark:text-white focus:border-sky-500 focus:ring-sky-500/20'
                  }`}
                />
              </div>
              <div className="col-span-5">
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={3}
                  value={codes.threeDigit}
                  onChange={(e) =>
                    onChangePostDigit(post, 'threeDigit', e.target.value.replace(/\D/g, '').slice(0, 3))
                  }
                  placeholder="000"
                  aria-label={`${post} 3D`}
                  className={`lottery-digits h-14 w-full rounded-xl border border-[var(--border-hairline)] bg-white dark:bg-[var(--bg-surface)] text-center text-3xl sm:text-4xl font-bold tracking-widest focus:outline-none focus:ring-2 ${
                    isOld
                      ? 'text-blue-700 dark:text-blue-300 focus:border-rose-500 focus:ring-rose-500/20'
                      : 'text-slate-900 dark:text-white focus:border-sky-500 focus:ring-sky-500/20'
                  }`}
                />
              </div>
            </div>
          );
        })}
      </div>

      {/* 4-Up A4 Landscape Print Portal for Khmer Lottery */}
      <PrintPortal active target="slip-4up" preset="a4">
        <div id="printable-slip-4up">
          {[0, 1, 2, 3].map((i) => renderPrintColumn(i))}
        </div>
      </PrintPortal>
    </section>
  );
};
