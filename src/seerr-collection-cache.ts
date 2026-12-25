// Which TMDB collection a film belongs to, remembered across boots.
//
// resolveCollectionTmdbIds (jellyseerr.ts) asks one question per hand-made
// BoxSet, on every boot — 108 requests in the library that prompted it, each
// passed on to TMDB. The answer practically never changes, so it is kept. "In no
// collection" is kept too, but not for as long: a first sequel is what turns
// that answer into a different one.

// Deliberately outside the jellyseerr_ prefix, which Remote Play copies wholesale
// into the login it donates (remote-play.ts pushSeed).
const KEY = 'halcyon_seerr_collections';
const DAY = 24 * 60 * 60 * 1000;
const FOUND_TTL_MS = 60 * DAY;
const NONE_TTL_MS = 7 * DAY;
const MAX_ENTRIES = 2000;

/** tmdb movie id -> [collection id, 0 for none; when it was learned] */
type Entries = Record<string, [number, number]>;
export type KeyValueStore = Pick<Storage, 'getItem' | 'setItem'>;

function defaultStore(): KeyValueStore | null {
  return typeof localStorage === 'undefined' ? null : localStorage;
}

export class CollectionIdCache {
  private entries: Entries = {};
  private dirty = false;
  private readonly store: KeyValueStore | null;
  private readonly now: () => number;

  constructor(store: KeyValueStore | null = defaultStore(), now: () => number = Date.now) {
    this.store = store;
    this.now = now;
    try {
      const parsed = JSON.parse(this.store?.getItem(KEY) ?? '{}');
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        for (const [k, v] of Object.entries(parsed)) {
          if (Array.isArray(v) && Number.isInteger(v[0]) && v[0] >= 0 && Number.isFinite(v[1])) {
            this.entries[k] = [v[0], v[1]];
          }
        }
      }
    } catch { /* unreadable: start over */ }
  }

  /** The collection id, null for "in none", undefined for "ask the server". */
  get(movieTmdbId: number): number | null | undefined {
    const e = this.entries[movieTmdbId];
    if (!e) return undefined;
    const age = this.now() - e[1];
    if (age < 0 || age > (e[0] ? FOUND_TTL_MS : NONE_TTL_MS)) return undefined;
    return e[0] || null;
  }

  set(movieTmdbId: number, collectionId: number | null): void {
    this.entries[movieTmdbId] = [collectionId ?? 0, this.now()];
    this.dirty = true;
  }

  save(): void {
    if (!this.dirty || !this.store) return;
    const keep = Object.entries(this.entries).sort((a, b) => b[1][1] - a[1][1]).slice(0, MAX_ENTRIES);
    try {
      this.store.setItem(KEY, JSON.stringify(Object.fromEntries(keep)));
      this.dirty = false;
    } catch { /* quota: it only costs the requests again */ }
  }
}
