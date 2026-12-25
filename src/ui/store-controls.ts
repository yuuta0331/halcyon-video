// On-screen controls for people without a remote: a small toolbar (back, menu,
// search, help) and an on-screen remote with arrows and OK.
//
// Everything in the 3D store is an arrow, OK or Back press. A headset browser,
// a tablet or a mouse has none of those, so from the first shelf there was no
// way back, no menu and no search. Visibility is CSS only, driven by the
// classes pointer-mode.ts puts on <html>; a TV with a remote never sees this.
//
// The arrows, OK and Back go out as ordinary key events from <body>. That is
// deliberate: search, the counter CRT, the membership cards and the clerk each
// capture keys in their own way, and this drives all of them without a second
// copy of who currently owns the input.

import { detectBrowserLocale, LOCALE_KEY, setLocale, t } from '../i18n/index.ts';
import { keepKeysOnButton } from './key-activation.ts';

export interface StoreControlsDeps {
  menu: () => void;
  search: () => void;
  help: () => void;
}

const REMOTE_KEY = 'bb_onscreen_remote';
const REPEAT_DELAY_MS = 400;
const REPEAT_MS = 130;

const icon = (d: string) =>
  `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;

const ICONS = {
  back: icon('<path d="M15 18l-6-6 6-6"/>'),
  menu: icon('<path d="M4 6h16M4 12h16M4 18h16"/>'),
  search: icon('<circle cx="11" cy="11" r="6.5"/><path d="M16 16l5 5"/>'),
  help: icon('<path d="M9 9a3 3 0 1 1 4.6 2.5c-1 .7-1.6 1.2-1.6 2.5"/><path d="M12 18v.01"/>'),
  remote: icon('<rect x="7" y="2.5" width="10" height="19" rx="3"/><circle cx="12" cy="8.5" r="2.2"/><path d="M10.5 14.5h3M10.5 17.5h3"/>'),
  up: icon('<path d="M6 15l6-6 6 6"/>'),
  down: icon('<path d="M6 9l6 6 6-6"/>'),
  left: icon('<path d="M15 18l-6-6 6-6"/>'),
  right: icon('<path d="M9 6l6 6-6 6"/>'),
};

function key(type: 'keydown' | 'keyup', name: string, repeat = false): void {
  // A focused text field would keep the key for itself.
  const el = document.activeElement;
  if (type === 'keydown' && el instanceof HTMLInputElement) el.blur();
  document.body.dispatchEvent(new KeyboardEvent(type, { key: name, bubbles: true, cancelable: true, repeat }));
}

/** One complete press, as the store hears it from a remote. */
export function pressKey(name: string): void {
  key('keydown', name);
  key('keyup', name);
}

function makeButton(id: string, label: string, svg: string, onClick: () => void, showLabel = true): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.id = id;
  b.innerHTML = svg;
  if (showLabel) {
    const text = document.createElement('span');
    text.textContent = label;
    b.appendChild(text);
  } else {
    b.setAttribute('aria-label', label);
  }
  b.addEventListener('click', (e) => {
    onClick();
    if (e.detail > 0) b.blur(); // pointer press: the keyboard stays with the store
  });
  keepKeysOnButton(b);
  return b;
}

/** An arrow repeats while held, like the real button it stands in for. */
function makeArrow(id: string, name: string, label: string, svg: string): HTMLButtonElement {
  let timer: number | null = null;
  let down = false;
  const release = () => {
    if (!down) return;
    down = false;
    if (timer !== null) window.clearTimeout(timer);
    timer = null;
    key('keyup', name);
  };
  const b = makeButton(id, label, svg, () => {}, false);
  b.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || down) return;
    e.preventDefault();
    down = true;
    b.setPointerCapture(e.pointerId);
    key('keydown', name);
    const again = () => {
      key('keydown', name, true);
      timer = window.setTimeout(again, REPEAT_MS);
    };
    timer = window.setTimeout(again, REPEAT_DELAY_MS);
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) b.addEventListener(type, release);
  // Assistive tech and Tab + Enter send a click with no pointer behind it.
  b.addEventListener('click', (e) => { if (e.detail === 0) pressKey(name); });
  return b;
}

function remoteWanted(): boolean | null {
  try {
    const v = localStorage.getItem(REMOTE_KEY);
    return v === null ? null : v === '1';
  } catch {
    return null;
  }
}

export function initStoreControls(deps: StoreControlsDeps): void {
  const host = document.getElementById('app-container');
  if (!host || document.getElementById('store-controls')) return;

  const root = document.createElement('div');
  root.id = 'store-controls';

  const bar = document.createElement('div');
  bar.id = 'store-toolbar';
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-orientation', 'vertical');
  bar.setAttribute('aria-label', t('ui.controls.label'));
  bar.append(
    makeButton('sc-back', t('ui.controls.back'), ICONS.back, () => pressKey('Escape')),
    makeButton('sc-menu', t('ui.controls.menu'), ICONS.menu, deps.menu),
    makeButton('sc-search', t('ui.controls.search'), ICONS.search, deps.search),
    makeButton('sc-help', t('ui.controls.help'), ICONS.help, deps.help),
  );

  const remoteToggle = makeButton('sc-remote-toggle', t('ui.controls.remote'), ICONS.remote, () => {
    const shown = getComputedStyle(remote).display !== 'none';
    try { localStorage.setItem(REMOTE_KEY, shown ? '0' : '1'); } catch { /* private mode: this visit only */ }
    paintRemote(!shown);
  });
  bar.appendChild(remoteToggle);

  const remote = document.createElement('div');
  remote.id = 'store-remote';
  remote.setAttribute('role', 'group');
  remote.setAttribute('aria-label', t('ui.controls.remote'));
  const ok = makeButton('sr-ok', 'OK', '', () => pressKey('Enter'));
  remote.append(
    makeArrow('sr-up', 'ArrowUp', t('ui.controls.up'), ICONS.up),
    makeArrow('sr-left', 'ArrowLeft', t('ui.controls.left'), ICONS.left),
    ok,
    makeArrow('sr-right', 'ArrowRight', t('ui.controls.right'), ICONS.right),
    makeArrow('sr-down', 'ArrowDown', t('ui.controls.down'), ICONS.down),
  );

  const paintRemote = (on: boolean | null) => {
    if (on === null) delete root.dataset.remote; // follow touch-ui
    else root.dataset.remote = on ? 'on' : 'off';
    const shown = on ?? document.documentElement.classList.contains('touch-ui');
    remoteToggle.setAttribute('aria-pressed', String(shown));
  };

  root.append(bar, remote);
  host.appendChild(root);
  paintRemote(remoteWanted());
}

// ─── Backdrops ───────────────────────────────────────────────────────────────

/**
 * Pressing the dimmed store around a small panel backs out of it, as Back does.
 * These panels have a Back key and nothing to click. Not the candy checkout:
 * Back there means "no snacks, start the film", too much for a stray press.
 */
export function initBackdropBack(back: () => void): void {
  for (const id of ['genre-menu-overlay', 'version-picker-overlay', 'exit-confirm-overlay']) {
    const overlay = document.getElementById(id);
    overlay?.addEventListener('click', (e) => { if (e.target === overlay) back(); });
  }
}

// ─── Language offer ──────────────────────────────────────────────────────────

/**
 * The store always opens in English (src/i18n: the browser's language is never
 * applied on its own), and the switch is three pages deep, in English. So a
 * Japanese browser that has never chosen gets asked, on the boot screen, once.
 */
export function initLocaleOffer(): void {
  let chosen: string | null = null;
  try { chosen = localStorage.getItem(LOCALE_KEY); } catch { return; }
  if (chosen || detectBrowserLocale() !== 'ja') return;
  const card = document.querySelector('#boot-overlay .boot-card');
  if (!card) return;
  const b = document.createElement('button');
  b.type = 'button';
  b.id = 'boot-locale-ja';
  b.lang = 'ja';
  b.textContent = '日本語で表示する';
  b.addEventListener('click', (e) => {
    e.stopPropagation(); // not the boot screen's "skip to sign-in" click
    setLocale('ja');
    location.reload();
  });
  keepKeysOnButton(b);
  card.appendChild(b);
}
