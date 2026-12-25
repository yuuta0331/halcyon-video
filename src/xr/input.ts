// WebXR controllers: target-ray + grip, select/squeeze state, no hand tracking.

import * as THREE from 'three';
import { STORE_UNITS_PER_METER } from '../platform';
import { WALK_INTERACT_RANGE } from '../store-walk';
import { XR_UI_RENDER_ORDER } from './ui/panel-layout';

export { ignoreHandTrackingSource, readXrGamepadStick } from './input-policy';

export interface XrControllerSideState {
  handedness: 'left' | 'right' | 'none';
  connected: boolean;
  select: boolean;
  squeeze: boolean;
  stickX: number;
  stickY: number;
  hasGrip: boolean;
}

export interface XrControllerSnapshot {
  left: XrControllerSideState;
  right: XrControllerSideState;
}

export function emptyControllerSide(handedness: XrControllerSideState['handedness']): XrControllerSideState {
  return {
    handedness,
    connected: false,
    select: false,
    squeeze: false,
    stickX: 0,
    stickY: 0,
    hasGrip: false,
  };
}

export function emptyControllerSnapshot(): XrControllerSnapshot {
  return {
    left: emptyControllerSide('left'),
    right: emptyControllerSide('right'),
  };
}

/**
 * `length` is in store units, like the pick range it shows, so the visible ray
 * ends where a trigger pull stops reaching. A thin tube, because WebGL lines
 * are one pixel wide and vanish in a headset.
 */
export function makeControllerRay(length = WALK_INTERACT_RANGE): THREE.Mesh {
  const metres = length / STORE_UNITS_PER_METER;
  const geom = new THREE.CylinderGeometry(0.0012, 0.0022, metres, 6, 1, true);
  geom.rotateX(-Math.PI / 2); // cylinder top (the thin end) points along -Z
  geom.translate(0, 0, -metres / 2);
  const mat = new THREE.MeshBasicMaterial({
    color: 0xffd56a,
    depthTest: true,
    depthWrite: false,
    transparent: true,
    opacity: 0.9,
    fog: false,
    toneMapped: false,
  });
  const ray = new THREE.Mesh(geom, mat);
  ray.name = 'xr-target-ray';
  ray.userData.xrRayLength = metres;
  ray.renderOrder = XR_UI_RENDER_ORDER + 1; // over the panel it points at
  ray.frustumCulled = false;
  return ray;
}

export function makeGripMarker(): THREE.Mesh {
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(0.04, 0.04, 0.08),
    new THREE.MeshBasicMaterial({ color: 0xe8e0d0 }),
  );
  mesh.name = 'xr-grip';
  return mesh;
}

export interface XrSelectHit {
  origin: THREE.Vector3;
  direction: THREE.Vector3;
}

export function targetRayFromController(controller: THREE.Object3D, out: XrSelectHit): XrSelectHit {
  controller.updateMatrixWorld(true);
  controller.getWorldPosition(out.origin);
  XrSelectScratch.fwd.set(0, 0, -1).transformDirection(controller.matrixWorld);
  out.direction.copy(XrSelectScratch.fwd);
  return out;
}

const XrSelectScratch = {
  fwd: new THREE.Vector3(),
};
