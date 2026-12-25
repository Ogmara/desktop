/**
 * Which nodes of the on-chain registry are tried.
 *
 * A registered node stays in the registry when it goes offline, so nodes that
 * anchored lately are tried first. The last anchor is only a hint, though: a node
 * whose wallet ran out of KLV stops anchoring but still works. So when no recent
 * node answers, the older ones are tried too; otherwise a new install could
 * reach no node of a network whose nodes all paused anchoring.
 *
 * Pure (ping passed in): node --test src/lib/registryNodes.test.ts
 */
export interface RegistryNode { endpoint: string | null; lastAnchorAt: number }
export interface PingedNode { url: string; ping: number }

const MAX_ANCHOR_AGE_SECS = 7 * 24 * 60 * 60;
/** Most older nodes tried at once: the registry can hold hundreds of dead ones. */
export const MAX_OLDER_NODES = 16;

/** Never anchored (0) counts as recent: the node may just be starting. */
const isRecent = (n: RegistryNode, nowSecs: number): boolean =>
  !n.lastAnchorAt || nowSecs - n.lastAnchorAt <= MAX_ANCHOR_AGE_SECS;

/** The endpoints to try first. */
export function recentEndpoints(registry: readonly RegistryNode[], nowSecs: number): string[] {
  return registry.flatMap((n) => (n.endpoint && isRecent(n, nowSecs) ? [n.endpoint] : []));
}

/**
 * The older nodes that answer, when no recent registry node of our network did;
 * else none. `pinged`: every node asked so far. Whether some node outside the
 * registry answered does not matter: it can belong to another network (the app's
 * network was changed). `onOurNetwork` guards against a registered host that
 * serves another network by now: it must not stop the search.
 */
export async function pingOlderNodes(
  registry: readonly RegistryNode[],
  pinged: readonly PingedNode[],
  ping: (url: string) => Promise<number>,
  onOurNetwork: (url: string) => Promise<boolean>,
  nowSecs: number,
): Promise<PingedNode[]> {
  const answered = new Set(pinged.filter((n) => n.ping !== Infinity).map((n) => n.url));
  const recent = recentEndpoints(registry, nowSecs).filter((u) => answered.has(u));
  // The first "yes" is enough, so a slow node does not hold up the others.
  const found = await Promise.any(recent.map(async (u) => {
    if (!(await onOurNetwork(u))) throw new Error('other network');
  })).then(() => true, () => false);
  if (found) return [];
  const asked = new Set(pinged.map((n) => n.url));
  const older = registry
    .filter((n) => n.endpoint && !isRecent(n, nowSecs) && !asked.has(n.endpoint))
    .sort((a, b) => b.lastAnchorAt - a.lastAnchorAt)
    .map((n) => n.endpoint as string);
  const urls = [...new Set(older)].slice(0, MAX_OLDER_NODES);
  const nodes = await Promise.all(urls.map(async (url) => ({ url, ping: await ping(url).catch(() => Infinity) })));
  return nodes.filter((n) => n.ping !== Infinity);
}
