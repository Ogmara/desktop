/**
 * Account-safe core of the E2E key-recovery vault flows (restore + backup),
 * with every side effect injected so the rules are testable under
 * `node --test` (keyVaultCore.test.ts, keyVaultController.test.ts).
 * keyVault.ts wires the Tauri-bound API client, the built-in vault signer,
 * the crypto caches, settings and timers into it.
 *
 * Mirrors web `src/lib/keyVaultCore.ts` (0.84.0) — same types, function names
 * and semantics — minus the external-wallet signature verification: desktop
 * only has the built-in signer, and the backup key is derived by
 * `signMessageAs(wallet, …)`, which refuses to sign as any other account.
 *
 * Why (desktop 1.82.0): a restore in flight across an account switch used to
 * import account A's DM/channel keys into the shared key caches now serving
 * B, or — if the decrypt failed — mark restore `done` for B's session. Rule:
 * capture the account (wallet + switch generation) at the start and re-check
 * after EVERY await and before every write. A stale run never imports, never
 * publishes, and never reports a terminal result. A backup key is always
 * tagged with the wallet it was derived FOR, and an in-flight derivation is
 * never handed to a caller asking for another wallet.
 *
 * Why (desktop 1.84.0): the remote vault is one last-write-wins record per
 * wallet, so ANY publish replaces it everywhere. Rule: never overwrite the
 * remote vault unless THIS session, for THIS wallet and switch generation,
 * either
 *  (1) opened the remote vault with this wallet's own backup key,
 *  (2) confirmed it verifiably empty — a real 404 AND no local
 *      `keyVaultSeen` marker for this wallet (a 404 from a node that never
 *      received the vault by gossip is otherwise indistinguishable), or
 *  (3) the user explicitly confirmed "Replace backup".
 * An `open` failure under our own key (wrong-key blob, corruption, a future
 * `format_version`) is `blocked: 'unreadable'`, not terminal `done`.
 * A key zeroed by a session clear while a run held it is never used to open
 * or seal ({@link usable}): an all-zero key would turn a perfectly readable
 * vault into `unreadable`, or seal a blob nobody can open.
 * Remaining gap: a fresh device (no marker) on a node without a copy can't be
 * told apart from a brand-new user until the node backfills vaults.
 */

/** Who the flow belongs to. */
export interface AccountStamp {
  wallet: string;
  generation: number;
}

/** A backup key together with the wallet it was derived for (by that wallet's own signer). */
export interface OwnedKey {
  key: Uint8Array;
  wallet: string;
  /**
   * The vault v2 SIG-slot KEK derived from the SAME signature (desktop 1.88.0,
   * clients §8.5.1 "One signature, two KEKs").
   */
  v2Kek?: Uint8Array;
}

/** @deprecated Former name of {@link OwnedKey} (desktop 1.82.0); same shape. */
export type BackupKey = OwnedKey;

/** The active account, as read now. */
export interface AccountDeps {
  /** `walletAddress()` now. */
  currentWallet(): string | null;
  /** `currentSwitchGeneration()` now. */
  generation(): number;
}

export interface VaultCoreDeps extends AccountDeps {
  /** Derive/return the backup key for the wallet active now (or null). */
  ensureBackupKey(): Promise<OwnedKey | null>;
  log(step: string, data?: Record<string, unknown>): void;
}

/** The v1 restore result class the vault v2 first-mint rule reads (clients §8.5.1, D34). */
export type V1RestoreClass = 'empty' | 'readable' | 'other';

/**
 * Vault v2 hooks (desktop 1.88.0, same contract as web 0.88.0). The v2 engine
 * keeps its own state; v1 never sets it (and the other way round), except
 * that the v2 MINT decision waits for this session's v1 restore class.
 */
export interface VaultV2Hooks {
  /** Restore v2 (fetch → open → merge). Called before the v1 fetch; never throws. */
  restore(): Promise<void>;
  /** The v1 restore of `stamp`'s account finished as `v1` (not called for a stale run). */
  afterV1(stamp: AccountStamp, v1: V1RestoreClass): void;
  /**
   * Re-read, merge, seal and publish v2, then read it back and open it.
   * Called after the v1 remote merge and before the v1 seal: `failed` stops
   * the v1 publish, `stale` aborts, `ok` / `skip` continue with v1.
   */
  publish(): Promise<'ok' | 'skip' | 'failed' | 'stale'>;
  /** v2 holds a vault root key for the active account, so it can publish on its own while v1 is blocked. */
  ready(): boolean;
}

