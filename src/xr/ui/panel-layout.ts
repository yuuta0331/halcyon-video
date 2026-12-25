// The one place that decides where things are on the in-headset panel.
// Paint, controller-ray hit testing and tests all read this geometry, so the
// row that lights up is always the row that gets pressed.
//
// Units are canvas pixels, y down. The panel subtends the same angle at every
// placement distance (see ui-placement.ts), so a pixel size is an angular size:
// 1024 px across 1.2 m at 1.3 m is about 0.05° per pixel near the centre.

export const XR_UI_PIXEL_WIDTH = 1024;
export const XR_UI_PIXEL_HEIGHT = 768;

/** Above every other overlay in the store (the overview marker is 9999). */
export const XR_UI_RENDER_ORDER = 10_000;

export type XrUiPanelKind = 'menu' | 'settings' | 'title' | 'help';

export interface XrUiRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface XrUiPanelInput {
  kind: XrUiPanelKind;
  rowCount: number;
  /** Index of the first visible row when the list is longer than the panel. */
  scroll?: number;
  /** Show the Back button in the header. */
  back?: boolean;
}

export interface XrUiPanelLayout {
  title: XrUiRect;
  /** Free text between the header and the rows (synopsis, controls table). */
  body: XrUiRect;
  /** Painted rectangles of the visible rows, top to bottom. */
  rows: XrUiRect[];
  /** Distance between row tops. The gap belongs to the row above it. */
  pitch: number;
  /** Row index painted in rows[0]. */
  first: number;
  rowCount: number;
  back: XrUiRect | null;
  pageUp: XrUiRect | null;
  pageDown: XrUiRect | null;
  footer: XrUiRect;
}

/** Rows that fit before the list starts paging. */
export const XR_UI_MAX_ROWS = 6;
/** Width of the ◀ value ▶ control at the right end of a value row. */
export const XR_UI_STEPPER_W = 420;
/** Width of each arrow button inside the stepper. */
export const XR_UI_STEPPER_ARROW_W = 96;

const MARGIN = 32;
const BODY_TOP = 148;
const BODY_BOTTOM = 696;
const ROW_GAP = 10;
const ROW_PITCH_MAX = 112;
const BUTTON_PITCH = 104;
const PAGER_W = 112;

export function clampXrScroll(scroll: number, rowCount: number): number {
  return Math.max(0, Math.min(scroll, rowCount - XR_UI_MAX_ROWS));
}

/** Smallest scroll change that brings `index` into view. */
export function scrollToShow(index: number, scroll: number, rowCount: number): number {
  let next = scroll;
  if (index < next) next = index;
  if (index >= next + XR_UI_MAX_ROWS) next = index - XR_UI_MAX_ROWS + 1;
  return clampXrScroll(next, rowCount);
}

export function xrUiPanelLayout(input: XrUiPanelInput): XrUiPanelLayout {
  const list = input.kind === 'menu' || input.kind === 'settings';
  const count = Math.max(0, input.rowCount);
  const first = clampXrScroll(input.scroll ?? 0, count);
  const visible = Math.min(count, XR_UI_MAX_ROWS);
  const paged = count > XR_UI_MAX_ROWS;
  const right = XR_UI_PIXEL_WIDTH - MARGIN;

  // Lists fill from the top; a title or help panel keeps its few buttons at
  // the bottom so they never move with the length of the text above.
  const pitch = list
    ? Math.min(ROW_PITCH_MAX, visible > 0 ? (BODY_BOTTOM - BODY_TOP) / visible : ROW_PITCH_MAX)
    : BUTTON_PITCH;
  const rowsTop = list ? BODY_TOP : BODY_BOTTOM - visible * pitch;
  const rowW = right - MARGIN - (paged ? PAGER_W + ROW_GAP : 0);
  const rows: XrUiRect[] = [];
  for (let i = 0; i < visible; i++) {
    rows.push({ x: MARGIN, y: rowsTop + i * pitch, w: rowW, h: pitch - ROW_GAP });
  }
  const back = input.back ? { x: right - 208, y: 28, w: 208, h: 84 } : null;
  const half = (BODY_BOTTOM - BODY_TOP) / 2;
  const pagerX = right - PAGER_W;
  return {
    title: { x: 48, y: 30, w: (back ? back.x - 24 : right - 16) - 48, h: 56 },
    body: { x: 48, y: BODY_TOP, w: XR_UI_PIXEL_WIDTH - 96, h: rowsTop - BODY_TOP - 12 },
    rows,
    pitch,
    first,
    rowCount: count,
    back,
    pageUp: paged ? { x: pagerX, y: BODY_TOP, w: PAGER_W, h: half - ROW_GAP } : null,
    pageDown: paged ? { x: pagerX, y: BODY_TOP + half, w: PAGER_W, h: half - ROW_GAP } : null,
    footer: { x: 48, y: 706, w: XR_UI_PIXEL_WIDTH - 96, h: 44 },
  };
}

export type XrUiZone = 'none' | 'panel' | 'row' | 'back' | 'page-up' | 'page-down';

export interface XrUiHit {
  zone: XrUiZone;
  /** Absolute row index, -1 unless zone is 'row'. */
  row: number;
  /** -1 / +1 on a value row's arrows, 0 elsewhere on the row. */
  arrow: -1 | 0 | 1;
}

export function emptyXrUiHit(): XrUiHit {
  return { zone: 'none', row: -1, arrow: 0 };
}

function inside(rect: XrUiRect | null, x: number, y: number): boolean {
  return !!rect && x >= rect.x && x < rect.x + rect.w && y >= rect.y && y < rect.y + rect.h;
}

/** What is under canvas pixel (x, y). Writes `out`; allocates nothing. */
export function hitXrUiPanel(layout: XrUiPanelLayout, x: number, y: number, out: XrUiHit): XrUiHit {
  out.zone = 'none';
  out.row = -1;
  out.arrow = 0;
  if (x < 0 || y < 0 || x > XR_UI_PIXEL_WIDTH || y > XR_UI_PIXEL_HEIGHT) return out;
  out.zone = 'panel';
  if (inside(layout.back, x, y)) out.zone = 'back';
  else if (inside(layout.pageUp, x, y)) out.zone = 'page-up';
  else if (inside(layout.pageDown, x, y)) out.zone = 'page-down';
  const top = layout.rows[0];
  if (out.zone !== 'panel' || !top || x < top.x || x >= top.x + top.w || y < top.y) return out;
  const visibleIndex = Math.floor((y - top.y) / layout.pitch);
  if (visibleIndex >= layout.rows.length) return out;
  out.zone = 'row';
  out.row = layout.first + visibleIndex;
  const stepperX = top.x + top.w - XR_UI_STEPPER_W;
  if (x >= stepperX) {
    if (x < stepperX + XR_UI_STEPPER_ARROW_W) out.arrow = -1;
    else if (x >= top.x + top.w - XR_UI_STEPPER_ARROW_W) out.arrow = 1;
  }
  return out;
}
