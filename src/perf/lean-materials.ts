// Strips the per-pixel extras a headset GPU cannot afford from every material
// in a finished store: second specular lobes, and the double pass three gives
// double-sided glass. Runs once, before anything compiles. Colours, maps and
// opacity are untouched.

import * as THREE from 'three';

const MIN_ROUGHNESS = 0.6;

export function leanMaterial(material: THREE.Material): boolean {
  let changed = false;
  const m = material as THREE.MeshPhysicalMaterial;
  if (m.isMeshPhysicalMaterial) {
    if (m.clearcoat > 0) { m.clearcoat = 0; changed = true; }
    if (m.sheen > 0) { m.sheen = 0; changed = true; }
    if (m.iridescence > 0) { m.iridescence = 0; changed = true; }
    if (m.anisotropy > 0) { m.anisotropy = 0; changed = true; }
  }
  // The stand-in environment is a small bright room, not this store: on glossy
  // plastic it reads as a white haze that slides over the shelves with your head.
  if (m.isMeshStandardMaterial && !m.transparent && m.metalness < 0.5 && m.roughness < MIN_ROUGHNESS) {
    m.roughness = MIN_ROUGHNESS;
    changed = true;
  }
  if (m.transparent && m.side === THREE.DoubleSide && !m.forceSinglePass) {
    m.forceSinglePass = true;
    changed = true;
  }
  if (changed) material.needsUpdate = true;
  return changed;
}

export function leanSceneMaterials(root: THREE.Object3D): number {
  const seen = new Set<THREE.Material>();
  let changed = 0;
  root.traverse((object) => {
    const material = (object as THREE.Mesh).material;
    if (!material) return;
    for (const m of Array.isArray(material) ? material : [material]) {
      if (seen.has(m)) continue;
      seen.add(m);
      if (leanMaterial(m)) changed++;
    }
  });
  return changed;
}
