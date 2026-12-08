/**
 * The Klever network THIS CLIENT is configured for ("mainnet" | "testnet")
 * (desktop 1.88.0, mirrors web 0.88.0 `clientNetwork.ts`).
 *
 * Persisted in the install-scoped `kleverNetwork` setting and PINNED (user
 * decision 2026-12-08): adopted from a node only on the first boot or right
 * after an explicit node choice, never because a node claims another network.
 * The post-quantum gate and `expectedNetwork` read it. Only two values exist,
 * so a node cannot invent a fresh, pin-less namespace.
 */
import { getSetting, setSetting } from './settings';

export function clientNetwork(): 'mainnet' | 'testnet' {
  return getSetting('kleverNetwork') === 'testnet' ? 'testnet' : 'mainnet';
}

/**
 * Whether the network is pinned (web 0.88.0): from then on a node's
 * `/health` network is checked against it (`expectedNetwork`) instead of
 * replacing it. Before the first pin, `clientNetwork()` reads the default
 * (mainnet), which keeps the post-quantum gate ON — fail closed.
 */
export function networkPinned(): boolean {
  return getSetting('kleverNetworkPinned') === true;
}

/** The value for `expectedNetwork` on clients and sockets: the pinned network, else none yet. */
export function expectedNetwork(): 'mainnet' | 'testnet' | undefined {
  return networkPinned() ? clientNetwork() : undefined;
}

/** Pin `network` as the configured one (first boot, or an explicit node choice). */
export function pinClientNetwork(network: 'mainnet' | 'testnet'): void {
  setSetting('kleverNetwork', network);
  setSetting('kleverNetworkPinned', true);
}

/** The network value saved by an earlier release, or null when none is stored. */
function savedNetwork(): string | null {
  try {
    return localStorage.getItem('ogmara.kleverNetwork');
  } catch {
    return null;
  }
}

/** sessionStorage flag: the node the user just picked may move the pinned network. */
const ADOPT_KEY = 'ogmara:adoptNetwork';

/** Mark `nodeUrl` (an explicit picker choice) as allowed to set the network on its next boot. */
export function allowNetworkAdoption(nodeUrl: string): void {
  try {
    sessionStorage.setItem(ADOPT_KEY, nodeUrl);
  } catch {
    /* sessionStorage unavailable — the pin then stays where it is */
  }
}

/** Consume the adoption flag; true only when it was set for `nodeUrl`. */
export function takeNetworkAdoption(nodeUrl: string): boolean {
  try {
    const v = sessionStorage.getItem(ADOPT_KEY);
    if (v !== null) sessionStorage.removeItem(ADOPT_KEY);
    return !!v && v === nodeUrl;
  } catch {
    return false;
  }
}

/**
 * The single place a node's reported network is looked at for the CONFIGURED
 * network (index.tsx, from the boot `networkStats`). Adopts it only when
 * nothing is pinned yet or the user just picked this node; otherwise a
 * different value is ignored (the node is then refused by `expectedNetwork`).
 * Returns the network to use for the Klever provider URLs, and whether the
 * pin changed (the caller re-creates the API client so it carries the pin).
 */
export function decideNodeNetwork(
  reported: unknown,
  explicitChoice: boolean,
): { network: 'mainnet' | 'testnet'; pinChanged: boolean; mismatch: boolean } {
  const n = reported === 'testnet' ? 'testnet' : reported === 'mainnet' ? 'mainnet' : null;
  // Upgrade from a release before the pin (spec audit S8): a network that is
  // already SAVED is pinned as it is — never re-adopted from whichever node
  // this first boot happens to reach.
  if (!networkPinned() && !explicitChoice && savedNetwork() !== null) {
    pinClientNetwork(clientNetwork());
    return { network: clientNetwork(), pinChanged: true, mismatch: !!n && n !== clientNetwork() };
  }
  if (!n) return { network: clientNetwork(), pinChanged: false, mismatch: false };
  if (!networkPinned() || explicitChoice) {
    const pinChanged = !networkPinned() || n !== clientNetwork();
    pinClientNetwork(n);
    return { network: n, pinChanged, mismatch: false };
  }
  return { network: clientNetwork(), pinChanged: false, mismatch: n !== clientNetwork() };
}
