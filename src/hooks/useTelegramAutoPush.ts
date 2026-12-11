import { useEffect, useRef } from 'react';
import { emitAppToast } from '../components/ToastHost';
import { supabaseBrowserRuntime } from '../services/supabaseBrowser';
import {
  loadTelegramBotStatus,
  triggerTelegramAutoPushTick,
} from '../services/telegramResultBot';
import type { SessionId } from '../types/pos';
import { getPhnomPenhClock, LIVE_WINDOWS } from '../utils/drawSchedule';

const LOOKBACK_MINUTES = 20;
const ACTIVE_TICK_MS = 15_000; // 15s during live draw windows (+20m lookback) for 2-poll ASAP delivery
const OBSERVING_CONFIRM_MS = 11_000; // 11s follow-up right after 10s stability window when Poll #1 observed a complete draw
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
 * Reacts instantaneously when a complete result appears on the table (`pos:official-result-complete`)
 * and schedules the 2nd stability confirmation poll 11s later automatically.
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
    let confirmTimerId: number | null = null;

    const scheduleConfirmPoll = (prioritySession?: SessionId) => {
      if (cancelled) return;
      if (confirmTimerId !== null) window.clearTimeout(confirmTimerId);
      confirmTimerId = window.setTimeout(() => {
        confirmTimerId = null;
        void runTickIfDue(true, prioritySession);
      }, OBSERVING_CONFIRM_MS);
    };

    const runTickIfDue = async (force = false, prioritySession?: SessionId) => {
      if (cancelled || !eligibleRef.current || inFlightRef.current) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      if (!force && typeof document !== 'undefined' && document.visibilityState === 'hidden') return;

      const now = new Date();
      const active = isInAnyDrawWindowOrLookback(now);
      const operating = isInOperatingHours(now);
      if (!force && !active && !operating) return;

      const minGap = active ? ACTIVE_TICK_MS : HEARTBEAT_TICK_MS;
      if (!force && Date.now() - lastTickAtRef.current < minGap - 1500) return;

      inFlightRef.current = true;
      lastTickAtRef.current = Date.now();
      try {
        const res = await triggerTelegramAutoPushTick(prioritySession);
        if (cancelled) return;
        if (res.ok && res.posted && res.posted.length > 0) {
          emitAppToast(
            `Telegram auto-posted: ${res.posted.join(', ')} → ${res.channelId ?? '@vnresult168'}`,
            'success'
          );
        }
        // If Poll #1 observed a complete draw, immediately schedule Poll #2 right after the 10s stability window!
        if (res.ok && res.observing && res.observing.length > 0) {
          scheduleConfirmPoll((res.observing[0] as SessionId) || prioritySession);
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

    const checkEligibilityAndStart = async (prioritySession?: SessionId) => {
      try {
        const status = await loadTelegramBotStatus();
        if (cancelled) return;
        eligibleRef.current =
          status.authStatus === 'ok' &&
          status.botConfigured &&
          status.storageConfigured &&
          status.config.enabled !== false;
        if (eligibleRef.current) {
          void runTickIfDue(true, prioritySession);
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
        if (confirmTimerId !== null) {
          window.clearTimeout(confirmTimerId);
          confirmTimerId = null;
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

    const handleResultComplete = (event: Event) => {
      const detail = (event as CustomEvent<{ date?: string; session?: SessionId }>).detail;
      const prioritySession = detail?.session;
      if (!eligibleRef.current) {
        void checkEligibilityAndStart(prioritySession);
      } else {
        void runTickIfDue(true, prioritySession);
      }
    };

    const handleConfigUpdated = () => {
      void checkEligibilityAndStart();
    };

    window.addEventListener('online', handleResume);
    window.addEventListener('focus', handleResume);
    window.addEventListener('pos:official-result-complete', handleResultComplete);
    window.addEventListener('pos:telegram-config-updated', handleConfigUpdated);
    document.addEventListener('visibilitychange', handleResume);

    return () => {
      cancelled = true;
      if (timerId !== null) window.clearTimeout(timerId);
      if (confirmTimerId !== null) window.clearTimeout(confirmTimerId);
      authSub.subscription.unsubscribe();
      window.removeEventListener('online', handleResume);
      window.removeEventListener('focus', handleResume);
      window.removeEventListener('pos:official-result-complete', handleResultComplete);
      window.removeEventListener('pos:telegram-config-updated', handleConfigUpdated);
      document.removeEventListener('visibilitychange', handleResume);
    };
  }, []);
}
