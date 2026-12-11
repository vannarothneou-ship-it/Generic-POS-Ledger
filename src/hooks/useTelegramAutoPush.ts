import { useEffect, useRef } from 'react';
import { emitAppToast } from '../components/ToastHost';
import { supabaseBrowserRuntime } from '../services/supabaseBrowser';
import {
  loadTelegramBotStatus,
  triggerTelegramAutoPushTick,
} from '../services/telegramResultBot';
import { getPhnomPenhClock, LIVE_WINDOWS } from '../utils/drawSchedule';

const LOOKBACK_MINUTES = 20;
const ACTIVE_TICK_MS = 15_000; // 15s during live draw windows (+20m lookback) for 2-poll ASAP delivery
const HEARTBEAT_TICK_MS = 180_000; // 3m heartbeat during 08:00–21:30 UTC+7

function isInAnyDrawWindowOrLookback(now = new Date()): boolean {
  const { minutes } = getPhnomPenhClock(now);
  return Object.values(LIVE_WINDOWS).some(
    (w) => Boolean(w) && minutes >= w!.start && minutes <= w!.end + LOOKBACK_MINUTES
  );
}

function isInOperatingHours(now = new Date()): boolean {
  const { minutes } = getPhnomPenhClock(now);
  return minutes >= 8 * 60 && minutes <= 21 * 60 + 30;
}

/**
 * Automatically drives the server's atomic, deduped 18-session Telegram auto-push loop
 * whenever an allow-listed Admin has the app open on Desktop, Mobile, or Tablet.
 * Safe across multiple open devices & Cloudflare Worker because Supabase atomically claims each session once.
 */
export function useTelegramAutoPush(): void {
  const eligibleRef = useRef(false);
  const inFlightRef = useRef(false);
  const lastTickAtRef = useRef(0);

  useEffect(() => {
    const client = supabaseBrowserRuntime.client;
    if (!supabaseBrowserRuntime.configured || !client) return;

    let cancelled = false;
    let timerId: number | null = null;

    const runTickIfDue = async (force = false) => {
      if (cancelled || !eligibleRef.current || inFlightRef.current) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;

      const now = new Date();
      const active = isInAnyDrawWindowOrLookback(now);
      const operating = isInOperatingHours(now);
      if (!force && !active && !operating) return;

      const minGap = active ? ACTIVE_TICK_MS : HEARTBEAT_TICK_MS;
      if (!force && Date.now() - lastTickAtRef.current < minGap - 1500) return;

      inFlightRef.current = true;
      lastTickAtRef.current = Date.now();
      try {
        const res = await triggerTelegramAutoPushTick();
        if (cancelled) return;
        if (res.ok && res.posted && res.posted.length > 0) {
          emitAppToast(
            `Telegram auto-posted: ${res.posted.join(', ')} → ${res.channelId ?? '@vnresult168'}`,
            'success'
          );
        }
      } finally {
        inFlightRef.current = false;
      }
    };

    const scheduleNext = () => {
      if (cancelled) return;
      if (timerId !== null) window.clearTimeout(timerId);
      const delay = isInAnyDrawWindowOrLookback() ? ACTIVE_TICK_MS : 60_000;
      timerId = window.setTimeout(() => {
        void runTickIfDue(false).finally(scheduleNext);
      }, delay);
    };

    const checkEligibilityAndStart = async () => {
      try {
        const status = await loadTelegramBotStatus();
        if (cancelled) return;
        eligibleRef.current =
          status.authStatus === 'ok' &&
          status.botConfigured &&
          status.storageConfigured &&
          status.config.enabled !== false;
        if (eligibleRef.current) {
          void runTickIfDue(true);
          scheduleNext();
        }
      } catch {
        eligibleRef.current = false;
      }
    };

    void checkEligibilityAndStart();

    const { data: authSub } = client.auth.onAuthStateChange((_event, session) => {
      if (!session) {
        eligibleRef.current = false;
        if (timerId !== null) {
          window.clearTimeout(timerId);
          timerId = null;
        }
        return;
      }
      void checkEligibilityAndStart();
    });

    const handleResume = () => {
      if (document.visibilityState !== 'visible') return;
      if (!eligibleRef.current) {
        void checkEligibilityAndStart();
      } else {
        void runTickIfDue(isInAnyDrawWindowOrLookback());
      }
    };

    window.addEventListener('online', handleResume);
    document.addEventListener('visibilitychange', handleResume);

    return () => {
      cancelled = true;
      if (timerId !== null) window.clearTimeout(timerId);
      authSub.subscription.unsubscribe();
      window.removeEventListener('online', handleResume);
      document.removeEventListener('visibilitychange', handleResume);
    };
  }, []);
}
