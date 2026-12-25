/**
 * How the fastest node is measured, and when the app leaves the node it used last.
 *
 * Pure (ping passed in): node --test src/lib/nodeLatency.test.ts
 */
export interface MeasuredNode { url: string; ping: number }

/** The saved node is kept unless another one is faster by at least this. */
export const MIN_GAIN_MS = 50;
/** For the first ping: a dead node holds up the search no longer than this. */
export const FIRST_PING_TIMEOUT_MS = 3000;
/** For the second ping: a node that answers slower than this gains nothing from it. */
export const SECOND_PING_TIMEOUT_MS = 2000;

/** One list of candidates (registry, directory) may take this long; the nodes from
 *  the other sources still count when it does not come. */
export const SOURCE_LIMIT_MS = 10_000;
/** A whole search ends by then, whatever hangs. */
export const SEARCH_LIMIT_MS = 20_000;

/**
 * `work`, or `fallback` when it fails or takes longer than `ms`. The SDK's own time
 * limits end with the response headers, so a node that then stalls would hold up
 * its caller for good.
 */
export async function withLimit<T>(work: Promise<T>, ms: number, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<T>((resolve) => { timer = setTimeout(() => resolve(fallback), ms); });
  try {
    return await Promise.race([work.catch(() => fallback), limit]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Ping every node that answered once more and keep the better time. The first
 * time includes name lookup and connection setup, and a single lost packet adds
 * a second to it, which could make the fastest node look like the slowest.
 */
export async function pingAgain<N extends MeasuredNode>(
  nodes: readonly N[], ping: (url: string, timeoutMs: number) => Promise<number>,
): Promise<N[]> {
  return Promise.all(nodes.map(async (n) => {
    if (n.ping === Infinity) return n;
    const again = await ping(n.url, SECOND_PING_TIMEOUT_MS).catch(() => Infinity);
    return again < n.ping ? { ...n, ping: again } : n;
  }));
}

/**
 * The node to use: `saved` (the one used last) while no other one is clearly
 * faster, so near-equal nodes don't take turns at every start; else the fastest.
 * Null when none answered.
 */
export function chooseNode(nodes: readonly MeasuredNode[], saved: string): string | null {
  const up = nodes.filter((n) => n.ping !== Infinity).sort((a, b) => a.ping - b.ping);
  if (up.length === 0) return null;
  const last = up.find((n) => n.url === saved);
  return last && last.ping - up[0].ping < MIN_GAIN_MS ? last.url : up[0].url;
}
