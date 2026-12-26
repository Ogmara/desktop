/**
 * Auth state — reactive Solid.js signals for wallet authentication.
 *
 * Desktop-specific: only supports built-in wallet mode (no Klever
 * extension, no K5 delegation). All signing uses the vault's WalletSigner.
 */

import { createSignal } from 'solid-js';
import type { WalletSigner } from '@ogmara/sdk';
import {
  vaultInit,
  vaultStore,
  vaultGenerate,
  vaultWipe,
  vaultGetSigner,
  vaultGetAddress,
  vaultActivate,
  vaultListAccounts,
  vaultRemoveAccount,
  vaultAddAccount,
} from './vault';
import { getClient } from './api';
import { getSetting, setSetting } from './settings';
import { ensureDeviceEncBinding } from './deviceEnc';
import {
  setWalletScope,
  wipeWalletScope,
  runWalletScopeMigrationOnce,
  runWalletSwitchResets,
  bumpSwitchGeneration,
} from './walletScope';
import { vaultMigrationsReady } from './vaultMigration';
import { markUnreadBaselinePending } from './unreadBaseline';

export type AuthStatus = 'none' | 'loading' | 'locked' | 'ready';
export type WalletSource = 'builtin' | null;

const [authStatus, setAuthStatus] = createSignal<AuthStatus>('none');
const [walletAddress, setWalletAddress] = createSignal<string | null>(null);
const [walletSource, setWalletSource] = createSignal<WalletSource>(null);
const [isRegistered, setIsRegistered] = createSignal(false);
/** The L2 signing address. Same as walletAddress for built-in wallets. */
const [l2Address, setL2Address] = createSignal<string | null>(null);
/** True if device registration on the L2 node failed. */
const [deviceMappingFailed, setDeviceMappingFailed] = createSignal(false);
/** Error message from the last failed device registration attempt. */
const [deviceMappingError, setDeviceMappingError] = createSignal<string | null>(null);
/** True when a wallet was just created/imported this session (triggers PIN setup prompt). */
const [walletJustCreated, setWalletJustCreated] = createSignal(false);

export { authStatus, walletAddress, walletSource, isRegistered, l2Address, deviceMappingFailed, deviceMappingError, walletJustCreated };

/** Get the current signer (from vault). */
export function getSigner(): WalletSigner | null {
  return vaultGetSigner();
}

/** Initialize auth on app startup. Loads vault, attaches signer to client. */
export async function initAuth(): Promise<void> {
  setAuthStatus('loading');
  try {
    // BEFORE anything reads or creates a wallet. The adoption migration claims
    // the pre-namespacing global keys for whoever last owned them, and must run
    // exactly once while no account is scoped — running it later, with a
    // different account active, would irreversibly adopt the previous
    // account's channels, topic groups and hidden DMs into the new namespace.
    runWalletScopeMigrationOnce();
    // Shares the memoized run with `App.tsx`, which starts independently.
    await vaultMigrationsReady();
    const address = await vaultInit();
    if (address) {
      const signer = vaultGetSigner();
      if (signer) {
        getClient().withSigner(signer);

        // Restore wallet source and address from persisted settings
        const savedSource = getSetting('walletSource');
        const savedAddress = getSetting('walletAddress');

        // Point per-account storage at this wallet BEFORE any per-account
        // setting is read below.
        setWalletScope(address);
        // L2 address is always the device key (signer) address
        setL2Address(address);

        if (savedSource === 'builtin' && savedAddress) {
          setWalletAddress(address);
          setWalletSource('builtin');
          setAuthStatus('ready');
          checkRegistrationStatus();
        } else {
          // Vault has a valid key but localStorage was cleared (e.g., Tauri
          // dev restart, cache clear). The OS keyring is the source of truth
          // for desktop — if a key exists, it's a built-in wallet.
          setWalletAddress(address);
          setWalletSource('builtin');
          setSetting('walletSource', 'builtin');
          setSetting('walletAddress', address);
          setAuthStatus('ready');
          checkRegistrationStatus();
        }
        // Publish this device's encryption-key binding (E2E P0, §2.4).
        // Best-effort + idempotent: a failure retries on the next login.
        void ensureDeviceEncBinding().catch((e) =>
          console.warn('[deviceEnc] binding failed:', e),
        );
        return;
      }
    }
    setAuthStatus('none');
  } catch {
    setAuthStatus('none');
  }
}

