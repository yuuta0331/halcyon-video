import * as THREE from 'three';
import { ensureCjkFont } from '../i18n/cjk-font';
import { layoutXrLines, clipXrLabel, xrUiFontStack, xrUiNeedsCjk } from './ui/layout';
import {
  XR_UI_PIXEL_HEIGHT,
  XR_UI_PIXEL_WIDTH,
  XR_UI_RENDER_ORDER,
  XR_UI_STEPPER_ARROW_W,
  XR_UI_STEPPER_W,
  xrUiPanelLayout,
  type XrUiPanelLayout,
  type XrUiRect,
} from './ui/panel-layout';
import type { XrUiPaint, XrUiPaintRow } from './ui-session';
import { XR_UI_DISTANCE_M, type XrUiPlacement } from './ui-placement';

/**
 * Size at XR_UI_DISTANCE_M (1.3 m). The mesh is scaled with the distance it is
 * placed at, so the panel always covers about 50° × 38° and one canvas pixel
 * about 0.05°. Row labels (44 px) are then 2.3° tall, body text (34 px) 1.8°
 * and the smallest line (30 px) 1.6°.
 */
export const XR_UI_WIDTH_M = 1.2;
export const XR_UI_HEIGHT_M = 0.9;

const INK = '#ffffff';
const INK_SOFT = '#d5dcea';
const GOLD = '#ffc940';
const INK_ON_GOLD = '#10151f';
const PANEL = '#0b1120';
const ROW = '#1d2840';
const ROW_EDGE = '#51618a';

const FONT = { title: 46, label: 44, value: 40, body: 34, small: 30 } as const;

export function xrUiPaintLayout(paint: XrUiPaint): XrUiPanelLayout {
  return xrUiPanelLayout({
    kind: paint.kind,
    rowCount: paint.rows.length,
    scroll: paint.scroll,
    back: paint.back !== null,
  });
}

function paintTexts(paint: XrUiPaint): string[] {
  return [
    paint.title, paint.hint, paint.back ?? '', paint.body, paint.note, ...paint.legend,
    ...paint.rows.flatMap((r) => [r.label, r.value]), ...paint.table.flat(),
  ];
}

