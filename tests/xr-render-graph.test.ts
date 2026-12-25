import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { XrFrameTargetGuard } from '../src/xr/frame-target-guard.ts';
import { bindUploadTexture, unbindUploadTexture } from '../src/xr/gl-state.ts';
import { posterBankBase, posterBankMaterial, posterBankMaterials } from '../src/poster-bank-materials.ts';
import { compactFaceGroups, leanCaseGeometry } from '../src/perf/lean-case-geometry.ts';
import { leanRoomLight } from '../src/perf/lean-lighting.ts';
import { leanMaterial } from '../src/perf/lean-materials.ts';
import { drawnLayerMask, StaticBatcher, STATIC_SOURCE_LAYER } from '../src/perf/static-batch.ts';
import { sampleSignageStereo, stereoSignagePass } from '../src/xr/stereo-signage-probe.ts';
import { boxFilterPosterHalf } from '../src/poster-mip-chain.ts';
import { mayReloadAfterContextLoss } from '../src/perf/context-recovery.ts';
import { PosterSoftCopies } from '../src/poster-soft-copies.ts';
import { choosePosterBankLayout, QUEST_SAFE_POSTER_GPU_BUDGET } from '../src/perf/poster-bank-layout.ts';
import { wantsCanvasMsaa } from '../src/perf/resource-profile.ts';
import { xrPresetFramebufferScale, xrPresetWorldFoveation } from '../src/xr/quality-policy.ts';

const QUEST = 'Mozilla/5.0 (X11; Linux x86_64; Quest 3) AppleWebKit/537.36 OculusBrowser/40.0 Chrome/136 VR Safari/537.36';

test('the XR frame guard puts the headset target back when a callback drops it', () => {
  const headset = {} as THREE.WebGLRenderTarget;
  let bound: THREE.WebGLRenderTarget | null = headset;
  const renderer = {
    getRenderTarget: () => bound,
    setRenderTarget: (t: THREE.WebGLRenderTarget | null) => { bound = t; },
  } as unknown as THREE.WebGLRenderer;
  const guard = new XrFrameTargetGuard();
  guard.begin(renderer);
  guard.ensure(renderer);
  assert.equal(guard.restored, 0);
  bound = null;
  guard.ensure(renderer);
  assert.equal(bound, headset);
  assert.equal(guard.restored, 1);
  guard.end();
  bound = null;
  guard.ensure(renderer);
  assert.equal(bound, null, 'outside an XR frame it must not interfere');
});

test('raw uploads bind through the renderer cache when there is one', () => {
  const log: string[] = [];
  const gl = { bindTexture: () => log.push('raw') } as unknown as WebGLRenderingContext;
  const tracked = { state: {
    bindTexture: () => log.push('bind'), unbindTexture: () => log.push('unbind'),
  } };
  bindUploadTexture(tracked, gl, 1, {} as WebGLTexture);
  unbindUploadTexture(tracked, gl, 1);
  bindUploadTexture(null, gl, 1, {} as WebGLTexture);
  assert.deepEqual(log, ['bind', 'unbind', 'raw']);
});

test('poster banks get their own material identity but share the live base', () => {
  const base = new THREE.MeshStandardMaterial();
  const plain = new THREE.MeshStandardMaterial();
  assert.equal(posterBankMaterial(base, 0), base);
  const one = posterBankMaterial(base, 1);
  const two = posterBankMaterial(base, 2);
  assert.equal(new Set([base.id, one.id, two.id]).size, 3);
  assert.equal(posterBankMaterial(base, 1), one);
  assert.equal(posterBankBase(two), base);
  base.roughness = 0.123;
  assert.equal((one as THREE.MeshStandardMaterial).roughness, 0.123);
  assert.deepEqual(posterBankMaterials([plain, base], 1, (m) => m === base), [plain, one]);
  let disposed = 0;
  one.addEventListener('dispose', () => disposed++);
  base.dispose();
  assert.equal(disposed, 1);
});

test('lean cases are twelve triangles with one draw per distinct material', () => {
  const [edge, spine, front, back] = [0, 1, 2, 3].map(() => new THREE.MeshBasicMaterial());
  const mats = [edge!, spine!, edge!, edge!, front!, back!];
  assert.deepEqual(compactFaceGroups(mats).map((g) => g.faces), [[0, 2, 3], [1], [4], [5]]);
  const source = new THREE.BoxGeometry(2, 3, 0.5).translate(1, 0, 0);
  const lean = leanCaseGeometry(source, mats);
  assert.equal(lean.index!.count, 36);
  assert.equal(lean.groups.length, 4);
  lean.computeBoundingBox();
  assert.deepEqual(lean.boundingBox!.min.toArray(), [0, -1.5, -0.25]);
  assert.deepEqual(lean.boundingBox!.max.toArray(), [2, 1.5, 0.25]);
});

