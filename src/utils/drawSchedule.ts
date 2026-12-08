import type { SessionId } from '../types/pos';

/** Cambodia / Vietnam share UTC+7 with no daylight saving. */
const OFFSET_MINUTES = 7 * 60;

/**
 * Local draw windows (minutes after midnight, UTC+7). They start a little before
 * the broadcast (XSMN ~16:10, XSMB ~18:15) and run past the usual finish so late
 * stations and the final special prize are still picked up.
 */
const LIVE_WINDOWS: Record<SessionId, { start: number; end: number }> = {
  PM_1630: { start: 16 * 60 + 5, end: 17 * 60 + 15 },
  EV_1830: { start: 18 * 60 + 5, end: 19 * 60 + 15 },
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
  return clock.minutes >= w.start && clock.minutes <= w.end;
}

/** Minutes until the next draw window opens today, or null if none remain. */
export function minutesUntilNextWindow(now: Date = new Date()): number | null {
  const { minutes } = getPhnomPenhClock(now);
  const upcoming = Object.values(LIVE_WINDOWS)
    .map((w) => w.start - minutes)
    .filter((delta) => delta > 0);
  return upcoming.length > 0 ? Math.min(...upcoming) : null;
}
