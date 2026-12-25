// Wires the static batcher into a store scene. Built once the store is
// complete (posters, signage and fixtures in place) and before it is revealed.

import { StaticBatcher, STATIC_SOURCE_LAYER } from './perf/static-batch';
import { leanSceneMaterials } from './perf/lean-materials';
import { usesCheapResourceGraph } from './perf/resource-profile';
import { isStoreVisualReady, onStoreVisualReadyChange } from './store-visual-ready';
import { xrContentSnapshot } from './xr/content-diagnostics';
import type { StoreScene } from './three-scene';

/** `?xrBatch=0` turns batching off to compare on a device. */
function batchingDisabled(): boolean {
  return new URLSearchParams(location.search).get('xrBatch') === '0';
}

let release: (() => void) | null = null;

/** Store teardown: let go of the scene. Its disposal frees the batches. */
export function releaseStaticBatching(): void {
  release?.();
  release = null;
}

export function installStaticBatching(scene: StoreScene): void {
  releaseStaticBatching();
  if (!usesCheapResourceGraph(scene.resourceProfile)) return;
  const root = scene.scene;
  leanSceneMaterials(root);
  if (batchingDisabled()) return;
  const batcher = new StaticBatcher(root);
  // Clicks and controller rays still resolve against the original meshes.
  scene._raycaster.layers.enable(STATIC_SOURCE_LAYER);
  let built = false;
  let waited = 0;
  root.onBeforeRender = () => {
    if (!built) {
      // Posters stream into their own batches; only the fixtures matter here.
      if (!isStoreVisualReady() && (++waited % 30 !== 0 || !xrContentSnapshot().worldReady)) return;
      built = true;
      batcher.build();
      return;
    }
    batcher.check();
  };
  (window as unknown as { __staticBatch?: unknown }).__staticBatch = () => batcher.stats();
  // The store becomes ready without a frame being due: ask for one.
  const off = onStoreVisualReadyChange(() => {
    if (!isStoreVisualReady()) return;
    off();
    scene.requestRender();
  });
  release = () => {
    off();
    root.onBeforeRender = () => {};
    delete (window as unknown as { __staticBatch?: unknown }).__staticBatch;
  };
}