test('unshadowed room light has no strong sun and stays sane at night', () => {
  for (const mode of ['day', 'sunset', 'night']) {
    const l = leanRoomLight(mode);
    assert.ok(l.sunIntensity < l.hemisphereIntensity, mode);
    assert.ok(l.hemisphereIntensity + l.envIntensity < 2, mode);
  }
  assert.equal(leanRoomLight('night').sunIntensity, 0);
});

test('lean materials drop extra lobes and the double glass pass only', () => {
  const m = new THREE.MeshPhysicalMaterial({
    color: 0x123456, clearcoat: 1, opacity: 0.2, transparent: true, side: THREE.DoubleSide,
  });
  assert.equal(leanMaterial(m), true);
  assert.equal(m.clearcoat, 0);
  assert.equal(m.forceSinglePass, true);
  assert.equal(m.opacity, 0.2);
  assert.equal(m.color.getHex(), 0x123456);
  assert.equal(leanMaterial(m), false);
  const plastic = new THREE.MeshStandardMaterial({ roughness: 0.2 });
  leanMaterial(plastic);
  assert.ok(plastic.roughness >= 0.6, 'no sliding reflections on shelf stock');
  const chrome = new THREE.MeshStandardMaterial({ roughness: 0.2, metalness: 1 });
  assert.equal(leanMaterial(chrome), false);
});

function shelf(mat: THREE.Material, x: number): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), mat);
  mesh.position.x = x;
  return mesh;
}

test('static batching folds same-material meshes and keeps them pickable', () => {
  const root = new THREE.Scene();
  const mat = new THREE.MeshBasicMaterial();
  const lone = shelf(new THREE.MeshBasicMaterial(), 1);
  const hidden = shelf(mat, 2); hidden.visible = false;
  const mirrored = shelf(mat, 3); mirrored.scale.x = -1;
  const own = shelf(mat, 4); own.onBeforeRender = () => {};
  const a = shelf(mat, 5);
  const b = shelf(mat, 7);
  root.add(lone, hidden, mirrored, own, a, b);
  const batcher = new StaticBatcher(root);
  assert.deepEqual(batcher.build(), { sources: 2, batches: 1, ejected: 0, triangles: 24 });
  for (const m of [lone, hidden, mirrored, own]) assert.equal(m.layers.mask, 1);
  const camera = new THREE.PerspectiveCamera();
  assert.equal(a.layers.test(camera.layers), false);
  const batch = root.getObjectByName('static-batch') as THREE.Mesh;
  batch.geometry.computeBoundingBox();
  assert.deepEqual(batch.geometry.boundingBox!.min.toArray(), [4.5, -0.5, -0.5]);
  assert.deepEqual(batch.geometry.boundingBox!.max.toArray(), [7.5, 0.5, 0.5]);

  const ray = new THREE.Raycaster(new THREE.Vector3(5, 0, 5), new THREE.Vector3(0, 0, -1));
  ray.layers.enable(STATIC_SOURCE_LAYER);
  assert.equal(ray.intersectObjects(root.children, true)[0]!.object, a);
});

test('a batched mesh that moves, hides or leaves draws on its own again', () => {
  const root = new THREE.Scene();
  const mat = new THREE.MeshBasicMaterial();
  const group = new THREE.Group();
  const [a, b, c, d] = [0, 2, 4, 6].map((x) => shelf(mat, x)) as [THREE.Mesh, THREE.Mesh, THREE.Mesh, THREE.Mesh];
  group.add(c);
  root.add(a, b, group, d);
  const batcher = new StaticBatcher(root);
  batcher.build();
  batcher.check();
  assert.equal(batcher.stats().ejected, 0);
  a.position.y = 3;
  root.updateMatrixWorld();
  b.removeFromParent();
  group.visible = false;
  batcher.check();
  assert.deepEqual([batcher.stats().sources, batcher.stats().ejected], [1, 3]);
  for (const m of [a, b, c]) assert.equal(m.layers.mask, 1);
  const index = (root.getObjectByName('static-batch') as THREE.Mesh).geometry.index!;
  let live = 0;
  for (let i = 0; i < index.count; i += 3) if (index.getX(i) !== index.getX(i + 1)) live++;
  assert.equal(live, 12, 'only the untouched mesh is left in the batch');
  batcher.dispose();
  assert.equal(d.layers.mask, 1);
  assert.equal(root.getObjectByName('static-batch'), undefined);
});

