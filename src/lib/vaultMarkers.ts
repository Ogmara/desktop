/**
 * Key-vault markers per wallet AND network (clients §8.5 / §8.5.1).
 *
 * Mainnet and testnet nodes never exchange vaults, so "this device has seen
 * this wallet's vault" only means something on the network it was seen on.
 * Up to web 0.89.3 / desktop 1.89.3 the markers were per wallet only: after a
 * move from testnet to mainnet every 404 read as "the node lost your backup"
 * and backups stayed paused.
 *
 * Rows are `<base>.<network>::<wallet>` (the `::<wallet>` suffix keeps the
 * sign-out wipe working). An older `<base>::<wallet>` row is taken over once by
 * {@link migrateVaultMarkers} and then kept, with a `<base>.taken::<wallet>`
 * row beside it: an older app version (a browser tab still open, a downgrade)
 * reads only that row and must keep its protection. Until it is taken over it
 * counts as seen on EVERY network, so a failed migration can only pause a
 * backup, never let one be overwritten.
 *
 * Pure (storage passed in): run `node --test src/lib/vaultMarkers.test.ts`.
 */

export type VaultNetwork = 'mainnet' | 'testnet';
const NETWORKS: readonly VaultNetwork[] = ['mainnet', 'testnet'];

/** The part of `localStorage` used here. Errors propagate: "can't read" is never "not set". */
export interface MarkerStorage {
  readonly length: number;
  key(i: number): string | null;
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
}

const SEP = '::';
/** v1 vault opened or published by this device (value: the wallet address). */
export const MARKER_SEEN = 'ogmara.keyVaultSeen';
/** v2 vault opened or published by this device (value: the wallet address). */
export const MARKER_V2_SEEN = 'ogmara.keyVaultV2Seen';
/** Id (hex) of the v2 recovery-code slot this device created or opened with. */
export const MARKER_V2_RECOVERY = 'ogmara.keyVaultV2RecoverySlot';
/** One-time recovery-code nudge: 'pending' / 'done'. */
export const MARKER_V2_NUDGE = 'ogmara.keyVaultV2Nudge';

/** Mobile only: '1' = the "recovery code no longer valid" notice is still to be shown. */
export const MARKER_V2_CODE_INVALID = 'ogmara.keyVaultV2CodeInvalid';

export type SeenBase = typeof MARKER_SEEN | typeof MARKER_V2_SEEN;
type MarkerBase = SeenBase | typeof MARKER_V2_RECOVERY | typeof MARKER_V2_NUDGE | typeof MARKER_V2_CODE_INVALID;
export const MARKER_BASES: readonly MarkerBase[] = [MARKER_SEEN, MARKER_V2_SEEN, MARKER_V2_RECOVERY, MARKER_V2_NUDGE, MARKER_V2_CODE_INVALID];

export const markerKey = (base: MarkerBase, network: VaultNetwork, wallet: string): string =>
  `${base}.${network}${SEP}${wallet}`;

const takenKey = (base: MarkerBase, wallet: string): string => `${base}.taken${SEP}${wallet}`;

/** The older rows: JSON-encoded on web and desktop (settings.ts), plain on mobile (a hex id may parse as a number). */
function legacyValue(raw: string): string {
  try {
    const v = JSON.parse(raw) as unknown;
    return typeof v === 'string' ? v : raw;
  } catch {
    return raw;
  }
}

/** Whether this device has seen `wallet`'s vault on `network`; null = can't tell. */
export function readSeen(s: MarkerStorage, base: SeenBase, network: VaultNetwork | null, wallet: string): boolean | null {
  if (!network) return null;
  try {
    if (s.getItem(markerKey(base, network, wallet)) === wallet) return true;
    const legacy = s.getItem(`${base}${SEP}${wallet}`);
    return legacy !== null && legacyValue(legacy) === wallet && s.getItem(takenKey(base, wallet)) === null;
  } catch {
    return null;
  }
}

/** Record a seen vault. Throws when it can't be stored (the publish then counts as failed and is retried). */
export function writeSeen(s: MarkerStorage, base: SeenBase, network: VaultNetwork, wallet: string): void {
  const k = markerKey(base, network, wallet);
  if (s.getItem(k) !== wallet) s.setItem(k, wallet);
}

/** A plain per-network value ('' = not set). */
export function readMarker(s: MarkerStorage, base: MarkerBase, network: VaultNetwork, wallet: string): string {
  return s.getItem(markerKey(base, network, wallet)) ?? '';
}

export function writeMarker(s: MarkerStorage, base: MarkerBase, network: VaultNetwork, wallet: string, value: string): void {
  const k = markerKey(base, network, wallet);
  if (value) s.setItem(k, value);
  else s.removeItem(k);
}

