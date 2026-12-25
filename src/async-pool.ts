/**
 * Promise.all with a ceiling on how much runs at once.
 *
 * Boot talks to media servers that are often a NAS or a Raspberry Pi, and
 * several syncs need one request per collection, platform or title. Firing them
 * all together does not make them finish sooner — the server queues them, every
 * one gets slower, and the tail trips its timeout. Results keep input order; the
 * first rejection rejects the whole call, as with Promise.all, and nothing new
 * is started after it.
 */
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  let failed = false;
  const worker = async (): Promise<void> => {
    while (!failed && next < items.length) {
      const i = next++;
      try {
        out[i] = await fn(items[i], i);
      } catch (err) {
        failed = true;
        throw err;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(Math.max(1, limit), items.length) }, worker));
  return out;
}

/**
 * Delay before retry number `attempt` (0-based): doubles up to `capMs`, with up
 * to 25% taken off at random so clients that lost the same server at the same
 * moment don't all come back in the same instant.
 */
export function backoffMs(attempt: number, baseMs: number, capMs: number, random = Math.random): number {
  const full = Math.min(capMs, baseMs * 2 ** Math.min(attempt, 30));
  return Math.round(full * (1 - random() * 0.25));
}

/** Runs at most `limit` jobs at a time, first come first served. */
export function createGate(limit: number): <T>(job: () => Promise<T>) => Promise<T> {
  let free = Math.max(1, limit);
  const waiting: Array<() => void> = [];
  return async (job) => {
    if (free > 0) free--;
    else await new Promise<void>((resolve) => { waiting.push(resolve); });
    try {
      return await job();
    } finally {
      const next = waiting.shift();
      if (next) next(); // hands its place over
      else free++;
    }
  };
}
