import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { activateLocale, en, ja, resetLocaleCache } from '../src/i18n/index.ts';
import { setSettingsStorageForTests } from '../src/settings-registry.ts';
import {
  emptyXrUiHit,
  hitXrUiPanel,
  scrollToShow,
  XR_UI_MAX_ROWS,
  XR_UI_PIXEL_HEIGHT,
  XR_UI_PIXEL_WIDTH,
  xrUiPanelLayout,
  type XrUiPanelKind,
  type XrUiRect,
} from '../src/xr/ui/panel-layout.ts';
import { rayHitsPanel, uvToRowIndex } from '../src/xr/ui/hit.ts';
import { uiDistanceFor, XR_UI_DISTANCE_M, XR_UI_MIN_DISTANCE_M } from '../src/xr/ui-placement.ts';
import {
  reloadXrComfort,
  setXrMoveSpeed,
  setXrTurnMode,
  XR_SPEED_KEY,
  XR_TURN_KEY,
  xrComfort,
} from '../src/xr/comfort-settings.ts';
import {
  onXrQualityPresetChange,
  readXrQualityPreset,
  writeXrQualityPreset,
  XR_QUALITY_KEY,
} from '../src/xr/quality-setting.ts';
import { initialSnapTurnState, stepLocomotion, XR_MOVE_SPEED } from '../src/xr/locomotion.ts';
import { xrTitleAction, xrTitleInfo, xrTitleMeta } from '../src/xr/title-info.ts';
import { XR_HELP_SEEN_KEY, XR_INTRO_MS, XR_INTRO_WALK_UNITS, xrHelpSeen } from '../src/xr/first-run-help.ts';
import { XR_OUTSIDE_SETTLE_MS, XrUiSession } from '../src/xr/ui-session.ts';
import { emptyXrButtonSnapshot, xrUiActions } from '../src/xr/ui-input.ts';
import { pulseXrController, XR_CLICK } from '../src/xr/haptics.ts';
import type { Title } from '../src/providers/media-source-provider.ts';

let store: Map<string, string>;

beforeEach(() => {
  store = new Map();
  const storage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v); },
  };
  (globalThis as { localStorage?: unknown }).localStorage = storage;
  setSettingsStorageForTests(storage);
  resetLocaleCache();
  activateLocale('en');
  reloadXrComfort();
});

afterEach(() => {
  delete (globalThis as { localStorage?: unknown }).localStorage;
  setSettingsStorageForTests(null);
  resetLocaleCache();
  activateLocale('en');
});

const KINDS: XrUiPanelKind[] = ['menu', 'settings', 'title', 'help'];
const none = { exitVr() {}, getSettingsScene: () => null };

function insidePanel(r: XrUiRect): boolean {
  return r.x >= 0 && r.y >= 0 && r.w > 0 && r.h > 0
    && r.x + r.w <= XR_UI_PIXEL_WIDTH && r.y + r.h <= XR_UI_PIXEL_HEIGHT;
}

