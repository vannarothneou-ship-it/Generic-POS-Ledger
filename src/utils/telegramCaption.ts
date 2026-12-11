import {
  getSessionPosts,
  isEveningTemplateSession,
  isKhmerSession,
  isSession12Lo,
  SESSION_CONFIGS,
  type ChannelMatrixMap,
  type PostId,
  type SessionId,
  type WindowReferenceRecord,
} from '../types/pos.ts';

export type TelegramImageLayout = 'single' | '4up';

export type TelegramDrawPostStatus =
  | 'observing'
  | 'claiming'
  | 'posted'
  | 'failed'
  | 'skipped_late'
  | 'partial_alerted';

export interface TelegramBotConfigRecord {
  id: string;
  channel_id: string;
  enabled: boolean;
  image_layout?: TelegramImageLayout;
  vn_caption_template: string;
  kh_caption_template: string;
  updated_at?: string;
  last_cron_at?: string | null;
  last_heartbeat_alert_at?: string | null;
  admin_user_ids?: string[] | null;
}

export interface TelegramPostedDrawRecord {
  id: string;
  draw_date: string;
  session_id: string;
  channel_id: string;
  status?: TelegramDrawPostStatus;
  attempts?: number;
  next_retry_at?: string | null;
  last_error?: string | null;
  payload_hash?: string | null;
  result_detected_at?: string | null;
  telegram_message_id: string | null;
  caption_used: string | null;
  posted_at: string | null;
  latency_ms?: number | null;
  partial_alerted_at?: string | null;
  updated_at?: string | null;
}

export const DEFAULT_TELEGRAM_CHANNEL = '@vnresult168';

export const DEFAULT_VN_CAPTION_TEMPLATE =
  '🔴 លទ្ធផលឆ្នោត {market} · {time}\n📅 ថ្ងៃទី {date}\n🏆 A: {A} | B: {B} | C: {C} | D: {D}\n👉 តាមដានលទ្ធផលរហ័ស៖ https://t.me/vnresult168';

export const DEFAULT_KH_CAPTION_TEMPLATE =
  '🔵 លទ្ធផលឆ្នោតខ្មែរថ្មី · {time}\n📅 ថ្ងៃទី {date}\n🏆 A: {A} | B: {B} | C: {C} | D: {D}\n👉 តាមដានលទ្ធផលរហ័ស៖ https://t.me/vnresult168';

export const CAPTION_PLACEHOLDERS = [
  { token: '{date}', en: 'Date (DD-MM-YYYY)', km: 'ថ្ងៃខែឆ្នាំ' },
  { token: '{time}', en: 'Session Time', km: 'ម៉ោងវគ្គ' },
  { token: '{market}', en: 'VN / Khmer', km: 'យួន / ខ្មែរ' },
  { token: '{session}', en: 'Session Title', km: 'ឈ្មោះវគ្គ' },
  { token: '{A}', en: 'Post A', km: 'ប៉ុស្តិ៍ A' },
  { token: '{B}', en: 'Post B', km: 'ប៉ុស្តិ៍ B' },
  { token: '{C}', en: 'Post C', km: 'ប៉ុស្តិ៍ C' },
  { token: '{D}', en: 'Post D', km: 'ប៉ុស្តិ៍ D' },
] as const;

function formatPostSummary(posts: ChannelMatrixMap | undefined, post: 'A' | 'B' | 'C' | 'D'): string {
  const c = posts?.[post];
  if (!c) return '••-•••';
  const d2 = c.twoDigit?.trim() || '••';
  const d3 = c.threeDigit?.trim() || '•••';
  return `${d2}-${d3}`;
}

export function formatTelegramCaption(params: {
  template: string;
  dateISO: string;
  session: SessionId;
  posts?: ChannelMatrixMap;
}): string {
  const cfg = SESSION_CONFIGS[params.session];
  const isKh = isKhmerSession(params.session);
  const parts = params.dateISO.split('-');
  const dmy = parts.length === 3 ? `${parts[2]}-${parts[1]}-${parts[0]}` : params.dateISO;
  const market = isKh ? 'ខ្មែរ' : 'យួន';
  const time = cfg?.windowTimeLabel ?? params.session;
  const sessionTitle = cfg?.kmName ?? time;

  const base =
    params.template?.trim() ||
    (isKh ? DEFAULT_KH_CAPTION_TEMPLATE : DEFAULT_VN_CAPTION_TEMPLATE);

  return base
    .replace(/\{date\}/gi, dmy)
    .replace(/\{time\}/gi, time)
    .replace(/\{market\}/gi, market)
    .replace(/\{session\}/gi, sessionTitle)
    .replace(/\{A\}/g, formatPostSummary(params.posts, 'A'))
    .replace(/\{B\}/g, formatPostSummary(params.posts, 'B'))
    .replace(/\{C\}/g, formatPostSummary(params.posts, 'C'))
    .replace(/\{D\}/g, formatPostSummary(params.posts, 'D'))
    .slice(0, 1000);
}

