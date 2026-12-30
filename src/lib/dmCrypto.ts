/**
 * Direct Message E2E orchestration (P1, protocol §8.2) — **per-sender keys**.
 * Mirrors web `dmCrypto.ts`; desktop uses the built-in wallet to sign and a random
 * stable per-install `device_id`.
 *
 * Each participant has their OWN sending key (`conv_key`), wrapped (ECIES) to every
 * device of both participants via `ChannelKeyEnvelope` (0x61), keyed on the node by
 * author. To decrypt a message from author X, the recipient fetches X's key. This
 * avoids the cross-node shared-key "split-brain" (two epoch-1 keys colliding under
 * first-write-wins). In-memory cache keyed by (conversation, epoch, author).
 */
import {
  computeConversationId,
  keyPredatesPqActivation,
  randomConvKey,
  wrapKeyForDevice,
  unwrapKeyForDevice,
  DeviceNeedsUpdateError,
  InvalidKemKeyError,
  KeyMaxEpochUnsupportedError,
  buildChannelKeyEnvelope,
  buildEncryptedDirectMessage,
  buildEncryptedDmEdit,
  decryptDmContent,
  encPublicKeyHex,
  kemPublicKeyHex,
  pqRequiredAt,
  KeyScopeKind,
  type MediaDescriptor,
} from '@ogmara/sdk';
import { decode } from '@msgpack/msgpack';
import { createSignal } from 'solid-js';
import { getClient } from './api';
import { getSigner, walletAddress } from './auth';
import { getOrCreateEncKeypair, getOrCreateKemSeed, getOrCreateDeviceId, retiredDeviceKeys } from './deviceEnc';
import { e2elog, withRetry } from './e2eDebug';
import { currentSwitchGeneration } from './walletScope';
import { clientNetwork } from './clientNetwork';
import { nodePqState, rowKemPub, wrapGate } from './pqNode';
import { channelWrapAlgs } from './wrapAlgDiag';
import { KEY_WRAP_PQ_REQUIRED, nodeErrorCode } from './pqPolicy';
import { coveredName, coveredWithOtherKeys, furtherKeys, isLockedOut, isSlotTaken, walletCanRead } from './dmKeyRules';

export const toHex = (b: Uint8Array): string =>
  Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');