/** Connect with a hex-encoded private key (import). */
export async function connectWithKey(hexKey: string): Promise<string> {
  const address = await vaultStore(hexKey);
  const signer = vaultGetSigner()!;
  getClient().withSigner(signer);
  setWalletAddress(address);
  // Before the per-account `setSetting` calls below, or they land in the
  // previous account's namespace (or the bare key with none active).
  setWalletScope(address);
  setL2Address(address);
  setWalletSource('builtin');
  setSetting('walletSource', 'builtin');
  setSetting('walletAddress', address);
  setAuthStatus('ready');
  // Replace the anonymous socket, or this wallet gets no live DMs until restart.
  void import('./ws').then(({ initWs }) => initWs(vaultGetSigner() ?? undefined)).catch(() => {});
  setWalletJustCreated(true);
  // Another account's state may still be set; a busy node would leave it there.
  setIsRegistered(false);
  checkRegistrationStatus();
  // Publish this wallet's device encryption-key binding (E2E P0, §2.4) so peers
  // can wrap DM keys to it on the FIRST session — not only after a restart.
  void ensureDeviceEncBinding().catch((e) =>
    console.warn('[deviceEnc] binding failed:', e),
  );
  return address;
}

/** Generate a new wallet and connect. */
export async function generateWallet(): Promise<string> {
  const address = await vaultGenerate();
  // Brand-new wallet: start its default channel read (see unreadBaseline.ts).
  // Set before the scope flip so the Sidebar sees it on the first live list.
  markUnreadBaselinePending(address);
  const signer = vaultGetSigner()!;
  getClient().withSigner(signer);
  setWalletAddress(address);
  // Before the per-account `setSetting` calls below, or they land in the
  // previous account's namespace (or the bare key with none active).
  setWalletScope(address);
  setL2Address(address);
  setWalletSource('builtin');
  setWalletJustCreated(true);
  setSetting('walletSource', 'builtin');
  setSetting('walletAddress', address);
  setAuthStatus('ready');
  // Replace the anonymous socket, or this wallet gets no live DMs until restart.
  void import('./ws').then(({ initWs }) => initWs(vaultGetSigner() ?? undefined)).catch(() => {});
  // Another account's state may still be set; a busy node would leave it there.
  setIsRegistered(false);
  checkRegistrationStatus();
  // Publish this wallet's device encryption-key binding (E2E P0, §2.4).
  void ensureDeviceEncBinding().catch((e) =>
    console.warn('[deviceEnc] binding failed:', e),
  );
  return address;
}

/**
 * Tear down everything bound to the CURRENT account, before another takes over.
 *
 * Ordering is load-bearing, in this order:
 *
 *   1. The WebSocket closes FIRST. A switch re-renders the tree, and a socket
 *      left open delivers the previous account's frames into the new account's
 *      mounted views.
 *   2. Pending tx-confirm prompts are cancelled — one armed under account A
 *      that resolves after the switch would sign with B's key.
 *   3. The E2E and media caches are cleared and AWAITED, not fired and
 *      forgotten. A cache that clears after the new account's session starts
 *      is the same bug with a shorter window.
 */
export async function tearDownAccountSession(): Promise<void> {
  const { closeWs } = await import('./ws');
  closeWs();

  const { cancelAllPending } = await import('./txConfirm');
  cancelAllPending();

  await Promise.all([
    import('./dmCrypto').then(({ clearDmKeyCache }) => clearDmKeyCache()),
    import('./channelCrypto').then(({ clearChannelKeyCache }) => clearChannelKeyCache()),
    import('./keyVault').then(({ clearKeyVaultSession }) => clearKeyVaultSession()),
    import('./mediaCrypto').then(({ clearMediaObjectUrls }) => clearMediaObjectUrls()),
    import('./ownAvatar').then(({ clearOwnAvatar }) => clearOwnAvatar()),
  ]).catch(() => {
    /* a cache that refuses to clear must not strand the user mid-switch */
  });
}

