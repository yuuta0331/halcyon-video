import * as THREE from 'three';
import { setPosterIndexNotify, setPosterLoadedNotify, textureArrayManager } from './video-case';
import { noteStoreVisibleResolved } from './store-visual-ready';
import { recordResourceSnapshot, setGpuLiveState } from './xr/gpu-diagnostics';
import type { StoreScene } from './three-scene';
import { installStaticBatching } from './store-static-batch';
export { releaseStaticBatching } from './store-static-batch';
import { posterIndexNotifyBankSafe } from './poster-bank-invariant.ts';
export { posterIndexNotifyBankSafe } from './poster-bank-invariant.ts';

/** Cover-loaded / residency-index callbacks that re-dirty the wearing slots. */
export function bindStorePosterNotifies(scene: StoreScene): void {
  setPosterLoadedNotify((movieId) => {
    if (textureArrayManager.hasArt(movieId)) {
      noteStoreVisibleResolved(movieId, textureArrayManager.isFallback(movieId) ? 'fallback' : 'uploaded');
    }
    const slots = scene.slotsByMovieId.get(movieId);
    if (!slots) return;
    for (const slot of slots) {
      slot.needsInitialMatrixUpdate = true;
      scene.dirtySlots.add(slot);
    }
  });
  setPosterIndexNotify((movieId, index) => {
    const slots = scene.slotsByMovieId.get(movieId);
    if (!slots) return;
    for (const slot of slots) {
      const frontBank = Number(slot.frontMesh.userData.posterBank ?? 0);
      const backBank = Number(slot.backMesh.userData.posterBank ?? 0);
      if (textureArrayManager.mappingsFrozen && !posterIndexNotifyBankSafe(
        index, textureArrayManager.bankSize, frontBank, backBank,
      )) {
        console.error('[posters] rejected frozen index notify across bank boundary', {
          index, frontBank, backBank,
        });
        continue;
      }
      const fIdx = slot.frontMesh.geometry.getAttribute('aTextureIndex') as THREE.InstancedBufferAttribute | undefined;
      if (fIdx) { fIdx.setX(slot.instanceIdx, index); fIdx.needsUpdate = true; }
      const bIdx = slot.backMesh.geometry.getAttribute('aTextureIndex') as THREE.InstancedBufferAttribute | undefined;
      if (bIdx) { bIdx.setX(slot.instanceIdx, index); bIdx.needsUpdate = true; }
      slot.needsInitialMatrixUpdate = true;
      scene.dirtySlots.add(slot);
    }
  });
}

export function markStoreReady(scene: StoreScene, n8aoAllocated: boolean): void {
  installStaticBatching(scene);
  setGpuLiveState({
    renderer: scene.renderer as never,
    composerAllocated: !!scene.composer,
    n8aoAllocated,
    gtaoAllocated: false,
    mirrorCount: scene.mirrors?.length ?? 0,
    reflectionProbeCount: scene.resourceProfile.reflectionProbes ? 5 : 0,
  });
  recordResourceSnapshot('store-ready');
}
