// What the Enter VR button on the 2D store screen says and allows, as pure
// functions. The DOM half (vr-entry.ts) only paints what this decides.
//
// The rule behind every branch: a button that will not work right now stays
// where it is and says why. It is hidden only where VR cannot exist at all.

import { t, tfill, type MessageKey } from '../i18n/index.ts';
import type { XrSessionActionResult } from '../xr/boot.ts';
import type { StoreVisibleProgress } from '../store-visual-ready.ts';

export type VrEntryTone = 'loading' | 'ready' | 'busy' | 'live' | 'error';

export interface VrEntryInput {
  /** The shared immersive-vr probe answered `true`. */
  supported: boolean;
  /** A headset browser on a plain-http page: WebXR is withheld by the browser. */
  insecureHeadset: boolean;
  flatMode: boolean;
  /** Scene published AND its first look finished uploading. */
  storeReady: boolean;
  /** 0–100, or null while there is nothing to count yet. */
  percent: number | null;
  entering: boolean;
  presenting: boolean;
  /** Localized text of the last failed attempt, if it has not been retried. */
  error: string | null;
}

export interface VrEntryView {
  visible: boolean;
  /** Announced as disabled, but still focusable so the reason can be read. */
  blocked: boolean;
  label: string;
  note: string;
  tone: VrEntryTone;
}

export function vrEntryView(s: VrEntryInput): VrEntryView {
  const enter = t('xr.enter');
  if (s.insecureHeadset) {
    return { visible: true, blocked: true, label: enter, note: t('ui.vr.needsHttps'), tone: 'error' };
  }
  if (!s.supported) {
    return { visible: false, blocked: true, label: enter, note: '', tone: 'loading' };
  }
  if (s.presenting) {
    return { visible: true, blocked: false, label: t('xr.exit'), note: '', tone: 'live' };
  }
  if (s.entering) {
    return { visible: true, blocked: true, label: t('ui.vr.starting'), note: t('ui.vr.startingNote'), tone: 'busy' };
  }
  if (s.flatMode) {
    return { visible: true, blocked: false, label: enter, note: t('ui.vr.from2d'), tone: 'ready' };
  }
  if (!s.storeReady) {
    return {
      visible: true, blocked: true, label: enter,
      note: s.percent === null ? t('ui.vr.preparing') : tfill('ui.vr.preparingPct', { pct: s.percent }),
      tone: 'loading',
    };
  }
  if (s.error) {
    return { visible: true, blocked: false, label: enter, note: s.error, tone: 'error' };
  }
  return { visible: true, blocked: false, label: enter, note: t('ui.vr.ready'), tone: 'ready' };
}

/** Whole-store progress for people: one number, never 100 before it is true. */
export function storeLoadPercent(p: StoreVisibleProgress): number | null {
  if (p.visualReady) return 100;
  const total = p.postersExpected + p.signageExpected + p.otherExpected;
  if (p.startedAt === null || total <= 0) return null;
  const done = p.postersResolved + p.signageReady + p.otherReady;
  return Math.max(0, Math.min(99, Math.floor((done / total) * 100)));
}

const ERROR_BY_NAME: Record<string, MessageKey> = {
  // Permission refused, or the click's user activation was already spent.
  NotAllowedError: 'ui.vr.err.blocked',
  SecurityError: 'ui.vr.err.blocked',
  // Another immersive session is still open somewhere.
  InvalidStateError: 'ui.vr.err.busy',
  NotSupportedError: 'ui.vr.err.unsupported',
};

/** What to tell the person after a failed attempt; null when nothing failed. */
export function vrEntryErrorText(r: XrSessionActionResult): string | null {
  if (r.ok || r.reason === 'ENTERING') return null;
  if (r.reason === 'STORE_LOADING' || r.reason === 'STORE_SCENE_NOT_READY' || r.reason === 'XR_RUNTIME_NOT_READY') {
    return t('ui.vr.preparing');
  }
  if (r.reason === 'SESSION_NOT_PRESENTING') return t('ui.vr.err.notShown');
  const known = r.errorName ? ERROR_BY_NAME[r.errorName] : undefined;
  if (known) return t(known);
  if (/not available|navigator\.xr missing/i.test(r.error ?? '')) return t('ui.vr.err.unsupported');
  const detail = (r.error ?? '').trim().slice(0, 90);
  return detail ? `${t('ui.vr.err.generic')} (${detail})` : t('ui.vr.err.generic');
}

/**
 * navigator.xr does not exist on an insecure origin, so a headset opening
 * http://<lan-ip> looks exactly like a device with no VR. Only headset
 * browsers are told; everyone else simply gets no button.
 */
export function isInsecureHeadset(env: { secure: boolean; hasXr: boolean; userAgent: string }): boolean {
  return !env.secure && !env.hasXr && isHeadsetBrowser(env.userAgent);
}

export function isHeadsetBrowser(userAgent: string): boolean {
  return /OculusBrowser|Quest|PicoBrowser|\bWolvic\b/i.test(userAgent);
}
