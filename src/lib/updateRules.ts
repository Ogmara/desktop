/** When to look for an update and when to show one. No storage, no network. */

export const CHECK_EVERY_MS = 24 * 3600_000;
export const LATER_MS = 3 * 24 * 3600_000;

/** `last` also counts failed checks: an unreachable server is not asked again at once. */
export function checkDue(now: number, last: number, enabled: boolean): boolean {
  return enabled && (now - last >= CHECK_EVERY_MS || last > now); // the clock was set back
}

export interface Later { version: string; until: number }

/** A skipped or postponed version stays hidden; a newer one is shown again. */
export function noticeVisible(version: string, skipped: string, later: Later | null, now: number): boolean {
  if (!version || version === skipped) return false;
  return !(later && later.version === version && now < later.until && later.until - now <= LATER_MS);
}

/** Whether `a` is a higher version than `b`; anything that is not `1.2.3` is not. */
export function isHigher(a: string, b: string): boolean {
  const parse = (v: string) => /^(\d+)\.(\d+)\.(\d+)$/.exec(v)?.slice(1).map(Number);
  const [x, y] = [parse(a), parse(b)];
  if (!x || !y) return false;
  const i = x.findIndex((n, k) => n !== y[k]);
  return i >= 0 && x[i] > y[i];
}

const RELEASES = 'https://github.com/Ogmara/desktop/releases';

/** The release page. Built here: no address from the network is ever opened. */
export function releasePage(version: string, beta: boolean): string {
  return !beta && /^\d+\.\d+\.\d+$/.test(version) ? `${RELEASES}/tag/v${version}` : RELEASES;
}
