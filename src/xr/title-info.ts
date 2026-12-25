// What the in-headset title panel says about a case, and what it can offer.
// Pure: the scene decides nothing here and tests need no Three.js.

import { t, type MessageKey } from '../i18n/index.ts';
import type { Title } from '../providers/media-source-provider.ts';

/** Mirrors the confirm press on the flat screen (store-inspect selectAction). */
export type XrTitleAction = 'play' | 'episodes' | 'take' | 'order' | 'launch';

export interface XrTitleInfo {
  title: string;
  /** Year, runtime, rating… on one line. */
  meta: string;
  synopsis: string;
  /** Why there is no main action, or what the main action will do. */
  note: string;
  action: XrTitleAction | null;
}

export function xrTitleAction(
  movie: Title,
  ctx: { carryMode?: boolean; requested?: boolean; locked?: boolean } = {},
): XrTitleAction | null {
  if (ctx.locked || movie.comingSoon) return null;
  if (movie.discovery || movie.collectionGap) {
    return movie.discoveryRequested || ctx.requested ? null : 'order';
  }
  if (movie.game) return 'launch';
  if (movie.isSeries) return 'episodes';
  return ctx.carryMode ? 'take' : 'play';
}

export const XR_TITLE_ACTION_LABEL: Record<XrTitleAction, MessageKey> = {
  play: 'xr.title.play',
  episodes: 'xr.title.episodes',
  take: 'xr.title.take',
  order: 'xr.title.order',
  launch: 'xr.title.launch',
};

function known(text: string | undefined): string {
  const s = (text ?? '').trim();
  return /^(n\/?a|unknown|not rated)$/i.test(s) ? '' : s;
}

export function xrTitleMeta(movie: Title): string {
  const score = movie.communityRating;
  return [
    movie.year > 0 ? String(movie.year) : '',
    known(movie.duration),
    known(movie.rating),
    score && score > 0 ? `${score.toFixed(1)}/10` : '',
    movie.is4k ? '4K' : '',
    known(movie.platform),
    ...(movie.genres ?? []).slice(0, 2),
  ].filter(Boolean).join(' • ');
}

export function xrTitleInfo(movie: Title, action: XrTitleAction | null): XrTitleInfo {
  let note = '';
  if (!action) {
    note = movie.comingSoon || movie.discovery || movie.collectionGap
      ? t('xr.title.comingSoon')
      : t('xr.title.unavailable');
  }
  return {
    title: movie.title,
    meta: xrTitleMeta(movie),
    synopsis: known(movie.overview) || t('xr.title.noSynopsis'),
    note,
    action,
  };
}
