/**
 * Runs key-vault requests on the KNOWN network only (clients §8.5 "Markers
 * are per network").
 *
 * Before the network is pinned a request is refused (transient: retried), and
 * an answer that arrives after it changed is dropped: a vault seen on one
 * network must never be recorded, or reported missing, on the other. A
 * restore that failed that way is started again once the network is pinned.
 *
 * Pure (deps passed in): node --test src/lib/vaultNetworkGate.test.ts
 */
export interface VaultNetworkGate<N extends string> {
  /** `accepted`: the request SUCCEEDED on `network`, but the page moved on: a publish then still leaves its marker there. */
  run<T>(request: () => Promise<T>, accepted?: (network: N) => void): Promise<T>;
  /** A request failed in a way its result does not show (an unreachable `/health` reads as a value). */
  noteFailure(): void;
  /** The network was just pinned: retry what failed or waited before. Never starts a restore nobody asked for. */
  onPinned(): void;
  /** Another account: what the previous one waited for is not its business. */
  clear(): void;
}

export function createVaultNetworkGate<N extends string>(deps: {
  network(): N | null;
  retry(): void;
  defer(fn: () => void): void;
}): VaultNetworkGate<N> {
  let waiting = false;
  let session = 0;
  return {
    async run(request, accepted) {
      const net = deps.network();
      const mine = session;
      try {
        if (!net) throw new Error('network not known yet');
        const r = await request();
        if (deps.network() !== net) {
          accepted?.(net);
          throw new Error('network changed');
        }
        return r;
      } catch (e) {
        if (mine === session) {
          // Already pinned while this was in flight: onPinned() has run and
          // will not come again. Deferred, so the caller settles first.
          if (deps.network() !== net) deps.defer(() => { if (mine === session) deps.retry(); });
          else waiting = true;
        }
        throw e;
      }
    },
    noteFailure() { waiting = true; },
    onPinned() {
      if (!waiting) return;
      waiting = false;
      deps.retry();
    },
    clear() { waiting = false; session++; },
  };
}