export function paintXrUi(
  ctx: CanvasRenderingContext2D,
  paint: XrUiPaint,
  layout: XrUiPanelLayout = xrUiPaintLayout(paint),
): void {
  const w = XR_UI_PIXEL_WIDTH;
  const h = XR_UI_PIXEL_HEIGHT;
  if (xrUiNeedsCjk(paintTexts(paint))) ensureCjkFont();

  const measure = (s: string) => ctx.measureText(s).width;
  const font = (px: number, text: string, bold = false) => {
    ctx.font = `${bold ? 'bold ' : ''}${px}px ${xrUiFontStack(text)}`;
  };
  /** One line, shrunk to `minPx` before it is cut with an ellipsis. */
  const line = (text: string, x: number, midY: number, maxW: number, px: number, bold = false, minPx = 30) => {
    let size: number = px;
    font(size, text, bold);
    while (size > minPx && measure(text) > maxW) {
      size -= 2;
      font(size, text, bold);
    }
    ctx.fillText(clipXrLabel(text, maxW, measure), x, midY);
  };
  /** Wrapped text from `top`; returns the y below the last line. */
  const paragraph = (text: string, rect: { x: number; w: number }, top: number, bottom: number, px: number) => {
    const pitch = Math.round(px * 1.36);
    font(px, text);
    const fits = Math.max(0, Math.floor((bottom - top) / pitch));
    // One line more than fits tells a finished text from a cut one.
    const lines = fits > 0 && text ? layoutXrLines(text, rect.w, measure, fits + 1) : [];
    const cut = lines.length > fits;
    let y = top;
    lines.slice(0, fits).forEach((row, i) => {
      const last = cut && i === fits - 1;
      ctx.fillText(last ? clipXrLabel(`${row.trimEnd()}…`, rect.w, measure) : row, rect.x, y + pitch / 2);
      y += pitch;
    });
    return y;
  };

  ctx.clearRect(0, 0, w, h);
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  box(ctx, { x: 5, y: 5, w: w - 10, h: h - 10 }, 36, PANEL, GOLD, 6);

  // Header: title, then one line that explains the highlighted row or the film.
  ctx.fillStyle = INK;
  line(paint.title, layout.title.x, layout.title.y + layout.title.h / 2, layout.title.w, FONT.title, true, 34);
  ctx.fillStyle = paint.kind === 'title' ? GOLD : INK_SOFT;
  line(paint.hint, layout.title.x, 116, layout.title.w, FONT.body);

  if (layout.back && paint.back !== null) {
    box(ctx, layout.back, 18, ROW, ROW_EDGE, 3);
    const mid = layout.back.y + layout.back.h / 2;
    ctx.fillStyle = INK;
    triangle(ctx, layout.back.x + 36, mid, 15, -1);
    line(paint.back, layout.back.x + 64, mid, layout.back.w - 80, 36, true);
  }

  if (paint.kind === 'title') {
    let y = layout.body.y;
    const bottom = layout.body.y + layout.body.h;
    if (paint.note) {
      ctx.fillStyle = GOLD;
      y = paragraph(paint.note, layout.body, y, bottom, FONT.body) + 8;
    }
    ctx.fillStyle = INK;
    paragraph(paint.body, layout.body, y, bottom, FONT.body);
  }

  if (paint.table.length > 0) {
    const pitch = layout.body.h / paint.table.length;
    paint.table.forEach(([control, action], i) => {
      const mid = layout.body.y + pitch * (i + 0.5);
      ctx.fillStyle = GOLD;
      line(control, layout.body.x, mid, 292, 38, true);
      ctx.fillStyle = INK;
      line(action, layout.body.x + 312, mid, layout.body.w - 312, 36);
    });
  }

  layout.rows.forEach((rect, i) => {
    const row = paint.rows[layout.first + i];
    if (row) paintRow(ctx, row, rect, line);
  });

  for (const [rect, dir] of [[layout.pageUp, -1], [layout.pageDown, 1]] as const) {
    if (!rect) continue;
    const live = dir < 0 ? layout.first > 0 : layout.first + layout.rows.length < layout.rowCount;
    box(ctx, rect, 18, ROW, ROW_EDGE, 3);
    ctx.fillStyle = live ? GOLD : ROW_EDGE;
    chevron(ctx, rect.x + rect.w / 2, rect.y + rect.h / 2, 26, dir);
  }

  const legend = paint.legend[0];
  if (legend) {
    ctx.fillStyle = INK_SOFT;
    line(legend, layout.footer.x, layout.footer.y + layout.footer.h / 2, layout.footer.w, FONT.small);
  }
}

type LinePainter = (
  text: string, x: number, midY: number, maxW: number, px: number, bold?: boolean, minPx?: number,
) => void;

function paintRow(ctx: CanvasRenderingContext2D, row: XrUiPaintRow, rect: XrUiRect, line: LinePainter): void {
  const mid = rect.y + rect.h / 2;
  // The highlight is a solid fill, not a tint: it has to read at a glance.
  box(ctx, rect, 18, row.selected ? GOLD : ROW, row.primary && !row.selected ? GOLD : ROW_EDGE,
    row.selected ? 0 : row.primary ? 5 : 3);
  ctx.fillStyle = row.selected ? INK_ON_GOLD : INK;
  if (!row.stepper) {
    ctx.textAlign = 'center';
    line(row.label, rect.x + rect.w / 2, mid, rect.w - 48, FONT.label, true);
    ctx.textAlign = 'left';
    return;
  }
  const stepperX = rect.x + rect.w - XR_UI_STEPPER_W;
  line(row.label, rect.x + 28, mid, rect.w - XR_UI_STEPPER_W - 40, FONT.label);
  ctx.textAlign = 'center';
  line(row.value, stepperX + XR_UI_STEPPER_W / 2, mid, XR_UI_STEPPER_W - XR_UI_STEPPER_ARROW_W * 2, FONT.value, true);
  ctx.textAlign = 'left';
  if (!row.selected) ctx.fillStyle = GOLD;
  triangle(ctx, stepperX + XR_UI_STEPPER_ARROW_W / 2, mid, 20, -1);
  triangle(ctx, rect.x + rect.w - XR_UI_STEPPER_ARROW_W / 2, mid, 20, 1);
}

