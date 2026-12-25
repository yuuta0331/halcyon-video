// The poster worker's IndexedDB cache: raw image bytes ('posters') and the RGBA
// pixels decoded from them ('pixels'), so later sessions skip the download and
// the decode.
//
// v3 fixes two things about v2, which is deleted on sight:
//  - v2 keyed entries by the full URL, credentials included. That wrote the
//    media-server token into every key, and orphaned the whole cache whenever
//    the token changed.
//  - v2 never deleted anything. A title costs ~640 KB decoded, so a few
//    thousand of them, plus every cover since replaced, stayed on a headset for
//    good.

export type PosterStore = 'posters' | 'pixels';

const DB_NAME = 'poster-cache-v3';
const OLD_DB_NAME = 'poster-cache-v2';

/** Entry ceilings: roughly 770 MB of pixels, and raw art at ~100 KB apiece. */
export const POSTER_CACHE_LIMITS: Record<PosterStore, number> = { posters: 6000, pixels: 1200 };
const PRUNE_EVERY_WRITES = 100;
const DAY_MS = 24 * 60 * 60 * 1000;

const SECRET_PARAMS = ['api_key', 'ApiKey', 'X-Plex-Token', 'auth'];

/**
 * Cache key for an art URL: the URL without its credentials. Handles the
 * relative `/dev-proxy?art=…&auth=…` markers too. Everything else stays in —
 * size, quality and the image tag all change which picture comes back.
 */
export function posterCacheKey(url: string): string {
  const q = url.indexOf('?');
  if (q < 0) return url;
  const kept = url.slice(q + 1).split('&').filter((pair) => {
    const name = pair.split('=', 1)[0];
    return !SECRET_PARAMS.some((s) => s.toLowerCase() === name.toLowerCase());
  });
  return kept.length ? `${url.slice(0, q)}?${kept.join('&')}` : url.slice(0, q);
}

const metaOf = (store: PosterStore) => `${store}-used`;

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  dbPromise ??= new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') return resolve(null);
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      for (const store of ['posters', 'pixels'] as const) {
        req.result.createObjectStore(store);
        // Last-used day per key, beside the data rather than in it: a hit then
        // updates a few bytes instead of rewriting a 640 KB record.
        req.result.createObjectStore(metaOf(store)).createIndex('used', 'used');
      }
      try { indexedDB.deleteDatabase(OLD_DB_NAME); } catch { /* it only costs disk */ }
    };
    req.onsuccess = () => {
      const db = req.result;
      // Let a newer build in another tab upgrade; this one carries on uncached.
      db.onversionchange = () => { db.close(); dbPromise = Promise.resolve(null); };
      resolve(db);
    };
    req.onerror = () => resolve(null);
    req.onblocked = () => resolve(null);
  });
  return dbPromise;
}

export async function posterCacheGet<T>(store: PosterStore, key: string): Promise<T | undefined> {
  const db = await openDb();
  if (!db) return undefined;
  try {
    const value = await new Promise<T | undefined>((resolve) => {
      const req = db.transaction(store, 'readonly').objectStore(store).get(key);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(undefined);
    });
    if (value !== undefined) touch(db, store, key);
    return value;
  } catch {
    return undefined; // the connection was closed under us
  }
}

/** Mark as used, at most once a day: a boot reads hundreds of entries. */
function touch(db: IDBDatabase, store: PosterStore, key: string): void {
  const tx = db.transaction(metaOf(store), 'readwrite');
  const meta = tx.objectStore(metaOf(store));
  const req = meta.get(key);
  req.onsuccess = () => {
    const now = Date.now();
    if (!req.result || now - req.result.used > DAY_MS) meta.put({ used: now }, key);
  };
}

const full: Record<PosterStore, boolean> = { posters: false, pixels: false };
const writes: Record<PosterStore, number> = { posters: 0, pixels: 0 };

/** Fire and forget; a failed write (quota, a closed tab) only costs a re-fetch. */
export async function posterCachePut(store: PosterStore, key: string, value: unknown): Promise<void> {
  // A library bigger than the cache walks the shelves in much the same order
  // every boot. Evicting as it goes would throw each entry out just before its
  // next use, so once everything stored is in current use, stop adding instead.
  const db = await openDb();
  if (!db) return;
  try {
    // The first write of a session checks too, so a cache that is already full
    // is noticed before anything is added to it.
    if (!full[store] && writes[store]++ % PRUNE_EVERY_WRITES === 0) await prune(db, store);
    const tx = db.transaction([store, metaOf(store)], 'readwrite');
    tx.onabort = () => { full[store] = true; }; // out of quota, most likely
    const write = () => {
      tx.objectStore(store).put(value, key);
      tx.objectStore(metaOf(store)).put({ used: Date.now() }, key);
    };
    if (!full[store]) return write();
    // Replacing is still fine: pixels left by an older decoder must not be kept
    // alive, and re-decoded every boot, by the reads that reject them.
    const existing = tx.objectStore(store).count(key);
    existing.onsuccess = () => { if (existing.result) write(); };
  } catch { /* closed under us */ }
}

/** Drop the longest-unused entries down to the limit, sparing the last day's. */
function prune(db: IDBDatabase, store: PosterStore): Promise<void> {
  return new Promise((resolve) => {
    const tx = db.transaction([store, metaOf(store)], 'readwrite');
    const meta = tx.objectStore(metaOf(store));
    let excess = 0;
    const count = meta.count();
    count.onsuccess = () => {
      excess = count.result - POSTER_CACHE_LIMITS[store];
      if (excess < 0) return;
      const cutoff = IDBKeyRange.upperBound(Date.now() - DAY_MS);
      const cursorReq = meta.index('used').openCursor(cutoff);
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result;
        // A little below the limit, so the next batch of writes has room.
        if (!cursor || excess < -PRUNE_EVERY_WRITES) {
          full[store] = excess >= 0;
          return;
        }
        tx.objectStore(store).delete(cursor.primaryKey);
        cursor.delete();
        excess--;
        cursor.continue();
      };
    };
    tx.oncomplete = () => resolve();
    tx.onabort = () => resolve();
  });
}