/**
 * Whether ANY account of this install left per-network state (creator pins,
 * seen removals, key metadata …) for `network`: rows named `….<network>…`, or
 * holding `"<network>:<channel>"` entries. Then an older marker may come from
 * there too.
 */
function usedOn(s: MarkerStorage, keys: readonly string[], network: VaultNetwork): boolean {
  return keys.some((k) => {
    if (!k.startsWith('ogmara.') || !k.includes(SEP) || MARKER_BASES.some((b) => k.startsWith(b))) return false;
    return k.includes(`.${network}`) || (s.getItem(k) ?? '').includes(`"${network}:`);
  });
}

/**
 * Take over the older per-wallet rows of EVERY account, once each. Must run
 * at boot BEFORE the configured network can change: `current` is the network
 * the older release ran on LAST (null = not known, then both), not always the
 * one a marker was written on. So a seen marker goes to:
 * - testnet, always: everyone was on testnet before mainnet, and a wrong mark
 *   there costs a paused testnet backup, a missing one can cost keys;
 * - mainnet, when `current` is mainnet or the install left traces there.
 *   Residual, accepted: mainnet used first, then testnet, with DMs and public
 *   channels only, leaves none and looks the same as "never on mainnet".
 *
 * The other rows go to `current` only. A row counts as taken over only after
 * its replacements were written; an error leaves it as it was.
 */
export function migrateVaultMarkers(s: MarkerStorage, current: VaultNetwork | null): void {
  let keys: string[];
  try {
    keys = [];
    for (let i = 0; i < s.length; i++) {
      const k = s.key(i);
      if (k) keys.push(k);
    }
  } catch {
    return;
  }
  let mainnetToo = true;
  try {
    mainnetToo = current !== 'testnet' || usedOn(s, keys, 'mainnet');
  } catch {
    /* can't tell: both */
  }
  for (const base of MARKER_BASES) {
    const prefix = `${base}${SEP}`;
    for (const k of keys) {
      if (!k.startsWith(prefix)) continue;
      const wallet = k.slice(prefix.length);
      try {
        if (s.getItem(takenKey(base, wallet)) !== null) continue;
        const value = legacyValue(s.getItem(k) ?? '');
        if (value && wallet) {
          if (base === MARKER_SEEN || base === MARKER_V2_SEEN) {
            if (value === wallet) {
              writeSeen(s, base, 'testnet', wallet);
              if (mainnetToo) writeSeen(s, base, 'mainnet', wallet);
            }
          } else {
            for (const n of NETWORKS) {
              if ((current === null || n === current) && !readMarker(s, base, n, wallet)) writeMarker(s, base, n, wallet, value);
            }
          }
        }
        s.setItem(takenKey(base, wallet), '1');
      } catch {
        /* not taken over: still honoured on every network, retried on the next boot */
      }
    }
  }
}

// --- which known nodes count for the v2 first-mint confirmation -------------

const other = (n: VaultNetwork): VaultNetwork => (n === 'mainnet' ? 'testnet' : 'mainnet');
const nodeKey = (network: VaultNetwork, url: string): string => `${network}|${url}`;
const NODES_MAX = 256;

/** Node (normalised URL) → time of its last `key_vault_v2` report. `<network>|<url>`; a bare URL is an older entry. */
export type Kv2Record = Record<string, number>;

/**
 * The record after `url` reported `network` and whether it has
 * `key_vault_v2`; null = unchanged. A node lives on ONE network: its entry on
 * the other one and any older entry are replaced. An unknown network changes
 * nothing.
 */
export function noteKv2Node(rec: Kv2Record, url: string, network: unknown, hasV2: boolean, now: number): Kv2Record | null {
  if (network !== 'mainnet' && network !== 'testnet') return null;
  const next = { ...rec };
  delete next[url];
  delete next[nodeKey(other(network), url)];
  const mine = nodeKey(network, url);
  if (hasV2) next[mine] = now;
  else delete next[mine];
  if (!hasV2 && Object.keys(next).length === Object.keys(rec).length) return null;
  return Object.fromEntries(Object.entries(next).sort((a, b) => b[1] - a[1]).slice(0, NODES_MAX));
}

/** Whether `url` counts as a `key_vault_v2` node of `network` (an older entry without a network counts: fail closed). */
export function isKv2Node(rec: Kv2Record, url: string, network: VaultNetwork): boolean {
  return nodeKey(network, url) in rec || url in rec;
}

/** Whether `url` last reported the other network (asked last: it may have moved). */
export function isOtherNetworkNode(rec: Kv2Record, url: string, network: VaultNetwork): boolean {
  return nodeKey(other(network), url) in rec;
}