export interface RestoreDeps<Resp, Keyring> extends VaultCoreDeps {
  /** Vault v2 alongside v1 (desktop 1.88.0). */
  v2?: VaultV2Hooks;
  /** GET the remote vault; `null` only on a true 404; throws on transient errors. */
  fetchVault(): Promise<Resp | null>;
  /** Decrypt (throws on auth failure / corrupt blob / unsupported format). */
  open(key: Uint8Array, resp: Resp): Keyring;
  /**
   * Merge into the in-memory key caches, for the account `generation` captured
   * at the start of the run (a keyring may throw for an outdated one).
   */
  importKeys(keyring: Keyring, generation: number): Record<string, unknown>;
  /**
   * Whether this device has ever opened or published `wallet`'s vault
   * (`keyVaultSeen`). `null` = can't tell right now (storage not pointed at
   * `wallet`); the restore then stays retryable instead of guessing.
   */
  seenMarker(wallet: string): boolean | null;
  /** Record that `wallet`'s vault exists (after an open or a publish). */
  markSeen(wallet: string): void;
}

export interface PublishDeps<Sealed, Keyring, Resp = unknown> extends VaultCoreDeps {
  /**
   * GET the remote vault (`null` only on a true 404). Re-read before EVERY
   * seal: the vault is one last-write-wins record, so sealing without merging
   * the remote first would overwrite keys another device added since.
   */
  fetchVault(): Promise<Resp | null>;
  /** Decrypt (throws on auth failure / corrupt blob / unsupported format). */
  open(key: Uint8Array, resp: Resp): Keyring;
  /** Merge into the in-memory key caches for the captured `generation`. */
  importKeys(keyring: Keyring, generation: number): Record<string, unknown>;
  /**
   * `keyVaultSeen` for `wallet` (see `RestoreDeps.seenMarker`): a 404 before
   * the seal for a wallet whose vault this device has seen is `missing`,
   * never a first backup; `null` (unreadable now) sends nothing.
   */
  seenMarker(wallet: string): boolean | null;
  /**
   * Snapshot of the current keyring for the captured `generation`. May THROW
   * when the keyring refuses to export (too large for the vault, more
   * uninterpretable entries than it can keep, outdated account): the publish
   * is then `paused` / `stale`, never treated as backed up.
   */
  snapshot(generation: number): Keyring;
  /**
   * Why a throwing `snapshot` refused: `'stale'` (outdated account) or a
   * reason to surface as "backup paused" (default `'error'`).
   */
  snapshotRefusal?(e: unknown): PauseReason | 'stale';
  /**
   * TWO-STEP export: called with the snapshot ONLY after the node accepted
   * the sealed vault (keyVault.ts redeems the keyring's `commitExport` token,
   * marking those keys persisted). A failed / stale publish commits nothing.
   */
  commit?(keyring: Keyring): void;
  /** Cheap emptiness check before deriving a key (no export built). Default: snapshot + `isEmpty`. */
  quickEmpty?(): boolean;
  isEmpty(keyring: Keyring): boolean;
  seal(key: Uint8Array, keyring: Keyring): Sealed;
  publish(sealed: Sealed): Promise<void>;
  /** Whether overwriting the remote vault is allowed NOW (restore `done` for this account). */
  canPublish(): boolean;
  /** Record that `wallet`'s vault exists (after a successful publish). */
  markSeen(wallet: string): void;
  /** Vault v2 alongside v1 (desktop 1.88.0): published (and read back) before the v1 seal. */
  v2?: VaultV2Hooks;
}

/** Capture the active account, or null when signed out. */
export function stampAccount(deps: AccountDeps): AccountStamp | null {
  const wallet = deps.currentWallet();
  return wallet ? { wallet, generation: deps.generation() } : null;
}

/** Whether `stamp` still describes the active account. */
export function stampStillCurrent(deps: AccountDeps, stamp: AccountStamp): boolean {
  return deps.currentWallet() === stamp.wallet && deps.generation() === stamp.generation;
}

/**
 * Whether `owned` may be used to open/seal for `wallet` right now: it belongs
 * to `wallet` and has not been zeroed by a session clear (`clear()` fills the
 * cached key with zeros while a run may still hold a reference to it).
 * Same check as mobile `keyVaultCore.ts`.
 */
export function usable(owned: OwnedKey | null, wallet: string): owned is OwnedKey {
  return !!owned && owned.wallet === wallet && owned.key.length > 0 && owned.key.some((b) => b !== 0);
}

/**
 * Outcome of a restore attempt:
 *  - `done`       — terminal FOR `stamp`'s account: restored with this
 *                   wallet's own key, or verifiably empty (404 and no marker)
 *  - `unreadable` — the remote exists but our own key can't open it; never
 *                   overwrite it without the user's confirmation
 *  - `missing`    — 404, but this device has seen this wallet's vault before:
 *                   the node is missing a copy, it is not empty
 *  - `idle`       — retry on the next trigger (no key, declined, transient
 *                   fetch, marker state unknown, key zeroed meanwhile)
 *  - `stale`      — the account changed mid-flight; nothing was written, and
 *                   the caller must not touch the (new account's) state
 */
export type RestoreOutcome = 'done' | 'unreadable' | 'missing' | 'idle' | 'stale';

