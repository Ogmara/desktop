/**
 * E2E key-recovery vault wiring (P3, protocol §2.5). Persists this wallet's symmetric
 * content keys — DM `conv_key`s and channel epoch `channel_key`s — to the node, sealed
 * under a backup key derived from `signMessage("ogmara-keyvault-v1")`, so a fresh
 * device / reinstall can restore full message history. The node stores the blob
 * opaquely (it never holds the backup key).
 *
 * Flow (state machine in lib/keyVaultCore.ts `createVaultController`, same design as
 * web 0.84.0):
 *  - **Backup:** whenever a content key is cached, `scheduleBackup` debounces a
 *    `sealKeyVault` → `syncKeyVault` publish (one LWW record per wallet) — but only
 *    once restore is `done` for this account, so a publish never overwrites a vault
 *    this session hasn't read (or confirmed verifiably empty). A key cached during an
 *    in-flight publish gets one follow-up publish; a failed publish retries with
 *    backoff (60 s / 5 min / 15 min, at most 3 times).
 *  - **Restore:** a decrypt-miss (key wrapped only to a prior device) triggers a
 *    session-once, coalesced background pull → `openKeyVault` → merge into the
 *    in-memory caches.
 *  - **Blocked:** a vault our own key can't open, or a 404 for a vault this device has
 *    seen before (`keyVaultSeen`), pauses backups until the user presses Retry or
 *    confirms "Replace backup" (`KeyVaultBanner`).
 *
 * The wallet backup key is derived ONCE per session from the built-in vault signer
 * (silent, no popup) via `signMessageAs(wallet, …)`, which refuses to sign as any
 * account other than the one the key is being derived for.
 */
import { createSignal } from 'solid-js';
import {
  deriveVaultKeksFromSig,
  addressToPubkey,
  sealKeyVault,
  openKeyVault,
  VAULT_SIGN_CLAIM,
  ChannelKeyringError,
  type VaultKeyring,
} from '@ogmara/sdk';
import { getClient } from './api';
import { walletAddress } from './auth';
import { signMessageAs } from './klever';
import {
  setKeyringChangeListener,
  setVaultRestoreRequester,
  exportConvKeysForVault,
  importConvKeysFromVault,
} from './dmCrypto';
import {
  prepareChannelExport,
  commitChannelExport,
  channelKeyringEmpty,
  importChannelKeysFromVault,
  planChannelKeyPrune,
  applyChannelKeyPrune,
} from './channelCrypto';
import type { PruneLevel, PrunePlan } from './channelKeyStore';
import { e2elog } from './e2eDebug';
import { currentSwitchGeneration, getWalletScope } from './walletScope';
import { knownNetwork } from './clientNetwork';
import { createVaultNetworkGate } from './vaultNetworkGate';
import {
  MARKER_SEEN, MARKER_V2_NUDGE, MARKER_V2_RECOVERY, MARKER_V2_SEEN, readMarker, readSeen, writeMarker, writeSeen,
} from './vaultMarkers';
import {
  createBackupKeyCache,
  createVaultController,
  createTwoStepSnapshot,
  guardedForStamp,
  usable,
  type PauseReason,
  type PublishOutcome,
} from './keyVaultCore';
import { createV2Engine, type V2ActionResult, type V2Status } from './keyVaultV2Core';
import { confirmV2AbsentOnPeers } from './keyVaultV2Peers';
import { nodePqState } from './pqNode';

/**
 * What the user needs to act on, if anything (drives `KeyVaultBanner`):
 * `unreadable` / `missing` — restore is blocked; `paused` — the channel
 * keyring refused to export, so NOTHING is being backed up (see `pause`).
 */
export type KeyVaultIssueKind =
  | 'unreadable' | 'missing' | 'paused'
  // Vault v2 (desktop 1.88.0, clients §8.5.1), each separate from the v1 state:
  | 'v2-unreadable' | 'v2-missing' | 'v2-needs-update'
  /** Our recovery code's slot vanished from the v2 header: create a new code. */
  | 'v2-code-invalid';
export interface KeyVaultIssue {
  kind: KeyVaultIssueKind;
  /** The connected wallet the issue is about. */
  wallet: string;
  /** Why backups are paused (only for `paused`). */
  pause?: PauseReason;
}