/**
 * Switch to another account held on this device.
 *
 * The order below is the fix for the worst class of bug here:
 *
 *   - `runWalletSwitchResets()` runs BEFORE `vaultActivate`. Activation moves
 *     the vault's notion of the active account, and a debounced upload timer
 *     firing between that and the scope flip resolves `vaultExportKey()` — the
 *     NEW account's key — while still holding the OLD account's data, writing
 *     a blob nothing can open.
 *   - `vaultActivate` runs BEFORE the teardown. A failed activation must not
 *     leave the session gutted with no signer; if the key will not load, this
 *     throws having changed nothing.
 */
/**
 * Serializes account switches.
 *
 * Every step after `vaultActivate` re-reads mutable module state, so two
 * overlapping switches interleave into a mismatched session: call #1 resumes
 * after call #2 activated a different account, reads `vaultGetSigner()` — now
 * the OTHER account's signer — and pairs it with its own address and scope.
 * The client then signs as one account while storage is scoped to another, and
 * every `walletAddress()`-based guard compares a value against itself and
 * passes.
 */
let switchInFlight: Promise<void> | null = null;

export async function switchAccount(addr: string): Promise<void> {
  // Chain rather than reject: callers (AddAccountView, the disconnect
  // handover) treat a switch as a plain await, and failing them on
  // concurrency would be a worse experience than making them wait.
  const run = (switchInFlight ?? Promise.resolve())
    .catch(() => {})
    .then(() => switchAccountInner(addr));
  switchInFlight = run.catch(() => {});
  return run;
}

async function switchAccountInner(addr: string): Promise<void> {
  if (addr === walletAddress()) return;

  // FIRST, synchronously, before `vaultActivate()` — see walletScope.ts's
  // `bumpSwitchGeneration()` doc. `vaultActivate()` flips `vaultActiveAddress()`
  // as a side effect of the very next line, ahead of every other signal this
  // switch will eventually update — a generation bumped any later would still
  // leave a window where an in-flight async chain from the OLD account could
  // read the NEW `vaultActiveAddress()` and mistake it for its own.
  bumpSwitchGeneration();
  runWalletSwitchResets();

  const loaded = await vaultActivate(addr);
  if (!loaded) throw new Error('That account could not be unlocked on this device');

  await tearDownAccountSession();

  const signer = vaultGetSigner();
  if (!signer) throw new Error('No signer after activation');

  // Scope, client and state together, so nothing observes a half-switched app.
  setWalletScope(loaded);
  getClient().withSigner(signer);
  setWalletAddress(loaded);
  setL2Address(loaded);
  setWalletSource('builtin');
  setAuthStatus('ready');
  setIsRegistered(false);

  // These are global, and identify WHICH account is active.
  setSetting('walletSource', 'builtin');
  setSetting('walletAddress', loaded);

  const { initWs } = await import('./ws');
  initWs(signer);

  void ensureDeviceEncBinding().catch((e) =>
    console.warn('[deviceEnc] binding failed after switch:', e),
  );
  void checkRegistrationStatus();
}

