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
import { createPageNetwork, type Network, type NodeNetworkDecision } from './pageNetwork';
import { setSetting, getSetting } from './settings';

/** The network value saved by this or an earlier release, or null when none is stored. */
export function savedNetwork(): Network | null {
  try {
    if (localStorage.getItem('ogmara.kleverNetwork') === null) return null;
  } catch {
    return null;
  }
  return getSetting('kleverNetwork') === 'testnet' ? 'testnet' : 'mainnet';
}

const page = createPageNetwork({
  saved: savedNetwork,
  pinned: () => getSetting('kleverNetworkPinned') === true,
  store: (n) => {
    setSetting('kleverNetwork', n);
    setSetting('kleverNetworkPinned', true);
  },
});

/** This page's network (see pageNetwork.ts); the default (mainnet) before anything is known. */
export const clientNetwork = (): Network => page.network();

/**
 * Whether the network is pinned (web 0.88.0): from then on a node's
 * `/health` network is checked against it (`expectedNetwork`) instead of
 * replacing it. Before the first pin, `clientNetwork()` reads the default
 * (mainnet), which keeps the post-quantum gate ON — fail closed.
 */
export const networkPinned = (): boolean => page.pinned();

/** The value for `expectedNetwork` on clients and sockets: the pinned network, else none yet. */
export const expectedNetwork = (): Network | undefined => page.known() ?? undefined;

/**
 * The network this page is known to run on, or null before its pin. Unlike
 * {@link clientNetwork} it never answers with the default: key-vault markers
 * written under a guessed network would guard the wrong one.
 */
export const knownNetwork = (): Network | null => page.known();

/**
 * Pin a network that is already saved without waiting for a node (it would be
 * pinned as it is anyway). Returns whether the pin changed.
 */
export const pinSavedNetwork = (): boolean => page.pinSaved();

/** The network an earlier session ran on, or null. */
export const previousNetwork = (): Network | null => page.previous();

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

/**
 * Consume the adoption flag; true only when it was set for `nodeUrl`, the node
 * that ANSWERED. A flag set for another node stays: it belongs to the boot on
 * that node, and this one must not use up the user's choice (security audit).
 */
export function takeNetworkAdoption(nodeUrl: string): boolean {
  try {
    const v = sessionStorage.getItem(ADOPT_KEY);
    if (!v || v !== nodeUrl) return false;
    sessionStorage.removeItem(ADOPT_KEY);
    return true;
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
export const decideNodeNetwork = (reported: unknown, explicitChoice: boolean): NodeNetworkDecision =>
  page.decide(reported, explicitChoice);
