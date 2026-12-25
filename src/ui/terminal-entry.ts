// Real text fields for the two screens that are typed on the counter CRT:
// search, and NEW STORE SETUP (server address, then name and password).
//
// Both read raw keydown events, which only a hardware keyboard sends. A headset
// or tablet opens its own keyboard solely for a focused text field, so a Quest
// user could not connect a server or search at all; Japanese input (IME) and
// paste never worked anywhere. The CRT stays the display, this is the way in.

import { t } from '../i18n/index.ts';
import type { SetupKey } from '../store-setup-screens.ts';
import { addressProblem, connectErrorText } from './connect-help.ts';
import { keepKeysOnButton } from './key-activation.ts';

export interface TerminalEntryDeps {
  isSearchOpen: () => boolean;
  isSetupOpen: () => boolean;
  /** What has been typed so far (a key can beat the field to it). */
  getSearch: () => string;
  /** Replace the search text; results repaint on the CRT. */
  setSearch: (query: string) => void;
  confirmSearch: () => void;
  /** One remote press for the setup terminal. */
  setupInput: (key: SetupKey) => Promise<void>;
  /** Overtype the setup row the cursor is on. */
  setupType: (text: string) => void;
  /** Must an address be typed, or does the account supply it (Plex)? */
  setupNeedsAddress: () => boolean;
  pageProtocol: string;
}

type Mode = 'none' | 'search' | 'address' | 'login';

/** Screen state store-setup-flow.ts publishes with every repaint. */
interface SetupScreenTell { kind: string; lines: string[]; cursorLine: number }

/** In both typed setup screens the menu rows start at this CRT line. */
const FIRST_ROW_LINE = 5;
/** …and both list four rows, with the error line after them. */
const ERROR_LINE = 9;

let deps: TerminalEntryDeps | null = null;
let form: HTMLFormElement | null = null;
let first: HTMLInputElement | null = null;
let second: HTMLInputElement | null = null;
let label1: HTMLLabelElement | null = null;
let label2: HTMLLabelElement | null = null;
let submit: HTMLButtonElement | null = null;
let message: HTMLElement | null = null;
let mode: Mode = 'none';
/** Filling in the CRT rows: the form must not follow the screen meanwhile. */
let sending = false;
/** A sign-in is under way (Plex: up to 15 minutes) and its screen is still up. */
let connecting = false;

function setupTell(): SetupScreenTell | null {
  return (window as unknown as { __setupScreen?: SetupScreenTell }).__setupScreen ?? null;
}

function wantedMode(): Mode {
  if (!deps) return 'none';
  if (deps.isSearchOpen()) return 'search';
  if (!deps.isSetupOpen()) return 'none';
  const kind = setupTell()?.kind;
  return kind === 'home' ? 'address' : kind === 'manual-auth' ? 'login' : 'none';
}

