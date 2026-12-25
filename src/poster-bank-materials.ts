// One material identity per poster bank.
//
// Shelf meshes of different banks share the persisted front material and swap
// `shelfMapArray` / `posterBankOffset` in onBeforeRender. three only uploads a
// material's uniforms when the material (or program, or camera) changes between
// two draws, so consecutive same-material draws from different banks kept
// sampling the PREVIOUS bank: shelves showed another title's cover, or a blank
// layer, depending on the draw order, i.e. on where the player was looking.
//
// Giving each bank its own material id makes three refresh the uniforms at
// every bank switch, and only there. The variant is a live view of the base
// material (prototype chain), so environment, finish and crop updates written
// to the base keep reaching every bank and the compiled program is shared.

import * as THREE from 'three';

const variants = new WeakMap<THREE.Material, Map<number, THREE.Material>>();
const bases = new WeakMap<THREE.Material, THREE.Material>();
let nextVariantId = -2;

export function posterBankMaterial(base: THREE.Material, bank: number): THREE.Material {
  if (bank <= 0) return base;
  let byBank = variants.get(base);
  if (!byBank) variants.set(base, byBank = new Map());
  let variant = byBank.get(bank);
  if (variant) return variant;
  variant = Object.create(base) as THREE.Material;
  // Negative ids cannot collide with three's own counter (-1 means "none").
  Object.defineProperty(variant, 'id', { value: nextVariantId--, enumerable: true });
  Object.defineProperty(variant, 'uuid', { value: THREE.MathUtils.generateUUID(), enumerable: true });
  // Own listener table: three releases the variant's program through its own
  // dispose event, forwarded from the base below.
  Object.defineProperty(variant, '_listeners', { value: undefined, writable: true });
  const owned = variant;
  bases.set(owned, base);
  base.addEventListener('dispose', () => {
    owned.dispose();
    byBank!.delete(bank);
  });
  byBank.set(bank, owned);
  return owned;
}

/** The persisted material behind a bank variant (or the material itself). */
export function posterBankBase(material: THREE.Material): THREE.Material {
  return bases.get(material) ?? material;
}

/** Only faces that sample the bank array need their own identity. */
export function posterBankMaterials(
  material: THREE.Material | THREE.Material[],
  bank: number,
  samplesBank: (material: THREE.Material) => boolean,
): THREE.Material | THREE.Material[] {
  const pick = (m: THREE.Material) => {
    const base = posterBankBase(m);
    return samplesBank(base) ? posterBankMaterial(base, bank) : m;
  };
  return Array.isArray(material) ? material.map(pick) : pick(material);
}
