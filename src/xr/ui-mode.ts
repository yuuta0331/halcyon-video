/** INSPECT is the title panel; HELP is the controls card opened from the menu. */
export type XrUiMode = 'WORLD' | 'MENU' | 'SETTINGS' | 'INSPECT' | 'HELP';

export function initialXrUiMode(): XrUiMode {
  return 'WORLD';
}

export function uiOwnsInput(mode: XrUiMode): boolean {
  return mode !== 'WORLD';
}

export function locomotionAllowed(mode: XrUiMode): boolean {
  return mode === 'WORLD';
}

export function worldSelectAllowed(mode: XrUiMode): boolean {
  return mode === 'WORLD';
}

export function closeUiToWorld(_mode: XrUiMode): XrUiMode {
  return 'WORLD';
}

export function openMenuFromWorld(mode: XrUiMode): XrUiMode {
  return mode === 'WORLD' ? 'MENU' : mode;
}

export function openSettingsFromMenu(mode: XrUiMode): XrUiMode {
  return mode === 'MENU' ? 'SETTINGS' : mode;
}

export function backFromSettings(mode: XrUiMode): XrUiMode {
  return mode === 'SETTINGS' ? 'MENU' : mode;
}

export function openHelpFromMenu(mode: XrUiMode): XrUiMode {
  return mode === 'MENU' ? 'HELP' : mode;
}

/** Where Back leads from each panel. */
export function backFromPanel(mode: XrUiMode): XrUiMode {
  return mode === 'SETTINGS' || mode === 'HELP' ? 'MENU' : 'WORLD';
}
