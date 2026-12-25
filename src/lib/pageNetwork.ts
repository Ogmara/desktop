/**
 * The configured network of ONE page (clientNetwork.ts wires it to storage).
 *
 * A network pinned before the page started is read once; after that only the
 * page's own pin changes it. Another tab may pin another network at any time,
 * while this page's client, socket, keys and vault state stay on the one it
 * started with: a live read would record this page's vault under the other
 * tab's network. Until its own pin a page counts as unpinned (its client was
 * built without `expectedNetwork`) but reads the stored value live, so it
 * never pins a default over what another tab found out meanwhile.
 *
 * Pure (storage passed in): node --test src/lib/pageNetwork.test.ts
 */
export type Network = 'mainnet' | 'testnet';

export interface NetworkStorage {
  /** The stored network, or null when none was ever saved. */
  saved(): Network | null;
  pinned(): boolean;
  /** Persist a pin; may throw (storage full). */
  store(network: Network): void;
}

export interface NodeNetworkDecision { network: Network; pinChanged: boolean; mismatch: boolean }

export function createPageNetwork(s: NetworkStorage) {
  /** This page's pin; undefined = storage not looked at yet, null = unpinned. */
  let pin: Network | null | undefined;
  const ownPin = (): Network | null => {
    if (pin === undefined) pin = s.pinned() ? (s.saved() ?? 'mainnet') : null;
    return pin;
  };
  const network = (): Network => ownPin() ?? s.saved() ?? 'mainnet';
  const pinned = (): boolean => ownPin() !== null;

  /** The page's own state first: it must hold even when it can't be stored. */
  function pinTo(n: Network): void {
    pin = n;
    try {
      s.store(n);
    } catch {
      /* storage full: pinned for this page, asked again on the next boot */
    }
  }

  /** Pin a network that is already saved without waiting for a node. Returns whether the pin changed. */
  function pinSaved(): boolean {
    const saved = s.saved();
    if (pinned() || saved === null) return false;
    pinTo(saved);
    return true;
  }

  function decide(reported: unknown, explicitChoice: boolean): NodeNetworkDecision {
    const n: Network | null = reported === 'testnet' || reported === 'mainnet' ? reported : null;
    // Upgrade from a release before the pin (spec audit S8), or another tab
    // was faster: a network that is already SAVED is pinned as it is, never
    // re-adopted from whichever node this boot happens to reach.
    if (!explicitChoice && pinSaved()) return { network: network(), pinChanged: true, mismatch: !!n && n !== network() };
    if (!n) return { network: network(), pinChanged: false, mismatch: false };
    if (!pinned() || explicitChoice) {
      const pinChanged = !pinned() || n !== network();
      pinTo(n);
      return { network: n, pinChanged, mismatch: false };
    }
    return { network: network(), pinChanged: false, mismatch: n !== network() };
  }

  return {
    network, pinned, pinTo, pinSaved, decide,
    /** The network this page is KNOWN to run on, null before its pin (never the default). */
    known: (): Network | null => ownPin(),
    /** The network an earlier session ran on, null when none is known. */
    previous: (): Network | null => ownPin() ?? s.saved(),
  };
}
