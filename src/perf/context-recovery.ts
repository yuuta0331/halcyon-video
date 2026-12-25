// Recovery after the headset takes the GPU context away.
//
// The shelf arrays have no CPU copy on the cheap graph (poster-soft-copies.ts),
// so a restored context comes back with blank covers that still count as
// loaded. The usual cause is memory pressure, and a reload is what gives that
// memory back: start over, but never in a loop. This covers the boot screen; once
// the store is open main.ts does it, and knows to wait for a film to end.

import { usesCheapResourceGraph } from './resource-profile.ts';

const KEY = 'bb_context_reload_at';
export const CONTEXT_RELOAD_COOLDOWN_MS = 60_000;

export function mayReloadAfterContextLoss(last: string | null, now: number): boolean {
  const at = Number(last);
  return !last || !Number.isFinite(at) || now - at >= CONTEXT_RELOAD_COOLDOWN_MS;
}

export function attachContextRecovery(canvas: HTMLCanvasElement): void {
  canvas.addEventListener('webglcontextrestored', () => {
    if (!usesCheapResourceGraph() || !canvas.isConnected) return;
    if (!document.getElementById('boot-overlay')?.classList.contains('visible')) return;
    try {
      if (!mayReloadAfterContextLoss(sessionStorage.getItem(KEY), Date.now())) return;
      sessionStorage.setItem(KEY, String(Date.now()));
    } catch {
      return; // no way to tell a loop apart
    }
    location.reload();
  });
}
