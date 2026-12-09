/**
 * Zero-asset Web Audio API tactile feedback for counter numpad entry.
 * Strictly opt-in (gated by user setting) and fails silently if AudioContext is unavailable.
 */

let sharedCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor =
    window.AudioContext ||
    (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!sharedCtx) {
    try {
      sharedCtx = new Ctor();
    } catch {
      return null;
    }
  }
  if (sharedCtx.state === 'suspended') {
    void sharedCtx.resume().catch(() => {});
  }
  return sharedCtx;
}

function playTone(freqHz: number, durationSec: number, gainPeak: number, type: OscillatorType = 'sine'): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freqHz, now);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + durationSec + 0.01);
  } catch {
    // Ignore audio errors on restricted devices
  }
}

export function playKeyClick(): void {
  playTone(920, 0.03, 0.035, 'triangle');
}

export function playConfirmChime(): void {
  playTone(660, 0.07, 0.05, 'sine');
  window.setTimeout(() => playTone(880, 0.09, 0.05, 'sine'), 65);
}

export function playErrorBuzz(): void {
  playTone(220, 0.12, 0.06, 'sawtooth');
}
