// Rows of the in-headset settings panel. Every row takes effect as soon as it
// is changed; there is no Apply step.

import { t } from '../i18n/index.ts';
import { cycleValueIds } from '../settings-registry.ts';
import { xrComfort } from './comfort-settings.ts';
import { readXrQualityPreset, type XrQualityPreset } from './quality-setting.ts';
import type { XrSettingsDraft } from './settings-session.ts';

export type XrSettingsRowKind = 'cycle' | 'toggle';

export type XrSettingsRowId =
  | 'xr-quality'
  | 'xr-turn'
  | 'xr-speed'
  | 'bb_outside'
  | 'bb_locale'
  | 'bb_fps_meter';

export interface XrSettingsRow {
  id: XrSettingsRowId;
  kind: XrSettingsRowKind;
  label: string;
  value: string;
  /** One line under the title while the row is highlighted. */
  hint: string;
}

export function localeCycleValues(): readonly string[] {
  const ids = cycleValueIds('bb_locale');
  return ids.length ? ids : ['en', 'ja'];
}

export function outsideCycleValues(): readonly string[] {
  const ids = cycleValueIds('bb_outside');
  return ids.length ? ids : ['day', 'night', 'sunset'];
}

function outsideValueLabel(id: string): string {
  if (id === 'night') return t('setting.environment.night');
  if (id === 'sunset') return t('setting.environment.sunset');
  return t('setting.environment.day');
}

function qualityLabel(preset: XrQualityPreset): string {
  if (preset === 'performance') return t('xr.settings.quality.performance');
  if (preset === 'quality') return t('xr.settings.quality.quality');
  return t('xr.settings.quality.balanced');
}

export function xrSettingsRows(draft: XrSettingsDraft): XrSettingsRow[] {
  const comfort = xrComfort();
  return [
    {
      id: 'xr-quality',
      kind: 'cycle',
      label: t('xr.settings.quality'),
      value: qualityLabel(readXrQualityPreset()),
      hint: t('xr.settings.quality.hint'),
    },
    {
      id: 'xr-turn',
      kind: 'cycle',
      label: t('xr.settings.turn'),
      value: comfort.turn === 'off' ? t('value.off') : `${comfort.turn}°`,
      hint: t('xr.settings.turn.hint'),
    },
    {
      id: 'xr-speed',
      kind: 'cycle',
      label: t('xr.settings.speed'),
      value: comfort.speed === 'slow' ? t('xr.settings.speed.slow')
        : comfort.speed === 'fast' ? t('xr.settings.speed.fast')
          : t('xr.settings.speed.normal'),
      hint: t('xr.settings.speed.hint'),
    },
    {
      id: 'bb_outside',
      kind: 'cycle',
      label: t('setting.environment.label'),
      value: outsideValueLabel(String(draft.values.bb_outside ?? 'day')),
      hint: t('xr.settings.outside.hint'),
    },
    {
      id: 'bb_locale',
      kind: 'cycle',
      label: t('locale.label'),
      value: draft.values.bb_locale === 'ja' ? t('locale.ja') : t('locale.en'),
      hint: t('xr.settings.locale.hint'),
    },
    {
      id: 'bb_fps_meter',
      kind: 'toggle',
      label: t('setting.fpsMeter.label'),
      value: draft.values.bb_fps_meter ? t('value.on') : t('value.off'),
      hint: t('xr.settings.fps.hint'),
    },
  ];
}
