/**
 * The vault v2 first-mint confirmation (D34): which known nodes count, which
 * are asked, and which answers confirm.
 *
 * Every shortcut here can end in a second vault root published over a backup
 * another node still holds, so doubt always counts AGAINST a mint:
 *  - The known-node list may start with many nodes of the OTHER network (the
 *    app was moved from testnet to mainnet), and an older record does not say
 *    which network a node is on. Nodes are therefore refreshed batch by batch
 *    until enough of this network answered; one that was not looked at counts.
 *  - One node can be known under several URLs, the current node too. Its answer
 *    is one answer: a 404 under a second URL is no confirmation and does not
 *    count in `n`. It is still asked, because a node may claim any `node_id`:
 *    a lie must never hide a vault.
 *
 * Pure (storage and network passed in): node --test src/lib/kv2Survey.test.ts
 */
import { isKv2Node, isOtherNetworkNode, type Kv2Record, type VaultNetwork } from './vaultMarkers.ts';

/** Health reads at once, and in total per decision. */
export const SURVEY_BATCH = 8;
export const SURVEY_MAX = 32;

/**
 * What looking at a node gave: it answered (with its `node_id`), it is `dead`
 * (its last report stands), or `unknown` (nothing was learned, so it counts).
 */
export type Kv2Look = { id: string | null } | 'dead' | 'unknown';

/** A failed `/health` read: a node that is up but refused (3xx, 429, 5xx) is `unknown`, anything else `dead`. */
export function lookOfFailure(e: unknown): Kv2Look {
  return /API error \((3\d\d|429|5\d\d)\)/.test(String((e as { message?: unknown })?.message ?? e)) ? 'unknown' : 'dead';
}

export interface Kv2SurveyDeps<A extends { kind: string }> {
  network: VaultNetwork;
  /** The key a URL has in the record. */
  norm(url: string): string;
  /** The `kv2Nodes` record as it is stored now. */
  record(): Kv2Record | Promise<Kv2Record>;
  /** The current node's `node_id`; null or a throw = not learned, then no answer confirms. */
  homeId(): Promise<string | null>;
  /** Read the node's `/health` into the record. Must not throw. */
  look(url: string): Promise<Kv2Look>;
  /** Ask the node for our vault. Must not throw. */
  ask(url: string): Promise<A | { kind: 'deny' }>;
}

/**
 * `n` = nodes that count; `answers` = those of the nodes asked (at most `want`, plus `want` second URLs).
 * `others`: the known nodes without the current URL, deduplicated, NOT capped.
 */
export async function surveyKv2Nodes<A extends { kind: string }>(
  others: readonly string[], want: number, d: Kv2SurveyDeps<A>,
): Promise<{ n: number; answers: (A | { kind: 'deny' })[] }> {
  if (others.length === 0) return { n: 0, answers: [] };
  // Without it every other node might be the current one: they are still asked
  // for a vault, but none confirms.
  const home = await d.homeId().catch(() => null);
  const before = await d.record();
  const foreign = (u: string) => (isOtherNetworkNode(before, d.norm(u), d.network) ? 1 : 0);
  // Nodes last seen on the other network are looked at last (they may have moved).
  const order = [...others].sort((a, b) => foreign(a) - foreign(b));
  const looks = new Map<string, Kv2Look>();
  let rec = before;
  // The record is bounded, so what is written here may push out the report of a
  // node that didn't answer: that report still stands.
  const own = (u: string) => isKv2Node(rec, d.norm(u), d.network)
    || (typeof looks.get(u) !== 'object' && isKv2Node(before, d.norm(u), d.network));
  /** Independent nodes that answered; a second URL of one (or of the current node) is an alias. */
  let live: string[] = [];
  let aliases: string[] = [];
  for (let i = 0; i < order.length && i < SURVEY_MAX && live.length < want; i += SURVEY_BATCH) {
    const batch = order.slice(i, Math.min(i + SURVEY_BATCH, SURVEY_MAX));
    const got = await Promise.all(batch.map((u) => d.look(u)));
    batch.forEach((u, k) => looks.set(u, got[k]!));
    rec = await d.record();
    live = [];
    aliases = [];
    const ids = new Set<string>(home ? [home] : []);
    for (const u of order) {
      const l = looks.get(u);
      if (typeof l !== 'object' || !l.id || !own(u)) continue;
      (ids.has(l.id) ? aliases : live).push(u);
      ids.add(l.id);
    }
  }
  let n = order.filter((u) => own(u)
    || ((looks.get(u) ?? 'unknown') === 'unknown' && !isOtherNetworkNode(rec, d.norm(u), d.network))).length;
  // Aliases are asked on top: one that is not asked keeps counting.
  const rest = order.filter((u) => own(u) && !live.includes(u) && !aliases.includes(u));
  const ask = [...live.slice(0, want), ...aliases.slice(0, want), ...rest.slice(0, Math.max(0, want - live.length))];
  const got = await Promise.all(ask.map((u) => d.ask(u)));
  const answers: (A | { kind: 'deny' })[] = [];
  got.forEach((a, k) => {
    const u = ask[k]!;
    if (a.kind !== 'confirm' || (home && live.includes(u))) answers.push(a);
    else if (home && aliases.includes(u)) n--; // the same node again: neither counts nor confirms
    else answers.push({ kind: 'deny' }); // which node this is was never learned
  });
  return { n, answers };
}
