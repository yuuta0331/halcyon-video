# XR architecture (Phase JP-3)

JP-3 adds a standards-based WebXR path for Meta Quest-class headsets without
changing desktop, browser, or Tauri behavior. Detection never starts a session.
Enter VR requires an explicit user gesture.

## Scene graph

```
Projection scene  (store units: 1 m ≈ 3.28084)
     ↓
WebXR / Three.js  (renderer.xr + setAnimationLoop while presenting)
     ↓
Player Rig        (locomotion position + yaw)
     ↓
HMD + controllers (headset-local pose in meters, scaled at xr-origin)
```

```
XrLayerManager  (the only caller of session.updateRenderState({ layers }))
├─ high-acuity UI composition layer   (XRQuadLayer, local-floor / body-oriented)
└─ future XRMediaBinding video layer  (?xrMedia=1 / bb_xr_media_layer)
```

Ordinary store geometry — shelves, tapes, walls, floor, counter, clerk, and
in-world signage — stays in the projection scene so real 3D occlusion is
preserved. Compositor layers are not used as a sharpness cheat for aisle signs.

## Store units ↔ meters

`STORE_UNITS_PER_METER = 3.28084` in `src/platform/index.ts`. The XR origin
group is scaled by that constant so 1 m of HMD motion is 3.28084 store units.
Locomotion writes the rig in store units and reuses `constrainWalkPosition()`.

## Reference space

Preferred `local-floor`, then `local`, then `viewer`. `local-floor` is optional,
never required. The runtime probes with `requestReferenceSpace` and then tells
Three.js the type before `setSession`.

## Layer space

- `viewer` — only a tiny head-locked element (reticle). Not used for the help panel.
- `local` / `local-floor` — body/world-oriented panels.
- The JP-3 help/status quad is parented to the player rig (body-oriented), not
  glued to the HMD.

## In-headset UI

One world-locked canvas panel (`src/xr/ui-shell.ts`) shows the menu, settings,
controls card and title panel. `ui-session.ts` holds the state and has no
Three.js in it; `runtime.ts` feeds it input.

- **Layout** lives only in `src/xr/ui/panel-layout.ts`. Paint and hit testing
  both read it, so the highlighted row is the row that gets pressed.
- **Size.** 1.2 × 0.9 m at 1.3 m, about 50° × 38°. Labels are 44 px (2.3°),
  body text 34 px (1.8°), nothing is set below 30 px (1.6°). When something is
  closer than that the panel stops 0.12 m short of it (never nearer than
  0.75 m) and shrinks by the same ratio, so the angles do not change.
- **Placement** follows the HMD yaw each time a panel is opened or another case
  is picked, then stays put. Moving between menu pages does not move it.
- **Input.** `selectstart` presses what that ray is on, or picks a case. Either
  stick moves the highlight, A/X confirms, grip goes back. A/X opens the menu
  in the store. Both rays may rest on the panel: the hand that last moved onto
  another row has the pointer.
- **Repaint** happens only when `XrUiSession.revision` moves.
- **Settings** apply on change. Time of day waits 0.7 s, because it relights
  the store. Comfort settings are in `comfort-settings.ts`, picture quality in
  `quality-setting.ts`; both cache or validate their `bb_xr_*` keys.
- **Exit VR and play.** The action is stored, the session ends, and after
  cleanup `xrConfirmSlotOnPage()` holds the case up on the page and calls
  `onBrowseConfirm`, the flat page's own confirm path.
- **First visit** shows the controls card once (`bb_xr_help_seen`). It does not
  block walking.
- The desktop overview's section markers ignore depth, so they are hidden while
  presenting.

## Fallback contract

`optionalFeatures: ['local-floor', 'layers']`. A runtime without Layers still
enters VR. The status quad needs `createQuadLayer` and `maxRenderLayers >= 2`;
without them it is not shown, and nothing depends on it. The panel above is an
ordinary mesh on every path.

## Quality policy (Quest-safe baseline)

While presenting:

- no N8AO / EffectComposer / bokeh (direct `renderer.render`)
- projection `framebufferScaleFactor` from the player's picture preset: 0.8 /
  1.0 (default) / 1.2, with world foveation 0.8 / 0.5 / 0.25
- target 72 Hz when `supportedFrameRates` exists; missing API is not a failure
- desktop quality is unchanged after exit

Projection resolution and the 1024×512 compositor-UI canvas are independent.

## Headset render graph

What the cheap graph (`QUEST_INLINE` / `XR_SAFE`) does differently, and why.
Desktop is untouched.

- **Never call `renderer.resetState()` inside an XR frame.** three binds the
  headset's target before our callback and never again; a reset sends the eye
  views to the page canvas. Raw uploads bind through three's own cache
  (`xr/gl-state.ts`), and `xr/frame-target-guard.ts` restores the target if
  anything else drops it.
- **Shelf stock** is merged into store-wide batches per poster bank
  (`store-shelf-merge.ts`) with 12-triangle cases (`perf/lean-case-geometry.ts`).
  Each bank has its own material identity (`poster-bank-materials.ts`), because
  three only refreshes uniforms when the material changes.
- **Fixtures** are batched once the store is ready (`perf/static-batch.ts`). The
  originals move to layer 29, which only the picking raycaster sees. A source
  that moves, hides, changes material or leaves is taken out of the batch
  automatically; `userData.noStaticBatch = true` opts a mesh out, and
  `?xrBatch=0` turns batching off for comparison.
- **Light** (`perf/lean-lighting.ts`) is one hemisphere, a weak sun and a neutral
  environment: there are no shadow maps here to stop the desktop sun shining
  through the walls. `perf/lean-materials.ts` removes clearcoat and similar lobes.
- **MSAA** is requested with the context on Quest browsers (`wantsCanvasMsaa`).
- **Posters** have mips on every tier and no CPU mirror; a 48x72 RGB565 copy
  (`poster-soft-copies.ts`) covers the moment before full-size art arrives. The
  shelf array budget is 288 MB of GPU memory.

## Lifecycle

1. Probe `isSessionSupported('immersive-vr')` after the 3D scene exists.
2. Show Enter VR only when supported and not Tauri.
3. `requestSession` from the click (user activation).
4. `renderer.setAnimationLoop(animate)` for the session; desktop rAF is disarmed.
5. Session `end` (UI or headset) restores the camera parent, quality path, and rAF.
6. Enter → exit → enter is supported. The page is not reloaded.

## Locale / Brand Pack

XR consumes `t()` and the BBCjk/Noto CJK seam. It does not write `bb_locale`
or `bb_brand_pack`.

## Deferred (not JP-3)

Physical VHS grabbing, two-handed manipulation, hand tracking, passthrough,
native OpenXR APK, 90/120 Hz tuning, HTML UI migration,
and default XRMediaBinding movie viewing (the adapter exists; bind is opt-in).