function overlaps(a: XrUiRect, b: XrUiRect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

function movie(over: Partial<Title> = {}): Title {
  return {
    id: 'm', title: 'Heat', year: 1995, duration: '2h 50m', rating: 'R', overview: 'A thief and a detective.',
    director: '', actors: [], genres: ['Crime', 'Drama', 'Thriller'], localPath: '', ...over,
  };
}

function titleSession(action: ReturnType<typeof xrTitleAction>, onAction = () => {}): XrUiSession {
  const s = new XrUiSession({ ...none, titleAction: onAction });
  s.openTitle(xrTitleInfo(movie(), action));
  return s;
}

test('every painted row is the row that gets pressed, for every count and scroll', () => {
  const hit = emptyXrUiHit();
  for (const kind of KINDS) {
    for (let rowCount = 1; rowCount <= 14; rowCount++) {
      if (kind !== 'menu' && kind !== 'settings' && rowCount > 3) continue;
      for (let scroll = 0; scroll < rowCount; scroll++) {
        for (const back of [false, true]) {
          const layout = xrUiPanelLayout({ kind, rowCount, scroll, back });
          layout.rows.forEach((r, i) => {
            for (const fx of [0.001, 0.3, 0.5, 0.999]) {
              for (const fy of [0.001, 0.5, 0.999]) {
                hitXrUiPanel(layout, r.x + r.w * fx, r.y + r.h * fy, hit);
                assert.equal(hit.zone, 'row', `${kind} ${rowCount}/${scroll} row ${i}`);
                assert.equal(hit.row, layout.first + i);
              }
            }
          });
        }
      }
    }
  }
});

test('every row of a long list can be scrolled into view', () => {
  for (let rowCount = 1; rowCount <= 14; rowCount++) {
    for (let index = 0; index < rowCount; index++) {
      for (let from = 0; from < rowCount; from++) {
        const layout = xrUiPanelLayout({ kind: 'settings', rowCount, scroll: scrollToShow(index, from, rowCount) });
        assert.ok(index >= layout.first && index < layout.first + layout.rows.length, `${index}/${rowCount}`);
      }
    }
  }
});

test('panel targets stay on the panel, never overlap, and paging appears only when needed', () => {
  for (const kind of KINDS) {
    for (let rowCount = 1; rowCount <= (kind === 'menu' || kind === 'settings' ? 14 : 3); rowCount++) {
      const layout = xrUiPanelLayout({ kind, rowCount, back: true });
      const targets = [layout.back!, ...layout.rows, ...(layout.pageUp ? [layout.pageUp, layout.pageDown!] : [])];
      for (const r of [...targets, layout.title, layout.footer]) assert.ok(insidePanel(r), `${kind} ${rowCount}`);
      targets.forEach((a, i) => targets.slice(i + 1).forEach((b) => assert.equal(overlaps(a, b), false)));
      assert.equal(!!layout.pageUp, rowCount > XR_UI_MAX_ROWS);
      for (const r of layout.rows) assert.ok(r.h >= 80, 'rows stay about 4 degrees tall');
    }
  }
});

test('back, page and value-arrow zones resolve', () => {
  const hit = emptyXrUiHit();
  const layout = xrUiPanelLayout({ kind: 'settings', rowCount: 9, back: true });
  const at = (r: XrUiRect) => hitXrUiPanel(layout, r.x + r.w / 2, r.y + r.h / 2, hit).zone;
  assert.equal(at(layout.back!), 'back');
  assert.equal(at(layout.pageUp!), 'page-up');
  assert.equal(at(layout.pageDown!), 'page-down');
  const row = layout.rows[2]!;
  const mid = row.y + row.h / 2;
  assert.equal(hitXrUiPanel(layout, row.x + 60, mid, hit).arrow, 0);
  assert.equal(hitXrUiPanel(layout, row.x + row.w - 400, mid, hit).arrow, -1);
  assert.equal(hitXrUiPanel(layout, row.x + row.w - 20, mid, hit).arrow, 1);
  assert.equal(hitXrUiPanel(layout, -1, mid, hit).zone, 'none');
  assert.equal(hitXrUiPanel(layout, 500, 20, hit).zone, 'panel');
});

test('uvToRowIndex agrees with the painted rows', () => {
  for (let count = 1; count <= XR_UI_MAX_ROWS; count++) {
    xrUiPanelLayout({ kind: 'settings', rowCount: count }).rows.forEach((r, i) => {
      assert.equal(uvToRowIndex((r.y + r.h / 2) / XR_UI_PIXEL_HEIGHT, count), i);
    });
  }
});

test('a ray in panel space maps to uv, and misses report false', () => {
  const out = { u: 0, v: 0, t: 0 };
  assert.equal(rayHitsPanel(0, 0, 2, 0, 0, -1, 1.2, 0.9, out), true);
  assert.deepEqual(out, { u: 0.5, v: 0.5, t: 2 });
  assert.equal(rayHitsPanel(0.3, 0.225, 1, 0, 0, -1, 1.2, 0.9, out), true);
  assert.ok(Math.abs(out.u - 0.75) < 1e-9 && Math.abs(out.v - 0.25) < 1e-9);
  assert.equal(rayHitsPanel(0.7, 0, 1, 0, 0, -1, 1.2, 0.9, out), false, 'beside the panel');
  assert.equal(rayHitsPanel(0, 0, 1, 0, 0, 1, 1.2, 0.9, out), false, 'pointing away');
  assert.equal(rayHitsPanel(0, 0, -1, 0, 0, 1, 1.2, 0.9, out), false, 'from behind');
});

test('the panel stops short of a shelf in front of the player', () => {
  assert.equal(uiDistanceFor(null), XR_UI_DISTANCE_M);
  assert.equal(uiDistanceFor(5), XR_UI_DISTANCE_M);
  assert.ok(uiDistanceFor(1.1) < 1.1);
  assert.equal(uiDistanceFor(0.2), XR_UI_MIN_DISTANCE_M);
});

test('comfort settings persist, validate, and drive locomotion', () => {
  assert.equal(xrComfort().turn, '30');
  assert.equal(xrComfort().unitsPerSecond, XR_MOVE_SPEED);
  setXrTurnMode('45');
  setXrMoveSpeed('fast');
  assert.equal(store.get(XR_TURN_KEY), '45');
  assert.equal(store.get(XR_SPEED_KEY), 'fast');
  assert.equal(reloadXrComfort().turn, '45');
  store.set(XR_TURN_KEY, '9000');
  store.set(XR_SPEED_KEY, '<script>');
  assert.equal(reloadXrComfort().turn, '30');
  assert.equal(xrComfort().speed, 'normal');
  assert.equal(xrComfort(), xrComfort(), 'cached: no work per frame');

  const push = { stickX: 0, stickY: -1, snapX: 1, headingYaw: 0, dt: 0.1 };
  setXrTurnMode('60');
  const turned = stepLocomotion(push, initialSnapTurnState(), xrComfort().unitsPerSecond, xrComfort().snapRad);
  assert.ok(Math.abs(turned.step.yawDelta + Math.PI / 3) < 1e-9);
  setXrTurnMode('off');
  const still = stepLocomotion(push, initialSnapTurnState(), xrComfort().unitsPerSecond, xrComfort().snapRad);
  assert.equal(still.step.yawDelta, 0);
  assert.equal(still.step.snapped, false);
});

test('walking speed follows how far the stick is pushed', () => {
  const at = (stickY: number) => -stepLocomotion(
    { stickX: 0, stickY, snapX: 0, headingYaw: 0, dt: 1 }, initialSnapTurnState(),
  ).step.dz;
  assert.equal(at(-1), XR_MOVE_SPEED);
  assert.ok(at(-0.5) > 0 && at(-0.5) < at(-0.8));
  assert.ok(Math.abs(at(-0.1)) === 0, 'dead zone');
});

test('quality preset persists, validates and notifies only on change', () => {
  assert.equal(readXrQualityPreset(), 'balanced');
  const seen: string[] = [];
  const off = onXrQualityPresetChange((p) => seen.push(p));
  writeXrQualityPreset('quality');
  writeXrQualityPreset('quality');
  assert.deepEqual(seen, ['quality']);
  assert.equal(store.get(XR_QUALITY_KEY), 'quality');
  off();
  writeXrQualityPreset('performance');
  assert.deepEqual(seen, ['quality']);
  store.set(XR_QUALITY_KEY, 'ultra');
  assert.equal(readXrQualityPreset(), 'balanced');
});

test('settings apply at once; the time of day waits until the player settles', () => {
  const modes: string[] = [];
  const s = new XrUiSession({ exitVr() {}, getSettingsScene: () => ({ setOutsideMode: (m) => { modes.push(m); } }) });
  s.openSettings();
  const row = (label: string) => s.paint().rows.findIndex((r) => r.label === label);
  const press = (index: number, arrow: -1 | 0 | 1 = 0) => s.press({ zone: 'row', row: index, arrow });

  press(row(en['xr.settings.turn']));
  assert.equal(store.get(XR_TURN_KEY), '45');
  press(row(en['xr.settings.turn']), -1);
  assert.equal(store.get(XR_TURN_KEY), '30');

  const outside = row(en['setting.environment.label']);
  press(outside);
  s.tick(1000, 0, 0);
  press(outside);
  s.tick(1100, 0, 0);
  assert.deepEqual(modes, [], 'stepping past night must not relight the store');
  assert.equal(s.paint().rows[outside]!.value, en['setting.environment.sunset']);
  s.tick(1100 + XR_OUTSIDE_SETTLE_MS, 0, 0);
  assert.deepEqual(modes, ['sunset']);

  press(outside);
  s.back();
  assert.deepEqual(modes, ['sunset', 'day'], 'leaving the panel applies what it shows');
  assert.equal(s.mode, 'MENU');

  s.openSettings();
  press(row(en['locale.label']));
  assert.equal(store.get('bb_locale'), 'ja');
  assert.equal(s.paint().title, ja['xr.settings.title']);
});

test('menu, controls and back lead where they say', () => {
  let exits = 0;
  const s = new XrUiSession({ ...none, exitVr: () => { exits++; } });
  s.openMenu();
  const press = (key: keyof typeof en) => s.press({
    zone: 'row', arrow: 0, row: s.paint().rows.findIndex((r) => r.label === en[key]),
  });
  press('xr.menu.controls');
  assert.equal(s.mode, 'HELP');
  assert.ok(s.paint().table.length >= 5);
  s.back();
  assert.equal(s.mode, 'MENU');
  press('xr.menu.close');
  assert.equal(s.mode, 'WORLD');
  s.openMenu();
  press('xr.menu.exitVr');
  assert.equal(exits, 1);
  assert.equal(s.mode, 'WORLD');
});

test('the title panel offers only what the case can do, and always a way back', () => {
  assert.equal(xrTitleAction(movie()), 'play');
  assert.equal(xrTitleAction(movie(), { carryMode: true }), 'take');
  assert.equal(xrTitleAction(movie({ isSeries: true }), { carryMode: true }), 'episodes');
  assert.equal(xrTitleAction(movie({ game: true })), 'launch');
  assert.equal(xrTitleAction(movie({ discovery: true })), 'order');
  assert.equal(xrTitleAction(movie({ collectionGap: true }), { requested: true }), null);
  assert.equal(xrTitleAction(movie({ comingSoon: true })), null);
  assert.equal(xrTitleAction(movie(), { locked: true }), null);

  let played = 0;
  const s = titleSession('play', () => { played++; });
  assert.equal(s.mode, 'INSPECT');
  assert.deepEqual(s.paint().rows.map((r) => r.label), [en['xr.title.play'], en['xr.title.putBack']]);
  s.activate();
  assert.equal(played, 1);
  s.press({ zone: 'row', row: 1, arrow: 0 });
  assert.equal(s.mode, 'WORLD');

  const unavailable = titleSession(null, () => { played++; });
  assert.equal(unavailable.paint().rows.length, 1);
  unavailable.activate();
  assert.equal(unavailable.mode, 'WORLD');
  assert.equal(played, 1);
});

test('title details leave out what the server does not know', () => {
  assert.equal(xrTitleMeta(movie({ communityRating: 8.26 })), '1995 • 2h 50m • R • 8.3/10 • Crime • Drama');
  assert.equal(xrTitleMeta(movie({ year: 0, duration: 'N/A', rating: '', genres: [] })), '');
  assert.equal(xrTitleInfo(movie({ overview: '' }), 'play').synopsis, en['xr.title.noSynopsis']);
});

test('the first-visit card never blocks walking and is remembered once dismissed', () => {
  const s = new XrUiSession(none);
  s.showIntro(0, 0, 0);
  assert.equal(s.mode, 'WORLD');
  assert.equal(s.panelVisible, true);
  s.endSession();
  assert.equal(xrHelpSeen(), false, 'taking the headset off is not reading it');

  s.showIntro(0, 0, 0);
  s.tick(XR_INTRO_MS - 1, 1, 0);
  assert.equal(s.introVisible, true);
  s.tick(10, XR_INTRO_WALK_UNITS + 1, 0);
  assert.equal(s.introVisible, false);
  assert.equal(store.get(XR_HELP_SEEN_KEY), '1');

  s.showIntro(0, 0, 0);
  s.tick(XR_INTRO_MS + 1, 0, 0);
  assert.equal(s.panelVisible, false);
  s.showIntro(0, 0, 0);
  s.openMenu();
  assert.equal(s.introVisible, false);
  assert.equal(s.paint().title, en['xr.menu.title']);
});

test('the panel repaints only when something on it changed', () => {
  const s = new XrUiSession(none);
  s.openMenu();
  const before = s.revision;
  for (let i = 0; i < 100; i++) s.tick(i, 0, 0);
  assert.equal(s.hoverRow(0), false);
  assert.equal(s.revision, before);
  assert.equal(s.hoverRow(2), true);
  assert.ok(s.revision > before);
  assert.equal(s.hoverRow(99), false);
});

test('one trigger pull is not also "activate the highlighted row"', () => {
  const pull = {
    mode: 'MENU' as const,
    buttons: { ...emptyXrButtonSnapshot(), trigger: true },
    prevButtons: emptyXrButtonSnapshot(),
    stickX: 0, stickY: 0, prevStickX: 0, prevStickY: 0,
  };
  assert.equal(xrUiActions(pull).activate, true);
  assert.equal(xrUiActions({ ...pull, triggerActivates: false }).activate, false);
});

test('haptics are optional at every step', async () => {
  assert.equal(pulseXrController(null, XR_CLICK), false);
  assert.equal(pulseXrController({ gamepad: {} }, XR_CLICK), false);
  assert.equal(pulseXrController({ gamepad: { hapticActuators: [] } }, XR_CLICK), false);
  const calls: number[][] = [];
  assert.equal(pulseXrController({
    gamepad: { hapticActuators: [{ pulse: (v: number, ms: number) => { calls.push([v, ms]); return Promise.reject(new Error('busy')); } }] },
  }, XR_CLICK), true);
  assert.deepEqual(calls, [[XR_CLICK.strength, XR_CLICK.ms]]);
  assert.equal(pulseXrController({
    gamepad: { vibrationActuator: { playEffect: () => { throw new Error('no'); } } },
  }, XR_CLICK), false);
  await new Promise((r) => setTimeout(r, 5));
});

test('every VR panel string exists in both languages', () => {
  for (const key of Object.keys(en).filter((k) => k.startsWith('xr.')) as (keyof typeof en)[]) {
    assert.ok(ja[key], key);
  }
});
