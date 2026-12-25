import { t, type MessageKey } from '../i18n/index.ts';

export type XrMenuAction = 'open-settings' | 'open-help' | 'exit-vr' | 'close';

export interface XrMenuRow {
  id: XrMenuAction;
  labelKey: MessageKey;
}

const ROWS: readonly XrMenuRow[] = [
  { id: 'open-settings', labelKey: 'xr.menu.settings' },
  { id: 'open-help', labelKey: 'xr.menu.controls' },
  { id: 'close', labelKey: 'xr.menu.close' },
  { id: 'exit-vr', labelKey: 'xr.menu.exitVr' },
];

export function xrMenuRows(): readonly XrMenuRow[] {
  return ROWS;
}

export function xrMenuRowLabel(row: XrMenuRow): string {
  return t(row.labelKey);
}

export function moveMenuIndex(index: number, dir: -1 | 1, length: number): number {
  if (length <= 0) return 0;
  return (index + dir + length) % length;
}

export function menuActionAt(index: number): XrMenuAction {
  return ROWS[Math.max(0, Math.min(index, ROWS.length - 1))]!.id;
}
