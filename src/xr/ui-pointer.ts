// Controller ray against the open panel: which button it is on, where the dot
// goes, and how long each visible ray is. Scratch objects only; this runs every
// XR frame while a panel is open.

import * as THREE from 'three';
import { readJp4aControllerHand } from './jp4a-controller-association.ts';
import { pulseXrController, XR_TICK } from './haptics.ts';
import { rayHitsPanel, type XrPanelRayHit } from './ui/hit.ts';
import {
  emptyXrUiHit,
  hitXrUiPanel,
  XR_UI_PIXEL_HEIGHT,
  XR_UI_PIXEL_WIDTH,
  XR_UI_RENDER_ORDER,
  type XrUiHit,
} from './ui/panel-layout.ts';
import { XR_UI_HEIGHT_M, XR_UI_WIDTH_M, type XrUiShell } from './ui-shell.ts';

const DOT_RADIUS_M = 0.014;

export class XrUiPointer {
  /** Under the active controller's ray, updated by update() and aim(). */
  readonly hit: XrUiHit = emptyXrUiHit();
  readonly dot: THREE.Mesh;
  private active: THREE.Object3D | null = null;
  private lastHoverRow = -1;
  /** Row under each controller's ray last frame, by controller index. */
  private readonly handRow: number[] = [-1, -1];
  /** Row height and count last frame: a different list moved, not the hand. */
  private lastPitch = 0;
  private lastCount = 0;
  private readonly inverse = new THREE.Matrix4();
  private readonly origin = new THREE.Vector3();
  private readonly direction = new THREE.Vector3();
  private readonly ray: XrPanelRayHit = { u: 0, v: 0, t: 0 };

  constructor() {
    // White with a dark rim, so it shows on both the panel and a gold row.
    const disc = new THREE.RingGeometry(0, DOT_RADIUS_M, 20, 3);
    const at = disc.getAttribute('position');
    const colors = new Float32Array(at.count * 3);
    for (let i = 0; i < at.count; i++) {
      colors.fill(Math.hypot(at.getX(i), at.getY(i)) > DOT_RADIUS_M * 0.9 ? 0 : 1, i * 3, i * 3 + 3);
    }
    disc.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    this.dot = new THREE.Mesh(
      disc,
      new THREE.MeshBasicMaterial({
        vertexColors: true, transparent: true, depthTest: false, depthWrite: false, fog: false, toneMapped: false,
      }),
    );
    this.dot.name = 'xr-ui-pointer';
    this.dot.renderOrder = XR_UI_RENDER_ORDER + 2;
    this.dot.visible = false;
  }

  /**
   * Follow the rays. Returns the row the pointer just moved onto, or -1.
   * A resting ray returns -1, so the thumbstick can move the highlight away.
   */
  update(controllers: readonly THREE.Object3D[], shell: XrUiShell): number {
    if (this.dot.parent !== shell.mesh) shell.mesh.add(this.dot);
    shell.mesh.updateWorldMatrix(true, false);
    this.inverse.copy(shell.mesh.matrixWorld).invert();
    // Both rays often rest on the panel. The hand that last moved onto another
    // button has the pointer; the other one must not hold it by lying still.
    const sameList = shell.layout.pitch === this.lastPitch && shell.layout.rowCount === this.lastCount;
    this.lastPitch = shell.layout.pitch;
    this.lastCount = shell.layout.rowCount;
    let owner: THREE.Object3D | null = null;
    let moved: THREE.Object3D | null = null;
    for (let i = 0; i < controllers.length; i++) {
      const controller = controllers[i]!;
      const on = this.cast(controller);
      setRayFraction(controller, on ? this.ray.t : null);
      if (on) this.resolve(shell);
      const row = on && this.hit.zone === 'row' ? this.hit.row : -1;
      if (on && sameList && row !== this.handRow[i] && (!moved || controller === this.active)) moved = controller;
      this.handRow[i] = row;
      if (on && (!owner || controller === this.active)) owner = controller;
    }
    owner = moved ?? owner;
    this.active = owner ?? this.active;
    if (!owner || !this.cast(owner)) {
      this.leave();
      return -1;
    }
    this.resolve(shell);
    this.dot.visible = true;
    this.dot.position.set((this.ray.u - 0.5) * XR_UI_WIDTH_M, (0.5 - this.ray.v) * XR_UI_HEIGHT_M, 0.002);
    const row = this.hit.zone === 'row' ? this.hit.row : -1;
    if (row === this.lastHoverRow) return -1;
    this.lastHoverRow = row;
    return row;
  }

  /** Aim with one controller right now, for a trigger pull. */
  aim(controller: THREE.Object3D, shell: XrUiShell): XrUiHit {
    shell.mesh.updateWorldMatrix(true, false);
    this.inverse.copy(shell.mesh.matrixWorld).invert();
    this.active = controller;
    if (this.cast(controller)) this.resolve(shell);
    else this.hit.zone = 'none';
    return this.hit;
  }

  tick(): void {
    pulseXrController(controllerSource(this.active), XR_TICK);
  }

  /** No panel is open: full-length rays, no dot. */
  release(controllers: readonly THREE.Object3D[]): void {
    this.leave();
    this.handRow.fill(-1);
    for (const controller of controllers) setRayFraction(controller, null);
  }

  dispose(): void {
    this.dot.removeFromParent();
    this.dot.geometry.dispose();
    (this.dot.material as THREE.Material).dispose();
  }

  private leave(): void {
    this.dot.visible = false;
    this.hit.zone = 'none';
    this.lastHoverRow = -1;
  }

  private resolve(shell: XrUiShell): void {
    hitXrUiPanel(shell.layout, this.ray.u * XR_UI_PIXEL_WIDTH, this.ray.v * XR_UI_PIXEL_HEIGHT, this.hit);
  }

  /** Fills this.ray; its t is in controller-local metres. */
  private cast(controller: THREE.Object3D): boolean {
    if (!controller.visible || !readJp4aControllerHand(controller)) return false;
    controller.updateWorldMatrix(true, false);
    // Two points one controller-local metre apart, both moved into panel space.
    // Their difference is not normalised, so t comes out in those metres.
    this.origin.setFromMatrixPosition(controller.matrixWorld).applyMatrix4(this.inverse);
    this.direction.set(0, 0, -1).applyMatrix4(controller.matrixWorld).applyMatrix4(this.inverse)
      .sub(this.origin);
    return rayHitsPanel(
      this.origin.x, this.origin.y, this.origin.z,
      this.direction.x, this.direction.y, this.direction.z,
      XR_UI_WIDTH_M, XR_UI_HEIGHT_M, this.ray,
    );
  }
}

/** The XRInputSource three connected to this controller object. */
export function controllerSource(controller: THREE.Object3D | null): { gamepad?: unknown } | null {
  return (controller?.userData.jp4aInputSource as { gamepad?: unknown } | undefined) ?? null;
}

/** Stop the visible ray at `metres`, or restore its full reach. */
function setRayFraction(controller: THREE.Object3D, metres: number | null): void {
  for (const child of controller.children) {
    const length = child.userData.xrRayLength as number | undefined;
    if (length) child.scale.z = metres === null ? 1 : Math.min(1, metres / length);
  }
}
