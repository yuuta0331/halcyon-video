// VR comfort settings: the single source of truth for turning and walking.
// Locomotion reads the cached snapshot every frame; localStorage is touched
// only on load and when the player changes a value.

import { XR_MOVE_SPEED } from './locomotion.ts';

export type XrTurnMode = 'off' | '30' | '45' | '60';
export type XrMoveSpeed = 'slow' | 'normal' | 'fast';

export const XR_TURN_MODES: readonly XrTurnMode[] = ['30', '45', '60', 'off'];
export const XR_MOVE_SPEEDS: readonly XrMoveSpeed[] = ['slow', 'normal', 'fast'];

export const XR_TURN_KEY = 'bb_xr_snap_turn';
export const XR_SPEED_KEY = 'bb_xr_move_speed';

/** Store units (feet) per second. */
const SPEED: Record<XrMoveSpeed, number> = {
  slow: 2.8,
  normal: XR_MOVE_SPEED,
  fast: 7,
};

export interface XrComfortSettings {
  readonly turn: XrTurnMode;
  readonly speed: XrMoveSpeed;
  /** 0 means the turn stick does nothing. */
  readonly snapRad: number;
  readonly unitsPerSecond: number;
}

function resolve(turn: XrTurnMode, speed: XrMoveSpeed): XrComfortSettings {
  return {
    turn,
    speed,
    snapRad: turn === 'off' ? 0 : (Number(turn) * Math.PI) / 180,
    unitsPerSecond: SPEED[speed],
  };
}

function readChoice<T extends string>(key: string, allowed: readonly T[], fallback: T): T {
  try {
    const raw = localStorage.getItem(key) as T | null;
    return raw !== null && allowed.includes(raw) ? raw : fallback;
  } catch {
    return fallback;
  }
}

function writeChoice(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* private mode: the choice lasts for this session */
  }
}

let current: XrComfortSettings | null = null;

/** Cached snapshot. Safe to call every frame. */
export function xrComfort(): XrComfortSettings {
  return current ?? reloadXrComfort();
}

export function reloadXrComfort(): XrComfortSettings {
  current = resolve(
    readChoice(XR_TURN_KEY, XR_TURN_MODES, '30'),
    readChoice(XR_SPEED_KEY, XR_MOVE_SPEEDS, 'normal'),
  );
  return current;
}

export function setXrTurnMode(turn: XrTurnMode): void {
  if (!XR_TURN_MODES.includes(turn)) return;
  current = resolve(turn, xrComfort().speed);
  writeChoice(XR_TURN_KEY, turn);
}

export function setXrMoveSpeed(speed: XrMoveSpeed): void {
  if (!XR_MOVE_SPEEDS.includes(speed)) return;
  current = resolve(xrComfort().turn, speed);
  writeChoice(XR_SPEED_KEY, speed);
}
