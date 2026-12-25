// Static batching of the store's fixed dressing for the cheap (Quest) graph.
//
// Shelving, signs, windows and fixtures are ~1000 separate meshes, and WebXR
// without multiview submits every one of them twice per frame. Meshes that
// share a material and stand near each other are copied into one geometry; the
// originals stay in the scene graph (raycasts, lookups and disposal keep
// working) but move to a layer no camera looks at.
//
// Nothing has to declare itself static. The batcher keeps checking a slice of
// its sources every frame; one that moved, hid, changed material or left the
// scene is cut out of the batch and drawn on its own again.

import * as THREE from 'three';

/** Not used by any camera. Raycasters that need the originals enable it. */
export const STATIC_SOURCE_LAYER = 29;

// The whole dressing is ~22k triangles: draws are the cost, not vertices, so
// only things far apart (store vs. parking lot) are kept separately cullable.
const CELL_FEET = 160;
const MAX_SOURCE_VERTICES = 12_000;
const CHECKS_PER_FRAME = 96;

interface Source {
  mesh: THREE.Mesh;
  material: THREE.Material | THREE.Material[];
  geometry: THREE.BufferGeometry;
  layers: number;
  matrix: Float32Array;
  ranges: Array<{ batch: THREE.Mesh; start: number; count: number }>;
}

interface Part {
  source: Source;
  start: number;
  count: number;
}

interface Bucket {
  material: THREE.Material;
  layers: number;
  renderOrder: number;
  attributes: string[];
  parts: Part[];
}

const ATTRIBUTES = ['position', 'normal', 'uv', 'uv1', 'color', 'tangent'];

function effectivelyVisible(object: THREE.Object3D, root: THREE.Object3D): boolean {
  for (let o: THREE.Object3D | null = object; o; o = o.parent) {
    if (!o.visible) return false;
    if (o === root) return true;
  }
  return false;
}

function isBatchable(object: THREE.Object3D): object is THREE.Mesh {
  const mesh = object as THREE.Mesh & {
    isInstancedMesh?: boolean; isSkinnedMesh?: boolean; isBatchedMesh?: boolean;
  };
  if (!mesh.isMesh || mesh.isInstancedMesh || mesh.isSkinnedMesh || mesh.isBatchedMesh) return false;
  // Subclasses (Reflector and friends) own their draw.
  if (mesh.constructor !== THREE.Mesh) return false;
  if (mesh.onBeforeRender !== THREE.Object3D.prototype.onBeforeRender) return false;
  if (mesh.onAfterRender !== THREE.Object3D.prototype.onAfterRender) return false;
  if (mesh.userData.noStaticBatch) return false;
  const geo = mesh.geometry;
  const position = geo?.getAttribute('position');
  if (!position || position.count === 0 || position.count > MAX_SOURCE_VERTICES) return false;
  if (Object.keys(geo.morphAttributes).length > 0) return false;
  if (!Number.isFinite(geo.drawRange.count) ? geo.drawRange.start !== 0 : true) return false;
  for (const name in geo.attributes) {
    const attr = geo.attributes[name] as THREE.BufferAttribute;
    if (!ATTRIBUTES.includes(name) || !attr.isBufferAttribute
      || (attr as unknown as { isInstancedBufferAttribute?: boolean }).isInstancedBufferAttribute) return false;
  }
  // A mirrored transform flips the winding order; not worth a special path.
  return mesh.matrixWorld.determinant() > 0;
}

function batchableMaterial(material: THREE.Material | undefined): material is THREE.Material {
  if (!material || !material.visible) return false;
  const m = material as THREE.MeshPhysicalMaterial;
  if (m.transmission) return false;
  if (!m.transparent) return m.depthWrite;
  // Plain tinted glass: panes of one material blend the same in any order.
  // Anything with artwork keeps its own place in the back-to-front sort.
  return !m.map && !m.alphaMap && !m.depthWrite;
}

const objectIds = new WeakMap<object, number>();
let nextObjectId = 1;
function idOf(object: object): number {
  let id = objectIds.get(object);
  if (!id) objectIds.set(object, id = nextObjectId++);
  return id;
}

