// Store-wide shelf batches for the cheap (Quest) resource graph.
//
// Desktop keeps one front + one rental InstancedMesh per shelf face: ~110
// meshes, six draws each, twice (once per eye). A headset cannot afford that.
// Here every slot with the same box, materials and poster bank shares a batch,
// so the whole stock is a few dozen draws no matter how large the library is.
//
// A batch is not tied to a shelf: a slot keeps its mesh and instance index for
// life, and re-shelving only moves its matrix (see store-stock's relayout).

import * as THREE from 'three';
import type { MovieSlot } from './store-layout';
import { leanCaseGeometry } from './perf/lean-case-geometry';
import { bindBank, type PosterBankDrawScene } from './store-poster-bank-draws';

/** Large enough to matter, small enough that a moved case re-uploads ~64 KB. */
export const SHELF_BATCH_INSTANCES = 1024;

const INSTANCED = ['aTextureIndex', 'aSpineColor', 'aPosterCropSkip'] as const;
const scratch = new THREE.Matrix4();

function meshSignature(mesh: THREE.InstancedMesh): string {
  const cached = mesh.userData.batchSignature as string | undefined;
  if (cached) return cached;
  const geo = mesh.geometry;
  if (!geo.boundingBox) geo.computeBoundingBox();
  const { min, max } = geo.boundingBox!;
  const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  const sig = [min.x, min.y, min.z, max.x, max.y, max.z].map((v) => v.toFixed(4)).join(',')
    + '|' + mats.map((m) => m.uuid).join(',');
  mesh.userData.batchSignature = sig;
  return sig;
}

function buildBatch(
  source: THREE.InstancedMesh,
  slots: readonly MovieSlot[],
  meshOf: (slot: MovieSlot) => THREE.InstancedMesh,
): THREE.InstancedMesh {
  const materials = source.material as THREE.Material[];
  const geo = leanCaseGeometry(source.geometry, materials);
  const mesh = new THREE.InstancedMesh(geo, materials, slots.length);
  for (const name of INSTANCED) {
    const template = source.geometry.getAttribute(name);
    if (!template) continue;
    const size = template.itemSize;
    const data = new Float32Array(slots.length * size);
    slots.forEach((slot, i) => {
      const from = meshOf(slot).geometry.getAttribute(name).array;
      for (let k = 0; k < size; k++) data[i * size + k] = from[slot.instanceIdx * size + k]!;
    });
    geo.setAttribute(name, new THREE.InstancedBufferAttribute(data, size));
  }
  slots.forEach((slot, i) => {
    meshOf(slot).getMatrixAt(slot.instanceIdx, scratch);
    mesh.setMatrixAt(i, scratch);
  });
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = true;
  mesh.userData.storeWideBatch = true;
  return mesh;
}

/** Replaces the per-shelf meshes of every slot. Returns the batch count. */
export function mergeShelfDraws(scene: PosterBankDrawScene): number {
  const groups = new Map<string, MovieSlot[]>();
  const retired = new Set<THREE.InstancedMesh>();
  for (const slot of scene.slotsByPosition.values()) {
    const bank = Number(slot.frontMesh.userData.posterBank ?? 0);
    const key = `${bank}#${meshSignature(slot.frontMesh)}#${meshSignature(slot.backMesh)}`;
    const list = groups.get(key);
    if (list) list.push(slot);
    else groups.set(key, [slot]);
    retired.add(slot.frontMesh);
    retired.add(slot.backMesh);
  }
  for (const mesh of scene.unitSideFrontMeshMap.values()) retired.add(mesh);
  for (const mesh of scene.unitSideBackMeshMap?.values() ?? []) retired.add(mesh);

  const fronts = new Map<THREE.InstancedMesh, THREE.InstancedMesh>();
  const backs = new Map<THREE.InstancedMesh, THREE.InstancedMesh>();
  let batches = 0;
  for (const slots of groups.values()) {
    for (let at = 0; at < slots.length; at += SHELF_BATCH_INSTANCES) {
      const chunk = slots.slice(at, at + SHELF_BATCH_INSTANCES);
      const bank = Number(chunk[0]!.frontMesh.userData.posterBank ?? 0);
      const front = buildBatch(chunk[0]!.frontMesh, chunk, (s) => s.frontMesh);
      const back = buildBatch(chunk[0]!.backMesh, chunk, (s) => s.backMesh);
      bindBank(front, bank);
      back.userData.posterBank = bank;
      chunk.forEach((slot, i) => {
        fronts.set(slot.frontMesh, front);
        backs.set(slot.backMesh, back);
        slot.frontMesh = front;
        slot.backMesh = back;
        slot.instanceIdx = i;
      });
      scene.scene.add(front, back);
      scene.meshes.push(front, back);
      batches++;
    }
  }
  // The per-face maps only survive as "every live shelf mesh" lookups.
  for (const [key, mesh] of scene.unitSideFrontMeshMap) {
    const next = fronts.get(mesh);
    if (next) scene.unitSideFrontMeshMap.set(key, next);
    else scene.unitSideFrontMeshMap.delete(key);
  }
  if (scene.unitSideBackMeshMap) {
    for (const [key, mesh] of scene.unitSideBackMeshMap) {
      const next = backs.get(mesh);
      if (next) scene.unitSideBackMeshMap.set(key, next);
      else scene.unitSideBackMeshMap.delete(key);
    }
  }
  scene.meshes = scene.meshes.filter((m) => !retired.has(m as THREE.InstancedMesh));
  for (const mesh of retired) {
    scene.scene.remove(mesh);
    mesh.geometry.dispose();
    mesh.dispose();
  }
  return batches;
}
