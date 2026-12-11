import {
  KH_NEW_SESSIONS,
  SESSION_CONFIGS,
  VN_ALL_SESSIONS,
  type LotteryGameMode,
  type SessionId,
} from '../types/pos.ts';

/** Cambodia / Vietnam share UTC+7 with no daylight saving. */
const OFFSET_MINUTES = 7 * 60;

/**
 * Local draw windows (minutes after midnight, UTC+7). They start a little before
 * the broadcast (XSMN ~16:10, XSMB ~18:15) and run past the usual finish so late
 * stations and the final special prize are still picked up.
 */
export interface DrawWindow {
  start: number;
  end: number;
}

export const LIVE_WINDOWS: Partial<Record<SessionId, DrawWindow>> = {
  PM_1630: { start: 16 * 60 + 5, end: 17 * 60 + 15 },
  EV_1830: { start: 18 * 60 + 5, end: 19 * 60 + 15 },
  VN_0930: { start: 9 * 60 + 15, end: 9 * 60 + 50 },
  VN_1030: { start: 10 * 60 + 15, end: 10 * 60 + 50 },
  VN_1130: { start: 11 * 60 + 15, end: 11 * 60 + 50 },
  VN_1230: { start: 12 * 60 + 15, end: 12 * 60 + 50 },
  VN_1314: { start: 13 * 60 + 15, end: 13 * 60 + 50 },
  VN_1430: { start: 14 * 60 + 15, end: 14 * 60 + 50 },
  VN_1530: { start: 15 * 60 + 15, end: 15 * 60 + 50 },
  VN_1730: { start: 17 * 60 + 15, end: 17 * 60 + 50 },
  VN_1915: { start: 19 * 60 + 15, end: 19 * 60 + 50 },
  VN_2030: { start: 20 * 60 + 15, end: 20 * 60 + 50 },
  KH_NEW_0845: { start: 8 * 60 + 35, end: 9 * 60 + 5 },
  KH_NEW_1035: { start: 10 * 60 + 25, end: 10 * 60 + 55 },
  KH_NEW_1300: { start: 12 * 60 + 50, end: 13 * 60 + 20 },
  KH_NEW_1545: { start: 15 * 60 + 35, end: 16 * 60 + 5 },
  KH_NEW_1800: { start: 17 * 60 + 50, end: 18 * 60 + 20 },
  KH_NEW_1945: { start: 19 * 60 + 35, end: 20 * 60 + 5 },
};

export function getPhnomPenhClock(now: Date = new Date()): { dateISO: string; minutes: number } {
  const shifted = new Date(now.getTime() + OFFSET_MINUTES * 60_000);
  const dateISO = shifted.toISOString().slice(0, 10);
  return { dateISO, minutes: shifted.getUTCHours() * 60 + shifted.getUTCMinutes() };
}

/** True while the given session's draw is (or may still be) being broadcast today. */
export function isLiveDrawWindow(
  drawDate: string,
  session: SessionId,
  now: Date = new Date()
): boolean {
  const clock = getPhnomPenhClock(now);
  if (clock.dateISO !== drawDate) return false;
  const w = LIVE_WINDOWS[session];
  if (!w) return false;
  return clock.minutes >= w.start && clock.minutes <= w.end;
}

/**
 * Returns the session currently ON AIR, or the very next upcoming session for today
 * based on Cambodia (UTC+7) local time. E.g. at 8:47 AM -> VN_0930 (9:30 AM); at 10:00 AM -> VN_1030.
 */
export function getCurrentOrNextSession(
  gameMode: LotteryGameMode = 'VN',
  now: Date = new Date()
): SessionId {
  const { minutes } = getPhnomPenhClock(now);
  const list: SessionId[] = gameMode === 'KH' ? KH_NEW_SESSIONS : VN_ALL_SESSIONS;

  // 1. If any session is actively broadcasting right now, pick it
  for (const sId of list) {
    const w = LIVE_WINDOWS[sId];
    if (w && minutes >= w.start && minutes <= w.end) {
      return sId;
    }
  }

  // 2. Otherwise pick the first upcoming session whose draw window hasn't ended yet
  for (const sId of list) {
    const w = LIVE_WINDOWS[sId];
    const cutoffMin = SESSION_CONFIGS[sId].cutoffHour * 60 + SESSION_CONFIGS[sId].cutoffMinute;
    const endMin = w ? w.end : cutoffMin + 25;
    if (minutes <= endMin) {
      return sId;
    }
  }

  // 3. Past last draw of the day -> return the last draw
  return list[list.length - 1] ?? (gameMode === 'KH' ? 'KH_NEW_1945' : 'PM_1630');
}

/** Returns the session currently ON AIR right now (if any). */
export function getOnAirSession(
  gameMode: LotteryGameMode = 'VN',
  now: Date = new Date()
): SessionId | null {
  const { minutes } = getPhnomPenhClock(now);
  const list: SessionId[] = gameMode === 'KH' ? KH_NEW_SESSIONS : VN_ALL_SESSIONS;
  for (const sId of list) {
    const w = LIVE_WINDOWS[sId];
    if (w && minutes >= w.start && minutes <= w.end) {
      return sId;
    }
  }
  return null;
}

/** Minutes until the next draw window opens today, or null if none remain. */
export function minutesUntilNextWindow(now: Date = new Date()): number | null {
  const { minutes } = getPhnomPenhClock(now);
  const upcoming = Object.values(LIVE_WINDOWS)
    .filter((w): w is { start: number; end: number } => Boolean(w))
    .map((w) => w.start - minutes)
    .filter((delta) => delta > 0);
  return upcoming.length > 0 ? Math.min(...upcoming) : null;
}