export async function runRestore<Resp, Keyring>(deps: RestoreDeps<Resp, Keyring>): Promise<RestoreOutcome> {
  const stamp = stampAccount(deps);
  if (!stamp) return 'idle';
  const stale = () => !stampStillCurrent(deps, stamp);

  const owned = await deps.ensureBackupKey();
  if (stale()) return 'stale';
  if (!owned) return 'idle';
  if (owned.wallet !== stamp.wallet) return 'idle'; // key belongs to another wallet

  // Vault v2 first (clients §8.5.1: fetch v2 → open → fetch v1 → merge); its
  // state is its own and it never throws.
  if (deps.v2) {
    await deps.v2.restore();
    if (stale()) return 'stale';
  }
  const v1Done = (cls: V1RestoreClass) => deps.v2?.afterV1(stamp, cls);

  let resp: Resp | null;
  try {
    resp = await deps.fetchVault();
  } catch (e) {
    if (stale()) return 'stale';
    deps.log('keyvault: restore fetch failed (will retry)', { err: (e as Error)?.message });
    v1Done('other');
    return 'idle';
  }
  if (stale()) return 'stale';

  if (!resp) {
    // A 404 is only "empty" if this device never saw a vault for the wallet:
    // vaults replicate by live gossip only, so a node that joined after the
    // last publish answers 404 for a vault that exists elsewhere.
    const seen = deps.seenMarker(stamp.wallet);
    if (seen === null) {
      v1Done('other');
      return 'idle';
    }
    if (seen) {
      deps.log('keyvault: node has no copy of a vault this device has seen');
      v1Done('other');
      return 'missing';
    }
    v1Done('empty');
    return 'done';
  }

  // After the last await: a session clear may have zeroed the key we hold.
  // Opening with zeros would misreport a readable vault as `unreadable`.
  if (!usable(owned, stamp.wallet)) return 'idle';
  let keyring: Keyring;
  try {
    keyring = deps.open(owned.key, resp);
  } catch (e) {
    // Re-check before blocking: a failure for a key/blob of another account
    // must not decide anything for the CURRENT account.
    if (stale()) return 'stale';
    deps.log('keyvault: remote vault unreadable under own key', { err: (e as Error)?.message });
    v1Done('other');
    return 'unreadable';
  }
  // No await between this check and the writes.
  if (stale()) return 'stale';
  const counts = deps.importKeys(keyring, stamp.generation);
  deps.markSeen(stamp.wallet);
  deps.log('keyvault: restored', counts);
  v1Done('readable');
  return 'done';
}

/**
 * Outcome of a publish attempt:
 *  - `published`   — sealed and accepted by the node
 *  - `empty`       — nothing to back up
 *  - `unavailable` — signed out, no backup key (declined / wrong signer), or
 *                    the key was zeroed by a session clear meanwhile
 *  - `blocked`     — publishing is not allowed now (`canPublish()` false)
 *  - `stale`       — the account changed mid-flight; nothing sent
 *  - `failed`      — the node / network refused it, or the remote vault
 *                    could not be re-read / merged right before sealing
 *                    (retried with backoff; never overwritten blind)
 *  - `unreadable`  — the remote re-read before sealing cannot be opened with
 *                    our own key: nothing sent, restore BLOCKED (unreadable)
 *  - `missing`     — the re-read answered 404 although this device has seen
 *                    this wallet's vault: nothing sent, restore BLOCKED (missing)
 *  - `paused`      — the keyring refused to export (see {@link PauseReason});
 *                    nothing sent, surfaced as "backup paused"
 */
export type PublishOutcome =
  'published' | 'empty' | 'unavailable' | 'blocked' | 'stale' | 'failed' | 'paused' | 'unreadable' | 'missing';

/**
 * Why backups are paused: `too_large` — the keys that must be backed up
 * exceed the vault budget (SDK `vault_too_large`); `overflow` — the vault
 * holds more uninterpretable entries than the keyring keeps (SDK
 * `opaque_overflow`), a backup would shrink it; `error` — any other refusal.
 */
export type PauseReason = 'too_large' | 'overflow' | 'error';

/**
 * The i18n key the key-vault banner shows after the user confirmed "Replace
 * backup", or `null` for nothing. Only `published` actually replaced the
 * node's vault; `empty` unblocked backups but sent nothing (no keys on this
 * device yet; the old vault stays on the node until the next key change), so
 * it must not claim the backup was replaced. `stale` (account changed while
 * the confirm was open), `blocked` and `unavailable` show nothing.
 */
export function replaceResultMessageKey(out: PublishOutcome): string | null {
  switch (out) {
    case 'published': return 'keyvault_replaced';
    case 'empty': return 'keyvault_replace_nothing';
    case 'failed': return 'keyvault_replace_failed';
    // `paused`: the banner shows the paused state itself.
    default: return null;
  }
}