const [issueRaw, setIssueRaw] = createSignal<KeyVaultIssue | null>(null);

/**
 * The current key-vault problem for the connected wallet, or null. Reactive
 * (Solid signal); an issue recorded for another wallet reads as null.
 */
export function keyVaultIssue(): KeyVaultIssue | null {
  const issue = issueRaw();
  const w = walletAddress();
  return issue && w && issue.wallet === w ? issue : null;
}

/** Per-wallet backup-key cache (keyVaultCore.ts): a key is tagged with the
 *  wallet it was derived for, an in-flight derivation is only shared with
 *  callers asking for the SAME wallet, and clearing the session abandons it.
 *  Derivation signs strictly as that wallet (`signMessageAs`), so a switch
 *  that re-points the vault signer mid-flight cannot produce another
 *  account's key labelled as this one's. */
const backupKeys = createBackupKeyCache(
  // One signature → the v1 backup key AND the v2 SIG-slot KEK (desktop 1.88.0; SDK normalizes hex/base64).
  async (wallet) => deriveVaultKeksFromSig(await signMessageAs(wallet, VAULT_SIGN_CLAIM)),
  (e) => e2elog('keyvault: backup-key derivation failed/declined', { err: (e as Error)?.message }),
);

/**
 * The keyring to seal, for the account `generation` captured by the run —
 * step 1 of the TWO-STEP channel export (nothing is marked persisted until
 * `commit` after the node accepted it, with the generation it was prepared
 * for). Throws when the channel keyring refuses to export
 * (`ChannelKeyringError` `vault_too_large` / `opaque_overflow` / `stale`):
 * the controller then reports the backup as PAUSED (or stale), never as done.
 */
const twoStep = createTwoStepSnapshot(prepareChannelExport, commitChannelExport, exportConvKeysForVault);

/** Map a refused export to the controller's pause reason. */
function snapshotRefusal(e: unknown): PauseReason | 'stale' {
  if (e instanceof ChannelKeyringError) {
    if (e.code === 'stale') return 'stale';
    if (e.code === 'vault_too_large') return 'too_large';
    if (e.code === 'opaque_overflow') return 'overflow';
  }
  return 'error';
}

const isEmptyKeyring = (kr: VaultKeyring): boolean =>
  Object.keys(kr.conv).length === 0 && Object.keys(kr.chan).length === 0;

/**
 * The vault markers belong to one wallet on one network (vaultMarkers.ts).
 * Read only while per-wallet storage points at `wallet`; null = can't tell now.
 */
function seenMarker(wallet: string): boolean | null {
  if (getWalletScope() !== wallet) return null;
  return readSeen(localStorage, MARKER_SEEN, knownNetwork(), wallet);
}

/** Set the marker, only while per-wallet storage points at `wallet`. */
function markSeen(wallet: string): void {
  if (getWalletScope() !== wallet) return;
  const net = knownNetwork();
  if (net) writeSeen(localStorage, MARKER_SEEN, net, wallet);
}

function v2SeenMarker(wallet: string): boolean | null {
  if (getWalletScope() !== wallet) return null;
  return readSeen(localStorage, MARKER_V2_SEEN, knownNetwork(), wallet);
}

/** The nudge row of the active wallet on this network ('' = never migrated here, or can't tell). */
function readNudge(wallet: string): string {
  const net = knownNetwork();
  return net && getWalletScope() === wallet ? readMarker(localStorage, MARKER_V2_NUDGE, net, wallet) : '';
}
function writeNudge(wallet: string, value: 'pending' | 'done'): void {
  const net = knownNetwork();
  if (net && getWalletScope() === wallet) writeMarker(localStorage, MARKER_V2_NUDGE, net, wallet, value);
}

const gate = createVaultNetworkGate({
  network: knownNetwork,
  retry: () => {
    const k = v2.status().kind;
    if (k === 'blocked' || k === 'unsupported') v2.retry();
    ensureKeyVaultRestored();
  },
  defer: (fn) => void setTimeout(fn, 0),
});

/** Records the marker of a publish that was accepted on a network the page has since left, for the account that sent it. */
function seenOn(base: typeof MARKER_SEEN | typeof MARKER_V2_SEEN): (network: 'mainnet' | 'testnet') => void {
  const wallet = walletAddress();
  return (network) => {
    if (wallet && getWalletScope() === wallet) writeSeen(localStorage, base, network, wallet);
  };
}

