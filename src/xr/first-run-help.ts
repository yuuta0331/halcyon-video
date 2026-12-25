// The controls card shown on the first VR visit, and whether it was seen.

import { t } from '../i18n/index.ts';

export const XR_HELP_SEEN_KEY = 'bb_xr_help_seen';

/** The card goes away by itself after this long, or once the player walks. */
export const XR_INTRO_MS = 30_000;
/** Store units (feet) from where the card appeared. */
export const XR_INTRO_WALK_UNITS = 8;

export function xrHelpSeen(): boolean {
  try {
    return localStorage.getItem(XR_HELP_SEEN_KEY) === '1';
  } catch {
    return true; // cannot remember it, so do not show it on every visit
  }
}

export function markXrHelpSeen(): void {
  try {
    localStorage.setItem(XR_HELP_SEEN_KEY, '1');
  } catch {
    /* storage unavailable */
  }
}

/** [control, what it does] in the order they are needed. */
export function xrControlsTable(): [string, string][] {
  return [
    [t('xr.help.leftStick'), t('xr.help.walk')],
    [t('xr.help.rightStick'), t('xr.help.turn')],
    [t('xr.help.trigger'), t('xr.help.pick')],
    [t('xr.help.grip'), t('xr.help.back')],
    [t('xr.help.primary'), t('xr.help.menu')],
  ];
}
