/**
 * The full address for what the user typed as a node. A bare `host` or `host:port`
 * is tried with https and http; https wins. Nodes at home often have http only.
 * `null` when neither answers.
 */
export async function nodeAddress(
  typed: string,
  /** Whether a node answers at this address. */
  answers: (url: string) => Promise<boolean>,
): Promise<string | null> {
  const bare = typed.trim().replace(/\/+$/, '');
  if (!bare || /^https?:\/\//i.test(bare)) return bare;
  const https = `https://${bare}`;
  const http = `http://${bare}`;
  // Both at once: a host that drops packets would otherwise take two timeouts.
  const plain = answers(http).catch(() => false);
  if (await answers(https).catch(() => false)) return https;
  return (await plain) ? http : null;
}