/** Bumped on every v2 state change, so `keyVaultV2Status()` is reactive. */
const [v2Tick, setV2Tick] = createSignal(0);
/** The account whose recovery code stopped working (latched until dismissed or the session changes). */
let codeInvalidFor: { wallet: string; generation: number } | null = null;

const v2 = createV2Engine({
  currentWallet: walletAddress,
  generation: currentSwitchGeneration,
  log: e2elog,
  // An unreachable `/health` is "ask again later", never "unsupported".
  supported: async () => {
    const st = await gate.run(nodePqState);
    if (!st.reachable) {
      gate.noteFailure();
      throw new Error('node /health unavailable');
    }
    return st.vaultV2;
  },
  ensureKeys: async () => {
    const w = walletAddress();
    const owned = await backupKeys.ensure(w);
    if (!owned || !w || owned.wallet !== w || !usable(owned, w) || !owned.v2Kek || !owned.v2Kek.some((b) => b !== 0)) return null;
    return { wallet: w, sigKek: owned.v2Kek, walletPubkey: addressToPubkey(w) };
  },
  fetch: async () => {
    const r = await gate.run(() => getClient().getKeyVaultV2());
    return r.status === 'found' ? r : { status: 'not_found' };
  },
  publish: async (data) => {
    await gate.run(() => getClient().syncKeyVaultV2(data), seenOn(MARKER_V2_SEEN));
    e2elog('keyvault v2: published', { bytes: data.encrypted_vault.length });
  },
  // The engine re-checks the account before every import; stamp it now.
  importKeys: (keyring) => ({
    conv: importConvKeysFromVault(keyring.conv),
    chan: importChannelKeysFromVault(keyring.chan, currentSwitchGeneration()),
  }),
  snapshot: () => twoStep.snapshot(currentSwitchGeneration()),
  seenMarker: v2SeenMarker,
  markSeen: (wallet) => {
    const net = knownNetwork();
    if (net && getWalletScope() === wallet) writeSeen(localStorage, MARKER_V2_SEEN, net, wallet);
  },
  recoveryMarker: (wallet) => {
    const net = knownNetwork();
    return net && getWalletScope() === wallet ? readMarker(localStorage, MARKER_V2_RECOVERY, net, wallet) || null : null;
  },
  setRecoveryMarker: (wallet, idHex) => {
    const net = knownNetwork();
    if (net && getWalletScope() === wallet) writeMarker(localStorage, MARKER_V2_RECOVERY, net, wallet, idHex ?? '');
  },
  onRecoveryCodeInvalid: (wallet) => {
    codeInvalidFor = { wallet, generation: currentSwitchGeneration() };
    refreshIssue();
  },
  confirmAbsent: confirmV2AbsentOnPeers,
  requestPublish: () => controller.scheduleBackup(),
  onMigrated: (wallet) => {
    if (getWalletScope() === wallet && readNudge(wallet) === '') {
      writeNudge(wallet, 'pending');
      setV2Tick((n) => n + 1);
    }
  },
  onStateChange: () => {
    setV2Tick((n) => n + 1);
    refreshIssue();
  },
  now: Date.now,
});

// `walletAddress()` (not `vaultActiveAddress()`) + the switch generation: the
// identity the API client's signer and `signMessageAs` are bound to, and a
// counter bumped synchronously at the very top of every switch — see
// walletScope.ts `bumpSwitchGeneration()` for the 2026-09-04 leak this closes.
const controller = createVaultController({
  currentWallet: walletAddress,
  generation: currentSwitchGeneration,
  ensureBackupKey: () => backupKeys.ensure(walletAddress()),
  log: e2elog,
  fetchVault: () => gate.run(() => getClient().getKeyVault()), // null only on a true 404
  open: openKeyVault,
  importKeys: (keyring, generation) => ({
    conv: importConvKeysFromVault(keyring.conv),
    chan: importChannelKeysFromVault(keyring.chan, generation),
  }),
  seenMarker,
  markSeen,
  snapshot: (generation) => twoStep.snapshot(generation),
  snapshotRefusal,
  commit: (kr) => twoStep.commit(kr),
  quickEmpty: () => Object.keys(exportConvKeysForVault()).length === 0 && channelKeyringEmpty(),
  isEmpty: isEmptyKeyring,
  seal: sealKeyVault,
  publish: async (sealed) => {
    await gate.run(() => getClient().syncKeyVault(sealed), seenOn(MARKER_SEEN));
    e2elog('keyvault: backup published', { bytes: sealed.encrypted_vault.length });
  },
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
  onStateChange: () => refreshIssue(),
  v2: v2.hooks,
});

