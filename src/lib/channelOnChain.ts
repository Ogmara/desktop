/**
 * Registering a public channel on chain without paying for nothing.
 *
 * The contract charges for a creation that fails too, and the answer to a
 * payment can get lost. So the contract is asked before AND after: who holds
 * this name? No network access of its own, so it can be tested without a chain.
 */
import { TxUnknownError } from './txGuard.ts';

export interface ChannelOwner {
  id: number;
  /** Public key of the creator, lowercase hex. */
  creator: string;
}

/** A view's answer: its hex data, or null when the contract has no such channel. */
export function readChannelView(body: any): string | null {
  const hex = body?.data?.data;
  if (typeof hex === 'string' && /^([0-9a-f]{2})+$/i.test(hex) && !body.error) return hex.toLowerCase();
  // Only the contract's own words mean "free"; "contract not found" does not.
  if (/\bChannel not found\b/.test(String(body?.error ?? ''))) return null;
  throw new Error('The contract could not be asked for the channel');
}

/**
 * The registered type from `getChannelInfo`, of which this API returns the first
 * value only. A zero comes back as an empty string.
 */
export function readChannelType(body: any): 0 | 1 {
  const hex = body?.data?.data;
  if (!body?.error && (hex === '' || hex === '00')) return 0;
  if (!body?.error && hex === '01') return 1;
  throw new Error('The contract could not be asked for the channel');
}

/** Who holds a channel name, asked through the contract's two views. */
export async function findChannel(
  slugHex: string,
  view: (funcName: string, argHex: string) => Promise<any>,
): Promise<ChannelOwner | null> {
  const idHex = readChannelView(await view('getChannelBySlug', slugHex));
  if (idHex === null) return null;
  const id = parseInt(idHex, 16);
  const creator = readChannelView(await view('getChannelCreator', idHex));
  if (!Number.isSafeInteger(id) || id < 1 || creator?.length !== 64) {
    throw new Error('The contract could not be asked for the channel');
  }
  return { id, creator };
}

interface Steps {
  /** Public key of the wallet that creates the channel, lowercase hex. */
  owner: string;
  find: () => Promise<ChannelOwner | null>;
  /** Whether that wallet is still the active one. */
  sameAccount: () => boolean;
  /** Pays and sends; returns the transaction hash. */
  create: () => Promise<string>;
  /** Throws when the transaction failed on chain. */
  wait: (txHash: string) => Promise<unknown>;
  takenText: () => string;
  /** Paid, but not visible yet. */
  pendingText: () => string;
  onWaiting?: () => void;
  pause?: (ms: number) => Promise<void>;
}

const FINDS = 5;
const FIND_PAUSE_MS = 2000;

/**
 * The channel's on-chain ID; null when the account changed before anything
 * was paid. A name this wallet already registered is not paid for again.
 */
export async function registerChannel(s: Steps): Promise<number | null> {
  const pause = s.pause ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));

  const before = await s.find();
  if (!s.sameAccount()) return null;
  if (before) {
    if (before.creator !== s.owner) throw new Error(s.takenText());
    return before.id;
  }

  let failure: unknown;
  try {
    const txHash = await s.create();
    s.onWaiting?.();
    await s.wait(txHash);
  } catch (e) {
    // Only an unknown outcome can still mean that the channel was registered.
    if (!(e instanceof TxUnknownError)) throw e;
    failure = e;
  }

  // The node that answers may be a moment behind.
  for (let i = 0; i < FINDS; i++) {
    if (i > 0) await pause(FIND_PAUSE_MS);
    const after = await s.find().catch(() => null);
    if (!after) continue;
    if (after.creator === s.owner) return after.id;
    throw failure ?? new Error(s.pendingText());
  }
  throw failure ?? new Error(s.pendingText());
}