/** Snapshot outcome: the keyring, or why it was refused. */
function trySnapshot<Sealed, Keyring, Resp>(
  deps: PublishDeps<Sealed, Keyring, Resp>, generation: number,
): { keyring: Keyring } | { refused: PauseReason | 'stale' } {
  try {
    return { keyring: deps.snapshot(generation) };
  } catch (e) {
    const refused = deps.snapshotRefusal?.(e) ?? 'error';
    deps.log('keyvault: backup refused by the keyring', { reason: refused, err: (e as Error)?.message });
    return { refused };
  }
}

/** {@link runPublishDetailed} result. */
export interface PublishResult {
  outcome: PublishOutcome;
  /** Set when `outcome` is `paused`. */
  pause?: PauseReason;
}

export async function runPublish<Sealed, Keyring, Resp = unknown>(deps: PublishDeps<Sealed, Keyring, Resp>): Promise<PublishOutcome> {
  return (await runPublishDetailed(deps)).outcome;
}

/**
 * {@link runPublish} with the pause reason. Order (desktop 1.85.0): derive
 * the backup key → RE-READ the remote vault → open it with our own key and
 * MERGE it into the keyring → snapshot (two-step export, which may refuse:
 * `paused`) → seal → publish → commit the snapshot ONLY when published. The remote is re-read before EVERY seal: another device may have
 * added keys since our restore, and the vault is one last-write-wins record.
 * A remote that cannot be read or opened now is never overwritten (`failed`,
 * retried with backoff).
 */
export async function runPublishDetailed<Sealed, Keyring, Resp = unknown>(
  deps: PublishDeps<Sealed, Keyring, Resp>,
  opts: { replace?: boolean } = {},
): Promise<PublishResult> {
  const stamp = stampAccount(deps);
  if (!stamp) return { outcome: 'unavailable' };
  const stale = () => !stampStillCurrent(deps, stamp);
  // Cheap early check (no key derivation for an empty keyring).
  if (deps.quickEmpty) {
    if (deps.quickEmpty()) return { outcome: 'empty' };
  } else {
    const first = trySnapshot(deps, stamp.generation);
    if ('refused' in first) return first.refused === 'stale' ? { outcome: 'stale' } : { outcome: 'paused', pause: first.refused };
    if (deps.isEmpty(first.keyring)) return { outcome: 'empty' };
  }
  const owned = await deps.ensureBackupKey();
  if (stale()) return { outcome: 'stale' };
  // Also refuses a key zeroed by a session clear: sealing with zeros would
  // overwrite the remote vault with a blob no device can open.
  if (!usable(owned, stamp.wallet)) return { outcome: 'unavailable' };
  if (!deps.canPublish()) {
    // v1 is blocked (or not restored) for this account; v2 has its own state
    // and publishes alone when it holds a vault root key.
    if (deps.v2?.ready()) {
      const r = await deps.v2.publish();
      if (r === 'stale' || stale()) return { outcome: 'stale' };
      if (r === 'failed') return { outcome: 'failed' };
    }
    return { outcome: 'blocked' };
  }

  // Merge the remote first: never overwrite keys another device backed up.
  // The user-confirmed "Replace backup" (an UNREADABLE or MISSING remote)
  // skips the re-read: it would only block again.
  if (!opts.replace) {
    let resp: Resp | null;
    try {
      resp = await deps.fetchVault();
    } catch (e) {
      if (stale()) return { outcome: 'stale' };
      deps.log('keyvault: re-read before backup failed (will retry)', { err: (e as Error)?.message });
      return { outcome: 'failed' };
    }
    if (stale()) return { outcome: 'stale' };
    if (!usable(owned, stamp.wallet)) return { outcome: 'unavailable' };
    if (!resp) {
      // A 404 is "nothing to merge" ONLY for a wallet this device never saw a
      // vault for (a first backup). With the marker set the node is missing a
      // copy that exists elsewhere: publishing would overwrite it everywhere —
      // same rule as the restore path. Marker unreadable now: retry later.
      const seen = deps.seenMarker(stamp.wallet);
      if (seen === null) return { outcome: 'blocked' };
      if (seen) {
        deps.log('keyvault: node has no copy of a vault this device has seen (before backup)');
        return { outcome: 'missing' };
      }
    } else {
      let remote: Keyring;
      try {
        remote = deps.open(owned.key, resp);
      } catch (e) {
        if (stale()) return { outcome: 'stale' };
        // Never overwritten by an ordinary backup: blocked like a restore would.
        deps.log('keyvault: remote vault unreadable under own key before backup', { err: (e as Error)?.message });
        return { outcome: 'unreadable' };
      }
      if (stale()) return { outcome: 'stale' };
      try {
        deps.importKeys(remote, stamp.generation);
      } catch (e) {
        if (stale()) return { outcome: 'stale' };
        deps.log('keyvault: merging the remote before backup failed — not overwritten', { err: (e as Error)?.message });
        return { outcome: 'failed' };
      }
    }
  }

  // Vault v2 (clients §8.5.1 "Publish"): sealed, published, read back and
  // opened BEFORE v1 is sealed; a failed v2 publish or read-back leaves v1
  // untouched and counts as a failed publish (retry + backoff apply).
  if (deps.v2) {
    const r = await deps.v2.publish();
    if (r === 'stale' || stale()) return { outcome: 'stale' };
    if (r === 'failed') return { outcome: 'failed' };
    if (!usable(owned, stamp.wallet)) return { outcome: 'unavailable' };
  }
  // Gate AFTER the last await: the restore state may have changed meanwhile.
  if (stale()) return { outcome: 'stale' };
  if (!deps.canPublish()) return { outcome: 'blocked' };
  const snap = trySnapshot(deps, stamp.generation);
  if ('refused' in snap) return snap.refused === 'stale' ? { outcome: 'stale' } : { outcome: 'paused', pause: snap.refused };
  const keyring = snap.keyring;
  if (deps.isEmpty(keyring)) return { outcome: 'empty' };
  // No await between these checks and sealing; `publish` is handed the blob
  // synchronously, so it signs under the account checked here.
  const sealed = deps.seal(owned.key, keyring);
  try {
    await deps.publish(sealed);
  } catch (e) {
    deps.log('keyvault: backup failed', { err: (e as Error)?.message });
    return { outcome: 'failed' };
  }
  // Only what the node accepted is committed (the keyring re-checks the generation).
  deps.commit?.(keyring);
  if (stampStillCurrent(deps, stamp)) deps.markSeen(stamp.wallet);
  return { outcome: 'published' };
}