/** Follow the terminals. Called from the HUD's 200 ms poll; free when idle. */
export function refreshTerminalEntry(): void {
  if (!form || !first || !second || sending) return;
  const next = wantedMode();
  if (next === mode) return;
  mode = next;
  connecting = false;
  form.dataset.mode = next;
  form.hidden = next === 'none';
  if (message) message.textContent = '';
  if (next === 'none') {
    if (form.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
    return;
  }
  first.value = next === 'address' ? localStorage.getItem('jellyfin_url') ?? ''
    : next === 'search' ? deps!.getSearch() : '';
  second.value = '';
  first.type = next === 'address' ? 'url' : next === 'search' ? 'search' : 'text';
  first.autocomplete = next === 'login' ? 'username' : 'off';
  first.placeholder = next === 'address' ? 'https://jellyfin.example.com' : '';
  label1!.textContent = t(next === 'address' ? 'login.serverAddress' : next === 'login' ? 'login.user' : 'ui.entry.search');
  label2!.textContent = t('login.pass');
  submit!.textContent = t(next === 'search' ? 'ui.entry.open' : 'ui.entry.connect');
  for (const el of form.querySelectorAll<HTMLElement>('[data-login-only]')) el.hidden = next !== 'login';
  // Search is all typing, so start there. Setup is also a menu (demo store,
  // Plex) that a remote must keep driving: its field waits to be pressed.
  if (next === 'search') first.focus();
}

/** Is this keydown for one of our fields rather than for the CRT? */
export function isTerminalEntryTarget(e: Event): boolean {
  return !!form && e.target instanceof HTMLInputElement && form.contains(e.target);
}

async function moveToRow(row: number): Promise<void> {
  for (let i = 0; i < 6; i++) {
    const tell = setupTell();
    if (!tell || tell.cursorLine === FIRST_ROW_LINE + row) return;
    await deps!.setupInput(tell.cursorLine > FIRST_ROW_LINE + row ? 'up' : 'down');
  }
}

async function fillRow(row: number, value: string): Promise<void> {
  await moveToRow(row);
  deps!.setupType(value);
}

async function sendSetup(): Promise<void> {
  if (mode === 'address') {
    const optional = !first!.value.trim() && !deps!.setupNeedsAddress();
    const problem = optional ? null
      : addressProblem({ address: first!.value, pageProtocol: deps!.pageProtocol });
    if (problem) {
      message!.textContent = problem;
      return;
    }
    await fillRow(1, first!.value.trim());
  } else {
    if (!first!.value.trim()) {
      message!.textContent = t('ui.connect.typeName');
      return;
    }
    await fillRow(0, first!.value.trim());
    await fillRow(1, second!.value);
  }
  message!.textContent = '';
  await moveToRow(2);
  (document.activeElement as HTMLElement | null)?.blur?.();
  const sent = { mode, address: first!.value.trim() };
  // From here the CRT has its own screens (dialing, a Plex code to copy): let
  // the form follow them instead of staying up until the sign-in is over.
  sending = false;
  connecting = true;
  await deps!.setupInput('ok');
  connecting = false;
  // The CRT adds its error under the menu rows; the field says what to do.
  const failure = setupTell()?.lines[ERROR_LINE];
  if (!failure || wantedMode() !== sent.mode) return;
  refreshTerminalEntry(); // back from the CRT's screens with an empty form
  first!.value = sent.address;
  message!.textContent = sent.mode === 'address'
    ? connectErrorText('No response', { address: sent.address, pageProtocol: deps!.pageProtocol })
    : failure;
}

export function initTerminalEntry(d: TerminalEntryDeps): void {
  const host = document.getElementById('app-container');
  if (!host || form) return;
  deps = d;

  form = document.createElement('form');
  form.id = 'terminal-entry';
  form.hidden = true;
  form.noValidate = true;
  form.innerHTML = `
    <label for="te-first"></label>
    <input id="te-first" autocapitalize="none" spellcheck="false" enterkeyhint="go" />
    <label for="te-second" data-login-only hidden></label>
    <input id="te-second" type="password" autocomplete="current-password" enterkeyhint="go" data-login-only hidden />
    <button type="submit"></button>
    <p class="te-message" role="alert"></p>`;
  first = form.querySelector('#te-first');
  second = form.querySelector('#te-second');
  [label1, label2] = Array.from(form.querySelectorAll('label'));
  submit = form.querySelector('button');
  message = form.querySelector('.te-message');
  host.appendChild(form);
  keepKeysOnButton(submit!);

  // Registered at startup, so it runs before the setup terminal's own capture
  // listener: typing in these fields must not also land on the CRT.
  window.addEventListener('keydown', (e) => {
    if (mode !== 'address' && mode !== 'login') return;
    if (!isTerminalEntryTarget(e)) return;
    e.stopImmediatePropagation();
    if (e.key === 'Escape') (e.target as HTMLElement).blur();
  }, true);

  first!.addEventListener('input', () => {
    if (mode === 'search') deps?.setSearch(first!.value);
    else if (message) message.textContent = '';
  });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (mode === 'search') {
      deps?.confirmSearch();
      return;
    }
    if (sending || connecting) return;
    sending = true;
    void sendSetup().finally(() => { sending = false; connecting = false; });
  });
}
