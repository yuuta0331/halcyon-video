// Place the XR panel in front of the current HMD yaw, then leave it
// world-stable. Not head-locked. Pitch is ignored so looking at the floor
// does not spawn the panel under the user.

/** Far enough that both eyes rest on it, near enough to stay in an aisle. */
export const XR_UI_DISTANCE_M = 1.3;
/** Closest the panel comes when a shelf is right in front of the player. */
export const XR_UI_MIN_DISTANCE_M = 0.75;
/** Kept between the panel and whatever is behind it. */
export const XR_UI_CLEARANCE_M = 0.12;
export const XR_UI_EYE_DROP_M = 0.12;
export const XR_UI_MIN_Y_M = 0.95;

export interface XrUiPlacement {
  x: number;
  y: number;
  z: number;
  yaw: number;
  distance: number;
}

export function horizontalYawFromQuaternion(qx: number, qy: number, qz: number, qw: number): number {
  // YXZ yaw from quaternion; pitch/roll discarded.
  const siny = 2 * (qw * qy + qx * qz);
  const cosy = 1 - 2 * (qy * qy + qx * qx);
  return Math.atan2(siny, cosy);
}

/**
 * A panel drawn on top of a shelf that is nearer than the panel hurts to look
 * at: the eyes converge behind something that covers nothing. So stop short of
 * the nearest thing ahead; the shell shrinks the panel to match.
 */
export function uiDistanceFor(clearM: number | null): number {
  if (clearM === null || !Number.isFinite(clearM)) return XR_UI_DISTANCE_M;
  return Math.min(XR_UI_DISTANCE_M, Math.max(XR_UI_MIN_DISTANCE_M, clearM - XR_UI_CLEARANCE_M));
}

export function placeUiInFrontOfHmd(input: {
  hmdX: number;
  hmdY: number;
  hmdZ: number;
  qx: number;
  qy: number;
  qz: number;
  qw: number;
  distanceM?: number;
}): XrUiPlacement {
  const distance = input.distanceM ?? XR_UI_DISTANCE_M;
  const yaw = horizontalYawFromQuaternion(input.qx, input.qy, input.qz, input.qw);
  const x = input.hmdX - Math.sin(yaw) * distance;
  const z = input.hmdZ - Math.cos(yaw) * distance;
  const y = Math.max(XR_UI_MIN_Y_M, input.hmdY - XR_UI_EYE_DROP_M);
  // Plane front is local +Z. At viewer yaw +90° the panel is at -X and must
  // rotate +90° so its +Z normal points back toward the viewer.
  return { x, y, z, yaw, distance };
}

export function uiFacesHmd(panelYaw: number, hmdYaw: number): boolean {
  let d = panelYaw - hmdYaw;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return Math.abs(d) < 0.35;
}