// --- backup key ---------------------------------------------------------------

export interface BackupKeyCache {
  /** The backup key for `wallet` — cached, joined in flight, or derived. */
  ensure(wallet: string | null): Promise<OwnedKey | null>;
  /** Zero + forget the cached key and abandon any in-flight derivation. */
  clear(): void;
  /** Test/introspection: the wallet of the cached key, if any. */
  cachedWallet(): string | null;
}

/**
 * Per-wallet backup-key cache. `derive(wallet)` MUST sign with `wallet`'s own
 * signer and throw otherwise (keyVault.ts uses `signMessageAs`, which checks
 * the active signer's address against `wallet` before signing) — that is the
 * owner binding: a key is tagged with the wallet whose signer produced it.
 *
 *  - An in-flight derivation is joined ONLY by callers asking for the same
 *    wallet (the old shared `bkInflight` handed A's key to B).
 *  - `clear()` zeroes the cached key and abandons any in-flight derivation:
 *    its result is dropped instead of being cached for whoever is active
 *    when it lands.
 *  - A derivation that yields an empty / all-zero key is refused (never
 *    cached, never returned).
 */
export function createBackupKeyCache(
  derive: (wallet: string) => Promise<Uint8Array | { v1Bk: Uint8Array; v2SigKek: Uint8Array }>,
  onError?: (e: unknown) => void,
): BackupKeyCache {
  let cached: OwnedKey | null = null;
  let inflight: { wallet: string; p: Promise<OwnedKey | null> } | null = null;
  let epoch = 0;

  return {
    ensure(wallet) {
      if (!wallet) return Promise.resolve(null);
      if (cached && cached.wallet === wallet) return Promise.resolve(cached);
      // Join an in-flight derivation ONLY if it is for this same wallet.
      if (inflight && inflight.wallet === wallet) return inflight.p;
      const myEpoch = epoch;
      const entry: { wallet: string; p: Promise<OwnedKey | null> } = { wallet, p: Promise.resolve(null) };
      entry.p = (async () => {
        try {
          const d = await derive(wallet);
          // One signature → the v1 key AND the v2 SIG-slot KEK (desktop 1.88.0).
          const key = d instanceof Uint8Array ? d : d.v1Bk;
          const v2Kek = d instanceof Uint8Array ? undefined : d.v2SigKek;
          // Session cleared (account switch / disconnect) while deriving:
          // drop the result rather than caching it for whoever is active now.
          if (epoch !== myEpoch) { key.fill(0); v2Kek?.fill(0); return null; }
          const owned: OwnedKey = v2Kek ? { key, wallet, v2Kek } : { key, wallet };
          if (!usable(owned, wallet)) { v2Kek?.fill(0); return null; }
          if (cached && cached.wallet !== wallet) { cached.key.fill(0); cached.v2Kek?.fill(0); }
          cached = owned;
          return cached;
        } catch (e) {
          onError?.(e);
          return null;
        } finally {
          if (inflight === entry) inflight = null;
        }
      })();
      inflight = entry;
      return entry.p;
    },
    clear() {
      cached?.key.fill(0);
      cached?.v2Kek?.fill(0);
      cached = null;
      inflight = null;
      epoch++;
    },
    cachedWallet: () => cached?.wallet ?? null,
  };
}

// --- controller ---------------------------------------------------------------

