// The 2D screen's Enter VR button, connect help and their strings (src/ui/).
import { initialHomeScreen, setupScreenReplaceText, type SetupScreen } from '../src/store-setup-screens.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { en } from '../src/i18n/en.ts';
import { ja } from '../src/i18n/ja.ts';
import { resetLocaleCache, setLocale, t } from '../src/i18n/index.ts';
import type { StoreVisibleProgress } from '../src/store-visual-ready.ts';
import { addressProblem, connectErrorText } from '../src/ui/connect-help.ts';
import {
  isInsecureHeadset,
  storeLoadPercent,
  vrEntryErrorText,
  vrEntryView,
  type VrEntryInput,
} from '../src/ui/vr-entry-state.ts';

const base: VrEntryInput = {
  supported: true, insecureHeadset: false, flatMode: false, storeReady: true,
  percent: null, entering: false, presenting: false, error: null,
};
const QUEST = 'Mozilla/5.0 (X11; Linux x86_64; Quest 3) OculusBrowser/40.0 Chrome/140.0 VR Safari/537.36';

test('Enter VR is hidden only where VR cannot exist', () => {
  assert.equal(vrEntryView({ ...base, supported: false }).visible, false);
  assert.equal(vrEntryView(base).visible, true);
  assert.equal(vrEntryView({ ...base, storeReady: false }).visible, true);
});

test('Enter VR is blocked with a percentage while the store loads', () => {
  const v = vrEntryView({ ...base, storeReady: false, percent: 42 });
  assert.equal(v.blocked, true);
  assert.match(v.note, /42%/);
  assert.equal(vrEntryView({ ...base, storeReady: false }).note, t('ui.vr.preparing'));
});

test('an earlier failure gives way to a retry, and stays pressable', () => {
  const failed = vrEntryView({ ...base, error: 'why' });
  assert.deepEqual([failed.tone, failed.note, failed.blocked], ['error', 'why', false]);
  assert.equal(vrEntryView({ ...base, error: 'why', entering: true }).tone, 'busy');
  assert.equal(vrEntryView({ ...base, error: 'why', presenting: true }).label, t('xr.exit'));
});

test('flat mode offers the 3D store instead of claiming VR is ready', () => {
  const v = vrEntryView({ ...base, flatMode: true, storeReady: false });
  assert.equal(v.blocked, false);
  assert.equal(v.note, t('ui.vr.from2d'));
});

test('a headset on plain http is told why there is no VR; others are not', () => {
  assert.equal(isInsecureHeadset({ secure: false, hasXr: false, userAgent: QUEST }), true);
  assert.equal(isInsecureHeadset({ secure: true, hasXr: true, userAgent: QUEST }), false);
  assert.equal(isInsecureHeadset({ secure: false, hasXr: false, userAgent: 'Firefox/140' }), false);
  const v = vrEntryView({ ...base, supported: false, insecureHeadset: true });
  assert.deepEqual([v.visible, v.blocked, v.note], [true, true, t('ui.vr.needsHttps')]);
});

test('load percentage never claims 100 early', () => {
  const p = {
    startedAt: 1, visualReady: false,
    postersExpected: 2000, postersResolved: 2000,
    signageExpected: 100, signageReady: 100, otherExpected: 6, otherReady: 6,
  } as unknown as StoreVisibleProgress;
  assert.equal(storeLoadPercent(p), 99);
  assert.equal(storeLoadPercent({ ...p, visualReady: true }), 100);
  assert.equal(storeLoadPercent({ ...p, startedAt: null }), null);
});

test('failed entries map to an instruction, successes to nothing', () => {
  const fail = { ok: false, action: 'none', reason: 'ENTRY_FAILED', presenting: false } as const;
  assert.equal(vrEntryErrorText({ ...fail, errorName: 'NotAllowedError' }), t('ui.vr.err.blocked'));
  assert.equal(vrEntryErrorText({ ...fail, errorName: 'InvalidStateError' }), t('ui.vr.err.busy'));
  assert.match(vrEntryErrorText({ ...fail, error: 'boom' })!, /boom/);
  assert.equal(vrEntryErrorText({ ...fail, reason: 'SESSION_NOT_PRESENTING' }), t('ui.vr.err.notShown'));
  assert.equal(vrEntryErrorText({ ok: true, action: 'entered', reason: 'OK', presenting: true }), null);
});

test('an https page explains http servers before and after dialing', () => {
  const lan = { address: 'http://192.168.1.50:8096', pageProtocol: 'https:' };
  assert.equal(addressProblem(lan), t('ui.connect.mixed'));
  assert.equal(connectErrorText('Failed to fetch', lan), t('ui.connect.mixed'));
  assert.equal(addressProblem({ ...lan, pageProtocol: 'http:' }), null);
  assert.equal(addressProblem({ address: 'http://localhost:8096', pageProtocol: 'https:' }), null);
  assert.equal(addressProblem({ address: 'https://', pageProtocol: 'https:' }), t('ui.connect.typeAddress'));
  assert.match(connectErrorText('Failed to fetch', { ...lan, pageProtocol: 'http:' }), /192\.168\.1\.50/);
  assert.equal(connectErrorText('HTTP error 401: ', lan), t('ui.connect.badLogin'));
});

test('every 2D UI string exists in Japanese with the same placeholders', () => {
  const holes = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join();
  for (const [key, text] of Object.entries(en)) {
    if (!key.startsWith('ui.')) continue;
    const other = (ja as Record<string, string>)[key];
    assert.ok(other, `${key} has no Japanese`);
    assert.equal(holes(other), holes(text), key);
  }
  setLocale('ja');
  try {
    assert.equal(vrEntryView(base).note, ja['ui.vr.ready']);
  } finally {
    setLocale('en');
    resetLocaleCache();
  }
});

test('the closed login form is out of the tab order', () => {
  const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  assert.match(css, /#login-overlay \{[^}]*visibility: hidden/);
  assert.match(css, /#login-overlay\.visible \{[^}]*visibility: visible/);
});

test('overtyping a setup field replaces all of it, spaces included', () => {
  let s: SetupScreen = { kind: 'manual-auth', row: 0, username: 'John Smith', password: '' };
  s = setupScreenReplaceText(s, 'John Smith');
  assert.equal(s.kind === 'manual-auth' && s.username, 'John Smith');
  s = setupScreenReplaceText({ ...initialHomeScreen('http://'), row: 1 }, ' https://a.lan ');
  assert.equal(s.kind === 'home' && s.address, 'https://a.lan');
  const onMenu = { ...initialHomeScreen('http://'), row: 2 };
  assert.equal(setupScreenReplaceText(onMenu, 'x'), onMenu);
});