test('static batching never folds artwork that has to sort back to front', () => {
  const root = new THREE.Scene();
  const art = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, map: new THREE.Texture() });
  const glass = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false });
  root.add(shelf(art, 0), shelf(art, 1), shelf(glass, 2), shelf(glass, 3));
  assert.equal(new StaticBatcher(root).build().sources, 2);
});

test('halving an exact 2x image is a plain 2x2 average', () => {
  const src = new Uint8Array(4 * 2 * 4);
  for (let i = 0; i < src.length; i++) src[i] = (i * 37) % 256;
  const out = new Uint8Array(2 * 1 * 4);
  boxFilterPosterHalf(src, 4, 2, out, 2, 1);
  for (let x = 0; x < 2; x++) for (let c = 0; c < 4; c++) {
    const at = (px: number, py: number) => src[(py * 4 + px) * 4 + c]!;
    const mean = (at(x * 2, 0) + at(x * 2 + 1, 0) + at(x * 2, 1) + at(x * 2 + 1, 1)) / 4;
    assert.ok(Math.abs(out[x * 4 + c]! - mean) <= 1);
  }
});

test('MSAA is requested for headsets only; presets trade scale and foveation', () => {
  assert.equal(wantsCanvasMsaa(QUEST, ''), true);
  assert.equal(wantsCanvasMsaa('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/136', ''), false);
  const presets = ['performance', 'balanced', 'quality'] as const;
  const scales = presets.map((p) => xrPresetFramebufferScale(p));
  const fov = presets.map((p) => xrPresetWorldFoveation(p));
  assert.deepEqual(scales, [0.8, 1, 1.2]);
  assert.deepEqual(fov, [...fov].sort((x, y) => y - x));
});

test('soft copies keep a recognisable cover in a fraction of the memory', () => {
  const soft = new PosterSoftCopies();
  const pixels = new Uint8Array(128 * 192 * 4);
  for (let i = 0; i < pixels.length; i += 4) pixels.set([200, 100, 40, 255], i);
  soft.set(3, pixels, 128, 192);
  const out = soft.get(3)!;
  assert.deepEqual([out.w, out.h, out.data.length], [48, 72, 48 * 72 * 4]);
  [200, 100, 40, 255].forEach((v, c) => assert.ok(Math.abs(out.data[c]! - v) <= 8));
  assert.equal(soft.get(4), null);
  assert.ok(soft.byteLength * 10 < pixels.byteLength);
  soft.clear();
  assert.equal(soft.byteLength, 0);
});

test('freed CPU memory buys sharper shelf covers within the budget', () => {
  const at = (uniqueTitles: number) => {
    const l = choosePosterBankLayout({
      uniqueTitles, maxArrayTextureLayers: 256, gpuBudgetBytes: QUEST_SAFE_POSTER_GPU_BUDGET,
    });
    assert.ok(l.gpuBytesEstimated <= QUEST_SAFE_POSTER_GPU_BUDGET);
    return l.width;
  };
  assert.deepEqual([at(1000), at(2000), at(4000)], [160, 128, 96]);
});

test('a lost GPU context reloads the page once, never in a loop', () => {
  assert.equal(mayReloadAfterContextLoss(null, 1_000_000), true);
  assert.equal(mayReloadAfterContextLoss('990000', 1_000_000), false);
  assert.equal(mayReloadAfterContextLoss('900000', 1_000_000), true);
  assert.equal(mayReloadAfterContextLoss('junk', 1_000_000), true);
});

test('a batched sign is judged by the layer its batch is drawn on', () => {
  const material = new THREE.MeshStandardMaterial();
  const build = (layer: number) => {
    const root = new THREE.Scene();
    for (let i = 0; i < 2; i++) {
      const sign = new THREE.Mesh(new THREE.BoxGeometry(), material);
      sign.userData.isSign = true;
      sign.layers.set(layer);
      root.add(sign);
    }
    const batcher = new StaticBatcher(root);
    assert.equal(batcher.build().sources, 2);
    const batch = root.children.find((o) => o.name === 'static-batch')!;
    assert.equal(drawnLayerMask(root.children[0]!), batch.layers.mask);
    return { batcher, root };
  };
  const both = build(0);
  assert.equal(stereoSignagePass(sampleSignageStereo(both.root, 1)), true);
  // Layer 1 is three's left-eye-only layer: batching must not hide that.
  assert.equal(stereoSignagePass(sampleSignageStereo(build(1).root, 1)), false);
  both.batcher.dispose();
  assert.equal(both.root.children[0]!.userData.drawnLayers, undefined);
});