/** Restore state of the current session. `blocked` is per session, never persisted. */
export type RestoreState = 'idle' | 'inflight' | 'done' | 'blocked';
/** Why restore is `blocked`. */
export type BlockReason = 'unreadable' | 'missing';
/** {@link VaultController.ensureRestored} result. */
export type EnsureRestoredResult = 'done' | 'idle' | 'blocked' | 'stale';
/** {@link VaultController.backupNow} result (each maps to its own message). */
export type BackupNowResult =
  | 'published'
  | 'nothing'
  | 'restore-failed'
  | 'blocked'
  | 'stale'
  | 'failed'
  | 'unavailable'
  | 'paused'
  | 'unreadable'
  | 'missing';

/** Default debounce between a keyring change and its publish. */
export const BACKUP_DEBOUNCE_MS = 4_000;
/** Automatic retries after a failed publish: 60 s, 5 min, 15 min, then stop. */
export const FAIL_BACKOFF_MS: readonly number[] = [60_000, 300_000, 900_000];

export interface VaultControllerDeps<Resp, Sealed, Keyring>
  extends RestoreDeps<Resp, Keyring>,
    Omit<PublishDeps<Sealed, Keyring, Resp>, 'canPublish' | 'fetchVault' | 'open' | 'importKeys' | 'seenMarker' | 'markSeen'> {
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
  /** Called whenever the restore state / block reason / pause reason changes. */
  onStateChange?(): void;
  debounceMs?: number;
  failBackoffMs?: readonly number[];
}

export interface VaultStatus {
  restore: RestoreState;
  blockReason: BlockReason | null;
  pendingBackup: boolean;
  publishing: boolean;
  failStreak: number;
  /**
   * Backups are PAUSED for the active account: the keyring refused to export
   * (see {@link PauseReason}). Never treated as backed up; cleared by a
   * successful publish, {@link VaultController.retry} or a session clear.
   */
  paused: PauseReason | null;
}

export interface VaultController {
  /** A content key was cached: back it up (debounced) once that is allowed. */
  scheduleBackup(): void;
  /** Background restore trigger (decrypt-miss, keyring change). Coalesced. */
  tryRestore(): void;
  /** Join the in-flight restore or start one; resolves with its result. */
  ensureRestored(): Promise<EnsureRestoredResult>;
  /** Manual backup: restore first, then exactly one publish, honest result. */
  backupNow(): Promise<BackupNowResult>;
  /**
   * User-confirmed "Replace backup" while `blocked`: accept overwriting the
   * remote for the current account and publish now. Refused ('blocked') in any
   * other state, so it can never skip a restore that hasn't run.
   */
  replace(forStamp?: AccountStamp): Promise<PublishOutcome>;
  /** User Retry: leave `blocked` and run restore again; or retry a `paused` backup. */
  retry(): void;
  /** Wallet disconnect / switch: forget everything about the session. */
  clearSession(): void;
  status(): VaultStatus;
}

/**
 * The key-vault state machine. Restore states `idle | inflight | done |
 * blocked`, each bound to the account stamp it was reached for (a state of
 * another wallet or generation reads as `idle`). Publishing requires `done`,
 * checked here AND inside {@link runPublish} after its last await.
 *
 * Re-arm: a publish requested while one is in flight sets `publishAgain` (for
 * the requesting account); when the flight ends, one follow-up is scheduled if
 * that account is still active. A `failed` publish retries with backoff
 * {@link FAIL_BACKOFF_MS}, at most that many times; success or a session
 * clear resets the streak.
 */