/** Disconnect wallet and wipe vault. */
export async function disconnectWallet(): Promise<void> {
  // Capture before anything clears it — the wipe needs to know which namespace
  // to remove, and `walletAddress()` is nulled part-way through.
  const leaving = walletAddress();
  // FIRST, synchronously — see walletScope.ts's `bumpSwitchGeneration()` doc.
  bumpSwitchGeneration();
  // Cancel armed settings-sync uploads before tearing anything down: a timer
  // firing mid-teardown resolves `vaultExportKey()` and would seal this
  // account's data under whatever key is current by then, or upload it after
  // the vault is gone.
  runWalletSwitchResets();

  // Removes THIS account only, and hands over to another held wallet.
  //
  // It used to call the total `vaultWipe()`. Under multi-account that is a
  // two-click path — whose confirmation still says "your wallet", singular —
  // that would erase every wallet on the device with no per-account export
  // gate. A total wipe is a separate, differently-worded action.
  const others = (await vaultListAccounts().catch(() => [])).filter((e) => e.a !== leaving);

  // or it recreates the very breadcrumbs that wipe just removed — and the
  // recovery scan would resurrect the removed address.
  // The DESTRUCTIVE step first, because it is the one that can fail or be
  // refused: removing the last wallet key raises a native confirmation the
  // webview cannot dismiss, and the user may cancel it. Tearing the session
  // down first would leave the app with a closed socket and cleared caches
  // while the account is still there — signed in to nothing.
  if (leaving) {
    await vaultRemoveAccount(leaving);
  } else {
    // No active account to scope to — fall back to the total wipe.
    await vaultWipe();
  }
  // NO separate enc-key wipe here.
  //
  // `vaultRemoveAccount` already deletes `SS.encPrivFor(addr)` (it is in
  // `keyArtefactsFor`) and already wipes the account's namespace, which covers
  // the scoped `deviceId` / `encKeyBound` markers. Calling `wipeDeviceEncKey()`
  // as well was worse than redundant: it resolves its slot from
  // `vaultActiveAddress()`, which the removal has just set to null, so it fell
  // back to the SHARED legacy slot `ogmara.vault.enc_private_key` and deleted
  // that — destroying the pre-v2 device identity for every other account on
  // the device, exactly what its own doc comment forbids.

  // Only now: close the socket and clear the DM/channel/media/key-vault caches
  // for the departing account. Before any handover below — an earlier version
  // cleared them fire-and-forget at the END, which under a handover would have
  // wiped the INCOMING account's freshly-populated caches instead.
  await tearDownAccountSession();
  setSetting('walletSource', '');
  setSetting('walletAddress', '');
  setSetting('deviceRegistered', '');
  // Remove this account's namespaced data. Namespacing alone would keep it
  // addressable on disk forever; wiping alone would lose it on every switch.
  // Doing both means an account's data survives a SWITCH but not a deliberate
  // disconnect.
  if (leaving) wipeWalletScope(leaving);
  setWalletAddress(null);
  setL2Address(null);
  setWalletSource(null);
  setAuthStatus('none');
  setIsRegistered(false);
  // Cleared LAST: this fires the store resets, which reload each signal from
  // the (now empty) namespace, so the UI drops the previous account's lists in
  // the same tick rather than at the next launch.
  setWalletScope(null);

  // Another wallet is still held — activate it rather than leaving the app
  // signed out, which would misrepresent what just happened.
  if (others.length > 0) {
    try {
      await switchAccount(others[0].a);
    } catch {
      /* leave signed out rather than half-switched */
    }
  }
}

/** Raised by every check and every known result: an older check still running must not
 *  overwrite a newer answer (a node may not know a registration made just now). */
let registrationRun = 0;

/** Update on-chain registration status and invalidate profile cache. */
export function setRegistrationStatus(registered: boolean): void {
  registrationRun++;
  // Invalidate profile cache so the verified badge updates immediately
  const addr = walletAddress();
  if (addr && registered) {
    import('./profile').then(({ invalidateProfile }) => invalidateProfile(addr));
  }
  setIsRegistered(registered);
}

/**
 * Check on-chain registration status by querying the L2 node's user profile.
 * A user is "verified" when `registered_at > 0` (set by the chain scanner
 * from a SC UserRegistered event).
 */
export async function checkRegistrationStatus(): Promise<void> {
  const addr = walletAddress();
  if (!addr) return;
  const run = ++registrationRun;
  const outdated = () => run !== registrationRun || walletAddress() !== addr;
  for (let attempt = 1; attempt <= 4; attempt++) {
    try {
      const resp = await getClient().getUserProfile(addr);
      // The account can change across that await; applying afterwards would show
      // one account's verified state for another, and cache one account's avatar
      // under the other's (now namespaced) key.
      if (outdated()) return;
      setIsRegistered(resp.user.registered_at > 0);
      // Cache the user's OWN avatar image locally while we're (presumably) on a
      // node that has it, so it keeps rendering after switching to a node
      // without IPFS / without this user's media. Best-effort, fire-and-forget.
      import('./ownAvatar').then(({ ensureOwnAvatarCached }) =>
        ensureOwnAvatarCached(resp.user.avatar_cid),
      ).catch(() => { /* non-critical */ });
      return;
    } catch (e) {
      if (outdated()) return;
      // Only the node's own "unknown user" means not registered. A busy or
      // unreachable node says nothing: keep the state (an account switch has
      // already reset it) and ask again.
      if (String(e).includes('API error (404)')) {
        setIsRegistered(false);
        return;
      }
      await new Promise((r) => setTimeout(r, 1000 * attempt));
      if (outdated()) return;
    }
  }
}
