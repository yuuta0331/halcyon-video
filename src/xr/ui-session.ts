// State behind the in-headset panel: which panel is open, what is highlighted
// and what a press does. No Three.js, no canvas — runtime.ts feeds it input and
// ui-shell.ts paints what paint() returns.

import { t } from '../i18n/index.ts';
import type { SettingsApplyTarget } from '../settings-registry.ts';
import {
  setXrMoveSpeed,
  setXrTurnMode,
  XR_MOVE_SPEEDS,
  XR_TURN_MODES,
  xrComfort,
} from './comfort-settings.ts';
import {
  markXrHelpSeen,
  xrControlsTable,
  XR_INTRO_MS,
  XR_INTRO_WALK_UNITS,
} from './first-run-help.ts';
import { menuActionAt, moveMenuIndex, xrMenuRowLabel, xrMenuRows, type XrMenuAction } from './menu.ts';
import { readXrQualityPreset, writeXrQualityPreset, XR_QUALITY_PRESETS } from './quality-setting.ts';
import {
  localeCycleValues,
  outsideCycleValues,
  xrSettingsRows,
  type XrSettingsRow,
} from './settings-panel.ts';
import {
  applyXrDraft,
  cancelXrDraft,
  readXrDraft,
  stepDraftCycle,
  toggleDraftValue,
  type XrSettingsDraft,
} from './settings-session.ts';
import { XR_TITLE_ACTION_LABEL, type XrTitleInfo } from './title-info.ts';
import { scrollToShow, XR_UI_MAX_ROWS, type XrUiHit, type XrUiPanelKind } from './ui/panel-layout.ts';
import type { XrUiActions } from './ui-input.ts';
import {
  backFromPanel,
  closeUiToWorld,
  initialXrUiMode,
  openHelpFromMenu,
  openSettingsFromMenu,
  type XrUiMode,
} from './ui-mode.ts';

export interface XrUiPaintRow {
  label: string;
  value: string;
  selected: boolean;
  /** The row's value is stepped with ◀ ▶. */
  stepper: boolean;
  /** The one thing most people opened this panel for. */
  primary: boolean;
}

export interface XrUiPaint {
  kind: XrUiPanelKind;
  title: string;
  hint: string;
  legend: string[];
  rows: XrUiPaintRow[];
  scroll: number;
  /** Label of the header Back button, or null for none. */
  back: string | null;
  /** Title panel: synopsis. */
  body: string;
  /** Title panel: a line that must not be missed, e.g. "coming soon". */
  note: string;
  /** Help panel: control / action pairs. */
  table: [string, string][];
}

export interface XrUiHost {
  exitVr(): void;
  getSettingsScene(): SettingsApplyTarget | null;
  /** Main button of the title panel. Leaving VR is the host's job. */
  titleAction?(): void;
}

/**
 * Changing the time of day relights the whole store, which can drop frames.
 * Wait until the player has stopped stepping through the values.
 */
export const XR_OUTSIDE_SETTLE_MS = 700;

export class XrUiSession {
  mode: XrUiMode = initialXrUiMode();
  draft: XrSettingsDraft;
  /** Bumped by every visible change; the shell repaints only when it moves. */
  revision = 0;
  /** The first-visit controls card. Shown over WORLD: it never blocks walking. */
  introVisible = false;
  private cursor = 0;
  private scroll = 0;
  private title: XrTitleInfo | null = null;
  private outsideDueAt: number | null = null;
  private introStart: { at: number; x: number; z: number } | null = null;
  private readonly host: XrUiHost;

  constructor(host: XrUiHost) {
    this.host = host;
    this.draft = readXrDraft();
  }

  get panelVisible(): boolean {
    return this.mode !== 'WORLD' || this.introVisible;
  }

  get selectedRow(): number {
    return this.cursor;
  }

  // ---- opening and closing -------------------------------------------------

  openMenu(): void {
    this.dismissIntro();
    this.enter('MENU');
  }

  openSettings(): void {
    this.dismissIntro();
    this.draft = readXrDraft();
    this.enter(openSettingsFromMenu('MENU'));
  }

  openTitle(info: XrTitleInfo): void {
    this.dismissIntro();
    this.title = info;
    this.enter('INSPECT');
  }

  closeToWorld(): void {
    this.flushOutside();
    this.draft = readXrDraft();
    this.title = null;
    this.enter(closeUiToWorld(this.mode));
  }

  toggleMenu(): void {
    if (this.mode === 'WORLD') this.openMenu();
    else this.closeToWorld();
  }

