/**
 * Post-quantum wrap policy, pure rules (protocol §2.4, §8.1, §8.1.6;
 * post-quantum plan Phase 5, desktop 1.88.0). No app state here, so the rules run
 * under `node --test` (pqPolicy.test.ts); `pqNode.ts` binds them to the live
 * client.
 *
 * - **The gate never takes its network from a node.** `pqRequiredAt` is read
 *   for the CLIENT's configured network (`clientNetwork()`); a node's
 *   `/health` only says whether it can store hybrid wraps / vault v2, and a
 *   node whose `pq_kem_activation_ms` differs from this client's compiled-in
 *   value is refused for wrapping altogether (`activationMatches`).
 * - **Hybrid only to a verified KEM key.** A device's `kem_pub` is wrapped to
 *   only when `verifyEncKeyKem` returns `bound` for exactly that row's device
 *   and `enc_pub`; any other verdict reads as "no KEM key" (classic while the
 *   gate is off, "device needs update" once it is on).
 */
import {
  FEATURE_KEY_VAULT_V2,
  FEATURE_PQ_KEM_V1,
  nodeSupports,
  pqActivationMatches,
  type DeviceEncKeyRecord,
  type EncKeyKemVerdict,
  type Health,
} from '@ogmara/sdk';

/** What the connected node can do for post-quantum wrapping. */
export interface NodePqState {
  /** `/health` lists `pq_kem_v1`: hybrid wraps and v2 bindings are accepted. */
  pqKem: boolean;
  /** `/health` lists `key_vault_v2` (0x3A, `GET /key-vault-v2`). */
  vaultV2: boolean;
  /** The node's `pq_kem_activation_ms` equals this client's value for the configured network. */
  activationMatches: boolean;
  /**
   * `/health` answered (audit W2). A node that didn't is "unavailable", never
   * a "mismatch": nothing is wrapped on it either way.
   */
  reachable: boolean;
}

/** {@link NodePqState} of one `/health` answer, judged for the CONFIGURED `network`. */
export function nodePqStateOf(
  health: Pick<Health, 'features' | 'pq_kem_activation_ms'> | null | undefined,
  network: string,
): NodePqState {
  if (!health) return { pqKem: false, vaultV2: false, activationMatches: false, reachable: false };
  return {
    pqKem: nodeSupports(health, FEATURE_PQ_KEM_V1),
    vaultV2: nodeSupports(health, FEATURE_KEY_VAULT_V2),
    activationMatches: pqActivationMatches(health, network),
    reachable: true,
  };
}

/**
 * Thrown when the connected node's activation value differs from this
 * client's: no key is wrapped on it (show "node/client mismatch"), and the
 * node's value is never adopted.
 */
export class PqNodeMismatchError extends Error {
  constructor() {
    super('the node and this client disagree on the post-quantum activation time');
    this.name = 'PqNodeMismatchError';
  }
}

/**
 * The machine-readable code of a node refusal (`400 {"error": "<code>"}`,
 * surfaced by the SDK as `API error (400): {...}`), or null.
 */
export function nodeErrorCode(e: unknown): string | null {
  const msg = (e as Error)?.message;
  if (typeof msg !== 'string') return null;
  // The SDK cuts an error body at 200 characters, so the JSON may be
  // truncated: read the `"error"` member itself, which comes first.
  const m = /^API error \(400\): \{\s*"error"\s*:\s*"([a-z0-9_]{1,64})"/.exec(msg);
  return m ? m[1]! : null;
}

/**
 * The post-quantum gate is on but the node does not list `pq_kem_v1`: it can
 * store no hybrid wrap, so nothing is wrapped there ("node needs update",
 * clients §8.4 5b "Node gate"; spec audit S6).
 */
export class PqNodeNeedsUpdateError extends Error {
  constructor() {
    super('this node cannot store post-quantum key wraps (node needs update)');
    this.name = 'PqNodeNeedsUpdateError';
  }
}

/** The node's `/health` could not be read: nothing is wrapped now (retry later). */
export class PqNodeUnavailableError extends Error {
  constructor() {
    super('the node did not answer /health; not wrapping keys now');
    this.name = 'PqNodeUnavailableError';
  }
}

/** Node refusal: a classic wrap after activation (protocol §8.1.6). Surface it, never retry. */
export const KEY_WRAP_PQ_REQUIRED = 'key_wrap_pq_required';
/** Node refusal: our enc key was revoked; only a NEW device key can be bound. */
export const ENC_KEY_REVOKED = 'enc_key_revoked';
/** Node refusal: the wallet holds the maximum number of revoke records. */
export const ENC_KEY_REVOCATIONS_FULL = 'enc_key_revocations_full';

/**
 * The KEM key to wrap to for one directory row: the verified `kemPub` when
 * {@link EncKeyKemVerdict} is `bound` for exactly this row's device and
 * `enc_pub`, else `undefined` (no usable KEM key).
 */
export function kemPubFromVerdict(row: DeviceEncKeyRecord, v: EncKeyKemVerdict): Uint8Array | undefined {
  if (v.status !== 'bound') return undefined;
  if (v.deviceId !== (row.device_id ?? '').toLowerCase() || v.encPub !== (row.enc_pub ?? '').toLowerCase()) return undefined;
  return v.kemPub;
}

/**
 * A bounded memo of `verifyEncKeyKem` verdicts (one Klever-message signature
 * check per row otherwise, on every cover pass). The key covers every field
 * the verdict depends on, so a changed row is verified again; the oldest entry
 * is dropped past `max`.
 */
export function createKemVerdictCache(
  verify: (row: DeviceEncKeyRecord, wallet: string, network: string) => Promise<EncKeyKemVerdict>,
  max = 512,
): {
  get(row: DeviceEncKeyRecord, wallet: string, network: string): Promise<EncKeyKemVerdict>;
  clear(): void;
} {
  const memo = new Map<string, EncKeyKemVerdict>();
  return {
    async get(row, wallet, network) {
      if (row.kem_bound !== true || typeof row.kem_pub !== 'string') return verify(row, wallet, network);
      // Exact strings (no case folding: the signature is case-sensitive base64).
      const k = JSON.stringify([
        network, wallet, row.device_id, row.enc_pub, row.revoked === true,
        row.kem_alg, row.kem_ts, row.kem_wallet_signature, row.kem_pub,
      ]);
      const hit = memo.get(k);
      if (hit) return hit;
      const v = await verify(row, wallet, network);
      // `internal_error` may be transient: never memoize it.
      if (v.status === 'invalid' && v.reason === 'internal_error') return v;
      memo.set(k, v);
      if (memo.size > max) memo.delete(memo.keys().next().value as string);
      return v;
    },
    clear() {
      memo.clear();
    },
  };
}