function refreshIssue(): void {
  const w = walletAddress();
  if (!w) {
    setIssueRaw(null);
    return;
  }
  const st = controller.status();
  const v2now = v2.status();
  // Both unreadable (the wallet's signature changed): the v2 recovery code is
  // the way out, so its issue wins.
  if (st.restore === 'blocked' && st.blockReason && !(v2now.kind === 'blocked' && v2now.reason === 'unreadable')) {
    setIssueRaw({ kind: st.blockReason, wallet: w });
    return;
  }
  if (st.paused) {
    e2elog('keyvault: backup PAUSED — keys are not being backed up', { reason: st.paused });
    setIssueRaw({ kind: 'paused', wallet: w, pause: st.paused });
    return;
  }
  const v2s = v2.status();
  if (v2s.kind === 'blocked') {
    const kind = v2s.reason === 'unreadable' ? 'v2-unreadable' : v2s.reason === 'missing' ? 'v2-missing' : 'v2-needs-update';
    setIssueRaw({ kind, wallet: w });
    return;
  }
  const c = codeInvalidFor;
  setIssueRaw(c && c.wallet === w && c.generation === currentSwitchGeneration() ? { kind: 'v2-code-invalid', wallet: w } : null);
}

/** Forget the cached backup key + all session state (call on wallet disconnect/switch).
 *  Cancels any pending backup / backoff retry so a debounced publish can't fire under
 *  a NEW wallet, and abandons any in-flight backup-key derivation and restore. */
export function clearKeyVaultSession(): void {
  gate.clear();
  backupKeys.clear();
  controller.clearSession();
  v2.clearSession();
  codeInvalidFor = null;
  refreshIssue();
}

/** Pull + decrypt the vault and merge restored keys into the in-memory caches.
 *  Session-once, coalesced and idempotent; safe to call from a decrypt-miss render
 *  path. A transient failure stays retryable; `blocked` waits for the user. */
export function tryRestoreKeyVault(): void {
  controller.tryRestore();
}

/** User Retry (banner): re-check a blocked vault (e.g. after switching node). */
export function retryKeyVault(): void {
  controller.retry();
  if (v2.status().kind === 'blocked') v2.retry();
  refreshIssue();
}

/**
 * The next prune step to offer while backups are paused as too large — a DRY
 * RUN (nothing changes), least risky level first from `from` on — for the
 * connected account, or null (nothing removable, signed out, mid-switch).
 * The banner shows its per-class counts in the confirmation.
 */
export function previewKeyVaultPrune(from?: PruneLevel): PrunePlan | null {
  if (!walletAddress()) return null;
  try {
    return planChannelKeyPrune(currentSwitchGeneration(), from);
  } catch {
    return null; // stale: the account changed
  }
}

/**
 * Apply a USER-CONFIRMED prune plan (whose dry run the confirm showed) — only
 * while `forWallet` / `forGeneration` (captured BEFORE the confirmation) are
 * still the active account — then retry the backup. The keyring remembers the
 * pruned keys for the session, so re-merging the remote before the seal does
 * not bring them back. Returns how many keys were removed, `'changed'` when a
 * fresh dry run would remove more than the confirmation showed (nothing
 * removed), or null when the account changed.
 */
export function pruneAndRetryBackup(forWallet: string, forGeneration: number, plan: PrunePlan): number | 'changed' | null {
  let n: number | 'changed' | null;
  try {
    n = guardedForStamp(
      { currentWallet: walletAddress, generation: currentSwitchGeneration },
      { wallet: forWallet, generation: forGeneration },
      () => applyChannelKeyPrune(plan, forGeneration),
    );
  } catch {
    return null; // stale
  }
  if (n === null) return null;
  if (n === 'changed') return n; // more to remove than the user confirmed: show the new counts
  e2elog('keyvault: user pruned channel keys', { level: plan.level, removed: n });
  controller.retry();
  refreshIssue();
  return n;
}

