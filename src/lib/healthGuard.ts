/**
 * Brake against a runaway loop of `/health` requests to one node.
 *
 * Counted per URL, and a node is only ever answered for with its own recent
 * answer. Until 1.90.2 one counter covered all nodes and the brake answered with
 * the last body of ANY node, or with an invented one: the checks a start sends to
 * the current node used it up, every other node looked wrong, and the app stayed
 * on a slow node.
 *
 * Pure (clock passed in): node --test src/lib/healthGuard.test.ts
 */
export const MAX_PER_SEC = 25;
/** An answer older than this is not repeated. */
export const MAX_AGE_MS = 5000;

/** A longer body is not kept: real ones have a few hundred characters. */
const MAX_BODY = 64 * 1024;

interface Seen { times: number[]; body: string | null; at: number }

export function createHealthGuard(now: () => number) {
  const seen = new Map<string, Seen>();
  const entry = (url: string): Seen => {
    let e = seen.get(url);
    if (!e) seen.set(url, (e = { times: [], body: null, at: 0 }));
    return e;
  };
  return {
    /** Counts one request. 'send' it; or don't, and use `body` (null: fail the request). */
    check(url: string): 'send' | { body: string | null } {
      const e = entry(url);
      const t = now();
      while (e.times.length && t - e.times[0] > 1000) e.times.shift();
      if (e.times.length < MAX_PER_SEC) {
        e.times.push(t);
        return 'send';
      }
      return { body: e.body !== null && t - e.at <= MAX_AGE_MS ? e.body : null };
    },
    /** A good answer of `url`. */
    answered(url: string, body: string): void {
      if (body.length > MAX_BODY) return;
      const e = entry(url);
      e.body = body;
      e.at = now();
    },
  };
}