  back(): void {
    const next = backFromPanel(this.mode);
    if (next === 'WORLD') {
      this.closeToWorld();
      return;
    }
    const from = this.mode;
    this.flushOutside();
    this.enter(next);
    // Come back to the row that led here.
    this.cursor = Math.max(0, xrMenuRows().findIndex((row) =>
      row.id === (from === 'HELP' ? 'open-help' : 'open-settings')));
  }

  showIntro(at: number, x: number, z: number): void {
    if (this.mode !== 'WORLD') return;
    this.introVisible = true;
    this.introStart = { at, x, z };
    this.cursor = 0;
    this.revision++;
  }

  dismissIntro(): void {
    if (!this.introVisible) return;
    this.introVisible = false;
    this.introStart = null;
    markXrHelpSeen();
    this.revision++;
  }

  /** Once per frame, with the rig position. */
  tick(at: number, x: number, z: number): void {
    if (this.outsideDueAt === Infinity) this.outsideDueAt = at + XR_OUTSIDE_SETTLE_MS;
    if (this.outsideDueAt !== null && at >= this.outsideDueAt) this.flushOutside();
    const intro = this.introStart;
    if (intro && (at - intro.at > XR_INTRO_MS || Math.hypot(x - intro.x, z - intro.z) > XR_INTRO_WALK_UNITS)) {
      this.dismissIntro();
    }
  }

  /** The session ended: nothing may stay pending or open. */
  endSession(): void {
    this.introVisible = false; // not marked seen: they may never have read it
    this.introStart = null;
    this.closeToWorld();
  }

  // ---- input ---------------------------------------------------------------

  /** The ray moved onto `row`. Returns true when the highlight changed. */
  hoverRow(row: number): boolean {
    if (row === this.cursor || row < 0 || row >= this.rowCount()) return false;
    this.cursor = row;
    this.revision++;
    return true;
  }

  /** Trigger pulled while pointing at the panel. Returns true if it did something. */
  press(hit: XrUiHit): boolean {
    if (hit.zone === 'back') {
      this.back();
      return true;
    }
    if (hit.zone === 'page-up' || hit.zone === 'page-down') {
      this.pageBy(hit.zone === 'page-up' ? -1 : 1);
      return true;
    }
    if (hit.zone !== 'row') return false;
    this.hoverRow(hit.row);
    if (this.mode === 'SETTINGS') this.nudgeSettings(hit.arrow || 1);
    else this.activate();
    return true;
  }

  applyActions(actions: XrUiActions): void {
    if (actions.toggleMenu) {
      this.toggleMenu();
      return;
    }
    if (this.mode === 'WORLD') return;
    if (actions.cancel) {
      this.back();
      return;
    }
    if (actions.nav) this.moveCursor(actions.nav);
    if (this.mode === 'SETTINGS' && actions.value) this.nudgeSettings(actions.value);
    if (actions.activate) this.activate();
  }

  activate(): void {
    if (this.introVisible) {
      this.dismissIntro();
      return;
    }
    if (this.mode === 'MENU') this.runMenuAction(menuActionAt(this.cursor));
    else if (this.mode === 'SETTINGS') this.nudgeSettings(1);
    else if (this.mode === 'HELP') this.back();
    else if (this.mode === 'INSPECT') {
      if (this.title?.action && this.cursor === 0) this.host.titleAction?.();
      else this.closeToWorld();
    }
  }

  // ---- drafts (test API and desktop-style callers) --------------------------
  // The panel itself commits each change at once; these stage and then commit.

  apply(): void {
    this.outsideDueAt = null;
    this.draft = applyXrDraft(this.draft, this.host.getSettingsScene());
    this.revision++;
  }

  cancel(): void {
    this.outsideDueAt = null;
    this.draft = cancelXrDraft();
    if (this.mode === 'SETTINGS') this.back();
    this.revision++;
  }

  cycleControl(key: string, dir: -1 | 1 = 1): void {
    if (key === 'bb_locale') {
      this.draft = stepDraftCycle(this.draft, { key, values: [...localeCycleValues()] }, dir);
    } else if (key === 'bb_outside') {
      this.draft = stepDraftCycle(this.draft, { key, values: [...outsideCycleValues()] }, dir);
    } else if (key === 'bb_fps_meter') {
      this.draft = toggleDraftValue(this.draft, key);
    }
    this.revision++;
  }

  // ---- presentation --------------------------------------------------------

  paint(): XrUiPaint {
    if (this.introVisible) return this.paintHelp(t('xr.help.gotIt'), t('xr.help.introHint'));
    if (this.mode === 'SETTINGS') return this.paintSettings();
    if (this.mode === 'HELP') return this.paintHelp(t('xr.back'), t('xr.help.hint'));
    if (this.mode === 'INSPECT' && this.title) return this.paintTitle(this.title);
    return panel({
      kind: 'menu',
      title: t('xr.menu.title'),
      hint: t('xr.menu.hint'),
      legend: [t('xr.legend.menu')],
      rows: xrMenuRows().map((row, i) => this.button(i, xrMenuRowLabel(row))),
    });
  }

