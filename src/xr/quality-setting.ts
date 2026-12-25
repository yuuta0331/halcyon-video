// VR picture-quality preset: the stored choice and its change hook. The
// renderer owner maps a preset to foveation / framebuffer scale; the VR
// settings panel only reads and writes it here.

export type XrQualityPreset = 'performance' | 'balanced' | 'quality';

export const XR_QUALITY_PRESETS: readonly XrQualityPreset[] = ['performance', 'balanced', 'quality'];
export const XR_QUALITY_KEY = 'bb_xr_quality';
export const XR_QUALITY_DEFAULT: XrQualityPreset = 'balanced';

const listeners = new Set<(preset: XrQualityPreset) => void>();

export function parseXrQualityPreset(raw: unknown): XrQualityPreset {
  return XR_QUALITY_PRESETS.includes(raw as XrQualityPreset)
    ? raw as XrQualityPreset
    : XR_QUALITY_DEFAULT;
}

/** Reads localStorage: call on session start / change, not per frame. */
export function readXrQualityPreset(): XrQualityPreset {
  try {
    return parseXrQualityPreset(localStorage.getItem(XR_QUALITY_KEY));
  } catch {
    return XR_QUALITY_DEFAULT;
  }
}

export function writeXrQualityPreset(preset: XrQualityPreset): void {
  const next = parseXrQualityPreset(preset);
  const changed = next !== readXrQualityPreset();
  try {
    localStorage.setItem(XR_QUALITY_KEY, next);
  } catch {
    /* private mode: the choice still applies to this session via listeners */
  }
  if (!changed) return;
  for (const cb of [...listeners]) cb(next);
}

/** Returns the unsubscribe function. */
export function onXrQualityPresetChange(cb: (preset: XrQualityPreset) => void): () => void {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}