function box(
  ctx: CanvasRenderingContext2D, r: XrUiRect, radius: number, fill: string, stroke: string, lineWidth: number,
): void {
  ctx.beginPath();
  ctx.roundRect(r.x, r.y, r.w, r.h, radius);
  ctx.fillStyle = fill;
  ctx.fill();
  if (lineWidth <= 0) return;
  ctx.strokeStyle = stroke;
  ctx.lineWidth = lineWidth;
  ctx.stroke();
}

/** Arrows are drawn, not typed: the bundled faces do not all carry them. */
function triangle(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, dir: -1 | 1): void {
  ctx.beginPath();
  ctx.moveTo(x + dir * size * 0.7, y);
  ctx.lineTo(x - dir * size * 0.6, y - size);
  ctx.lineTo(x - dir * size * 0.6, y + size);
  ctx.closePath();
  ctx.fill();
}

function chevron(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, dir: -1 | 1): void {
  ctx.beginPath();
  ctx.moveTo(x, y + dir * size * 0.7);
  ctx.lineTo(x - size, y - dir * size * 0.6);
  ctx.lineTo(x + size, y - dir * size * 0.6);
  ctx.closePath();
  ctx.fill();
}

const BLANK: XrUiPaint = {
  kind: 'menu', title: '', hint: '', legend: [], rows: [], scroll: 0, back: null, body: '', note: '', table: [],
};

export class XrUiShell {
  readonly canvas: HTMLCanvasElement;
  readonly texture: THREE.CanvasTexture;
  readonly mesh: THREE.Mesh;
  /** Geometry of what is on the panel now; hit testing reads this. */
  layout: XrUiPanelLayout = xrUiPaintLayout(BLANK);
  private dirty = true;
  private paintState: XrUiPaint = BLANK;
  private cjkArmed = false;

  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = XR_UI_PIXEL_WIDTH;
    this.canvas.height = XR_UI_PIXEL_HEIGHT;
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.minFilter = THREE.LinearFilter;
    this.texture.magFilter = THREE.LinearFilter;
    this.texture.generateMipmaps = false;
    this.texture.colorSpace = THREE.SRGBColorSpace;
    const geom = new THREE.PlaneGeometry(XR_UI_WIDTH_M, XR_UI_HEIGHT_M);
    const mat = new THREE.MeshBasicMaterial({
      map: this.texture,
      // Sorted with the transparent objects so the glass, posters and signs
      // among them cannot be drawn over the panel; also rounds the corners.
      transparent: true,
      depthTest: false,
      depthWrite: false,
      fog: false,
      toneMapped: false,
    });
    this.mesh = new THREE.Mesh(geom, mat);
    this.mesh.name = 'xr-ui-shell';
    this.mesh.renderOrder = XR_UI_RENDER_ORDER;
    this.mesh.position.set(0, 1.45, -XR_UI_DISTANCE_M);
    this.mesh.visible = false;
  }

  setPaint(paint: XrUiPaint): void {
    this.paintState = paint;
    this.layout = xrUiPaintLayout(paint);
    this.dirty = true;
    if (!this.cjkArmed && xrUiNeedsCjk(paintTexts(paint))) {
      this.cjkArmed = true;
      ensureCjkFont(() => { this.dirty = true; });
    }
  }

  /** Repaint and upload, but only when something on the panel changed. */
  flush(): boolean {
    if (!this.dirty) return false;
    const ctx = this.canvas.getContext('2d');
    if (!ctx) return false;
    paintXrUi(ctx, this.paintState, this.layout);
    this.texture.needsUpdate = true;
    this.dirty = false;
    return true;
  }

  show(origin: THREE.Object3D): void {
    if (this.mesh.parent !== origin) origin.add(this.mesh);
    this.mesh.visible = true;
  }

  /** Nearer panels are smaller by the same ratio, so text keeps its size. */
  applyPlacement(pose: XrUiPlacement): void {
    this.mesh.position.set(pose.x, pose.y, pose.z);
    this.mesh.rotation.set(0, pose.yaw, 0);
    this.mesh.scale.setScalar(pose.distance / XR_UI_DISTANCE_M);
  }

  hide(): void {
    this.mesh.visible = false;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.texture.dispose();
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}