export function fromHex(h: string): Uint8Array {
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/** In-memory key cache: `${conversationIdHex}:${epoch}:${author}` → 32-byte key. */
const convKeys = new Map<string, Uint8Array>();
/**
 * Cache keys of MY keys this device may SEND under: one it minted
 * (`establishMyKey`, marked after the FWW read-back) or its first key adopted
 * from its own slot while it had none (step 2 of `ensureConvKeyForSend`). Keys
 * fetched to decrypt, or restored from the vault, stay decrypt-only: own-slot DM
 * wraps are not author-verified, so a node could plant one (round-5 W1). A
 * fetch never replaces the bytes of a sendable key.
 */
const sendable = new Set<string>();
/** Highest DM epoch this client accepts or mints. Epochs grow by one per re-key,
 *  so a value near 2^53 can only come from a hostile node; refusing it turns a
 *  silently undecryptable conversation into a visible error (round-9 note). */
const MAX_DM_EPOCH = 2 ** 32;
/**
 * The `key_ts` of a cached key (same cache key), when known (desktop 1.88.0):
 * set when we establish a key, and from any fetched wrap that carries it. A
 * DM wrap must carry its key's constant `key_ts` (protocol §8.2.3), so a key
 * restored from the vault without one is never re-wrapped (`coverDevices`
 * skips it; a send establishes a fresh epoch instead).
 */
const convKeyTs = new Map<string, number>();
const validKeyTs = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v > 0;
/** The `wrap_alg` each fetched key came in (0 = classic, 1 = X-Wing), for diagnostics only. */
const convKeyAlg = new Map<string, number>();
const cacheKey = (convIdHex: string, epoch: number, author: string) =>
  `${convIdHex}:${epoch}:${author}`;

// --- key-vault integration (P3) --------------------------------------------
// The `keyVault.ts` layer registers into these so DM + channel content keys
// persist to the wallet-encrypted vault and restore on a fresh device. Kept as a
// callback registry (not a direct import) so dmCrypto/channelCrypto never depend
// on the vault module — no import cycle.
let keyringChangeListener: (() => void) | null = null;
let vaultRestoreRequester: (() => void) | null = null;

/** Register a callback fired whenever a content key is cached (the vault layer
 *  debounces it into a backup publish). */
export function setKeyringChangeListener(fn: (() => void) | null): void {
  keyringChangeListener = fn;
}
/** Register the session-once, background vault-restore trigger. */
export function setVaultRestoreRequester(fn: (() => void) | null): void {
  vaultRestoreRequester = fn;
}
/** Notify the vault layer that the keyring changed (called by channelCrypto too). */
export function notifyKeyringChanged(): void {
  keyringChangeListener?.();
}
/** Ask the vault layer to restore persisted keys (session-once, background). Called
 *  from a decrypt-miss so old history (keys wrapped only to a prior device) recovers. */
export function requestVaultRestore(): void {
  vaultRestoreRequester?.();
}
/**
 * Cache a DM conv_key and signal the vault layer to back it up.
 *
 * `forGeneration` MUST be captured by the caller before its network fetch/
 * establish started — see `cacheChannelKey()` in channelCrypto.ts for the
 * full rationale (this is the DM-side twin of the same shared-cache leak).
 */
function cacheConvKey(k: string, key: Uint8Array, forGeneration: number): void {
  if (currentSwitchGeneration() !== forGeneration) return;
  convKeys.set(k, key);
  notifyKeyringChanged();
}
/** Snapshot DM conv_keys for the vault (`${convIdHex}:${epoch}:${author}` → key). */
export function exportConvKeysForVault(): Record<string, Uint8Array> {
  const out: Record<string, Uint8Array> = {};
  for (const [k, v] of convKeys) out[k] = v;
  return out;
}
/** Merge vault-restored DM conv_keys in; never clobber a key already cached this
 *  session (the in-memory one is at least as fresh). Returns how many were added. */
export function importConvKeysFromVault(rec: Record<string, Uint8Array>): number {
  let added = 0;
  for (const [k, v] of Object.entries(rec)) {
    if (!convKeys.has(k) && v instanceof Uint8Array && v.length === 32) {
      convKeys.set(k, v);
      added++;
    }
  }
  return added;
}

/** Highest cached epoch of `author`'s key for a conversation, or null. */
function cachedLatest(
  convIdHex: string, author: string, sendOnly = false,
): { key: Uint8Array; epoch: number } | null {
  const suffix = `:${author}`;
  let best: { key: Uint8Array; epoch: number } | null = null;
  for (const [k, v] of convKeys) {
    if (sendOnly && !sendable.has(k)) continue;
    if (k.startsWith(`${convIdHex}:`) && k.endsWith(suffix)) {
      const epoch = Number(k.slice(convIdHex.length + 1, k.length - suffix.length));
      if (!Number.isSafeInteger(epoch) || epoch <= 0 || epoch > MAX_DM_EPOCH) continue;
      if (!best || epoch > best.epoch) best = { key: v, epoch };
    }
  }
  return best;
}

/** Per-conversation in-flight establishment, so a double-send doesn't fork my key. */
const establishing = new Map<string, Promise<{ key: Uint8Array; epoch: number }>>();

/** Counts the calls of `clearDmKeyCache`: a `DeviceCtx` from before one must not be used any more. */
let keySession = 0;

/** Clear cached keys (e.g. on logout / wallet switch). Zeroes the key buffers first
 *  (best-effort hygiene — JS can't guarantee it, but it drops the obvious copies). */
export function clearDmKeyCache(): void {
  for (const v of convKeys.values()) v.fill(0);
  convKeys.clear();
  sendable.clear();
  convKeyTs.clear();
  convKeyAlg.clear();
  setSkipped({});
  establishing.clear();
  wrappedToDevices.clear();
  usedEpochs.clear();
  superseded.clear();
  unreadable.clear();
  covering.clear();
  newKeyFailures.clear();
  keySession++;
  lastCoverMs.clear();
}

export interface DeviceCtx {
  signer: ReturnType<typeof getSigner>;
  encPriv: Uint8Array;
  /** This device's X-Wing seed (opens hybrid wraps); null if it could not be loaded (desktop 1.88.0). */
  kemSeed: Uint8Array | null;
  /** Its public key (hex): our own device's wrap is hybrid to it even before our row carries it. */
  kemPubHex: string | null;
  deviceId: string;
  wallet: string;
  /**
   * The switch generation (walletScope.ts) as of the moment this ctx was
   * verified consistent. Callers that hold a `ctx` across further awaits —
   * `establishChannelKey`/`establishMyKey` fan out into several network round
   * trips, including a NESTED `fetchChannelKey`/`fetchConvKey` read-back call
   * — MUST stamp their eventual `cacheChannelKey`/`cacheConvKey` write with
   * `ctx.generation`, not a freshly re-read `currentSwitchGeneration()`.
   * A nested call capturing its OWN fresh generation at ITS OWN entry checks
   * "did the generation change during MY one round trip", which trivially
   * passes even when `ctx` itself went stale several hops earlier — the
   * original account's `encPriv`/`signer` would then get used, and the
   * resulting key written into the shared cache, entirely on schedule as far
   * as that inner call's own (too-late) check is concerned. Threading one
   * generation value, stamped at ctx creation, closes that regardless of how
   * many nested calls it passes through. See project memory: cross-account
   * key leak, 2026-09-04 (round 3).
   */
  generation: number;
  /** `keySession` when this was made. */
  session: number;
}

export async function deviceCtx(): Promise<DeviceCtx | null> {
  const session = keySession;
  const signer = getSigner();
  const wallet = walletAddress();
  if (!signer || !wallet) return null;
  const generation = currentSwitchGeneration();
  // `getOrCreateEncKeypair()` resolves ITS OWN account from `vaultActiveAddress()`
  // (deviceEnc.ts), which — like `signer`/`getSigner()` above — flips to the new
  // account earlier in an account switch than `wallet`/`walletAddress()` does
  // (see walletScope.ts's `bumpSwitchGeneration()` doc). A switch straddling
  // this await would otherwise return a ctx mixing accounts: `signer`/`encPriv`
  // already the NEW account, `wallet` still the OLD one — and callers use
  // `wallet` to fetch "my other devices" to wrap a freshly-established content
  // key to (`getConvTargets`/`getChannelTargets` below), so a mismatched ctx
  // would publish the NEW account's real key wrapped to the OLD account's
  // registered devices. Recheck and fail closed, same as a missing signer/wallet.
  const kp = await getOrCreateEncKeypair();
  // The KEM seed opens hybrid wraps; a failure only means hybrid wraps to this
  // device can't be opened now (classic ones still can).
  const kem = await getOrCreateKemSeed().catch((e) => {
    e2elog('device KEM key unavailable', { err: (e as Error)?.message });
    return null;
  });
  if (currentSwitchGeneration() !== generation || getSigner() !== signer || walletAddress() !== wallet) {
    kem?.seed.fill(0);
    return null;
  }
  return {
    signer, encPriv: kp.privateKey, kemSeed: kem?.seed ?? null, kemPubHex: kem?.kemPubHex ?? null,
    deviceId: getOrCreateDeviceId(), wallet, generation, session,
  };
}

/**
 * Whether `ctx` still belongs to the account and to the keys in memory. After a change of
 * account, also there and back, the bytes of all keys from before are wiped.
 */
function ctxCurrent(ctx: DeviceCtx): boolean {
  return ctx.session === keySession && ctxStillFresh(ctx);
}

/**
 * Unwrap a wrap addressed to THIS device: with the current keys, then — only
 * if that fails — with this account's archived (revoked) device keys, so a
 * wrap made before a rotation stays openable. Dispatches on `wrap_alg`; never
 * falls back between algorithms (SDK).
 */
export async function unwrapForThisDevice(
  ctx: DeviceCtx,
  wrap: Parameters<typeof unwrapKeyForDevice>[0],
  target: Parameters<typeof unwrapKeyForDevice>[2],
): Promise<Uint8Array> {
  try {
    return unwrapKeyForDevice(wrap, { encPriv: ctx.encPriv, kemSeed: ctx.kemSeed ?? undefined }, target);
  } catch (first) {
    const r = await retiredDeviceKeys(ctx.wallet).catch(() => ({ encPrivs: [], kemSeeds: [] }));
    const hybrid = wrap.wrapAlg !== undefined && wrap.wrapAlg !== null;
    try {
      for (const k of hybrid ? r.kemSeeds : r.encPrivs) {
        try {
          return unwrapKeyForDevice(wrap, hybrid ? { encPriv: ctx.encPriv, kemSeed: k } : { encPriv: k }, target);
        } catch {
          /* not this one */
        }
      }
    } finally {
      for (const k of [...r.encPrivs, ...r.kemSeeds]) k.fill(0);
    }
    throw first;
  }
}

/**
 * Is `ctx` still valid for the CURRENTLY active account?
 *
 * `deviceCtx()` only guarantees consistency at the instant it returns. A
 * caller that resolves a content key through several more awaits (a network
 * fetch, a full key-establishment round trip) before actually USING `ctx`
 * — most importantly `ctx.signer`, to author and publish something — must
 * recheck this immediately before that use. Content-key resolution itself is
 * already generation-gated at every cache WRITE (`cacheChannelKey`/
 * `cacheConvKey`), but those functions still RETURN the key they computed
 * even when the write was skipped as stale, so a caller could resolve a real,
 * valid key belonging to the OLD account and then pair it with a signer
 * fetched independently and fresh — which, if a switch completed in the
 * meantime, belongs to the NEW account. That combination (old account's key,
 * new account's signer) is exactly the cross-account send this whole fix
 * exists to prevent, and it isn't caught by any single generation check
 * inside key resolution — only a check at the point of use is. See project
 * memory: cross-account key leak, 2026-09-04 (round 5).
 */
export function ctxStillFresh(ctx: DeviceCtx): boolean {
  return currentSwitchGeneration() === ctx.generation
    && getSigner() === ctx.signer
    && walletAddress() === ctx.wallet;
}

/**
 * Establish MY sending key: generate a random `conv_key`, wrap it to every device
 * of both participants, publish one `ChannelKeyEnvelope` (0x61) per device (authored
 * by me). `peer` is always the recipient. Caches + returns my key.
 */
export interface Target {
  target: string; deviceId: string; encPub: string; createdAt: number;
  /** The row's X-Wing key, set ONLY when `verifyEncKeyKem` returned `bound` for this row. */
  kemPub?: Uint8Array;
  /** When the wallet signed for `encPub`; the device had other keys before, if any. */
  boundTs?: number;
}

/**
 * Devices that got no wrap of MY key because they have no usable KEM key
 * after activation (protocol §8.1.6: "device needs update"), per recipient.
 * Reactive, for the conversation view.
 */
const [skipped, setSkipped] = createSignal<Record<string, { theirs: number; mine: number }>>({});
export function dmDevicesNeedingUpdate(recipient: string): { theirs: number; mine: number } {
  return skipped()[recipient] ?? { theirs: 0, mine: 0 };
}

/** Which `(target, deviceId)` we've already wrapped MY key to, per `${convIdHex}:${epoch}`. */
const wrappedToDevices = new Map<string, Set<string>>();
/**
 * Highest epoch per conversation for which this device began to deliver a key. The
 * node keeps the first wrap of an epoch, so after a delivery that broke off the next
 * key needs another one. The node knows that epoch too, but not an old one, nor one
 * that was changed to meanwhile.
 */
const usedEpochs = new Map<string, number>();
/** Send keys (`wrappedSetKey`) that a device cannot get any more: the next send makes a new one. */
const superseded = new Set<string>();
/** Of these, the ones that no device of the recipient can use: never send under them. */
const unreadable = new Set<string>();
/** Running `coverDevices` calls (`wrappedSetKey`), so that a send can wait for one. */
const covering = new Map<string, Promise<void>>();
/** Failed attempts to replace a key per conversation: each uses up an epoch, so they get rarer. */
const newKeyFailures = new Map<string, { count: number; until: number }>();
/** Another device of this wallet delivers a key with the same epoch right now. */
class EpochTakenError extends Error {}
const wrappedSetKey = (convIdHex: string, epoch: number) => `${convIdHex}:${epoch}`;
export const targetKey = (t: Target) => `${t.target}:${(t.deviceId ?? '').toLowerCase()}`;

/** Current device set of both participants, deduped to the newest enc_pub per
 *  `(target, device_id)` (the node keys channel_keys by device_id, FWW). */
async function getConvTargets(ctx: DeviceCtx, recipient: string): Promise<Target[]> {
  const client = getClient();
  // Let a genuine fetch FAILURE propagate (don't swallow to empty): an empty key
  // set drives the "recipient hasn't enabled encryption" gate, so a server/network
  // error must NOT be mistaken for a genuinely keyless recipient. A real keyless
  // recipient returns a 200 with `keys: []`, which resolves normally. withRetry
  // absorbs transient 429s first; callers that can tolerate failure (coverDevices)
  // already wrap this in try/catch.
  const fetchKeys = (addr: string) =>
    withRetry(() => client.getEncKeys(addr), 'fetch enc keys');
  const [recipKeys, myKeys] = await Promise.all([
    fetchKeys(recipient),
    fetchKeys(ctx.wallet),
  ]);
  // Each row's KEM key is verified against its wallet's signature for the
  // CONFIGURED network (the client refuses a node reporting another one).
  const network = clientNetwork();
  const myEncPub = encPublicKeyHex(ctx.encPriv).toLowerCase();
  const isThisDevice = (wallet: string, k: (typeof recipKeys.keys)[number]) =>
    wallet === ctx.wallet && (k.device_id ?? '').toLowerCase() === ctx.deviceId.toLowerCase()
    && (k.enc_pub ?? '').toLowerCase() === myEncPub;
  const toTarget = async (wallet: string, k: (typeof recipKeys.keys)[number]): Promise<Target> => {
    let kemPub = await rowKemPub(k, wallet, network);
    // THIS device: our own seed's key, even before our row carries it —
    // otherwise our own send key would never reach this device on mainnet
    // until the v2 binding lands.
    if (!kemPub && ctx.kemPubHex && isThisDevice(wallet, k)) kemPub = fromHex(ctx.kemPubHex);
    return { target: wallet, deviceId: k.device_id, encPub: k.enc_pub, createdAt: k.created_at ?? 0, kemPub, boundTs: k.ts };
  };
  // Newest row per (wallet, device) FIRST, at most MAX_ROWS_PER_WALLET per
  // wallet (newest), and only then the KEM verify — one at a time, yielding:
  // a node serving thousands of rows must not block the UI with an Ed25519
  // verify per row (mobile 0.62.0 security audit W1).
  type Row = (typeof recipKeys.keys)[number];
  const newest = (rows: readonly Row[]): Row[] => {
    const byDevice = new Map<string, Row>();
    for (const k of rows) {
      const key = (k.device_id ?? '').toLowerCase();
      const prev = byDevice.get(key);
      if (!prev || (k.created_at ?? 0) > (prev.created_at ?? 0)) byDevice.set(key, k);
    }
    return [...byDevice.values()]
      .sort((a, b) => (b.created_at ?? 0) - (a.created_at ?? 0))
      .slice(0, MAX_ROWS_PER_WALLET);
  };
  const out: Target[] = [];
  let i = 0;
  for (const [wallet, rows] of [[recipient, recipKeys.keys], [ctx.wallet, myKeys.keys]] as const) {
    for (const k of newest(rows)) {
      if (++i % 8 === 0) await new Promise<void>((r) => setTimeout(r, 0));
      out.push(await toTarget(wallet, k));
    }
  }
  // The same device listed for both (a self-DM) once.
  const byDevice = new Map<string, Target>();
  for (const t of out) {
    const prev = byDevice.get(targetKey(t));
    if (!prev || t.createdAt > prev.createdAt) byDevice.set(targetKey(t), t);
  }
  return [...byDevice.values()];
}

/** Device rows per wallet considered for a DM wrap (newest first; nodes keep at most 10 active). */
const MAX_ROWS_PER_WALLET = 32;

/**
 * Wrap MY `convKey` to each `target` and publish (0x61). Records coverage. 429-resilient.
 *
 * Post-quantum (desktop 1.88.0, protocol §8.1 / §8.1.6): hybrid v2 to every
 * device with a verified KEM key on a node that takes them; classic to the
 * rest only while the gate is off. A device that can't be wrapped to (no KEM
 * key after activation, an unusable KEM key, or the node's
 * `key_wrap_pq_required`) is skipped — never retried in a loop, never wrapped
 * classic — and counted for the "needs update" notice. The recipient's
 * devices go first: with `requireRecipient` (a NEW key) nothing is wrapped to
 * our own devices unless at least one of theirs took it, so our own slot never
 * holds a key the recipient can't get. Returns the targets wrapped to.
 */
async function wrapMyKeyToTargets(
  ctx: DeviceCtx, conversationId: Uint8Array, convIdHex: string,
  recipient: string, convKey: Uint8Array, keyTs: number, epoch: number, targets: Target[],
  opts: { requireRecipient?: boolean } = {},
): Promise<{ wrappedTo: Target[]; refused: number }> {
  const client = getClient();
  // Throws PqNodeMismatchError: nothing is wrapped on a node that disagrees on activation.
  const gate = await wrapGate();
  const network = clientNetwork();
  const covered = wrappedToDevices.get(wrappedSetKey(convIdHex, epoch)) ?? new Set<string>();
  const wrappedTo: Target[] = [];
  let theirs = 0;
  let mine = 0;
  let refused = 0;
  const skip = (tg: Target, why: string) => {
    if (why === KEY_WRAP_PQ_REQUIRED) refused++;
    if (tg.target === recipient) theirs++;
    else mine++;
    e2elog('dm wrap: device skipped (needs update)', { why, target: tg.target.slice(0, 10), deviceId: tg.deviceId.slice(0, 8) });
  };
  const ordered = [...targets.filter((t) => t.target === recipient), ...targets.filter((t) => t.target !== recipient)];
  try {
    for (const tg of ordered) {
      if (opts.requireRecipient && tg.target !== recipient && !wrappedTo.some((w) => w.target === recipient)) break;
      if (!ctxCurrent(ctx)) throw new Error('account changed before wrapping');
      let wrapped;
      try {
        wrapped = wrapKeyForDevice(
          convKey,
          { encPub: fromHex(tg.encPub), kemPub: gate.hybrid ? tg.kemPub : undefined },
          { keyScope: conversationId, scopeKind: KeyScopeKind.DM, epoch, deviceId: tg.deviceId },
          { pqRequired: gate.pqRequired },
        );
      } catch (e) {
        if (e instanceof DeviceNeedsUpdateError || e instanceof InvalidKemKeyError) {
          skip(tg, e.name);
          continue;
        }
        throw e;
      }
      const envelope = await buildChannelKeyEnvelope(ctx.signer!, {
        keyScope: conversationId, scopeKind: KeyScopeKind.DM, epoch,
        target: tg.target, deviceId: tg.deviceId, peer: recipient, wrapped, keyTs,
        network, pqRequired: gate.pqRequired,
      });
      // From here on the epoch may be taken on the node, whatever happens.
      usedEpochs.set(convIdHex, Math.max(usedEpochs.get(convIdHex) ?? 0, epoch));
      let answer: unknown;
      try {
        answer = await withRetry(() => client.publishKeyEnvelope(envelope), 'publish key envelope');
      } catch (e) {
        if (nodeErrorCode(e) === KEY_WRAP_PQ_REQUIRED) {
          skip(tg, KEY_WRAP_PQ_REQUIRED);
          continue;
        }
        throw e;
      }
      if (!ctxCurrent(ctx)) throw new Error('account changed while wrapping');
      if (opts.requireRecipient && isSlotTaken(answer)) {
        // Two keys under one epoch: each would be missing on some devices. Give this one up;
        // the epoch is lost for sending, even if the other key turns up here later.
        superseded.add(wrappedSetKey(convIdHex, epoch));
        throw new EpochTakenError('another device of this wallet uses the same DM epoch');
      }
      // This device has the key, whatever its own slot holds.
      const isSelf = tg.target === ctx.wallet && tg.deviceId.toLowerCase() === ctx.deviceId.toLowerCase();
      if (!isSelf && isLockedOut(answer, tg.boundTs, keyTs, coveredWithOtherKeys(covered, tg))) {
        superseded.add(wrappedSetKey(convIdHex, epoch));
        // At once, not after the last device: a send waits only for so long.
        if (!walletCanRead(covered, recipient, targets)) unreadable.add(wrappedSetKey(convIdHex, epoch));
        e2elog('dm wrap: device replaced its keys, needs another epoch', { epoch, target: tg.target.slice(0, 10), deviceId: tg.deviceId.slice(0, 8) });
        continue;
      }
      covered.add(coveredName(tg));
      if (tg.target === recipient) unreadable.delete(wrappedSetKey(convIdHex, epoch));
      wrappedTo.push(tg);
    }
  } finally {
    if (ctxCurrent(ctx)) {
      wrappedToDevices.set(wrappedSetKey(convIdHex, epoch), covered);
      if (theirs > 0 || mine > 0 || targets.some((t) => t.target === recipient)) {
        setSkipped((prev) => ({ ...prev, [recipient]: { theirs, mine } }));
      }
    }
  }
  return { wrappedTo, refused };
}

const bytesEq = (a: Uint8Array, b: Uint8Array): boolean =>
  a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * Establish MY sending key at `epoch`. CRITICAL FWW read-back: the node keys
 * envelopes by `(author, target-device, epoch)` first-write-wins and returns 200
 * even when a write is silently dropped. So after publishing we re-fetch our own
 * key and ADOPT whatever the node serves — guaranteeing we encrypt with the key
 * recipients will fetch (a fresh epoch has no prior envelopes, so ours wins all).
 */
async function establishMyKey(
  ctx: DeviceCtx,
  conversationId: Uint8Array,
  convIdHex: string,
  recipient: string,
  epoch: number,
): Promise<{ key: Uint8Array; epoch: number }> {
  // Never mint over a key this device already holds at that epoch (e.g. a
  // vault restore landed meanwhile): it would strand that key's history.
  if (!Number.isSafeInteger(epoch) || epoch <= 0 || epoch > MAX_DM_EPOCH) {
    throw new Error('DM epoch space exhausted');
  }
  const heldAtStart = convKeys.get(cacheKey(convIdHex, epoch, ctx.wallet));
  if (heldAtStart) {
    if (sendable.has(cacheKey(convIdHex, epoch, ctx.wallet))) return { key: heldAtStart, epoch };
    throw new Error('DM epoch already held locally — retry');
  }
  const targets = await getConvTargets(ctx, recipient);
  e2elog('establish: targets', {
    convIdHex, recipient, epoch,
    targets: targets.map((t) => `${t.target.slice(0, 10)}…/${t.deviceId.slice(0, 8)}`),
  });
  if (targets.length === 0) {
    throw new Error('no device encryption keys found for either participant');
  }
  // The recipient must have at least one registered enc key, or the message would
  // be wrapped only to my own devices and they could never decrypt it. Surface a
  // distinguishable error so the UI can tell the user instead of silently waiting.
  if (!targets.some((t) => t.target === recipient)) {
    throw new Error('RECIPIENT_NO_ENC_KEYS');
  }
  const convKey = randomConvKey();
  // The key's establishment time: identical in every wrap of this key (§8.2.3).
  const keyTs = Date.now();
  const { wrappedTo: wrapped, refused } = await wrapMyKeyToTargets(
    ctx, conversationId, convIdHex, recipient, convKey, keyTs, epoch, targets, { requireRecipient: true },
  );
  if (!wrapped.some((t) => t.target === recipient)) {
    // Every device of the recipient needs an app update: a message under this
    // key could never be read.
    convKey.fill(0);
    // A node refusing the wraps as classic is its own error.
    throw new Error(refused > 0 ? 'KEY_WRAP_PQ_REQUIRED' : 'RECIPIENT_NEEDS_UPDATE');
  }
  if (!ctxCurrent(ctx)) {
    convKey.fill(0);
    throw new Error('account changed before the key was kept');
  }
  // A concurrent send may already have adopted this epoch as a send key — the
  // winner of the first-write-wins race; ours lost. Keep the held one: caching
  // ours over it would send under a key nobody else holds (round-6 W1).
  const heldSend = sendable.has(cacheKey(convIdHex, epoch, ctx.wallet)) ? convKeys.get(cacheKey(convIdHex, epoch, ctx.wallet)) : undefined;
  if (heldSend) {
    convKey.fill(0);
    e2elog('establish: epoch already held as a send key — using it', { convIdHex, epoch });
    return { key: heldSend, epoch };
  }
  if (convKeys.has(cacheKey(convIdHex, epoch, ctx.wallet))) {
    // Held but not a send key: a restore imported it during the publish (round 9).
    convKey.fill(0);
    throw new Error('DM epoch already held locally — retry');
  }
  cacheConvKey(cacheKey(convIdHex, epoch, ctx.wallet), convKey, ctx.generation);
  if (currentSwitchGeneration() === ctx.generation) convKeyTs.set(cacheKey(convIdHex, epoch, ctx.wallet), keyTs);
  const confirmed = await fetchConvKey(ctx, conversationId, convIdHex, ctx.wallet, epoch);
  // Sendable only now: a lost FWW race above still adopts the node's key.
  if (ctxCurrent(ctx)) sendable.add(cacheKey(convIdHex, epoch, ctx.wallet));
  if (typeof confirmed !== 'string' && confirmed.epoch === epoch && !bytesEq(confirmed.key, convKey)) {
    e2elog('establish: adopted node FWW key (local lost the race)', { convIdHex, epoch });
    return { key: confirmed.key, epoch };
  }
  e2elog('establish: published', { convIdHex, epoch, deviceCount: targets.length });
  return { key: convKey, epoch };
}

/** Highest epoch the node has for `author`'s key in this conversation (0 = none). */
async function latestEpochFor(
  ctx: DeviceCtx, conversationId: Uint8Array, convIdHex: string, author: string,
): Promise<number> {
  const r = await fetchConvKey(ctx, conversationId, convIdHex, author);
  return typeof r === 'string' ? 0 : r.epoch;
}

/** At most this many own devices are read for {@link latestOwnEpoch}. */
const MAX_OWN_DEVICES = 16;

/**
 * Highest epoch of MY key held in ANY of my own devices' slots (protocol
 * §8.2.3: "for EACH own device_id … never mints at an epoch any own slot
 * already holds") — not just this device's slot. A slot that can't be read
 * aborts the mint (fail closed).
 */
async function latestOwnEpoch(ctx: DeviceCtx, convIdHex: string): Promise<number> {
  let devices: string[];
  try {
    const { keys } = await withRetry(() => getClient().getEncKeys(ctx.wallet), 'fetch own enc keys');
    devices = [...new Set(keys.map((k) => (k.device_id ?? '').toLowerCase()))]
      .filter((d) => /^[0-9a-f]{64}$/.test(d) && d !== ctx.deviceId.toLowerCase())
      .slice(0, MAX_OWN_DEVICES);
  } catch (e) {
    // Fail closed: without the own device list, minting at best+1 could
    // collide with an epoch another own device already established (two
    // keys, one epoch). Abort; the caller retries.
    throw new Error(`own device list unavailable, cannot pick a fresh epoch: ${e instanceof Error ? e.message : String(e)}`);
  }
  // Raw slot reads (THIS device included): the epoch counts whether or not the
  // key unwraps here. A slot that is truly empty answers `epoch: null` (→ 0);
  // a failed read throws — counting it as 0 could mint at an epoch that slot
  // already holds (round-3 W1).
  const epochs = await Promise.all([ctx.deviceId.toLowerCase(), ...devices].map(async (d) => {
    const r = await withRetry(() => getClient().getKeyEnvelope(convIdHex, d, ctx.wallet), 'fetch own key slot');
    const e = r.envelope?.epoch ?? r.epoch;
    return typeof e === 'number' && Number.isSafeInteger(e) && e > 0 ? e : 0;
  }).concat(ownMaxOnNode(convIdHex)));
  return Math.max(0, usedEpochs.get(convIdHex) ?? 0, ...epochs);
}

/** The node's highest epoch of MY key over ALL my devices, revoked or no longer
 *  listed ones included (l2-node 0.157.0+). An older node (no endpoint) gives 0,
 *  so only the slot reads count; any other failure aborts the mint. */
async function ownMaxOnNode(convIdHex: string): Promise<number> {
  try {
    return (await withRetry(() => getClient().getKeyMaxEpoch(convIdHex), 'fetch own key max epoch')) ?? 0;
  } catch (e) {
    if (e instanceof KeyMaxEpochUnsupportedError) return 0;
    throw e;
  }
}

/** Attempts to find an epoch that no other own device takes at the same time. */
const MAX_EPOCH_ATTEMPTS = 3;

/**
 * Establish MY key at a fresh epoch: above everything the node and this device know of
 * either side, and `floor`. Every own key this device holds counts, decrypt-only ones too:
 * minting at a vault-restored epoch would strand that key's history (round-8 W).
 *
 * If another own device delivers a key with the same epoch at that moment, both notice
 * (l2-node 0.167.0) and try again after a random time.
 */
async function establishFresh(
  ctx: DeviceCtx, conversationId: Uint8Array, convIdHex: string, recipient: string, floor = 0,
): Promise<{ key: Uint8Array; epoch: number }> {
  for (let attempt = 1; ; attempt++) {
    const [mine, theirs] = await Promise.all([
      latestOwnEpoch(ctx, convIdHex),
      latestEpochFor(ctx, conversationId, convIdHex, recipient),
    ]);
    const local = cachedLatest(convIdHex, ctx.wallet)?.epoch ?? 0;
    const epoch = Math.max(mine, theirs, local, floor) + 1;
    try {
      return await establishMyKey(ctx, conversationId, convIdHex, recipient, epoch);
    } catch (e) {
      if (!(e instanceof EpochTakenError) || attempt >= MAX_EPOCH_ATTEMPTS) throw e;
      e2elog('establish: epoch taken by another own device, trying the next', { convIdHex, epoch });
      await new Promise<void>((r) => setTimeout(r, 100 + Math.random() * 400 * attempt));
    }
  }
}

/**
 * Re-key the conversation with a clean epoch bump (max(myLatest,peerLatest)+1).
 * A fresh epoch has no prior envelopes, so one establish wins FWW on EVERY device
 * → one consistent key (escapes a corrupted epoch). BOTH participants must re-key.
 */
export async function reKeyConversation(
  recipient: string,
): Promise<{ epoch: number } | null> {
  const ctx = await deviceCtx();
  if (!ctx) return null;
  const conversationId = computeConversationId(ctx.wallet, recipient);
  const convIdHex = toHex(conversationId);
  // Never run beside another establish for this conversation (two keys at one
  // epoch would split across devices): wait until none is in flight, then
  // register this one in the same map with no await in between (round-10 N2).
  for (let p = establishing.get(convIdHex); p; p = establishing.get(convIdHex)) await p.catch(() => undefined);
  const run = establishFresh(ctx, conversationId, convIdHex, recipient);
  establishing.set(convIdHex, run);
  try {
    const res = await run;
    e2elog('reKey: bumped epoch', { convIdHex, to: res.epoch });
    return { epoch: res.epoch };
  } finally {
    if (establishing.get(convIdHex) === run) establishing.delete(convIdHex);
  }
}

/** Last reconcile time per `${convIdHex}:${epoch}` — throttles the getEncKeys
 *  round-trip so coverDevices can run on send AND on each incoming DM. */
const lastCoverMs = new Map<string, number>();
const COVER_THROTTLE_MS = 10_000;

/** Cover late/newly-registered devices: wrap MY existing `convKey` to any current
 *  device we haven't wrapped to yet this epoch. Closes the "device joined after
 *  establishment → waits forever" gap. Re-runnable (throttled ~10 s); FWW + the
 *  wrappedToDevices set make re-wraps to covered devices no-ops. */
async function coverDevices(
  ctx: DeviceCtx, conversationId: Uint8Array, convIdHex: string,
  recipient: string, convKey: Uint8Array, epoch: number,
): Promise<void> {
  const k = wrappedSetKey(convIdHex, epoch);
  if (superseded.has(k)) return;
  const running = covering.get(k);
  if (running) return running;
  const now = Date.now();
  if (now - (lastCoverMs.get(k) ?? 0) < COVER_THROTTLE_MS) return;
  lastCoverMs.set(k, now);
  const run = coverNow(ctx, conversationId, convIdHex, recipient, convKey, epoch).finally(() => {
    if (covering.get(k) === run) covering.delete(k);
  });
  covering.set(k, run);
  return run;
}

/** The work of {@link coverDevices}. Never throws. */
async function coverNow(
  ctx: DeviceCtx, conversationId: Uint8Array, convIdHex: string,
  recipient: string, convKey: Uint8Array, epoch: number,
): Promise<void> {
  const k = wrappedSetKey(convIdHex, epoch);
  let targets: Target[] = [];
  try {
    let keyTs = convKeyTs.get(cacheKey(convIdHex, epoch, ctx.wallet));
    if (keyTs === undefined) {
      // A key restored from the vault carries no key_ts: read it from our own
      // slot's wrap (fetchConvKey records it). Without one the key is never
      // re-wrapped — the next send establishes a fresh epoch instead.
      await fetchConvKey(ctx, conversationId, convIdHex, ctx.wallet, epoch);
      keyTs = convKeyTs.get(cacheKey(convIdHex, epoch, ctx.wallet));
      if (keyTs === undefined) {
        e2elog('coverDevices: key_ts of my key unknown — not re-wrapping', { convIdHex, epoch });
        return;
      }
    }
    targets = await getConvTargets(ctx, recipient);
    const done = wrappedToDevices.get(k) ?? new Set<string>();
    const missing = targets.filter((t) => !done.has(coveredName(t)));
    if (missing.length > 0) {
      const { wrappedTo } = await wrapMyKeyToTargets(ctx, conversationId, convIdHex, recipient, convKey, keyTs, epoch, missing);
      e2elog('covered late devices', { convIdHex, epoch, count: wrappedTo.length, skipped: missing.length - wrappedTo.length });
    }
  } catch (e) {
    const msg = (e as Error)?.message ?? '';
    // A key_ts ahead of this clock (another own device's clock runs ahead), or
    // a node that disagrees on activation, fails the same way every time:
    // keep the throttle, never loop.
    const name = (e as Error)?.name;
    if (!/keyTs must not be in the future/.test(msg) && name !== 'PqNodeMismatchError' && name !== 'PqNodeNeedsUpdateError') {
      lastCoverMs.set(k, 0); // failed — allow an immediate retry on the next trigger
    }
    e2elog('coverDevices skipped', { err: msg });
  }
  if (superseded.has(k) && ctxCurrent(ctx)) {
    const got = wrappedToDevices.get(k);
    if (!targets.some((t) => t.target === recipient && got?.has(coveredName(t)))) unreadable.add(k);
  }
}

/**
 * Ensure MY conv_key is wrapped to all of `recipient`'s CURRENT devices — call on an
 * incoming DM so a peer device that joined after my key was established gets my key
 * without an app reload. No-op if I have no key for this conversation yet.
 */
export async function coverPeerDevices(recipient: string): Promise<void> {
  const ctx = await deviceCtx();
  if (!ctx) return;
  const conversationId = computeConversationId(ctx.wallet, recipient);
  const convIdHex = toHex(conversationId);
  // Send keys only: never wrap a node-served own key this device has not
  // adopted for sending (round-6 N2) — it covers on its next send instead.
  const entry = cachedLatest(convIdHex, ctx.wallet, true);
  if (entry) await coverDevices(ctx, conversationId, convIdHex, recipient, entry.key, entry.epoch);
}

/** `missing` = not delivered yet (retry); `corrupt` = present but unwrap failed (error). */
type FetchResult = { key: Uint8Array; epoch: number } | 'missing' | 'corrupt';

/** Fetch + unwrap author `author`'s `conv_key` for a scope/epoch, addressed to my device. */
async function fetchConvKey(
  ctx: DeviceCtx,
  conversationId: Uint8Array,
  convIdHex: string,
  author: string,
  epoch?: number,
): Promise<FetchResult> {
  let resp;
  try {
    resp = await withRetry(() => getClient().getKeyEnvelope(convIdHex, ctx.deviceId, author, epoch), 'fetch key envelope');
  } catch (e) {
    e2elog('fetchConvKey: network error → missing', { author, epoch, deviceId: ctx.deviceId, err: (e as Error)?.message });
    return 'missing';
  }
  if (!resp.envelope) {
    e2elog('fetchConvKey: no envelope → waiting', { author, epoch, deviceId: ctx.deviceId });
    return 'missing';
  }
  try {
    const env = resp.envelope;
    const ep = resp.epoch ?? env.epoch;
    // The node must answer with a sane epoch, the one we asked for, and the one
    // the wrap itself carries (round-6 N1).
    if (typeof ep !== 'number' || !Number.isSafeInteger(ep) || ep <= 0 || ep > MAX_DM_EPOCH || env.epoch !== ep || (epoch !== undefined && ep !== epoch)) {
      e2elog('fetchConvKey: epoch mismatch → corrupt', { author, epoch, served: ep });
      return 'corrupt';
    }
    // Dispatch on wrap_alg (absent = classic, 1 = X-Wing); never falls back.
    // A hybrid wrap key binds scope, kind, epoch and OUR device id.
    const key = await unwrapForThisDevice(
      ctx,
      {
        ephPub: fromHex(env.eph_pub),
        nonce: fromHex(env.nonce),
        wrapped: fromHex(env.wrapped),
        wrapAlg: env.wrap_alg ?? null,
        kemCt: typeof env.kem_ct === 'string' ? fromHex(env.kem_ct) : null,
      },
      { keyScope: conversationId, scopeKind: KeyScopeKind.DM, epoch: env.epoch, deviceId: ctx.deviceId },
    );
    // Never replace the bytes of a key this device sends under with node-served
    // ones (round-5 W1): keep ours, the node's copy is not author-verified.
    const heldSend = sendable.has(cacheKey(convIdHex, ep, author)) ? convKeys.get(cacheKey(convIdHex, ep, author)) : undefined;
    if (heldSend && !bytesEq(heldSend, key)) {
      e2elog('fetchConvKey: node served other bytes for a key this device sends under — kept ours', { author, epoch: ep });
      key.fill(0);
      return { key: heldSend, epoch: ep };
    }
    cacheConvKey(cacheKey(convIdHex, ep, author), key, ctx.generation);
    if (currentSwitchGeneration() === ctx.generation) {
      if (validKeyTs(env.key_ts)) convKeyTs.set(cacheKey(convIdHex, ep, author), env.key_ts);
      convKeyAlg.set(cacheKey(convIdHex, ep, author), env.wrap_alg ?? 0);
    }
    e2elog('fetchConvKey: unwrapped OK', { author, epoch: ep, deviceId: ctx.deviceId, wrapAlg: env.wrap_alg ?? 0 });
    return { key, epoch: ep };
  } catch (e) {
    // Envelope present but unwrap failed = wrap targeted a different enc_pub than
    // our local enc-priv (binding divergence) → "can't decrypt".
    e2elog('fetchConvKey: unwrap FAILED → corrupt', { author, epoch, deviceId: ctx.deviceId, err: (e as Error)?.message });
    return 'corrupt';
  }
}

/** Whether a key is still cached with the same bytes. A change of account wipes the bytes of all. */
const stillHeld = (convIdHex: string, wallet: string, held: { key: Uint8Array; epoch: number }): boolean => {
  const now = convKeys.get(cacheKey(convIdHex, held.epoch, wallet));
  return !!now && bytesEq(now, held.key);
};

/** How long a send waits for devices that still need its key. */
const COVER_BEFORE_SEND_MS = 2_000;
/** How long a send waits for a new key if the current one still serves. */
const NEW_KEY_BEFORE_SEND_MS = 8_000;

/** The result of `work`, or `undefined` if it takes longer than `ms`. The work goes on. */
async function withinMs<T>(work: Promise<T>, ms: number): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<undefined>((resolve) => { timer = setTimeout(() => resolve(undefined), ms); });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Before a send: give the key to devices that lack it, so that they can read the
 * message. A slow node does not hold up the send, the rest then happens in the
 * background. `true`: a device cannot get this key any more, a new one is needed.
 */
async function coverForSend(
  ctx: DeviceCtx, conversationId: Uint8Array, convIdHex: string,
  recipient: string, held: { key: Uint8Array; epoch: number },
): Promise<boolean> {
  // Also waits for a run that an incoming message started. Never throws.
  await withinMs(coverDevices(ctx, conversationId, convIdHex, recipient, held.key, held.epoch), COVER_BEFORE_SEND_MS);
  return superseded.has(wrappedSetKey(convIdHex, held.epoch));
}

/**
 * Ensure MY sending key for `recipient` (establishing it if first message).
 *
 * Returns `ctx.signer` alongside the key — NOT a signal for the caller to
 * independently re-fetch with `getSigner()`, which could by then belong to a
 * different account than the key just resolved. `null`/`'waiting'`-shaped
 * failure isn't used here (unlike the channel equivalent) because a DM key
 * either resolves or throws; a stale `ctx` at the final checkpoint throws the
 * same "device not ready" the caller already treats as retryable.
 */
export async function ensureConvKeyForSend(
  recipient: string,
): Promise<{ convKey: Uint8Array; epoch: number; conversationId: Uint8Array; signer: NonNullable<DeviceCtx['signer']> } | null> {
  const ctx = await deviceCtx();
  if (!ctx) return null;
  const conversationId = computeConversationId(ctx.wallet, recipient);
  const convIdHex = toHex(conversationId);

  // A key is used for sending only while its key_ts is known (every new wrap
  // of it must carry the same key_ts, §8.2.3). One restored from the vault
  // without it is first looked up in our own slot's wrap; if that has none
  // either (a pre-1.88 key), a fresh epoch is established below instead.
  //
  // Post-quantum activation (protocol §8.1.6 / §8.2.3, desktop 1.89.0): once
  // the activation has passed on the configured network, a key whose key_ts
  // predates it is not used for sending either (the DM PQ floor, re-checked on
  // every send): the next send moves to a fresh epoch, never staggered.
  const network = clientNetwork();
  const usableForSend = async (e: { key: Uint8Array; epoch: number }): Promise<boolean> => {
    const ck = cacheKey(convIdHex, e.epoch, ctx.wallet);
    if (!convKeyTs.has(ck)) await fetchConvKey(ctx, conversationId, convIdHex, ctx.wallet, e.epoch);
    const keyTs = convKeyTs.get(ck);
    if (keyTs === undefined) {
      e2elog('send: my key has no key_ts (pre-1.88) — establishing a fresh epoch', { convIdHex, epoch: e.epoch });
      return false;
    }
    if (pqRequiredAt(network, Date.now()) && keyPredatesPqActivation(network, keyTs)) {
      e2elog('send: my key predates the post-quantum activation — establishing a fresh epoch', { convIdHex, epoch: e.epoch });
      return false;
    }
    return true;
  };

  // `fallback`: a key that some device cannot get. The others can read a message with
  // it, so it still serves if no new one can be made right now.
  let fallback: { key: Uint8Array; epoch: number } | null = null;
  const cached = cachedLatest(convIdHex, ctx.wallet, true);
  if (cached && (await usableForSend(cached))) {
    if (!(await coverForSend(ctx, conversationId, convIdHex, recipient, cached))) {
      if (!ctxCurrent(ctx) || !stillHeld(convIdHex, ctx.wallet, cached)) return null;
      return { convKey: cached.key, epoch: cached.epoch, conversationId, signer: ctx.signer! };
    }
    if (!unreadable.has(wrappedSetKey(convIdHex, cached.epoch))) fallback = cached;
  }

  // No key this device may send under yet: my latest own slot (e.g. established
  // on another of my devices). Once this device holds a sendable key it never
  // adopts a newer one from the node — an unverified own-slot wrap could be
  // planted by the node; a pre-activation key leads to a fresh epoch instead,
  // above every own slot (read raw in latestOwnEpoch).
  const fetched: FetchResult = cached ? 'missing' : await fetchConvKey(ctx, conversationId, convIdHex, ctx.wallet);
  if (!cached && typeof fetched !== 'string' && (await usableForSend(fetched))) {
    if (ctxCurrent(ctx)) sendable.add(cacheKey(convIdHex, fetched.epoch, ctx.wallet));
    if (!(await coverForSend(ctx, conversationId, convIdHex, recipient, fetched))) {
      if (!ctxCurrent(ctx) || !stillHeld(convIdHex, ctx.wallet, fetched)) return null;
      return { convKey: fetched.key, epoch: fetched.epoch, conversationId, signer: ctx.signer! };
    }
    if (!unreadable.has(wrappedSetKey(convIdHex, fetched.epoch))) fallback = fetched;
  }

  // Establish at a FRESH epoch above anything either side has — never re-establish
  // an existing epoch (re-collides with a polluted epoch; read-back adopts a stale key).
  // While the current key serves, attempts that keep failing get rarer.
  let inflight = establishing.get(convIdHex);
  const paused = !!fallback && (newKeyFailures.get(convIdHex)?.until ?? 0) > Date.now();
  if (!inflight && !paused) {
    const started: Promise<{ key: Uint8Array; epoch: number }> = establishFresh(
      ctx, conversationId, convIdHex, recipient, typeof fetched === 'string' ? 0 : fetched.epoch,
    ).then((made) => {
      if (ctxCurrent(ctx)) newKeyFailures.delete(convIdHex);
      return made;
    }, (e) => {
      if (ctxCurrent(ctx)) {
        const count = (newKeyFailures.get(convIdHex)?.count ?? 0) + 1;
        newKeyFailures.set(convIdHex, { count, until: Date.now() + Math.min(5_000 * 2 ** count, 600_000) });
      }
      throw e;
    }).finally(() => {
      // Only clear OUR OWN entry: a stale establish (e.g. from before an account
      // round-trip) must not drop a newer one's dedupe (round-11 note).
      if (establishing.get(convIdHex) === started) establishing.delete(convIdHex);
    });
    inflight = started;
    establishing.set(convIdHex, inflight);
  }
  let res: { key: Uint8Array; epoch: number };
  if (fallback) {
    // Not made in time: the work goes on, and a later message uses the new key.
    const made = inflight && await withinMs(inflight.catch((e) => {
      e2elog('send: no new key', { convIdHex, err: (e as Error)?.message });
      return undefined;
    }), NEW_KEY_BEFORE_SEND_MS);
    if (!made) e2elog('send: using the current key', { convIdHex, epoch: fallback.epoch });
    res = made ?? fallback;
  } else {
    res = await inflight!;
  }
  // The account changed meanwhile, or changed and came back: the key bytes are wiped.
  if (!ctxCurrent(ctx) || !stillHeld(convIdHex, ctx.wallet, res)) return null;
  return { convKey: res.key, epoch: res.epoch, conversationId, signer: ctx.signer! };
}

/** Build a signed, encrypted DirectMessage envelope for `recipient`. `media` (P5)
 *  descriptors ride inside the ciphertext — the file bytes were encrypted +
 *  uploaded separately (see `mediaCrypto.encryptAndUploadFile`). */
export async function buildEncryptedDm(
  recipient: string,
  text: string,
  replyTo?: string,
  media?: MediaDescriptor[],
): Promise<Uint8Array> {
  const established = await ensureConvKeyForSend(recipient);
  if (!established) throw new Error('device not ready for encrypted DMs');
  return buildEncryptedDirectMessage(established.signer, {
    recipient,
    convKey: established.convKey,
    epoch: established.epoch,
    text,
    replyTo,
    media: media && media.length > 0 ? media : undefined,
  });
}

/**
 * Build a signed, encrypted `DirectMessageEdit` envelope. The new content is
 * sealed under the conversation's current `conv_key` (same path as a fresh DM),
 * so the node never sees the edited plaintext.
 */
export async function buildEncryptedDmEditEnvelope(
  recipient: string,
  msgId: string,
  text: string,
): Promise<Uint8Array> {
  const established = await ensureConvKeyForSend(recipient);
  if (!established) throw new Error('device not ready for encrypted DMs');
  return buildEncryptedDmEdit(established.signer, {
    recipient,
    msgId,
    convKey: established.convKey,
    epoch: established.epoch,
    content: text,
  });
}

interface RawDmPayload {
  conversation_id?: Uint8Array;
  content?: Uint8Array | string;
  nonce?: Uint8Array;
  key_epoch?: number;
}

export function toBytes(payload: number[] | Uint8Array | string): Uint8Array | null {
  if (typeof payload === 'string') {
    try {
      const bin = atob(payload);
      const b = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i);
      return b;
    } catch {
      return null;
    }
  }
  return payload instanceof Uint8Array ? payload : new Uint8Array(payload);
}

