// Panel hit testing. Pixel geometry lives in panel-layout.ts only.

import {
  emptyXrUiHit,
  hitXrUiPanel,
  XR_UI_PIXEL_HEIGHT,
  XR_UI_PIXEL_WIDTH,
  xrUiPanelLayout,
} from './panel-layout.ts';

export { XR_UI_PIXEL_HEIGHT, XR_UI_PIXEL_WIDTH };

/** Row under panel height `v` (0 top, 1 bottom) of an unscrolled list. */
export function uvToRowIndex(v: number, rowCount: number): number | null {
  const hit = hitXrUiPanel(
    xrUiPanelLayout({ kind: 'settings', rowCount }),
    XR_UI_PIXEL_WIDTH / 4,
    v * XR_UI_PIXEL_HEIGHT,
    emptyXrUiHit(),
  );
  return hit.zone === 'row' ? hit.row : null;
}

export interface XrPanelRayHit {
  u: number;
  v: number;
  /** Ray parameter: multiples of the direction vector passed in. */
  t: number;
}

/**
 * Intersect a ray with a width × height panel lying in its own local XY plane,
 * facing +Z. The ray is already in panel space, so placement, rig yaw and
 * scale need no special case here. Writes `out`; false when it misses.
 */
export function rayHitsPanel(
  ox: number, oy: number, oz: number,
  dx: number, dy: number, dz: number,
  width: number,
  height: number,
  out: XrPanelRayHit,
): boolean {
  if (oz <= 0 || dz >= -1e-6) return false; // behind the panel or pointing away
  const t = -oz / dz;
  const u = (ox + dx * t) / width + 0.5;
  const v = 0.5 - (oy + dy * t) / height;
  if (u < 0 || u > 1 || v < 0 || v > 1) return false;
  out.u = u;
  out.v = v;
  out.t = t;
  return true;
}
