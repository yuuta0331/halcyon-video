// The boot screen, for people. It used to be a scrolling operations log whose
// only progress was "Loading store textures… 0% (1/2013)"; now one bar and one
// sentence carry it, and the log stays underneath for whoever debugs.

import { t, tfill } from '../i18n/index.ts';
import { onStoreVisualReadyChange, storeVisibleProgress } from '../store-visual-ready.ts';
import { storeLoadPercent } from './vr-entry-state.ts';

/** Progress arrives once per poster (thousands); the screen needs far fewer. */
const MIN_INTERVAL_MS = 200;

let lastPaint = 0;
let onPaint: (() => void) | null = null;

export function initBootProgress(opts: { hasSavedSession: boolean; onPaint: () => void }): void {
  onPaint = opts.onPaint;
  setText('boot-title', t('ui.boot.opening'));
  // boot-flow.ts: any key or click skips a slow auto-connect. Say so.
  setText('boot-detail', opts.hasSavedSession ? t('ui.boot.connecting') : t('ui.boot.wait'));
  setText('boot-log-title', t('ui.boot.log'));
  document.getElementById('boot-progress')?.setAttribute('aria-label', t('ui.boot.opening'));
  onStoreVisualReadyChange(() => paint());
}

export function updateBootProgress(): void {
  if (performance.now() - lastPaint < MIN_INTERVAL_MS) return;
  paint();
}

function paint(): void {
  lastPaint = performance.now();
  const p = storeVisibleProgress();
  const pct = storeLoadPercent(p);
  const bar = document.getElementById('boot-progress');
  if (bar) {
    bar.classList.toggle('indeterminate', pct === null);
    if (pct === null) bar.removeAttribute('aria-valuenow');
    else bar.setAttribute('aria-valuenow', String(pct));
    bar.style.setProperty('--pct', `${pct ?? 0}%`);
  }
  if (pct === null) {
    setText('boot-title', t('ui.boot.opening')); // a rebuild starts over
  } else {
    setText('boot-title', tfill('ui.boot.stocking', { pct }));
    setText('boot-detail', p.postersResolved < p.postersExpected
      ? tfill('ui.boot.posters', { done: p.postersResolved, total: p.postersExpected })
      : t('ui.boot.finishing'));
  }
  onPaint?.();
}

function setText(id: string, value: string): void {
  const el = document.getElementById(id);
  if (el && el.textContent !== value) el.textContent = value;
}