/** The account-switch generation now (captured by the banner before a confirmation). */
export function keyVaultGeneration(): number {
  return currentSwitchGeneration();
}

/** User-confirmed "Replace backup" (banner, behind a confirm): overwrite an
 *  unreadable / missing remote vault with this device's keyring. Only acts while
 *  restore is `blocked`, and — when `forWallet` is given — only while that is
 *  still the connected wallet (the confirmation was for that account). */
export async function replaceKeyVault(forWallet?: string, forGeneration?: number): Promise<PublishOutcome> {
  if (forWallet !== undefined && walletAddress() !== forWallet) return 'stale';
  if (forGeneration !== undefined && currentSwitchGeneration() !== forGeneration) return 'stale';
  const out = await controller.replace(
    forWallet !== undefined && forGeneration !== undefined ? { wallet: forWallet, generation: forGeneration } : undefined,
  );
  refreshIssue();
  return out;
}

// --- Vault v2 (desktop 1.88.0, clients §8.5.1) -------------------------------------

/** The v2 vault state of the active account (reactive). */
export function keyVaultV2Status(): V2Status {
  v2Tick();
  return v2.status();
}

/**
 * "Create recovery code" (Settings → Recovery code): add a RECOVERY_CODE slot
 * for `codeBytes` (shown once, retyped by the user). `needs_mint_confirm`: no
 * v2 vault could be confirmed — ask the user to accept the warning, then call
 * again with `confirmUnverifiedMint`. `done` only after the node served the
 * vault back with the slot opening.
 */
export async function createKeyVaultRecoveryCode(codeBytes: Uint8Array, confirmUnverifiedMint: boolean): Promise<V2ActionResult> {
  const out = await v2.createRecoveryCode(codeBytes, confirmUnverifiedMint);
  if (out === 'done') codeInvalidFor = null;
  refreshIssue();
  return out;
}

/** "Use recovery code" (banner on `v2-unreadable`, Settings). */
export async function restoreKeyVaultWithRecoveryCode(codeBytes: Uint8Array): Promise<V2ActionResult> {
  const out = await v2.restoreWithRecoveryCode(codeBytes);
  refreshIssue();
  return out;
}

/**
 * v2 Replace, after TWO separate confirmations: a new vault root key; every
 * key only the old v2 backup held and every older recovery code stop
 * working. Only from `v2-unreadable` / `v2-missing`, and only for the account
 * captured before the first confirm opened.
 */
export async function replaceKeyVaultV2(forWallet: string, forGeneration: number): Promise<V2ActionResult> {
  const out = await v2.replace({ wallet: forWallet, generation: forGeneration });
  refreshIssue();
  return out;
}

/** Whether to show the one-time recovery-code nudge (after the first v1 → v2 migration). Reactive. */
export function keyVaultRecoveryNudge(): boolean {
  v2Tick();
  const w = walletAddress();
  if (!w || readNudge(w) !== 'pending') return false;
  const s = v2.status();
  return s.kind === 'held' && !s.hasRecoverySlot;
}

/** Dismiss the nudge for good (also when the user follows it). */
export function dismissKeyVaultRecoveryNudge(): void {
  const w = walletAddress();
  if (w) writeNudge(w, 'done');
  setV2Tick((n) => n + 1);
}

/** Dismiss the "recovery code no longer valid" notice. */
export function dismissKeyVaultCodeNotice(): void {
  codeInvalidFor = null;
  refreshIssue();
}

/** Run the session restore now (Settings opens it: the v2 state then reflects the node). */
export function ensureKeyVaultRestored(): void {
  controller.tryRestore();
  // v1 may already be `done` while v2 is still idle (its `/health` read
  // failed earlier this session): retry v2 alone.
  if (v2.status().kind === 'idle') void v2.hooks.restore();
}

/** The configured network was just pinned (index.tsx): retry what failed or had to wait before. */
export const onVaultNetworkPinned = (): void => gate.onPinned();

// Register into the crypto caches at module load (imported for side effects).
setKeyringChangeListener(() => controller.scheduleBackup());
setVaultRestoreRequester(tryRestoreKeyVault);
