// Twelve-triangle stand-in for the rounded shelf cases, with one draw group per
// distinct material. The rounded shell costs 300 triangles and six draw calls
// per mesh; at shelf distance its bevel is smaller than a headset pixel.
// Inspected (hero) cases keep the rounded geometry.

import * as THREE from 'three';
import { usesCheapResourceGraph } from './resource-profile.ts';

/** Index-buffer order and groups so equal materials share one draw call. */
export function compactFaceGroups(
  materials: readonly THREE.Material[],
): Array<{ materialIndex: number; faces: number[] }> {
  const groups: Array<{ materialIndex: number; faces: number[] }> = [];
  for (let face = 0; face < 6; face++) {
    const mat = materials[face];
    const existing = groups.find((g) => materials[g.materialIndex] === mat);
    if (existing) existing.faces.push(face);
    else groups.push({ materialIndex: face, faces: [face] });
  }
  return groups;
}

export function leanCaseGeometry(
  source: THREE.BufferGeometry,
  materials: readonly THREE.Material[],
): THREE.BufferGeometry {
  if (!source.boundingBox) source.computeBoundingBox();
  const size = source.boundingBox!.getSize(new THREE.Vector3());
  const center = source.boundingBox!.getCenter(new THREE.Vector3());
  const geo = new THREE.BoxGeometry(size.x, size.y, size.z);
  geo.translate(center.x, center.y, center.z);
  const src = Array.from(geo.index!.array);
  const ordered: number[] = [];
  geo.clearGroups();
  for (const group of compactFaceGroups(materials)) {
    const start = ordered.length;
    for (const face of group.faces) ordered.push(...src.slice(face * 6, face * 6 + 6));
    geo.addGroup(start, ordered.length - start, group.materialIndex);
  }
  geo.setIndex(ordered);
  return geo;
}

/** Shelf dressing: the rounded box on desktop, the lean one on a headset. */
export function shelfCaseGeometry(
  source: THREE.BufferGeometry,
  materials: readonly THREE.Material[],
): THREE.BufferGeometry {
  return usesCheapResourceGraph() ? leanCaseGeometry(source, materials) : source;
}
