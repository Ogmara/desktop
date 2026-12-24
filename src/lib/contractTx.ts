/**
 * Helpers around a contract call. No network access of their own (the caller
 * passes it in), so they can be tested without a browser or a chain.
 */

/**
 * The spelling under which a device key has an active on-chain delegation.
 *
 * The contract compares the key's TEXT, so a key delegated by another tool in
 * uppercase can only be revoked in uppercase. Asks for the lowercase form
 * first (what this app writes), then the typed and the uppercase one. If none
 * is active, or the chain cannot be asked, returns the lowercase form: the
 * transaction then reports the contract's own reason.
 */
export async function activeKeySpelling(
  publicKeyHex: string,
  isActive: (key: string) => Promise<boolean>,
): Promise<string> {
  const lower = publicKeyHex.toLowerCase();
  for (const key of new Set([lower, publicKeyHex, publicKeyHex.toUpperCase()])) {
    try {
      if (await isActive(key)) return key;
    } catch {
      // Not answered for this spelling; the others may still be.
    }
  }
  return lower;
}

/**
 * Whether a `getDelegation` answer describes a delegation that was not
 * revoked. The record is 4 fields: permissions (1 byte), expires_at,
 * created_at and revoked_at (8 bytes each, big endian). An EXPIRED one counts:
 * the contract still lets it be revoked.
 */
export function isUnrevokedDelegation(recordBase64: string | undefined): boolean {
  if (!recordBase64) return false;
  const bytes = atob(recordBase64);
  return bytes.length === 25 && /^\0{8}$/.test(bytes.slice(17));
}

/**
 * Wait until a broadcast transaction has a result on-chain. A broadcast only
 * means the node took it; the contract can still refuse the call.
 *
 * @param fetchTx - returns the transaction, or null while it is unknown
 * @returns `true` once it succeeded, `false` if there was no result in time
 * @throws with the chain's reason if it failed
 */
export async function waitForTransaction(
  fetchTx: () => Promise<{ status?: string; resultCode?: string } | null>,
  { timeoutMs = 40_000, delayMs = 2000 } = {},
): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let expired = false;
  // Bounds the whole wait, also when a single request hangs.
  const deadline = new Promise<null>((resolve) => {
    timer = setTimeout(() => {
      expired = true;
      resolve(null);
    }, timeoutMs);
  });
  while (!expired) {
    const tx = await Promise.race([fetchTx().catch(() => null), deadline]);
    if (tx?.status === 'success' || tx?.status === 'fail') clearTimeout(timer);
    if (tx?.status === 'success') return true;
    if (tx?.status === 'fail') throw new Error(`Transaction failed: ${tx.resultCode || 'unknown reason'}`);
    await Promise.race([new Promise((resolve) => setTimeout(resolve, delayMs)), deadline]);
  }
  return false;
}
