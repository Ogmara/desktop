/**
 * The post-quantum wrap policy bound to the live client (rules: pqPolicy.ts;
 * desktop 1.88.0, mirrors web 0.88.0 `pqNode.ts`).
 *
 * `/health` is read per node URL and kept for {@link STATE_TTL_MS}; a node
 * switch (new URL) reads it again. A failed read is not cached and counts as
 * "no PQ support, activation unknown" — every wrap on such a node is refused
 * until it answers (fail closed).
 */
import { pqRequiredAt, verifyEncKeyKem, type DeviceEncKeyRecord } from '@ogmara/sdk';
import { getClient, getCurrentNodeUrl } from './api';
import { clientNetwork } from './clientNetwork';
import { registerWalletSwitchReset } from './walletScope';
import { noteNodeVaultV2 } from './keyVaultV2Peers';
import {
  PqNodeMismatchError,
  PqNodeUnavailableError,
  PqNodeNeedsUpdateError,
  createKemVerdictCache,
  kemPubFromVerdict,
  nodePqStateOf,
  type NodePqState,
} from './pqPolicy';

const STATE_TTL_MS = 60_000;

let cached: { url: string; network: string; at: number; state: NodePqState } | null = null;

/**
 * The connected node's PQ capabilities, cached per (node URL, configured
 * network): a network pin landing after the first read re-judges the node
 * at once (audit W2). A failed read is never cached.
 */
export async function nodePqState(): Promise<NodePqState> {
  const url = getCurrentNodeUrl();
  const network = clientNetwork();
  const now = Date.now();
  if (cached && cached.url === url && cached.network === network && now - cached.at < STATE_TTL_MS) return cached.state;
  const health = await getClient().health().catch(() => null);
  const state = nodePqStateOf(health, network);
  if (health && getCurrentNodeUrl() === url && clientNetwork() === network) {
    cached = { url, network, at: now, state };
    // The vault v2 first-mint rule counts nodes that reported `key_vault_v2`.
    if (health.network === clientNetwork()) noteNodeVaultV2(url, health);
  }
  return state;
}

/** The gate for one wrap, decided NOW for the configured network. */
export interface WrapGate {
  /** No classic wrap may be built (activation reached on the configured network). */
  pqRequired: boolean;
  /** The node accepts hybrid wraps: wrap v2 to every device with a verified KEM key. */
  hybrid: boolean;
}

/**
 * The wrap gate on the connected node. Throws {@link PqNodeMismatchError}
 * when the node's activation value differs from this client's: nothing is
 * wrapped there.
 */
export async function wrapGate(): Promise<WrapGate> {
  const state = await nodePqState();
  if (!state.reachable) throw new PqNodeUnavailableError();
  const pqRequired = pqRequiredAt(clientNetwork(), Date.now());
  // An old node (no `pq_kem_v1`) after activation: "node needs update", not a
  // mismatch (it also omits `pq_kem_activation_ms`).
  if (pqRequired && !state.pqKem) throw new PqNodeNeedsUpdateError();
  if (!state.activationMatches) throw new PqNodeMismatchError();
  return { pqRequired, hybrid: state.pqKem };
}

const kemVerdicts = createKemVerdictCache(verifyEncKeyKem);

/**
 * The verified X-Wing key of one directory row of `wallet`, or `undefined`
 * (no usable KEM key: classic while the gate is off, "needs update" after).
 */
export async function rowKemPub(row: DeviceEncKeyRecord, wallet: string, network: string): Promise<Uint8Array | undefined> {
  return kemPubFromVerdict(row, await kemVerdicts.get(row, wallet, network));
}

registerWalletSwitchReset(() => {
  cached = null;
  kemVerdicts.clear();
});
