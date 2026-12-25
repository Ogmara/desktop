/**
 * The network label of each entry in the node list.
 *
 * Picking a node may change the network the app runs on, and on mainnet a
 * transaction costs real KLV, so the list says where each node is. A node that
 * can't be reached now is labelled by its last report; one that never named a
 * network gets no label, never a guess.
 *
 * Pure (network passed in): node --test src/lib/nodeNetworks.test.ts
 */
import { isKv2Node, isOtherNetworkNode, type Kv2Record, type VaultNetwork } from './vaultMarkers.ts';

const asNetwork = (n: unknown): VaultNetwork | null => (n === 'mainnet' || n === 'testnet' ? n : null);

/** What the recorded reports (`kv2Nodes`, normalised URL) say about a node; null = nothing certain. */
export function lastNetwork(rec: Kv2Record, url: string): VaultNetwork | null {
  if (isOtherNetworkNode(rec, url, 'mainnet')) return 'testnet';
  // A bare URL is an older report that names no network.
  return isKv2Node(rec, url, 'mainnet') && !(url in rec) ? 'mainnet' : null;
}

/** The network of each URL that has a certain one. `health` may throw. */
export async function readNodeNetworks(
  urls: readonly string[], health: (url: string) => Promise<{ network?: unknown }>, last: (url: string) => VaultNetwork | null,
): Promise<Record<string, VaultNetwork>> {
  const found = await Promise.all(urls.map(async (url) => {
    try {
      return [url, asNetwork((await health(url)).network)] as const;
    } catch {
      return [url, last(url)] as const;
    }
  }));
  return Object.fromEntries(found.filter((f): f is readonly [string, VaultNetwork] => f[1] !== null));
}
