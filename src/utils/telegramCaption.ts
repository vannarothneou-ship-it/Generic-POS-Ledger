import {
  ChannelMatrixMap,
  isKhmerSession,
  SESSION_CONFIGS,
  SessionId,
} from '../types/pos';

export type TelegramImageLayout = 'single' | '4up';

export interface TelegramBotConfigRecord {
  id: string;
  channel_id: string;
  enabled: boolean;
  image_layout?: TelegramImageLayout;
  vn_caption_template: string;
  kh_caption_template: string;
  updated_at?: string;
}

export interface TelegramPostedDrawRecord {
  id: string;
  draw_date: string;
  session_id: string;
  channel_id: string;
  telegram_message_id: string | null;
  caption_used: string | null;
  posted_at: string;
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
