// The Enter VR button on the 2D store screen (#xr-enter-btn).
//
// Until now the button sat on top of the control hint, appeared only once the
// store was open, and swallowed every failure into the console. This controller
// keeps it in one place from the boot screen onwards and always says what is
// going on. It starts nothing by itself: the click handler calls the caller's
// `toggle` synchronously, so requestSession() still runs inside the click's
// user activation, through the same path as the power menu row.

import { t } from '../i18n/index.ts';
import { isStoreVisualReady, onStoreVisualReadyChange, storeVisibleProgress } from '../store-visual-ready.ts';
import type { XrEntryScene, XrSessionActionResult } from '../xr/boot.ts';
import { onXrSupportChange, xrSupportedOrNull } from '../xr/xr-support-probe.ts';
import { keepKeysOnButton } from './key-activation.ts';
import { isInsecureHeadset, storeLoadPercent, vrEntryErrorText, vrEntryView } from './vr-entry-state.ts';

export interface VrEntryDeps {
  scene: () => XrEntryScene | null;
  isFlatMode: () => boolean;
  toggle: () => Promise<XrSessionActionResult>;
  openStore3d: () => Promise<void>;
}

let deps: VrEntryDeps | null = null;
let root: HTMLElement | null = null;
let button: HTMLButtonElement | null = null;
let note: HTMLElement | null = null;
let entering = false;
let error: string | null = null;
let insecure = false;
let painted = '';

/** Repaint if anything changed. Cheap: callers may poll or call it on events. */
export function refreshVrEntry(): void {
  if (!deps || !root || !button || !note) return;
  const scene = deps.scene();
  const storeReady = !!scene && isStoreVisualReady();
  const supported = xrSupportedOrNull() === true;
  const view = vrEntryView({
    supported,
    insecureHeadset: insecure,
    flatMode: deps.isFlatMode(),
    storeReady,
    percent: supported && !storeReady ? storeLoadPercent(storeVisibleProgress()) : null,
    entering,
    presenting: !!scene?.xr?.presenting,
    error,
  });
  const key = JSON.stringify(view);
  if (key === painted && button.textContent === view.label && button.hidden === !view.visible) return;
  painted = key;
  root.hidden = !view.visible;
  button.hidden = !view.visible;
  root.dataset.tone = view.tone;
  button.textContent = view.label;
  // aria-disabled, not disabled: a disabled button drops out of the focus
  // order, and the reason next to it would never be read out.
  button.setAttribute('aria-disabled', String(view.blocked));
  // Percent ticks would chatter; only real changes of state are announced.
  note.setAttribute('aria-live', view.tone === 'loading' ? 'off' : 'polite');
  note.textContent = view.note;
}

/** Enter (or leave) VR and report the outcome under the button. */
export async function activateVrEntry(): Promise<void> {
  if (!deps || entering) return;
  if (deps.isFlatMode() && button?.getAttribute('aria-disabled') !== 'true') {
    // Building the 3D store outlives this click's user activation, so VR
    // itself needs a second press; the note says so.
    await deps.openStore3d();
    refreshVrEntry();
    return;
  }
  if (button?.getAttribute('aria-disabled') === 'true') {
    nudge();
    return;
  }
  entering = true;
  error = null;
  const attempt = deps.toggle(); // must stay synchronous with the click
  refreshVrEntry();
  try {
    error = vrEntryErrorText(await attempt);
  } finally {
    entering = false;
    refreshVrEntry();
  }
}

/** A press on the not-ready button points at the reason instead of nothing. */
function nudge(): void {
  if (!root) return;
  root.classList.remove('nudge');
  void root.offsetWidth; // restart the animation
  root.classList.add('nudge');
}

export function initVrEntry(d: VrEntryDeps): void {
  deps = d;
  root = document.getElementById('vr-entry');
  button = document.getElementById('xr-enter-btn') as HTMLButtonElement | null;
  note = document.getElementById('vr-entry-note');
  if (!root || !button || !note) return;
  insecure = isInsecureHeadset({
    secure: window.isSecureContext,
    hasXr: 'xr' in navigator && !!(navigator as Navigator & { xr?: unknown }).xr,
    userAgent: navigator.userAgent,
  });
  root.setAttribute('aria-label', t('xr.enter'));
  button.addEventListener('click', (e) => {
    // The boot screen treats any click that reaches the document as "skip
    // auto-connect and sign in" (boot-flow.ts); this one is not that.
    e.stopPropagation();
    void activateVrEntry();
    // Hand the keyboard back to the store after a pointer press.
    if (e.detail > 0) button?.blur();
  });
  keepKeysOnButton(button);
  onXrSupportChange(refreshVrEntry);
  onStoreVisualReadyChange(refreshVrEntry);
  refreshVrEntry();
}