/** Display outcome for a DM message. `media` (P5) carries decrypted-attachment
 *  descriptors that ride inside the ciphertext — only present on decrypted kinds. */
export type DmDisplay =
  | { kind: 'text'; text: string; media?: MediaDescriptor[] }
  | { kind: 'plain'; text: string; media?: MediaDescriptor[] }
  | { kind: 'waiting' }
  | { kind: 'error' };

/** Decrypt a DM message for rendering. `author` is the message sender — we fetch
 * THAT author's key. Plaintext (optimistic local / legacy key_epoch 0) passes through. */
export async function decryptDmMessage(
  payload: number[] | Uint8Array | string,
  author?: string,
): Promise<DmDisplay> {
  const bytes = toBytes(payload);
  if (!bytes) {
    e2elog('decode: toBytes failed', { payloadType: Array.isArray(payload) ? 'array' : typeof payload });
    return { kind: 'error' };
  }
  let decoded: RawDmPayload;
  try {
    decoded = decode(bytes) as RawDmPayload;
  } catch (e) {
    e2elog('decode: msgpack failed', { byteLen: bytes.length, err: (e as Error)?.message });
    return { kind: 'error' };
  }
  if (typeof decoded.content === 'string') return { kind: 'plain', text: decoded.content };

  // An EDITED DM's payload is re-encoded server-side with rmp_serde, which emits
  // `Vec<u8>` / `[u8;N]` as msgpack ARRAYS (not `bin`), so @msgpack/msgpack yields
  // `number[]` here — not `Uint8Array`. A fresh DM arrives as `bin` → `Uint8Array`.
  // Coerce so an edited DM decrypts exactly like a never-edited one.
  const asBytes = (v: unknown): Uint8Array | null =>
    v instanceof Uint8Array ? v : Array.isArray(v) ? Uint8Array.from(v as number[]) : null;
  const contentBytes = asBytes(decoded.content);

  if ((decoded.key_epoch ?? 0) === 0) {
    if (contentBytes) {
      try {
        return { kind: 'plain', text: new TextDecoder().decode(contentBytes) };
      } catch {
        return { kind: 'error' };
      }
    }
    e2elog('decode: legacy epoch0 but content not bytes', { contentType: typeof decoded.content });
    return { kind: 'error' };
  }
  const nonceBytes = asBytes(decoded.nonce);
  if (!contentBytes || !nonceBytes) {
    e2elog('decode: content/nonce not bytes', {
      keyEpoch: decoded.key_epoch ?? null,
      contentType: contentBytes ? 'bytes' : typeof decoded.content,
      nonceType: nonceBytes ? 'bytes' : typeof decoded.nonce,
    });
    return { kind: 'error' };
  }
  const conversationId = asBytes(decoded.conversation_id);
  if (!conversationId) {
    e2elog('decode: conversation_id not bytes', { convIdType: typeof decoded.conversation_id });
    return { kind: 'error' };
  }
  const epoch = decoded.key_epoch ?? 1;
  const convIdHex = toHex(conversationId);

  const ctx = await deviceCtx();
  if (!ctx) return { kind: 'waiting' };
  const keyAuthor = author ?? ctx.wallet;

  const open = (k: Uint8Array): DmDisplay | null => {
    try {
      const pt = decryptDmContent(k, conversationId, epoch, contentBytes, nonceBytes);
      return { kind: 'text', text: pt.text, media: pt.media };
    } catch {
      return null;
    }
  };
  const name = cacheKey(convIdHex, epoch, keyAuthor);
  const openWithFurther = (): DmDisplay | null => {
    for (const k of furtherKeys(convKeys, name)) {
      const read = open(k);
      if (read) return read;
    }
    return null;
  };

  let key = convKeys.get(name);
  if (!key) {
    const read = openWithFurther();
    if (read) return read;
    const fetched = await fetchConvKey(ctx, conversationId, convIdHex, keyAuthor, epoch);
    if (fetched === 'missing') {
      // The node has no envelope for my device at this epoch (e.g. history wrapped
      // only to a prior device). Pull the wallet-encrypted vault in the background;
      // the next decrypt retry finds the restored key.
      requestVaultRestore();
      return { kind: 'waiting' };
    }
    if (fetched === 'corrupt') return { kind: 'error' };
    key = fetched.key;
  }
  const read = open(key) ?? openWithFurther();
  if (read) return read;
  e2elog('decrypt: no key fits', { author: keyAuthor, epoch });
  return { kind: 'error' };
}

