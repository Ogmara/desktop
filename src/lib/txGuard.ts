/**
 * Never pay twice because an answer got lost.
 *
 * When the reply to a broadcast does not arrive, the transaction may still have
 * been accepted. Reporting that as "failed" invites a second try, and with the
 * next nonce both would be executed. So the transaction is looked up by its hash
 * first, and as long as it can't be found, a new try uses the SAME nonce: the
 * chain executes at most one transaction per nonce.
 */

/** It is not known whether the transaction went through, or an earlier one did. */
export class TxUnknownError extends Error {
  readonly txHash: string;
  constructor(message: string, txHash: string) {
    super(message);
    this.name = 'TxUnknownError';
    this.txHash = txHash;
  }
}

export interface ChainTx {
  status?: string;
  resultCode?: string;
}

/** Keeps open transactions across an app restart; same shape as localStorage and AsyncStorage. */
export interface OpenTxStore {
  getItem: (key: string) => string | null | Promise<string | null>;
  setItem: (key: string, value: string) => void | Promise<void>;
  removeItem: (key: string) => void | Promise<void>;
}

interface Deps {
  /** The transaction, null when the chain does not know it; throws when that can't be told. */
  lookup: (txHash: string) => Promise<ChainTx | null>;
  /** Text for "not known whether it went through". */
  unknownText: (txHash: string) => string;
  /** Text for "the earlier one went through; nothing was sent now". */
  earlierText: (txHash: string) => string;
  store: OpenTxStore;
  now?: () => number;
  pause?: (ms: number) => Promise<void>;
}

/** Transactions of unknown outcome of one sender, all with this one nonce. */
interface OpenTx {
  nonce: number;
  hashes: string[];
  at: number;
  /** When the nonce was first seen used up although none of ours is listed. */
  usedAt?: number;
}

const LOOKUPS = 5;
const LOOKUP_PAUSE_MS = 2000;
const SEND_LIMIT_MS = 20_000;
/** How long the chain's index may lag behind the account's nonce. */
const INDEXING_MS = 60_000;

export function createTxGuard(deps: Deps) {
  const now = deps.now ?? Date.now;
  const pause = deps.pause ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  /** Also held in memory: a storage that fails must not switch the guard off. */
  const open = new Map<string, OpenTx | null>();
  const keyOf = (sender: string) => `ogmara.openTx.${sender}`;

  async function load(sender: string): Promise<OpenTx | undefined> {
    const held = open.get(sender);
    // null: settled in this session, but the storage could not delete it.
    if (held !== undefined) return held ?? undefined;
    try {
      const o = JSON.parse((await deps.store.getItem(keyOf(sender))) ?? 'null');
      if (Number.isSafeInteger(o?.nonce) && Number.isFinite(o.at) && Array.isArray(o.hashes) && o.hashes.length > 0) return o;
    } catch { /* unreadable: as if there were none */ }
    return undefined;
  }

  async function keep(sender: string, o: OpenTx | undefined): Promise<void> {
    open.set(sender, o ?? null);
    try {
      if (o) await deps.store.setItem(keyOf(sender), JSON.stringify(o));
      else {
        await deps.store.removeItem(keyOf(sender));
        // Deleted: read the storage again next time, another tab may write to it.
        if (open.get(sender) === null) open.delete(sender);
      }
    } catch { /* still held in memory */ }
  }

  /** The nonce for the next transaction. Throws when an open one went through or can't be checked. */
  async function nonceFor(sender: string, next: () => Promise<number>): Promise<number> {
    const o = await load(sender);
    if (!o) return next();
    // Before the lookups: a transaction included after this is refused by the chain.
    const fresh = await next();
    for (const hash of o.hashes) {
      let tx: ChainTx | null;
      try {
        tx = await deps.lookup(hash);
      } catch {
        throw new TxUnknownError(deps.unknownText(hash), hash);
      }
      if (!tx) continue;
      await keep(sender, undefined);
      if (tx.status === 'fail') return next();
      throw new TxUnknownError(deps.earlierText(hash), hash);
    }
    if (fresh <= o.nonce) return o.nonce;
    // The nonce is used up, yet none of ours is listed: give the index its time.
    // A time in the future comes from a device clock that was corrected since.
    const usedAt = o.usedAt && o.usedAt <= now() ? o.usedAt : now();
    if (now() - usedAt < INDEXING_MS) {
      await keep(sender, { ...o, usedAt });
      const last = o.hashes[o.hashes.length - 1];
      throw new TxUnknownError(deps.unknownText(last), last);
    }
    await keep(sender, undefined);
    return fresh;
  }

  /**
   * Broadcast and return the transaction hash. `send` resolves with the node's
   * complete answer; `reject` turns a refusal by the node into the error to throw.
   */
  async function broadcast(
    sender: string,
    nonce: number,
    txHash: string,
    send: () => Promise<{ ok: boolean; status: number; text: string }>,
    reject: (text: string, status: number) => Error,
  ): Promise<string> {
    const before = await load(sender);
    await keep(sender, { nonce, hashes: [...(before?.hashes ?? []).filter((h) => h !== txHash), txHash], at: now() });

    let timer: ReturnType<typeof setTimeout> | undefined;
    const limit = new Promise<null>((r) => { timer = setTimeout(() => r(null), SEND_LIMIT_MS); });
    const resp = await Promise.race([send().catch(() => null), limit]).finally(() => clearTimeout(timer));
    let body: any = null;
    try { body = resp && JSON.parse(resp.text); } catch { /* not the node's own answer */ }

    if (resp?.ok && body && !body.error) {
      await keep(sender, undefined);
      return body.data?.txsHashes?.[0] || body.data?.txHash || txHash;
    }

    /** The hash when the chain has it; throws when it failed there; null when not listed. */
    const settled = async (): Promise<string | null> => {
      const tx = await deps.lookup(txHash).catch(() => null);
      if (!tx) return null;
      await keep(sender, undefined);
      if (tx.status === 'fail') throw new Error(`Transaction failed: ${tx.resultCode || 'unknown reason'}`);
      return txHash;
    };

    // "Nonce already used" can mean that this very transaction was delivered twice
    // (connections repeat a request on their own) and the first one counted.
    const nonceUsed = /lowerNonceInTx:\s*true/i.test(String(body?.error ?? ''));
    if (resp && resp.status < 500 && body?.error && !nonceUsed) {
      const done = await settled();
      if (done) return done;
      await keep(sender, before);
      throw reject(resp.text, resp.status);
    }

    // No answer, a server error, or an answer from something in between (a proxy).
    for (let i = 0; i < LOOKUPS; i++) {
      await pause(LOOKUP_PAUSE_MS);
      const done = await settled();
      if (done) return done;
    }
    throw new TxUnknownError(deps.unknownText(txHash), txHash);
  }

  return { nonceFor, broadcast };
}