export interface StaticBatchStats {
  sources: number;
  batches: number;
  ejected: number;
  triangles: number;
}

/** The layers an object is really drawn on: its batch's, if it is in one. */
export function drawnLayerMask(object: THREE.Object3D): number {
  return (object.userData.drawnLayers as number | undefined) ?? object.layers.mask;
}

export class StaticBatcher {
  private sources: Source[] = [];
  private batches: THREE.Mesh[] = [];
  private cursor = 0;
  private ejected = 0;
  private triangles = 0;

  private readonly root: THREE.Object3D;

  constructor(root: THREE.Object3D) {
    this.root = root;
  }

  build(): StaticBatchStats {
    this.dispose();
    this.root.updateMatrixWorld(true);
    const buckets = new Map<string, Bucket>();
    const center = new THREE.Vector3();
    this.root.traverse((object) => {
      if (!isBatchable(object) || !effectivelyVisible(object, this.root)) return;
      const geo = object.geometry;
      const materials = Array.isArray(object.material) ? object.material : [object.material];
      const total = geo.index ? geo.index.count : geo.getAttribute('position').count;
      const groups = Array.isArray(object.material)
        ? geo.groups
        : [{ start: 0, count: total, materialIndex: 0 }];
      // All or nothing: a half-batched mesh would still cost its own draw.
      if (groups.length === 0 || !groups.every((g) => batchableMaterial(materials[g.materialIndex ?? 0]))) return;
      if (!geo.boundingSphere) geo.computeBoundingSphere();
      center.copy(geo.boundingSphere!.center).applyMatrix4(object.matrixWorld);
      const cell = `${Math.floor(center.x / CELL_FEET)},${Math.floor(center.z / CELL_FEET)}`;
      const attributes = ATTRIBUTES.filter((name) => geo.getAttribute(name));
      const layout = attributes.map((n) => {
        const a = geo.getAttribute(n);
        return `${n}${a.itemSize}`;
      }).join('');
      const source: Source = {
        mesh: object, material: object.material, geometry: geo,
        layers: object.layers.mask, matrix: new Float32Array(object.matrixWorld.elements), ranges: [],
      };
      for (const g of groups) {
        const material = materials[g.materialIndex ?? 0]!;
        const count = Math.min(g.count, total - g.start);
        if (count <= 0) continue;
        const key = `${idOf(material)}|${cell}|${layout}|${object.layers.mask}|${object.renderOrder}`;
        let bucket = buckets.get(key);
        if (!bucket) {
          buckets.set(key, bucket = {
            material, attributes, layers: object.layers.mask, renderOrder: object.renderOrder, parts: [],
          });
        }
        bucket.parts.push({ source, start: g.start, count });
      }
    });

    // A mesh is worth moving when at least one of its draws disappears.
    const useful = new Set<Source>();
    for (const bucket of buckets.values()) {
      if (bucket.parts.length > 1) for (const part of bucket.parts) useful.add(part.source);
    }
    for (const bucket of buckets.values()) {
      const parts = bucket.parts.filter((p) => useful.has(p.source));
      if (parts.length > 0) this.emit(bucket, parts);
    }
    for (const source of useful) {
      source.mesh.layers.set(STATIC_SOURCE_LAYER);
      source.mesh.userData.drawnLayers = source.layers;
      this.sources.push(source);
    }
    return this.stats();
  }

