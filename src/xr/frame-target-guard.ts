// Keeps the headset's render target bound for the whole XR animation frame.
//
// three binds the projection layer's render target before it calls our frame
// callback and never binds it again. Anything in the callback that drops the
// target (a state reset, an offscreen pass that restores `null`) silently
// redirects the eye views to the page canvas. The guard remembers what three
// handed over and puts it back right before the world is drawn.

import type * as THREE from 'three';

type TargetRenderer = Pick<THREE.WebGLRenderer, 'getRenderTarget' | 'setRenderTarget'>;

export class XrFrameTargetGuard {
  private target: THREE.WebGLRenderTarget | null = null;
  private armed = false;
  /** Frames in which something had dropped the headset's target. */
  public restored = 0;

  /** First thing in the XR frame callback. */
  begin(renderer: TargetRenderer): void {
    this.target = renderer.getRenderTarget() as THREE.WebGLRenderTarget | null;
    this.armed = true;
  }

  /** Immediately before renderer.render(). */
  ensure(renderer: TargetRenderer): void {
    if (!this.armed || !this.target) return;
    if (renderer.getRenderTarget() === this.target) return;
    renderer.setRenderTarget(this.target);
    this.restored++;
  }

  end(): void {
    this.armed = false;
    this.target = null;
  }
}
