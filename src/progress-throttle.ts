// How often playback position is worth telling the media server about.
//
// Both the in-app player and the mpv poll tick every five seconds. The server
// saves each report to its database and learns nothing new: from a report and a clock it can already work
// out where uninterrupted playback has got to. Ten seconds is the cadence
// Jellyfin's own web client uses.
//
// What it can't work out is a pause, a resume or a seek, so those always go
// through at once — a viewer who pauses and walks away resumes where they left.

export interface ProgressSample {
  itemId: string;
  positionTicks: number;
  isPaused: boolean;
}

const TICKS_PER_MS = 10_000;
export const PROGRESS_MIN_INTERVAL_MS = 10_000;
/** Drift from "position + elapsed" that counts as a seek (or a long stall). */
const JUMP_MS = 4_000;

export class ProgressThrottle {
  private last: (ProgressSample & { at: number }) | null = null;

  /** True when this sample should be sent; remembers it if so. */
  shouldSend(sample: ProgressSample, now: number = Date.now()): boolean {
    const p = this.last;
    if (p && p.itemId === sample.itemId && p.isPaused === sample.isPaused) {
      const elapsed = now - p.at;
      const expected = p.positionTicks / TICKS_PER_MS + (sample.isPaused ? 0 : elapsed);
      const jumped = Math.abs(sample.positionTicks / TICKS_PER_MS - expected) > JUMP_MS;
      // The slack absorbs timer jitter: without it a five-second ticker landing
      // at 9.99s would be refused and the real cadence would be fifteen.
      if (!jumped && elapsed >= 0 && elapsed < PROGRESS_MIN_INTERVAL_MS - 500) return false;
    }
    this.last = { ...sample, at: now };
    return true;
  }

  /** Playback started or stopped: the next sample is news whatever it says. */
  reset(): void {
    this.last = null;
  }
}