  private emit(bucket: Bucket, parts: Part[]): void {
    let indexCount = 0;
    let vertexCount = 0;
    const remaps = parts.map((part) => {
      // Only the vertices this draw uses: a six-material box contributes four
      // corners to each batch, not twenty-four.
      const index = part.source.geometry.index;
      const remap = new Map<number, number>();
      for (let i = part.start; i < part.start + part.count; i++) {
        const v = index ? index.getX(i) : i;
        if (!remap.has(v)) remap.set(v, vertexCount + remap.size);
      }
      vertexCount += remap.size;
      indexCount += part.count;
      return remap;
    });
    const out = new THREE.BufferGeometry();
    const arrays = new Map<string, THREE.BufferAttribute>();
    for (const name of bucket.attributes) {
      const size = parts[0]!.source.geometry.getAttribute(name).itemSize;
      const attr = new THREE.BufferAttribute(new Float32Array(vertexCount * size), size);
      arrays.set(name, attr);
      out.setAttribute(name, attr);
    }
    const index = vertexCount > 65_535 ? new Uint32Array(indexCount) : new Uint16Array(indexCount);
    const mesh = new THREE.Mesh(out, bucket.material);
    const v = new THREE.Vector3();
    const normalMatrix = new THREE.Matrix3();
    let at = 0;
    parts.forEach((part, p) => {
      const { geometry, mesh: from } = part.source;
      const remap = remaps[p]!;
      normalMatrix.getNormalMatrix(from.matrixWorld);
      for (const [name, attr] of arrays) {
        const src = geometry.getAttribute(name);
        for (const [a, b] of remap) {
          if (name === 'position') {
            v.fromBufferAttribute(src, a).applyMatrix4(from.matrixWorld);
            attr.setXYZ(b, v.x, v.y, v.z);
          } else if (name === 'normal') {
            v.fromBufferAttribute(src, a).applyMatrix3(normalMatrix).normalize();
            attr.setXYZ(b, v.x, v.y, v.z);
          } else if (name === 'tangent') {
            v.fromBufferAttribute(src, a).transformDirection(from.matrixWorld);
            attr.setXYZW(b, v.x, v.y, v.z, src.getW(a));
          } else {
            for (let k = 0; k < attr.itemSize; k++) attr.setComponent(b, k, src.getComponent(a, k));
          }
        }
      }
      part.source.ranges.push({ batch: mesh, start: at, count: part.count });
      for (let i = part.start; i < part.start + part.count; i++) {
        index[at++] = remap.get(geometry.index ? geometry.index.getX(i) : i)!;
      }
    });
    out.setIndex(new THREE.BufferAttribute(index, 1));
    out.computeBoundingSphere();
    mesh.name = 'static-batch';
    mesh.layers.mask = bucket.layers;
    mesh.renderOrder = bucket.renderOrder;
    mesh.matrixAutoUpdate = false;
    mesh.raycast = () => {};
    this.root.add(mesh);
    this.batches.push(mesh);
    this.triangles += indexCount / 3;
  }

  /** Once per frame. Fixed cost, no allocation. */
  check(count = CHECKS_PER_FRAME): void {
    const n = Math.min(count, this.sources.length);
    for (let i = 0; i < n; i++) {
      if (this.cursor >= this.sources.length) this.cursor = 0;
      if (this.isUnchanged(this.sources[this.cursor]!)) this.cursor++;
      else this.eject(this.cursor);
    }
  }

  private isUnchanged(source: Source): boolean {
    const { mesh, matrix } = source;
    if (mesh.material !== source.material || mesh.geometry !== source.geometry) return false;
    const now = mesh.matrixWorld.elements;
    for (let i = 0; i < 16; i++) if (Math.abs(now[i]! - matrix[i]!) > 1e-4) return false;
    return effectivelyVisible(mesh, this.root);
  }

  private eject(at: number): void {
    const source = this.sources[at]!;
    for (const range of source.ranges) {
      const index = range.batch.geometry.index!;
      (index.array as Uint16Array).fill(0, range.start, range.start + range.count);
      index.addUpdateRange(range.start, range.count);
      index.needsUpdate = true;
    }
    this.release(source);
    this.sources[at] = this.sources[this.sources.length - 1]!;
    this.sources.pop();
    this.ejected++;
  }

  private release(source: Source): void {
    source.mesh.layers.mask = source.layers;
    delete source.mesh.userData.drawnLayers;
  }

  stats(): StaticBatchStats {
    return {
      sources: this.sources.length,
      batches: this.batches.length,
      ejected: this.ejected,
      triangles: this.triangles,
    };
  }

  dispose(): void {
    for (const source of this.sources) this.release(source);
    for (const batch of this.batches) {
      batch.removeFromParent();
      batch.geometry.dispose();
    }
    this.sources = [];
    this.batches = [];
    this.cursor = 0;
    this.triangles = 0;
  }
}