/**
 * One-shot E2E self-check for support/debugging. Run in the devtools console:
 *   await window.__ogmaraE2E()                  // my binding only
 *   await window.__ogmaraE2E('klv1…peer')       // + this conversation
 * Reads/derives public material only — no secrets are printed.
 */
export async function e2eSelfCheck(peer?: string): Promise<Record<string, unknown>> {
  const report: Record<string, unknown> = {};
  const ctx = await deviceCtx();
  if (!ctx) {
    report.error = 'device not ready (no signer/wallet) — not logged in?';
    // eslint-disable-next-line no-console
    console.warn('[e2e] self-check:', report);
    return report;
  }
  const localEncPub = encPublicKeyHex(ctx.encPriv);
  report.wallet = ctx.wallet;
  report.deviceId = ctx.deviceId;
  report.localEncPub = localEncPub;
  // Post-quantum (desktop 1.88.0): prefixes only, never a full key.
  const localKem = ctx.kemSeed ? kemPublicKeyHex(ctx.kemSeed) : null;
  report.localKemPub = localKem ? `${localKem.slice(0, 16)}…` : '❌ no device KEM key';
  report.configuredNetwork = clientNetwork();
  try {
    const st = await nodePqState();
    report.nodePq = { ...st, pqRequired: pqRequiredAt(clientNetwork(), Date.now()) };
  } catch (e) {
    report.nodePq = `⚠️ ${(e as Error)?.message}`;
  }

  try {
    const { keys } = await getClient().getEncKeys(ctx.wallet);
    const mine = keys.find((k) => (k.device_id ?? '').toLowerCase() === ctx.deviceId.toLowerCase());
    report.registryEntries = keys.map((k) => ({
      device_id: k.device_id, enc_pub: k.enc_pub,
      thisDevice: (k.device_id ?? '').toLowerCase() === ctx.deviceId.toLowerCase(),
      claimVersion: k.claim_version ?? 1,
      kemPub: typeof k.kem_pub === 'string' ? `${k.kem_pub.slice(0, 16)}…` : null,
      kemBound: k.kem_bound === true,
      kemIsMine: !!localKem && typeof k.kem_pub === 'string' && k.kem_pub.toLowerCase() === localKem,
    }));
    report.bindingVerdict = !mine
      ? '❌ MY device_id is NOT in the registry — binding never landed (peers can\'t wrap to me)'
      : (mine.enc_pub ?? '').toLowerCase() === localEncPub.toLowerCase()
        ? '✓ binding OK (registry enc_pub matches local)'
        : `❌ DIVERGENCE: registry enc_pub=${mine.enc_pub} ≠ local=${localEncPub} → "can't decrypt"; re-login to self-heal`;
  } catch (e) {
    report.bindingVerdict = `⚠️ couldn't read registry: ${(e as Error)?.message}`;
  }

  if (peer) {
    const conversationId = computeConversationId(ctx.wallet, peer);
    const convIdHex = toHex(conversationId);
    report.peer = peer;
    report.conversationId = convIdHex;
    try {
      const { keys } = await getClient().getEncKeys(peer);
      report.peerDevices = keys.map((k) => `${k.device_id}/${k.enc_pub}`);
    } catch (e) {
      report.peerDevices = `⚠️ ${(e as Error)?.message}`;
    }
    const mineFetch = await fetchConvKey(ctx, conversationId, convIdHex, ctx.wallet);
    const peerFetch = await fetchConvKey(ctx, conversationId, convIdHex, peer);
    const verdict = (r: typeof mineFetch) =>
      r === 'missing' ? '❌ MISSING (no envelope for my device → "waiting for key")'
        : r === 'corrupt' ? '❌ CORRUPT (envelope found but unwrap failed → "can\'t decrypt")'
          : `✓ OK (epoch ${r.epoch})`;
    const alg = (r: typeof mineFetch, author: string) =>
      typeof r === 'string' ? '' : ` wrap_alg=${convKeyAlg.get(cacheKey(convIdHex, r.epoch, author)) ?? '?'}`;
    report.myKey = verdict(mineFetch) + alg(mineFetch, ctx.wallet);
    report.peerKey = verdict(peerFetch) + alg(peerFetch, peer);

    // Probe the ACTUAL stored messages: payload shape + decode + decrypt outcome.
    // Catches failures BEFORE any key fetch (msgpack/shape) — which is why
    // "can't decrypt" can appear with no [e2e] crypto logs.
    try {
      const resp = await getClient().getDmMessages(peer);
      const msgs = ((resp as { messages?: unknown[] }).messages || []).slice(-3);
      report.recentMessages = [];
      for (const m of msgs as Array<{ payload: unknown; author?: string }>) {
        const entry: Record<string, unknown> = {
          author: m.author,
          payloadType: Array.isArray(m.payload) ? 'array' : typeof m.payload,
        };
        const bytes = toBytes(m.payload as never);
        if (!bytes) {
          entry.decode = '❌ toBytes failed';
        } else {
          entry.byteLen = bytes.length;
          try {
            const d = decode(bytes) as RawDmPayload;
            entry.keyEpoch = d.key_epoch ?? null;
            entry.contentType = d.content instanceof Uint8Array ? 'bytes' : typeof d.content;
            entry.hasNonce = d.nonce instanceof Uint8Array;
            entry.hasConvId = d.conversation_id instanceof Uint8Array;
          } catch (e) {
            entry.decode = `❌ decode error: ${(e as Error)?.message}`;
          }
        }
        entry.decryptResult = (await decryptDmMessage(m.payload as never, m.author)).kind;
        (report.recentMessages as unknown[]).push(entry);
      }
    } catch (e) {
      report.recentMessages = `⚠️ ${(e as Error)?.message}`;
    }
  }

  // Channel keys unwrapped recently: 0 = classic, 1 = X-Wing hybrid (prefixes only).
  report.channelWrapAlgs = channelWrapAlgs();
  // eslint-disable-next-line no-console
  console.info('[e2e] self-check', report);
  return report;
}

if (typeof window !== 'undefined') {
  const w = window as unknown as {
    __ogmaraE2E?: typeof e2eSelfCheck;
    __ogmaraE2EReKey?: typeof reKeyConversation;
  };
  w.__ogmaraE2E = e2eSelfCheck;
  w.__ogmaraE2EReKey = reKeyConversation; // __ogmaraE2EReKey('<peer>') — clean epoch bump
}