export function createVaultController<Resp, Sealed, Keyring>(
  deps: VaultControllerDeps<Resp, Sealed, Keyring>,
): VaultController {
  const debounceMs = deps.debounceMs ?? BACKUP_DEBOUNCE_MS;
  const backoff = deps.failBackoffMs ?? FAIL_BACKOFF_MS;

  let restoreState: RestoreState = 'idle';
  let blockReason: BlockReason | null = null;
  /** Account the current `restoreState` was reached for. */
  let stateStamp: AccountStamp | null = null;
  /** Bumped per restore run and by `clearSession`; only the latest run writes state. */
  let restoreRun = 0;
  let restorePromise: Promise<EnsureRestoredResult> | null = null;

  let pendingBackup = false;
  let backupTimer: unknown = null;
  let retryTimer: unknown = null;
  let publishing: Promise<PublishOutcome> | null = null;
  /** Account that asked for a publish while one was in flight. */
  let publishAgain: AccountStamp | null = null;
  let failStreak = 0;
  /** Why backups are paused, and for which account (another account's pause reads as none). */
  let paused: { reason: PauseReason; stamp: AccountStamp } | null = null;

  const changed = () => deps.onStateChange?.();

  const setPaused = (p: { reason: PauseReason; stamp: AccountStamp } | null) => {
    const differs = (paused?.reason ?? null) !== (p?.reason ?? null);
    paused = p;
    if (differs) changed();
  };
  /** The pause as it applies to the account active NOW. */
  const effectivePause = (): PauseReason | null =>
    paused && stampStillCurrent(deps, paused.stamp) ? paused.reason : null;

  const setState = (s: RestoreState, reason: BlockReason | null, stamp: AccountStamp | null) => {
    const differs = s !== restoreState || reason !== blockReason;
    restoreState = s;
    blockReason = reason;
    stateStamp = stamp;
    if (differs) changed();
  };

  /** The restore state as it applies to the account active NOW. */
  const effectiveState = (): RestoreState => {
    if (restoreState !== 'idle' && (!stateStamp || !stampStillCurrent(deps, stateStamp))) {
      // Reached for another account / generation: abandon it for this one.
      if (restoreState === 'inflight') restoreRun++;
      restorePromise = null;
      setState('idle', null, null);
    }
    return restoreState;
  };

  const canPublish = () => effectiveState() === 'done';

  const cancelBackupTimer = () => {
    if (backupTimer !== null) {
      deps.clearTimer(backupTimer);
      backupTimer = null;
    }
  };
  const cancelRetryTimer = () => {
    if (retryTimer !== null) {
      deps.clearTimer(retryTimer);
      retryTimer = null;
    }
  };

  function startRestore(): Promise<EnsureRestoredResult> {
    const stamp = stampAccount(deps);
    const myRun = ++restoreRun;
    setState('inflight', null, stamp);
    const p = (async (): Promise<EnsureRestoredResult> => {
      let outcome: RestoreOutcome;
      try {
        outcome = await runRestore(deps);
      } catch (e) {
        deps.log('keyvault: restore failed', { err: (e as Error)?.message });
        outcome = 'idle';
      }
      // Superseded (session cleared / another account took over): the
      // CURRENT account's state is not ours to write.
      if (myRun !== restoreRun) return 'stale';
      restorePromise = null;
      switch (outcome) {
        case 'done':
          setState('done', null, stamp);
          if (pendingBackup) {
            pendingBackup = false;
            scheduleBackup();
          }
          return 'done';
        case 'unreadable':
        case 'missing':
          // pendingBackup stays set: the intent survives until Replace.
          setState('blocked', outcome, stamp);
          return 'blocked';
        case 'stale':
          setState('idle', null, null);
          return 'stale';
        default:
          setState('idle', null, null);
          return 'idle';
      }
    })();
    restorePromise = p;
    return p;
  }

  function ensureRestored(): Promise<EnsureRestoredResult> {
    if (!stampAccount(deps)) return Promise.resolve('idle');
    const s = effectiveState();
    if (s === 'done') return Promise.resolve('done');
    if (s === 'blocked') return Promise.resolve('blocked');
    if (s === 'inflight' && restorePromise) return restorePromise;
    return startRestore();
  }

  function scheduleBackup(): void {
    const s = effectiveState();
    // v1 blocked but v2 can publish on its own: keep the v1 intent and still
    // arm the timer (runPublish publishes v2 only, then reports blocked).
    const v2Only = s === 'blocked' && !!deps.v2?.ready();
    if (v2Only) pendingBackup = true;
    if (s !== 'done' && !v2Only) {
      // Never publish before the remote was pulled + merged (or confirmed
      // empty) this session. Keep the intent; restore completion re-arms it.
      pendingBackup = true;
      // While blocked: no GET loops — wait for the user's Retry / Replace.
      if (s !== 'blocked') void ensureRestored();
      return;
    }
    cancelBackupTimer();
    backupTimer = deps.setTimer(() => {
      backupTimer = null;
      void publishFromTimer();
    }, debounceMs);
  }

  /** Run one publish (caller guarantees none is in flight) and do the bookkeeping. */
  function startPublish(opts: { replace?: boolean } = {}): Promise<PublishOutcome> {
    const stamp = stampAccount(deps);
    const p = (async (): Promise<PublishOutcome> => {
      let res: PublishResult;
      try {
        res = await runPublishDetailed({ ...deps, canPublish }, opts);
      } catch (e) {
        deps.log('keyvault: backup failed', { err: (e as Error)?.message });
        res = { outcome: 'failed' };
      }
      // Recorded before `publishing` clears, for the account that ran it.
      if (res.outcome === 'paused' && stamp && stampStillCurrent(deps, stamp)) {
        setPaused({ reason: res.pause ?? 'error', stamp });
      }
      // The remote became unreadable / missing since our restore: block like a
      // restore would (banner: Retry / Replace); the backup intent is kept.
      if ((res.outcome === 'unreadable' || res.outcome === 'missing') && stamp && stampStillCurrent(deps, stamp)
          && effectiveState() === 'done') {
        setState('blocked', res.outcome, stamp);
        pendingBackup = true;
      }
      return res.outcome;
    })();
    publishing = p;
    void p.then((outcome) => {
      if (publishing === p) publishing = null;
      afterPublish(outcome);
    });
    return p;
  }

  function afterPublish(outcome: PublishOutcome): void {
    if (outcome === 'published') {
      failStreak = 0;
      cancelRetryTimer();
      setPaused(null);
    } else if (outcome === 'paused') {
      // No automatic retry loop: the next key change, the user's Retry or a
      // confirmed prune tries again. The intent to back up is kept.
      pendingBackup = true;
    } else if (outcome === 'failed') {
      if (failStreak < backoff.length && retryTimer === null) {
        const delay = backoff[failStreak];
        failStreak++;
        retryTimer = deps.setTimer(() => {
          retryTimer = null;
          void publishFromTimer();
        }, delay);
      }
    } else if (outcome === 'blocked') {
      pendingBackup = true;
    }
    // One follow-up for a request that arrived during the flight — only for
    // the account that asked, and only while it is still active.
    const again = publishAgain;
    publishAgain = null;
    if (again && stampStillCurrent(deps, again)) scheduleBackup();
  }

  async function publishFromTimer(): Promise<void> {
    if (publishing) {
      publishAgain = stampAccount(deps);
      return;
    }
    if (!canPublish() && !(effectiveState() === 'blocked' && deps.v2?.ready())) {
      pendingBackup = true;
      return;
    }
    await startPublish();
  }

  /** Wait for any in-flight publish, then run exactly one. */
  async function publishNow(opts: { replace?: boolean } = {}): Promise<PublishOutcome> {
    const stamp = stampAccount(deps);
    while (publishing) {
      await publishing.catch(() => undefined);
      // Let the finished flight's bookkeeping run first.
      await Promise.resolve();
    }
    if (!stamp || !stampStillCurrent(deps, stamp)) return 'stale';
    if (!canPublish()) return 'blocked';
    cancelBackupTimer();
    return startPublish(opts);
  }

  async function backupNow(): Promise<BackupNowResult> {
    const r = await ensureRestored();
    if (r === 'idle') return 'restore-failed';
    if (r !== 'done') return r;
    const out = await publishNow();
    switch (out) {
      case 'published': return 'published';
      case 'empty': return 'nothing';
      default: return out;
    }
  }

  async function replace(forStamp?: AccountStamp): Promise<PublishOutcome> {
    const stamp = forStamp ?? stampAccount(deps);
    if (!stamp) return 'blocked';
    // The confirmation was given for `stamp`'s account and generation; never act for another.
    if (!stampStillCurrent(deps, stamp)) return 'stale';
    if (effectiveState() !== 'blocked') return 'blocked';
    deps.log('keyvault: user confirmed replacing the remote vault', { reason: blockReason });
    setState('done', null, stamp);
    pendingBackup = false;
    return publishNow({ replace: true });
  }

  function retry(): void {
    const s = effectiveState();
    if (s === 'blocked') setState('idle', null, null);
    if (s !== 'done') void ensureRestored();
    else if (effectivePause()) {
      // A paused backup: try again (it pauses again if nothing changed).
      setPaused(null);
      scheduleBackup();
    }
  }

  function clearSession(): void {
    restoreRun++;
    restorePromise = null;
    pendingBackup = false;
    publishAgain = null;
    failStreak = 0;
    cancelBackupTimer();
    cancelRetryTimer();
    setPaused(null);
    setState('idle', null, null);
  }

  return {
    scheduleBackup,
    tryRestore: () => void ensureRestored(),
    ensureRestored,
    backupNow,
    replace,
    retry,
    clearSession,
    status: () => ({
      restore: effectiveState(),
      blockReason,
      pendingBackup,
      publishing: publishing !== null,
      failStreak,
      paused: effectivePause(),
    }),
  };
}

