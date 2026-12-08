/**
 * Device encryption keys (E2E P0, protocol §2.4).
 *
 * Each install holds an X25519 *encryption* keypair. The wallet authorizes the
 * binding (desktop signs with the embedded vault key), and the binding lets other
 * users wrap message keys to this device. Desktop has no separate device *signing*
 * key (it signs with the wallet directly), so we mint a stable random `device_id`
 * as the device's public identifier.
 *
 * NOTE (P1 prerequisite): the enc private key is stored raw in the secure store
 * (0600). It is not yet used to decrypt anything (message encryption lands in P1).
 * Before P1 ships, encrypt it at rest under the app-lock key like the wallet key,
 * and fold it into the wallet-encrypted key vault (P3, protocol §2.5).
 */
import {
  generateDeviceEncKeypair,
  encPublicKeyHex,
  buildDeviceEncBinding,
  verifyEncKeyBinding,
  verifyEncKeyKem,
  buildDeviceEncRevoke,
  kemPublicKeyHex,
  xwingRandomSeed,
  type WalletSignFn,
} from '@ogmara/sdk';
import { getItemAsync, setItemAsync, deleteItemAsync } from './secureStore';
import { getSetting, setSetting } from './settings';
import { SS, MAX_RETIRED_SLOTS, isValidAddress } from './vaultAccounts';
import { vaultActiveAddress, vaultGetAddress } from './vault';
import { signMessageAs } from './klever';
import { getClient, getCurrentNodeUrl, getKnownNodes } from './api';
import { OgmaraClient } from '@ogmara/sdk';
import { clientNetwork } from './clientNetwork';
import { markNoRedirect, selectPeerCandidates } from './epochPeers';
import { e2elog, withRetry, isRateLimit } from './e2eDebug';
import { currentSwitchGeneration, registerWalletSwitchReset, scopedGetFor, scopedSetFor, scopedRemoveFor } from './walletScope';
import { nodePqState } from './pqNode';
import { ENC_KEY_REVOCATIONS_FULL, ENC_KEY_REVOKED, nodeErrorCode } from './pqPolicy';
import {
  nodeKeepsBindings, rebindAllowed, noteRebindAttempt, clearRebindBackoff, revocableEncRows,
} from './epochKeys';
import type { WalletStore } from './privateCover';

/** Per-wallet storage for the re-bind backoff, always addressed by the CAPTURED wallet. */
const walletStore: WalletStore = { get: scopedGetFor, set: scopedSetFor, remove: scopedRemoveFor };

const ENC_PRIV_KEY = 'ogmara.vault.enc_private_key';

const bytesToHex = (b: Uint8Array): string =>
  Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');

