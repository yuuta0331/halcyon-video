// Client-side limits on how hard the store leans on the servers behind it.
//
//   node --experimental-strip-types --test tests/server-load.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGate, backoffMs, mapWithConcurrency } from '../src/async-pool.ts';
import { ProgressThrottle } from '../src/progress-throttle.ts';
import { posterCacheKey } from '../src/poster-cache.ts';
import { CollectionIdCache } from '../src/seerr-collection-cache.ts';
import { buildItemImageUrl } from '../src/jellyfin.ts';
import { rewritePosterUrlForFocus } from '../src/poster-quality.ts';

const tick = () => new Promise((r) => setTimeout(r, 1));
const SEC = 10_000_000; // ticks

test('mapWithConcurrency keeps order and never exceeds its limit', async () => {
  let running = 0, peak = 0;
  const out = await mapWithConcurrency([...Array(25).keys()], 4, async (n) => {
    peak = Math.max(peak, ++running);
    await tick();
    running--;
    return n * 2;
  });
  assert.deepEqual(out, [...Array(25).keys()].map((n) => n * 2));
  assert.equal(peak, 4);
  assert.deepEqual(await mapWithConcurrency([], 4, async () => 1), []);
});

test('mapWithConcurrency rejects like Promise.all and stops starting work', async () => {
  let started = 0;
  await assert.rejects(mapWithConcurrency([...Array(50).keys()], 2, async (n) => {
    started++;
    await tick();
    if (n === 1) throw new Error('boom');
  }), /boom/);
  await tick(); await tick();
  assert.ok(started < 6, `started ${started}`);
});

test('backoff doubles, is capped, and jitters downwards only', () => {
  assert.equal(backoffMs(0, 1000, 20_000, () => 0), 1000);
  assert.equal(backoffMs(3, 1000, 20_000, () => 0), 8000);
  assert.equal(backoffMs(500, 1000, 20_000, () => 0), 20_000);
  assert.equal(backoffMs(0, 1000, 20_000, () => 1), 750);
});

test('steady playback on a 5s ticker reports every 10s', () => {
  const t = new ProgressThrottle();
  let sent = 0;
  for (let s = 0; s <= 60; s += 5) {
    // Timers land a little early or late; that must not slip a report.
    const now = s * 1000 + (s % 10 ? 20 : -20);
    if (t.shouldSend({ itemId: 'a', positionTicks: s * SEC, isPaused: false }, now)) sent++;
  }
  assert.equal(sent, 7);
});

test('pause, resume, seek, another title and a restart all go out at once', () => {
  const t = new ProgressThrottle();
  const send = (itemId: string, pos: number, isPaused: boolean, now: number) =>
    t.shouldSend({ itemId, positionTicks: pos * SEC, isPaused }, now);
  assert.equal(send('a', 100, false, 0), true);
  assert.equal(send('a', 102, false, 2000), false);
  assert.equal(send('a', 102, true, 2000), true, 'pause');
  assert.equal(send('a', 102, true, 7000), false, 'still paused');
  assert.equal(send('a', 102, false, 8000), true, 'resume');
  assert.equal(send('a', 900, false, 9000), true, 'seek forward');
  assert.equal(send('a', 10, false, 10_000), true, 'seek back');
  assert.equal(send('b', 11, false, 11_000), true, 'another title');
  assert.equal(send('b', 12, false, 12_000), false);
  t.reset();
  assert.equal(send('b', 12, false, 12_000), true, 'after stop/start');
});

test('poster cache keys never contain a credential', () => {
  const jf = buildItemImageUrl('http://nas:8096', 'SECRET', 'id1', 'poster', 800, { tag: 'T1', quality: 90 });
  assert.equal(posterCacheKey(jf), 'http://nas:8096/Items/id1/Images/Primary?maxWidth=800&quality=90&tag=T1');
  assert.equal(posterCacheKey(jf), posterCacheKey(jf.replace('SECRET', 'OTHER')), 'survives a new login');
  assert.notEqual(posterCacheKey(jf), posterCacheKey(jf.replace('T1', 'T2')), 'new art is a new entry');
  assert.equal(
    posterCacheKey('/dev-proxy?art=http%3A%2F%2Fr%2Fc.png&auth=Basic%20SECRET&alt=x'),
    '/dev-proxy?art=http%3A%2F%2Fr%2Fc.png&alt=x',
  );
  assert.equal(posterCacheKey('http://p/photo/:/transcode?width=400&X-Plex-Token=SECRET'), 'http://p/photo/:/transcode?width=400');
  assert.equal(posterCacheKey('http://x/a?api_key=SECRET'), 'http://x/a');
});

test('the focus tier still gets its full resolution from a sized URL', () => {
  const jf = buildItemImageUrl('http://nas:8096', 't', 'id1', 'poster', 800, { tag: 'T1', quality: 90 });
  const u = new URL(rewritePosterUrlForFocus(jf));
  assert.ok(Number(u.searchParams.get('maxWidth')) >= 640);
  assert.equal(u.searchParams.get('tag'), 'T1');
});

test('collection ids are remembered, negatives for less long', () => {
  const data = new Map<string, string>();
  const store = { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
  let now = 1_000_000_000_000;
  const day = 86_400_000;
  const a = new CollectionIdCache(store, () => now);
  assert.equal(a.get(1), undefined);
  a.set(1, 10); a.set(2, null); a.save();
  const b = new CollectionIdCache(store, () => now);
  assert.equal(b.get(1), 10);
  assert.equal(b.get(2), null);
  now += 8 * day;
  assert.equal(b.get(1), 10);
  assert.equal(b.get(2), undefined);
  now += 60 * day;
  assert.equal(b.get(1), undefined);
  assert.equal(new CollectionIdCache({ getItem: () => '{broken', setItem() {} }).get(1), undefined);
});

test('the download gate queues, keeps its limit and survives failures', async () => {
  const gate = createGate(2);
  let running = 0;
  let peak = 0;
  const job = (i: number) => gate(async () => {
    peak = Math.max(peak, ++running);
    await new Promise((r) => setTimeout(r, 1));
    running--;
    if (i === 1) throw new Error('x');
    return i;
  });
  const out = await Promise.allSettled([0, 1, 2, 3, 4].map(job));
  assert.equal(peak, 2);
  assert.deepEqual(out.map((r) => r.status), ['fulfilled', 'rejected', 'fulfilled', 'fulfilled', 'fulfilled']);
});
