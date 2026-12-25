// JP-4A Quest XR_SAFE readability floor. Framebuffer is chosen before setSession.
// Foveation is post-session, best-effort, and follows UI ownership.

import { readXrQualityPreset, type XrQualityPreset } from './quality-setting.ts';
import type { XrUiMode } from './ui-mode.ts';

export const XR_SAFE_FRAMEBUFFER_SCALE = 0.8;
export const XR_SAFE_FRAMEBUFFER_SCALE_FLOOR = 0.8;
export const XR_SAFE_WORLD_FOVEATION = 0.5;

/** 1.0 is the headset's recommended size. The scale is fixed per session. */
const PRESETS: Record<XrQualityPreset, { scale: number; foveation: number }> = {
  performance: { scale: XR_SAFE_FRAMEBUFFER_SCALE, foveation: 0.8 },
  balanced: { scale: 1, foveation: XR_SAFE_WORLD_FOVEATION },
  quality: { scale: 1.2, foveation: 0.25 },
};

export function xrPresetFramebufferScale(preset: XrQualityPreset = readXrQualityPreset()): number {
  return clampXrSafeFramebufferScale(PRESETS[preset].scale);
}

export function xrPresetWorldFoveation(preset: XrQualityPreset = readXrQualityPreset()): number {
  return PRESETS[preset].foveation;
}
export const XR_SAFE_UI_FOVEATION = 0;

export function clampXrSafeFramebufferScale(value: number): number {
  if (!Number.isFinite(value)) return XR_SAFE_FRAMEBUFFER_SCALE;
  return Math.max(XR_SAFE_FRAMEBUFFER_SCALE_FLOOR, value);
}

export function foveationForUiMode(mode: XrUiMode): number {
  if (mode === 'MENU' || mode === 'SETTINGS') return XR_SAFE_UI_FOVEATION;
  return xrPresetWorldFoveation();
}