  private paintSettings(): XrUiPaint {
    const rows = xrSettingsRows(this.draft);
    return panel({
      kind: 'settings',
      title: t('xr.settings.title'),
      hint: rows[this.cursor]?.hint ?? '',
      legend: [t('xr.legend.settings')],
      scroll: this.scroll,
      back: t('xr.back'),
      rows: rows.map((row, i) => ({
        label: row.label,
        value: row.value,
        selected: i === this.cursor,
        stepper: true,
        primary: false,
      })),
    });
  }

  private paintHelp(button: string, hint: string): XrUiPaint {
    return panel({
      kind: 'help',
      title: t('xr.help.title'),
      hint,
      table: xrControlsTable(),
      rows: [this.button(0, button, true)],
    });
  }

  private paintTitle(info: XrTitleInfo): XrUiPaint {
    const rows: XrUiPaintRow[] = [];
    if (info.action) rows.push(this.button(0, t(XR_TITLE_ACTION_LABEL[info.action]), true));
    rows.push(this.button(rows.length, t('xr.title.putBack')));
    return panel({
      kind: 'title',
      title: info.title,
      hint: info.meta,
      legend: [t('xr.legend.title')],
      body: info.synopsis,
      note: info.note,
      rows,
    });
  }

  private button(index: number, label: string, primary = false): XrUiPaintRow {
    return { label, value: '', selected: index === this.cursor, stepper: false, primary };
  }

  // ---- internals -----------------------------------------------------------

  private enter(mode: XrUiMode): void {
    this.mode = mode;
    this.cursor = 0;
    this.scroll = 0;
    this.revision++;
  }

  private rowCount(): number {
    if (this.introVisible || this.mode === 'HELP') return 1;
    if (this.mode === 'MENU') return xrMenuRows().length;
    if (this.mode === 'SETTINGS') return this.settingsRows().length;
    if (this.mode === 'INSPECT') return this.title?.action ? 2 : 1;
    return 0;
  }

  private moveCursor(dir: -1 | 1): void {
    const count = this.rowCount();
    this.cursor = moveMenuIndex(this.cursor, dir, count);
    this.scroll = scrollToShow(this.cursor, this.scroll, count);
    this.revision++;
  }

  private pageBy(dir: -1 | 1): void {
    const count = this.rowCount();
    this.cursor = Math.max(0, Math.min(count - 1, this.cursor + dir * XR_UI_MAX_ROWS));
    this.scroll = scrollToShow(this.cursor, this.scroll, count);
    this.revision++;
  }

  private settingsRows(): XrSettingsRow[] {
    return xrSettingsRows(this.draft);
  }

  private runMenuAction(action: XrMenuAction): void {
    if (action === 'open-settings') {
      this.openSettings();
      return;
    }
    if (action === 'open-help') {
      this.enter(openHelpFromMenu(this.mode));
      return;
    }
    this.closeToWorld();
    if (action === 'exit-vr') this.host.exitVr();
  }

  private nudgeSettings(dir: -1 | 1): void {
    const row = this.settingsRows()[this.cursor];
    if (!row) return;
    if (row.id === 'xr-turn') setXrTurnMode(step(XR_TURN_MODES, xrComfort().turn, dir));
    else if (row.id === 'xr-speed') setXrMoveSpeed(step(XR_MOVE_SPEEDS, xrComfort().speed, dir));
    else if (row.id === 'xr-quality') {
      writeXrQualityPreset(step(XR_QUALITY_PRESETS, readXrQualityPreset(), dir));
    } else {
      this.cycleControl(row.id, dir);
      if (row.id === 'bb_outside') this.outsideDueAt = Infinity; // armed; tick() sets the time
      else applyXrDraft(this.draft, this.host.getSettingsScene(), [row.id]);
    }
    this.revision++;
  }

  private flushOutside(): void {
    if (this.outsideDueAt === null) return;
    this.outsideDueAt = null;
    applyXrDraft(this.draft, this.host.getSettingsScene(), ['bb_outside']);
  }
}

function step<T>(values: readonly T[], current: T, dir: -1 | 1): T {
  const i = Math.max(0, values.indexOf(current));
  return values[(i + dir + values.length) % values.length]!;
}

function panel(p: Partial<XrUiPaint> & Pick<XrUiPaint, 'kind' | 'title' | 'hint' | 'rows'>): XrUiPaint {
  return { legend: [], scroll: 0, back: null, body: '', note: '', table: [], ...p };
}