// --- two-step channel export + user-confirmed prune (pure, wired by keyVault.ts) ---

/**
 * Pairs each sealed snapshot with the channel-export commit token it was
 * PREPARED with: `snapshot(generation)` prepares (side-effect free) and
 * `commit(snapshot)` redeems that snapshot's token with the generation it was
 * prepared for — never the current one — exactly once. A snapshot never
 * committed (failed / stale publish) leaves the keyring as it was.
 */
export function createTwoStepSnapshot<Chan, Token>(
  prepare: (generation: number) => { chan: Chan; token: Token },
  commitChan: (token: Token, generation: number) => void,
  conv: () => Record<string, Uint8Array>,
): { snapshot(generation: number): { conv: Record<string, Uint8Array>; chan: Chan }; commit(kr: object): void } {
  const pending = new WeakMap<object, { token: Token; generation: number }>();
  return {
    snapshot(generation) {
      const p = prepare(generation);
      const kr = { conv: conv(), chan: p.chan };
      pending.set(kr, { token: p.token, generation });
      return kr;
    },
    commit(kr) {
      const c = pending.get(kr);
      if (!c) return;
      pending.delete(kr);
      commitChan(c.token, c.generation);
    },
  };
}

/**
 * Run a user-confirmed destructive step (a prune) only while `forStamp` —
 * captured BEFORE the confirmation — is still the active account AND switch
 * generation; null otherwise (nothing done).
 */
export function guardedForStamp<T>(deps: AccountDeps, forStamp: AccountStamp, run: () => T): T | null {
  return stampStillCurrent(deps, forStamp) ? run() : null;
}