function hexToBytes(h: string): Uint8Array {
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/**
 * Stable device identifier (32-byte hex), random rather than key-derived. Public.
 *
 * PER ACCOUNT, not per install — `deviceId` is a `PER_ACCOUNT` key in
 * `settings.ts` (§5.5.1a: sharing a `device_id` across accounts would
 * publicly link them), so `getSetting`/`setSetting` below transparently
 * resolve it to `ogmara.deviceId::<address>` via `walletScope.ts`'s
 * `scopedKey()`. This function itself has no scoping logic — it relies
 * entirely on `settings.ts` already treating this key as account-scoped.
 * Do not "simplify" by switching to a raw `localStorage` key: that would
 * silently make it per-install again.
 *
 * ACCEPTED SPEC DEVIATION (protocol §2.4) — about DERIVATION, not scope:
 * §2.4 defines `device_id` as the device's Ed25519 *signing* key. The
 * desktop built-in-wallet model has no separate device signing key (it
 * signs with the embedded wallet key directly), so we mint a random stable
 * `device_id` instead. The node accepts this (router validation only checks
 * the value is 32-byte hex), and §2.4/§5.3 should acknowledge that
 * built-in-wallet clients use a random device_id. Behavior is intentional —
 * do not "fix" by deriving from a key.
 */
export function getOrCreateDeviceId(): string {
  let id = getSetting('deviceId');
  if (!id) {
    id = bytesToHex(crypto.getRandomValues(new Uint8Array(32)));
    setSetting('deviceId', id);
  }
  return id;
}

/**
 * This account's X25519 encryption secret slot.
 *
 * PER ACCOUNT, not per install. `enc_pub` is published to the node's directory
 * in the clear, so one secret shared across accounts publishes the SAME
 * `enc_pub` for all of them — proving to the node, and to anyone who reads the
 * directory, that they are the same person. It also means a ciphertext wrapped
 * to account A is decryptable by account B on this device, so "one account
 * cannot read another's keys" holds by construction rather than by argument.
 * See protocol spec §2.4.
 *
 * Falls back to the legacy device-global slot only when no account is active.
 */
function encPrivKeyFor(): string {
  const addr = vaultActiveAddress();
  return addr && isValidAddress(addr) ? SS.encPrivFor(addr) : ENC_PRIV_KEY;
}

/**
 * Load or create THIS ACCOUNT's X25519 encryption keypair.
 *
 * Reading the legacy device-global slot is fine — it is the pre-v2 key, and
 * `claimDeviceIdentityOnce` copies it to the first account that needs it.
 * CREATING into it is not: with no account scoped there is no account to own
 * the key, and minting one there would hand a shared identity to whichever
 * account is activated next. Refuse instead; the caller retries once an
 * account is active.
 */
/** One enc-key load/creation in flight per slot (desktop audit C2). */
const encCreating = new Map<string, Promise<{ privateKey: Uint8Array; publicKeyHex: string }>>();

/**
 * Load or create THIS ACCOUNT's X25519 encryption keypair — single-flight per
 * slot (desktop audit C2): a rotation can empty the slot mid-session, and the
 * many concurrent `deviceCtx()` callers (one per decrypt) must never mint
 * different keys over each other. Each caller gets its own copy.
 */
export async function getOrCreateEncKeypair(): Promise<{ privateKey: Uint8Array; publicKeyHex: string }> {
  const slot = encPrivKeyFor();
  // Never load / mint while a rotation of this account is moving the slots.
  const addr = vaultActiveAddress();
  const rot = addr ? rotating.get(addr) : undefined;
  if (rot) await rot.catch(() => undefined);
  let p = encCreating.get(slot);
  if (!p) {
    p = loadOrCreateEncKeypair(slot).finally(() => {
      if (encCreating.get(slot) === p) encCreating.delete(slot);
    });
    encCreating.set(slot, p);
  }
  const kp = await p;
  return { privateKey: kp.privateKey.slice(), publicKeyHex: kp.publicKeyHex };
}

async function loadOrCreateEncKeypair(slot: string): Promise<{ privateKey: Uint8Array; publicKeyHex: string }> {
  const stored = await getItemAsync(slot);
  if (stored) {
    const privateKey = hexToBytes(stored);
    return { privateKey, publicKeyHex: encPublicKeyHex(privateKey) };
  }
  if (slot === ENC_PRIV_KEY) {
    throw new Error('No account is active — refusing to create a device encryption key');
  }
  // The slot was captured for an account that may no longer be active (e.g.
  // removed meanwhile): never recreate it then.
  if (encPrivKeyFor() !== slot) throw new Error('The active account changed — refusing to create a device encryption key');
  const kp = generateDeviceEncKeypair();
  // Re-read before writing. Two concurrent callers can both see an empty slot
  // and both mint; the loser's write would overwrite the winner's live secret,
  // orphaning every envelope wrapped to its `enc_pub`. Whoever lost adopts the
  // stored key instead. (Web closed the same race in 0.75.2.)
  const raced = await getItemAsync(slot);
  if (raced) {
    const privateKey = hexToBytes(raced);
    return { privateKey, publicKeyHex: encPublicKeyHex(privateKey) };
  }
  await setItemAsync(slot, bytesToHex(kp.privateKey));
  // Read back and adopt what is stored (verify-then-commit).
  const back = await getItemAsync(slot);
  if (!back) throw new Error('device encryption key did not persist');
  if (back !== bytesToHex(kp.privateKey)) {
    kp.privateKey.fill(0);
    const privateKey = hexToBytes(back);
    return { privateKey, publicKeyHex: encPublicKeyHex(privateKey) };
  }
  return kp;
}

/** This account's device KEM key (X-Wing seed + its public key). */
export interface DeviceKem {
  seed: Uint8Array;
  kemPubHex: string;
}

/** `kem_pub` of the seed held per slot (the keygen is not free; a switch clears it). */
const kemMemo = new Map<string, DeviceKem>();
/** One creation in flight per slot, so concurrent callers never race each other's write. */
const kemCreating = new Map<string, Promise<DeviceKem>>();
registerWalletSwitchReset(() => {
  for (const k of kemMemo.values()) k.seed.fill(0);
  kemMemo.clear();
  kemCreating.clear();
});

/**
 * Load or create THIS ACCOUNT's device KEM key (desktop 1.88.0, clients §8.2
 * "Device KEM key lifecycle"): a random X-Wing seed in its own per-account
 * secure-store slot (`SS.kemSeedFor`), next to the X25519 secret. Never
 * device-global (no account active → refused), never derived from the wallet
 * key, never put in the key vault, deleted only with the account
 * (`keyArtefactsFor`). Verify-then-commit: the seed is read back before it is
 * ever used. The returned `seed` is a copy: the caller may wipe it.
 */
export async function getOrCreateKemSeed(): Promise<DeviceKem> {
  const addr = vaultActiveAddress();
  if (!addr || !isValidAddress(addr)) throw new Error('No account is active — refusing to create a device KEM key');
  const slot = SS.kemSeedFor(addr);
  const copy = (k: DeviceKem): DeviceKem => ({ seed: k.seed.slice(), kemPubHex: k.kemPubHex });
  const memo = kemMemo.get(slot);
  if (memo) return copy(memo);
  let p = kemCreating.get(slot);
  if (!p) {
    p = (async (): Promise<DeviceKem> => {
      const read = async () => {
        const v = await getItemAsync(slot);
        return v && /^[0-9a-f]{64}$/.test(v) ? hexToBytes(v) : null;
      };
      let seed = await read();
      if (!seed) {
        if (vaultActiveAddress() !== addr) throw new Error('The active account changed — refusing to create a device KEM key');
        const fresh = xwingRandomSeed();
        // Re-read right before writing (another window / caller may have won);
        // the store refuses to overwrite key material with junk, never with a key.
        seed = await read();
        if (!seed) {
          await setItemAsync(slot, bytesToHex(fresh));
          seed = await read();
          if (!seed || bytesToHex(seed) !== bytesToHex(fresh)) throw new Error('device KEM key did not persist');
        }
        fresh.fill(0);
      }
      return { seed, kemPubHex: kemPublicKeyHex(seed) };
    })().finally(() => {
      // Only our own entry (a rotation may have replaced it).
      if (kemCreating.get(slot) === p) kemCreating.delete(slot);
    });
    kemCreating.set(slot, p);
  }
  const k = await p;
  if (vaultActiveAddress() === addr) kemMemo.set(slot, k);
  return copy(k);
}

/** The persisted "device keys rotated" time, per account. */
const ROTATED_BASE = 'ogmara.encKeyRotatedAt';
/** At most one automatic device-key rotation per account per day. */
const ROTATE_MIN_GAP_MS = 24 * 3_600_000;
/** At most this many other nodes are asked to confirm a revoke. */
const MAX_CONFIRM_PEERS = 3;
const CONFIRM_TIMEOUT_MS = 8_000;

/**
 * Does ANOTHER node also refuse `envelope` (our binding) as revoked? A single
 * node's `enc_key_revoked` is never enough to rotate (web audit C1): the answer
 * is node-controlled, and acting on it makes wraps to our current keys useless
 * and publishes a permanent revoke. Peers: the user's known nodes (never the
 * current one; redirects off via `markNoRedirect`), configured network only.
 * A peer that ACCEPTS the binding, or can't be asked, is no confirmation.
 */
async function revokeConfirmedByPeer(wallet: string, envelope: Uint8Array, stale: () => boolean): Promise<boolean> {
  const peers = selectPeerCandidates({ known: getKnownNodes(), registry: [], home: getCurrentNodeUrl() })
    .filter((u) => markNoRedirect(u))
    .slice(0, MAX_CONFIRM_PEERS);
  for (const u of peers) {
    if (stale()) return false;
    try {
      const client = new OgmaraClient({ nodeUrl: u, timeout: CONFIRM_TIMEOUT_MS, expectedNetwork: clientNetwork() });
      // A v2 binding goes only to a node on our network that lists `pq_kem_v1`
      // (protocol §2.4) — it is a real publish, not a probe.
      const h = await client.health();
      if (h.network !== clientNetwork() || !(Array.isArray(h.features) && h.features.includes('pq_kem_v1'))) continue;
      if (stale()) return false;
      await client.publishEncKeyEnvelope(wallet, envelope);
      return false; // the peer took our binding: not revoked there
    } catch (e) {
      if (nodeErrorCode(e) === ENC_KEY_REVOKED) return true;
    }
  }
  return false;
}

/**
 * Mint a NEW enc key and KEM seed for this account: after a revoke confirmed
 * by a second node, or when our own row carries ANOTHER wallet-signed KEM key
 * for our enc_pub (a lost seed — a KEM key is only ever replaced by a full
 * device-key rotation, clients §8.2). All or nothing: BOTH live secrets are
 * archived (`SS.encPrivRetiredFor` / `SS.kemSeedRetiredFor`, read back) before
 * EITHER live slot is removed; a failed unwrap still tries the archived ones
 * (`unwrapForThisDevice`). At most once per account per day; the latch is set
 * only after the retire succeeded.
 */
/** One rotation per account at a time (desktop has one webview: a promise lock is atomic here). */
const rotating = new Map<string, Promise<'rotated' | 'changed' | 'skipped'>>();

async function rotateDeviceKeys(
  wallet: string, stale: () => boolean, why: string, judgedEnc: Uint8Array,
): Promise<'rotated' | 'changed' | 'skipped'> {
  const prev = rotating.get(wallet);
  if (prev) {
    // Another connect path is rotating right now: wait, then bind what is on disk.
    await prev.catch(() => undefined);
    return 'changed';
  }
  const p = rotateLocked(wallet, stale, why, bytesToHex(judgedEnc)).finally(() => rotating.delete(wallet));
  rotating.set(wallet, p);
  return p;
}

async function rotateLocked(
  wallet: string, stale: () => boolean, why: string, judgedEncHex: string,
): Promise<'rotated' | 'changed' | 'skipped'> {
  if (stale() || vaultActiveAddress() !== wallet || !isValidAddress(wallet)) return 'skipped';
  const last = Number(scopedGetFor(wallet, ROTATED_BASE) ?? 0);
  const now = Date.now();
  if (Number.isFinite(last) && last > 0 && now - last < ROTATE_MIN_GAP_MS) {
    e2elog('binding: device-key rotation already ran recently (skipped)', { why });
    return 'skipped';
  }
  // Compare: the live key must still be the one judged revoked / conflicting
  // (web audit C-R3-1) — never archive-and-delete a key minted meanwhile.
  if ((await getItemAsync(SS.encPrivFor(wallet))) !== judgedEncHex) {
    e2elog('binding: device keys were already rotated elsewhere', { why });
    return 'changed';
  }
  // Append-only archive (desktop audit C1): the first free numbered slot for
  // BOTH kinds, written once and read back — an older retired key is never
  // overwritten. With every slot used, no further automatic rotation runs.
  let n = -1;
  for (let i = 0; i < MAX_RETIRED_SLOTS; i++) {
    if (!(await getItemAsync(SS.encPrivRetiredFor(wallet, i))) && !(await getItemAsync(SS.kemSeedRetiredFor(wallet, i)))) {
      n = i;
      break;
    }
  }
  if (n < 0) {
    e2elog('binding: retired-key archive full — not rotating automatically', { why });
    return 'skipped';
  }
  const pairs: Array<{ live: string; v: string }> = [];
  for (const [live, archive] of [
    [SS.encPrivFor(wallet), SS.encPrivRetiredFor(wallet, n)],
    [SS.kemSeedFor(wallet), SS.kemSeedRetiredFor(wallet, n)],
  ] as const) {
    const v = await getItemAsync(live);
    if (!v) continue;
    await setItemAsync(archive, v);
    if ((await getItemAsync(archive)) !== v) throw new Error('retired device key did not persist');
    pairs.push({ live, v });
  }
  for (const { live } of pairs) await deleteItemAsync(live);
  scopedSetFor(wallet, ROTATED_BASE, String(now));
  const m = kemMemo.get(SS.kemSeedFor(wallet));
  m?.seed.fill(0);
  kemMemo.delete(SS.kemSeedFor(wallet));
  encCreating.delete(SS.encPrivFor(wallet));
  // An in-flight creation may have read the retired seed.
  kemCreating.delete(SS.kemSeedFor(wallet));
  e2elog('binding: new device keys minted', { why });
  return 'rotated';
}

/** This account's archived (revoked) device secrets, for an unwrap fallback. */
export async function retiredDeviceKeys(wallet: string): Promise<{ encPrivs: Uint8Array[]; kemSeeds: Uint8Array[] }> {
  if (!isValidAddress(wallet)) return { encPrivs: [], kemSeeds: [] };
  const read = async (k: string) => {
    const v = await getItemAsync(k).catch(() => null);
    return v && /^[0-9a-f]{64}$/i.test(v) ? [hexToBytes(v)] : [];
  };
  const encPrivs: Uint8Array[] = [];
  const kemSeeds: Uint8Array[] = [];
  // Archives are filled in order; stop at the first index holding neither.
  for (let n = 0; n < MAX_RETIRED_SLOTS; n++) {
    const e = await read(SS.encPrivRetiredFor(wallet, n));
    const k = await read(SS.kemSeedRetiredFor(wallet, n));
    if (e.length === 0 && k.length === 0) break;
    encPrivs.push(...e);
    kemSeeds.push(...k);
  }
  return { encPrivs, kemSeeds };
}

/**
 * Give `addr` the pre-v2 device identity, exactly once.
 *
 * COPIES, never moves. Without this, `ensureDeviceEncBinding` finds the new
 * per-account slot empty, mints a fresh keypair, publishes a new binding, and
 * `revokeStaleEncKeys` retires the old `enc_pub` — making every channel-key
 * envelope already wrapped to it permanently undecryptable.
 *
 * Gated on its OWN marker, deliberately separate from the preference-scope
 * migration: a device that already ran that one has its marker set, so folding
 * these together would skip this entirely.
 */
export async function claimDeviceIdentityOnce(addr: string): Promise<void> {
  if (!isValidAddress(addr)) return;
  const MARKER = 'ogmara.vault.enc_identity_claimed';
  try {
    if (await getItemAsync(MARKER)) return;
    const legacy = await getItemAsync(ENC_PRIV_KEY);
    if (legacy) {
      const target = SS.encPrivFor(addr);
      // Never overwrite a key this account already has.
      if (!(await getItemAsync(target))) {
        await setItemAsync(target, legacy);
      }
    }
    // The legacy slot is NOT deleted: it stays readable for an older build,
    // and a half-finished claim can be retried.
    await setItemAsync(MARKER, '1');
  } catch {
    // Leave the marker unset so a later launch retries.
  }
}

/**
 * Revoke any of MY OWN previously-published enc keys for `deviceId` whose
 * `enc_pub` differs from my current one — only rows whose wallet binding
 * VERIFIES for this device id (`revocableEncRows`): a node can serve any row
 * it likes, and must never be able to make this device revoke another
 * device's key (or a row the node minted). Unbound (pre-0.142) rows are
 * therefore left alone; covers already refuse them. The node keys `device_enc_keys` by
 * `enc_pub` (not device_id), so a regenerated enc key would otherwise leave the
 * stale enc_pub *active* — and since `channel_keys` envelopes are keyed by
 * `device_id` (first-write-wins), a sender wrapping to BOTH enc_pubs of one
 * device can have the stale wrapping win, making messages undecryptable.
 * Revoking the stale enc_pub guarantees exactly one active enc_pub per device.
 * Best-effort (also defended in `establishMyKey` by newest-per-device dedup).
 */
async function revokeStaleEncKeys(
  wallet: string,
  deviceId: string,
  currentEncPub: string,
  sign: WalletSignFn,
  isStale: () => boolean,
): Promise<void> {
  try {
    const { keys } = await getClient().getEncKeys(wallet);
    if (isStale()) return;
    const network = await getClient().getNetwork();
    if (isStale()) return;
    const stale = await revocableEncRows(keys, wallet, deviceId, currentEncPub, network, verifyEncKeyBinding);
    for (const k of stale) {
      if (isStale()) return;
      const revoke = await buildDeviceEncRevoke({
        walletAddress: wallet,
        encPubHex: k.enc_pub,
        walletSign: sign,
        network,
      });
      // `sign` calls `signMessageAs()` live, at whatever moment `buildDeviceEncRevoke`
      // invokes it — re-check right before the publish, the actual network write,
      // not just before starting to build this one revoke.
      if (isStale()) return;
      await withRetry(() => getClient().publishEncKeyEnvelope(wallet, revoke), 'revoke stale enc-key');
      e2elog('revoked stale enc_pub', { deviceId, staleEncPub: k.enc_pub });
    }
  } catch (e) {
    if (nodeErrorCode(e) === ENC_KEY_REVOCATIONS_FULL) {
      // The wallet holds the node's maximum of revoke records: retrying can't help.
      e2elog('stale enc_pub NOT revoked: the wallet has too many revoked keys (enc_key_revocations_full)');
      return;
    }
    console.warn('[deviceEnc] stale enc-key revoke skipped:', e);
  }
}

/**
 * Ensure this device's encryption key is bound to the wallet on the node.
 * Idempotent: skips when already published for this (wallet, enc_pub). Best-effort —
 * a failure (offline node, PoW) leaves the marker unset so the next login retries.
 * On a key change, supersedes the old enc_pub (revoke) so the directory holds
 * exactly one active enc_pub per device.
 */
/** One binding flow per wallet at a time (desktop audit C2): concurrent callers join it. */
const bindingFlights = new Map<string, Promise<void>>();

export function ensureDeviceEncBinding(): Promise<void> {
  const wallet = vaultGetAddress();
  if (!wallet) return Promise.resolve();
  // Keyed by the switch generation too: after switching away and back, a
  // flight of the earlier session (which bails out as stale) is never joined.
  const key = `${wallet}:${currentSwitchGeneration()}`;
  const cur = bindingFlights.get(key);
  if (cur) return cur;
  const p = ensureDeviceEncBindingOnce().finally(() => {
    if (bindingFlights.get(key) === p) bindingFlights.delete(key);
  });
  bindingFlights.set(key, p);
  return p;
}

async function ensureDeviceEncBindingOnce(opts: { afterRotation?: boolean } = {}): Promise<void> {
  const wallet = vaultGetAddress();
  if (!wallet) return;
  // Captured alongside `wallet` — see walletScope.ts's `bumpSwitchGeneration()`
  // doc. `vaultGetAddress()` alone (like `vaultActiveAddress()`) flips to the
  // NEW account the instant `vaultActivate()` returns, well before this
  // function's `sign` closure — which calls `signMessageAs()` fresh, live, at
  // whatever moment `buildDeviceEncBinding`/`revokeStaleEncKeys` invoke it —
  // would actually sign with the new account's real signer. A switch landing
  // during any of this function's several awaits could otherwise publish an
  // enc-key binding envelope that CLAIMS the old account's wallet/enc_pub but
  // is SIGNED by the new account, or revoke the old account's real enc_pub
  // using the new account's signature. `stale()` below is rechecked at every
  // remaining await, including immediately before the two network writes.
  const generation = currentSwitchGeneration();
  const stale = () => currentSwitchGeneration() !== generation || vaultGetAddress() !== wallet;

  const kp = await getOrCreateEncKeypair();
  // The keypair is resolved from the CURRENT account, which may have changed
  // while that await was outstanding — this runs un-awaited on connect. Going
  // on would bind the NEW account's enc_pub to the OLD account's wallet, and
  // the revoke below would retire the old account's real key, making every
  // envelope already wrapped to it permanently undecryptable.
  if (stale()) return;
  // Post-quantum (desktop 1.88.0, clients §8.2): on a node that takes v2
  // bindings (`pq_kem_v1`) our row must carry OUR verified X-Wing key. The
  // seed is minted (and read back) before it is ever published.
  const pqState = await nodePqState();
  if (stale()) return;
  // Unknown node capability: decide nothing now (a v1 binding here would
  // downgrade a row that should carry our KEM key). Retried on the next login.
  if (!pqState.reachable) {
    e2elog('binding: node /health unavailable — binding check postponed');
    return;
  }
  const pq = pqState.pqKem;
  const kem = pq ? await getOrCreateKemSeed() : null;
  kem?.seed.fill(0); // only the public key is needed below
  if (stale()) return;
  const marker = kem
    ? `v3:${wallet}:${kp.publicKeyHex}:${kem.kemPubHex.slice(0, 32)}`
    : `v2:${wallet}:${kp.publicKeyHex}`;
  const deviceId = getOrCreateDeviceId();
  // A v3 marker also covers a node without `pq_kem_v1` (web audit W3).
  const markerOk = () => {
    const stored = getSetting('encKeyBound');
    return stored === marker || (!kem && stored.startsWith(`v3:${wallet}:${kp.publicKeyHex}:`));
  };

  // Registry-verified (not just the local marker): the marker only records what
  // WE last published — it can't see that the node's enc_pub for our device_id
  // diverged from our current local enc_pub (the "can't decrypt" cause). Confirm
  // the node actually has THIS device_id bound to our CURRENT enc_pub; only skip
  // when the registry agrees AND the marker is set.
  //
  // desktop 1.85.0 — RE-BIND: "has our enc_pub" is no longer enough. Members
  // of private channels wrap only to rows whose wallet binding VERIFIES
  // (verify-before-cover refuses `unbound` rows, which any node can mint). A
  // row bound before l2-node 0.142.0 is served `bound: false` (no signature
  // kept), so it would never receive a private channel key again. Require a
  // row for THIS device + CURRENT enc_pub whose binding verifies; otherwise
  // re-publish the binding (same enc_pub, newer signed ts — the node replaces
  // the row and keeps the signature). Signed locally by the built-in wallet
  // (no prompt, same signer as the first bind); every existing stale()
  // re-check below still guards it.
  let registryOk = false;
  let registryBound = false;
  let needsKem = false;
  let kemConflict = false;
  try {
    const { keys } = await getClient().getEncKeys(wallet);
    if (stale()) return;
    const did = deviceId.toLowerCase();
    const cur = kp.publicKeyHex.toLowerCase();
    const mine = keys.filter((k) => (k.device_id ?? '').toLowerCase() === did);
    const exact = mine.find((k) => (k.enc_pub ?? '').toLowerCase() === cur);
    registryOk = !!exact;
    if (exact) {
      const network = await getClient().getNetwork();
      if (stale()) return;
      registryBound = (await verifyEncKeyBinding(exact, wallet, network)).status === 'bound';
      if (registryBound && kem) {
        const v = await verifyEncKeyKem(exact, wallet, network);
        if (stale()) return;
        const served = v.status === 'bound' ? bytesToHex(v.kemPub) : null;
        if (served === kem.kemPubHex) needsKem = false;
        else if (served) kemConflict = true; // another KEM key is bound to our enc_pub
        else needsKem = true;
      }
    }
    e2elog('binding check', {
      deviceId, localEncPub: kp.publicKeyHex,
      registryEncPub: mine[0]?.enc_pub ?? null, registryOk, registryBound,
      markerSet: markerOk(), pq, needsKem, kemConflict,
    });
  } catch {
    if (markerOk()) return;
  }
  // Re-bind of a row the node serves unbound — bounded (desktop 1.85.0):
  // never against a node that does not keep binding signatures (< 0.142.0:
  // every row is served unbound there, a re-bind could never stick and would
  // only burn the DeviceEnc budget of 10/h per wallet), and otherwise at most
  // once per backoff window (1 h → 4 h → 24 h; 1 h after a 429) per
  // (wallet, device, enc_pub).
  if (kemConflict) {
    // Our enc_pub carries ANOTHER wallet-signed KEM key: our seed was lost
    // (only our own wallet can sign one). A different kem_pub is never
    // published for one enc_pub (clients §8.2): rotate the whole device key.
    e2elog('binding: our enc_pub carries another KEM key on the node — rotating the device key', { deviceId });
    if (!opts.afterRotation && (await rotateDeviceKeys(wallet, stale, 'kem_conflict', kp.privateKey)) !== 'skipped') {
      return ensureDeviceEncBindingOnce({ afterRotation: true });
    }
    return;
  }
  let rebinding = false;
  // A listed row that is unbound, or (desktop 1.88.0) bound without our KEM
  // key, is a RE-bind: same node gate and backoff.
  if (registryOk && (!registryBound || needsKem)) {
    let health = null;
    try {
      health = await getClient().health();
    } catch {
      health = null;
    }
    if (stale()) return;
    if (!nodeKeepsBindings(health)) {
      e2elog('binding check: node keeps no binding signatures — no re-bind', { deviceId });
      if (getSetting('encKeyBound') !== marker) setSetting('encKeyBound', marker);
      return;
    }
    if (!rebindAllowed(walletStore, wallet, deviceId, kp.publicKeyHex, Date.now(), true)) {
      e2elog('binding check: re-bind backing off', { deviceId });
      return;
    }
    e2elog('binding check: own enc key not wallet-bound or without our KEM key — re-binding', { deviceId, needsKem });
    rebinding = true;
  }
  if (registryOk && registryBound && !needsKem) clearRebindBackoff(walletStore, wallet);
  registryOk = registryOk && registryBound && !needsKem;
  if (registryOk && markerOk()) return;
  // Re-checked immediately before the network writes below: everything above
  // this point only READ state; `signMessageAs()` (inside `sign`) and the
  // publish are where a stale `wallet`/`kp` would actually reach the network.
  if (stale()) return;

  // signMessageAs returns 128-char hex; the SDK normalizes it internally.
  // Signs ONLY as `wallet`: if a switch re-pointed the vault signer since the
  // capture above, it throws instead of producing a binding / revoke that
  // claims `wallet` but is signed by another account (defence in depth next
  // to the `stale()` re-checks; the failure is caught by the callers and the
  // marker stays unset, so the next login retries).
  const sign: WalletSignFn = (claim) => signMessageAs(wallet, claim);
  const envelope = await buildDeviceEncBinding({
    walletAddress: wallet,
    encPubHex: kp.publicKeyHex,
    deviceIdHex: deviceId,
    walletSign: sign,
    network: await getClient().getNetwork(),
    // v2 claim (one signature, D5): binds the KEM key to this enc_pub + device.
    kemPubHex: kem?.kemPubHex,
  });
  if (stale()) return;
  if (rebinding) noteRebindAttempt(walletStore, wallet, deviceId, kp.publicKeyHex, Date.now(), false);
  try {
    await withRetry(() => getClient().publishEncKeyEnvelope(wallet, envelope), 'publish binding');
  } catch (e) {
    if (rebinding && isRateLimit(e)) noteRebindAttempt(walletStore, wallet, deviceId, kp.publicKeyHex, Date.now(), true);
    if (nodeErrorCode(e) === ENC_KEY_REVOKED && !opts.afterRotation && !stale()) {
      // Our enc key (or KEM key) was revoked: bind a NEW one — only when a
      // second node confirms it (web audit C1), and at most once.
      if (await revokeConfirmedByPeer(wallet, envelope, stale)) {
        if ((await rotateDeviceKeys(wallet, stale, 'enc_key_revoked', kp.privateKey)) !== 'skipped') return ensureDeviceEncBindingOnce({ afterRotation: true });
      } else {
        e2elog('binding: node says our enc key is revoked, no other node confirms — not rotating', { deviceId });
      }
    }
    throw e;
  }
  e2elog('published binding', { deviceId, encPub: kp.publicKeyHex, v2: !!kem });
  // Retire any stale enc_pub for this device AFTER the new key is registered, so
  // there is never a window with zero active keys for the device.
  // Re-checked before the DESTRUCTIVE step: revocation is not reversible and
  // the publish above may itself have taken a while.
  if (stale()) return;
  await revokeStaleEncKeys(wallet, deviceId, kp.publicKeyHex, sign, stale);
  setSetting('encKeyBound', marker);
}

/** Wipe the device encryption key + binding markers (on wallet disconnect). */
// `wipeDeviceEncKey` was removed with the multi-account vault.
//
// Per-account removal deletes `SS.encPrivFor(addr)` through `keyArtefactsFor`,
// and a total wipe now enumerates natively by prefix — so a separate helper
// that resolved its slot from the ACTIVE account was both redundant and
// dangerous: called after the account was removed it fell back to the shared
// legacy slot and destroyed the pre-v2 identity for every other account.