/**
 * Extracts ordered Lo numbers from S1 tiers while strictly preserving leading zeros.
 * - KH sessions: [] (Lo disabled)
 * - VN_1314: 12 Lo numbers (tier6[0..2], tier5[0], tier4[0..6], tier3[0])
 * - Other daytime VN + PM_1630: 15 Lo numbers (tier6..tier1)
 * - Evening template (EV_1830, VN_1915, VN_2030): 19 Lo numbers (tier5[5..0], tier4[3..0], tier3[5..0], tier2[1..0], tier1[0])
 */
export function extractOrderedLoNumbers(record: WindowReferenceRecord, session: SessionId): string[] {
  if (isKhmerSession(session)) return [];
  const tiers = record.regions?.S1?.tiers;
  if (!tiers) return [];

  if (isEveningTemplateSession(session)) {
    const t5 = tiers.tier5 ?? [];
    const t4 = tiers.tier4 ?? [];
    const t3 = tiers.tier3 ?? [];
    const t2 = tiers.tier2 ?? [];
    const t1 = tiers.tier1 ?? [];
    return [
      t5[5] ?? '',
      t5[4] ?? '',
      t5[3] ?? '',
      t5[2] ?? '',
      t5[1] ?? '',
      t5[0] ?? '',
      t4[3] ?? '',
      t4[2] ?? '',
      t4[1] ?? '',
      t4[0] ?? '',
      t3[5] ?? '',
      t3[4] ?? '',
      t3[3] ?? '',
      t3[2] ?? '',
      t3[1] ?? '',
      t3[0] ?? '',
      t2[1] ?? '',
      t2[0] ?? '',
      t1[0] ?? '',
    ].map((v) => v.trim());
  }

  const ordered = [
    tiers.tier6?.[0] ?? '',
    tiers.tier6?.[1] ?? '',
    tiers.tier6?.[2] ?? '',
    tiers.tier5?.[0] ?? '',
    tiers.tier4?.[0] ?? '',
    tiers.tier4?.[1] ?? '',
    tiers.tier4?.[2] ?? '',
    tiers.tier4?.[3] ?? '',
    tiers.tier4?.[4] ?? '',
    tiers.tier4?.[5] ?? '',
    tiers.tier4?.[6] ?? '',
    tiers.tier3?.[0] ?? '',
    tiers.tier3?.[1] ?? '',
    tiers.tier2?.[0] ?? '',
    tiers.tier1?.[0] ?? '',
  ].map((v) => v.trim());

  const count = isSession12Lo(session) ? 12 : 15;
  return ordered.slice(0, count);
}

/**
 * Formats a complete Telegram text post using the configured caption template
 * plus all published A–Z posts and Lo numbers for the session (leading zeros preserved).
 */
export function buildTelegramFullResultText(
  record: WindowReferenceRecord,
  session: SessionId,
  caption: string
): string {
  const lines: string[] = [caption.trim(), ''];
  const expectedPosts: PostId[] =
    session === 'PM_1630'
      ? (['A', 'B', 'C', 'D', 'F', 'I', 'N', 'K', 'P', 'O', 'Z'] as PostId[]).filter(
          (p) => Boolean(record.posts?.[p]?.twoDigit || record.posts?.[p]?.threeDigit)
        )
      : getSessionPosts(session);

  if (isEveningTemplateSession(session)) {
    const postA = record.posts?.A;
    if (postA) {
      const d2s = postA.twoDigits?.length ? postA.twoDigits.join(' · ') : postA.twoDigit || '••';
      const d3s = postA.threeDigits?.length ? postA.threeDigits.join(' · ') : postA.threeDigit || '•••';
      lines.push(`A (2D): ${d2s}`);
      lines.push(`A (3D): ${d3s}`);
    }
    for (const p of ['B', 'C', 'D'] as const) {
      const c = record.posts?.[p];
      if (c && (c.twoDigit || c.threeDigit)) {
        lines.push(`${p}: ${c.twoDigit || '••'} - ${c.threeDigit || '•••'}`);
      }
    }
  } else {
    for (const p of expectedPosts) {
      const c = record.posts?.[p];
      if (c && (c.twoDigit || c.threeDigit)) {
        lines.push(`${p}: ${c.twoDigit || '••'} - ${c.threeDigit || '•••'}`);
      }
    }
  }

  const loNumbers = extractOrderedLoNumbers(record, session).filter(Boolean);
  if (loNumbers.length > 0) {
    lines.push('');
    lines.push(`Lo (${loNumbers.length}):`);
    for (let i = 0; i < loNumbers.length; i += 5) {
      lines.push(loNumbers.slice(i, i + 5).join(' · '));
    }
  }

  return lines.join('\n').slice(0, 4000);
}
