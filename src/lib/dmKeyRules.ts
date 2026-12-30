/**
 * Rules for the keys of direct messages, without any state. The same file in the
 * web, desktop and mobile app.
 */

/** Entries of the key backup for the same conversation, epoch and author. */
const FURTHER_KEY = /^#(?:alt|ns|ovf)[1-9]\d{0,5}$/;

/**
 * Further keys that the backup holds under `name` (`conversation:epoch:author`):
 * `#alt<n>`, `#ovf<n>` (another key) and `#ns<n>` (nobody proved who it is from),
 * as the Rust SDK writes them. Only for reading: whether one fits shows when the
 * message is decrypted.
 */
export function furtherKeys(keys: ReadonlyMap<string, Uint8Array>, name: string): Uint8Array[] {
  const out: Uint8Array[] = [];
  for (const [k, v] of keys) {
    if (k.length > name.length && k.startsWith(name) && FURTHER_KEY.test(k.slice(name.length))) out.push(v);
  }
  return out;
}

/**
 * Name of a device that got a key. With its encryption key, because a device can
 * replace that one and keep its ID.
 */
export function coveredName(t: { target: string; deviceId: string; encPub: string }): string {
  return `${t.target}:${(t.deviceId ?? '').toLowerCase()}:${(t.encPub ?? '').toLowerCase()}`;
}

/**
 * Whether a device cannot get a key any more, only one with another epoch. The
 * node keeps the first wrap of an epoch (`already_present`, from l2-node 0.167.0
 * on also for direct messages), and that one is probably for encryption keys which
 * the device does not have any more: it published its current ones (`boundTs`)
 * after the key was made (`keyTs`).
 *
 * A device that joined later and got the key before this app started looks the
 * same. It then costs one new epoch, after which `keyTs` is the newer one.
 *
 * `gaveOtherKeys`: this app itself gave the key to other encryption keys of the
 * device. That settles it, however wrong the clocks are.
 */
export function isLockedOut(
  answer: unknown, boundTs: number | undefined, keyTs: number, gaveOtherKeys = false,
): boolean {
  if (!isSlotTaken(answer)) return false;
  return gaveOtherKeys || (typeof boundTs === 'number' && boundTs > keyTs);
}

/** Whether the node kept an earlier wrap in the slot instead of the one it was just given. */
export function isSlotTaken(answer: unknown): boolean {
  return (answer as { key_status?: unknown } | null | undefined)?.key_status === 'already_present';
}

/** Whether `covered` (names from {@link coveredName}) has the device with other encryption keys. */
export function coveredWithOtherKeys(
  covered: ReadonlySet<string>, t: { target: string; deviceId: string; encPub: string },
): boolean {
  const name = coveredName(t);
  const device = name.slice(0, name.lastIndexOf(':') + 1);
  for (const c of covered) if (c !== name && c.startsWith(device)) return true;
  return false;
}

/**
 * Whether a device of `wallet` got the key and still has the encryption keys it was for.
 * `replaced`: devices as the node lists them now, whose earlier names no longer count.
 */
export function walletCanRead(
  covered: ReadonlySet<string>, wallet: string, replaced: readonly { target: string; deviceId: string; encPub: string }[],
): boolean {
  const current = new Map(replaced.map((t) => {
    const name = coveredName(t);
    return [name.slice(0, name.lastIndexOf(':')), name] as const;
  }));
  for (const c of covered) {
    if (!c.startsWith(`${wallet}:`)) continue;
    const now = current.get(c.slice(0, c.lastIndexOf(':')));
    if (now === undefined || now === c) return true;
  }
  return false;
}
