/**
 * Diagnostics only (desktop 1.88.1): the `wrap_alg` of the channel keys this
 * device unwrapped recently (0 = classic, 1 = X-Wing hybrid), for the E2E
 * self-check. Key prefixes only — never key material. Bounded.
 */
const MAX = 32;
const algs = new Map<string, number>();

/** Record the wrap algorithm a channel key at (scope, epoch) arrived with. */
export function noteChannelWrapAlg(scopeHex: string, epoch: number, wrapAlg: number | null | undefined): void {
  const k = `${scopeHex.slice(0, 12)}…:${epoch}`;
  algs.delete(k);
  algs.set(k, wrapAlg ?? 0);
  if (algs.size > MAX) algs.delete(algs.keys().next().value as string);
}

/** The recorded channel key algorithms, oldest first. */
export function channelWrapAlgs(): Record<string, number> {
  return Object.fromEntries(algs);
}

/** Forget them (account switch). */
export function clearChannelWrapAlgs(): void {
  algs.clear();
}
