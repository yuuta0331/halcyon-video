// Is a person pointing at the screen, or driving it with a remote?
//
// The store hides the cursor and shows no buttons, which is right for a TV and
// a remote and leaves everyone else stuck: a mouse user cannot see where they
// point, and a Quest browser user has no arrow keys, no OK and no Back at all.
// Two classes on <html> tell the CSS which one is happening:
//
//   pointer-ui  the pointer was used last: show the cursor and the toolbar
//   touch-ui    the pointer is the only input (headset browser, tablet): the
//               toolbar stays up and the on-screen remote is offered
//
// The first navigation key or gamepad press puts the clean 10-foot screen back.

import { isHeadsetBrowser } from './vr-entry-state.ts';

const IDLE_MS = 6000;
/** Browsers send stray mousemoves when the page moves under a still cursor. */
const MOVE_PX = 4;

let timer: number | null = null;
let touchFirst = false;
let lastX = -1;
let lastY = -1;

export function isPointerUi(): boolean {
  return document.documentElement.classList.contains('pointer-ui');
}

function setOn(on: boolean): void {
  const cls = document.documentElement.classList;
  if (cls.contains('pointer-ui') !== on) cls.toggle('pointer-ui', on);
  if (cls.contains('touch-ui') !== (on && touchFirst)) cls.toggle('touch-ui', on && touchFirst);
}

function wake(): void {
  setOn(true);
  if (timer !== null) window.clearTimeout(timer);
  timer = null;
  if (touchFirst) return; // nothing else could bring the buttons back
  timer = window.setTimeout(() => {
    if (document.querySelector('#store-controls:hover, #store-controls:focus-within')) wake();
    else setOn(false);
  }, IDLE_MS);
}

function sleep(): void {
  if (timer !== null) window.clearTimeout(timer);
  timer = null;
  setOn(false);
}

export function initPointerMode(): void {
  touchFirst = isHeadsetBrowser(navigator.userAgent)
    || (window.matchMedia?.('(pointer: coarse)').matches ?? false);

  window.addEventListener('pointermove', (e) => {
    const moved = lastX < 0 ? 0 : Math.abs(e.clientX - lastX) + Math.abs(e.clientY - lastY);
    if (lastX >= 0 && moved < MOVE_PX) return;
    const first = lastX < 0;
    lastX = e.clientX;
    lastY = e.clientY;
    if (!first) wake();
  }, { passive: true, capture: true });
  window.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'touch') touchFirst = true;
    wake();
  }, { passive: true, capture: true });
  window.addEventListener('keydown', (e) => {
    // The on-screen remote sends synthetic keys; those are pointer use.
    // Tab is how a keyboard user reaches the buttons, so it keeps them.
    if (!e.isTrusted || e.key === 'Tab') return;
    const el = document.activeElement;
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return;
    if (el?.closest('#store-controls, #vr-entry')) return;
    if (/^(Arrow|Enter$|Escape$| $)/.test(e.key)) sleep();
  }, true);
  window.addEventListener('gamepad-activity', sleep);

  if (touchFirst) wake();
}
