/**
 * Ogmara SDK integration — shared client instance.
 */

import { createSignal } from 'solid-js';
import { OgmaraClient, DEFAULT_NODE_URL, discoverAndPingNodes, discoverNodesViaSc, pingNode, validateNodeUrl, type NodeWithPing } from '@ogmara/sdk';
import { getSetting, setSetting } from './settings';
import { vaultGetSigner } from './vault';
import { allowNetworkAdoption, clientNetwork, expectedNetwork, networkPinned } from './clientNetwork';
import { chooseNode, FIRST_PING_TIMEOUT_MS, pingAgain, SEARCH_LIMIT_MS, SOURCE_LIMIT_MS, withLimit } from './nodeLatency';
import { pingOlderNodes, recentEndpoints } from './registryNodes';

/**
 * Reactive mirror of the active node URL. localStorage reads aren't reactive
 * in Solid, and `bootstrapNodeSelection()` lands a node via `switchNodeSilent`
 * WITHOUT a reload — so the picker's current-node label (read once at mount)
 * showed blank on a fresh install until a manual switch. Components read this
 * signal so the label updates the moment bootstrap (or any silent switch)
 * settles on a node. Kept in lockstep with `setSetting('nodeUrl', …)`.
 *
 * Initialized inline (NOT via `getCurrentNodeUrl()`) so module eval never
 * reaches a `const` declared below this line — that's a temporal dead-zone
 * crash ("Cannot access … before initialization"). Equivalent to
 * `getCurrentNodeUrl()`'s value (saved node, else '').
 */
const [activeNodeUrl, setActiveNodeUrl] = createSignal(getSetting('nodeUrl') || '');
export { activeNodeUrl };

/** Network the cold-boot SC node discovery targets. Persisted by
 *  `setKleverNetwork` once a node's stats are read; defaults to mainnet
 *  (the production registry) on a fresh install. */
function discoveryNetwork(): 'mainnet' | 'testnet' {
  return getSetting('kleverNetwork') === 'testnet' ? 'testnet' : 'mainnet';
}

let client: OgmaraClient | null = null;
/** The node URL setting `client` was created with. */
let clientUrl = '';

/**
 * Get or create the shared API client.
 *
 * The signer is RE-ATTACHED on every (re)creation from the vault's
 * in-memory `cachedSigner`. This decouples signer lifetime from client
 * lifetime: any `resetClient()` (e.g. a node switch) used to silently
 * drop the signer, so the next `getClient()` produced a signer-less
 * client and the next authenticated call threw "Signer required for
 * authenticated endpoints". This bit hard during boot, where
 * `bootstrapNodeSelection()` runs concurrently with `initAuth()` and
 * can call `switchNodeSilent()` → `resetClient()` AFTER the signer was
 * attached. Re-reading the vault signer here makes the client robust
 * regardless of reset ordering — when the vault is locked/empty
 * `vaultGetSigner()` returns null and we attach nothing (correct).
 */
export function getClient(): OgmaraClient {
  if (!client) {
    clientUrl = getCurrentNodeUrl();
    // No hardcoded default node anymore — the seed comes from on-chain SC
    // discovery via `bootstrapNodeSelection()`, which sets `nodeUrl` before
    // any data fetch. An empty URL here just means "no node selected yet";
    // calls fail (and are caught by views) until bootstrap lands one.
    const nodeUrl = getSetting('nodeUrl') || '';
    // `expectedNetwork` (desktop 1.88.0): once the configured network is
    // pinned, a node reporting another one is refused before anything is
    // signed for it.
    client = new OgmaraClient({ nodeUrl, expectedNetwork: expectedNetwork() });
    const signer = vaultGetSigner();
    if (signer) client.withSigner(signer);
  }
  return client;
}

/**
 * The node the shared client really talks to. The `nodeUrl` setting can
 * already name another one: changed in Settings, or by another tab.
 */
export function getClientNodeUrl(): string {
  return client ? clientUrl : getCurrentNodeUrl();
}

/** Reset the client (e.g., when node URL changes). */
export function resetClient(): void {
  client = null;
}

/** Get the user's persisted list of known node URLs (manually added).
 *  The picker merges this with the default node URL and any nodes
 *  discovered from the current node's peer registry — see
 *  `getAvailableNodes`. */
export function getKnownNodes(): string[] {
  return getSetting('knownNodes') ?? [];
}

/** Append a URL to the known-nodes list if not already there.
 *  Called from `switchNode` so every successful switch (whether via
 *  the picker dropdown, the manual-add field, or the SettingsView
 *  text input) leaves a persistent breadcrumb. */
export function addKnownNode(url: string): void {
  const existing = getKnownNodes();
  if (!existing.includes(url)) {
    setSetting('knownNodes', [...existing, url]);
  }
}

/** Remove a URL from the known-nodes list (X button in the picker).
 *  The current node and the default node are never actually removed
 *  from the picker view — they're sourced separately — so this only
 *  affects URLs the user manually added in the past. */
export function removeKnownNode(url: string): void {
  const existing = getKnownNodes();
  setSetting('knownNodes', existing.filter((u) => u !== url));
}

/**
 * Switch to a different node URL.
 *
 * Persists the URL AND resets every transport that was bound to the
 * previous node — the cached HTTP client (so the next API call hits
 * the new host) and the live WebSocket subscription (so push events
 * stop streaming from the old node and reconnect to the new one).
 *
 * Also remembers the URL in `knownNodes` so the picker keeps showing
 * it even after the next switch — without this, switching away from
 * a node made it disappear from the dropdown (the new node's peer
 * registry doesn't necessarily advertise the old one back).
 *
 * Without the WS reset, the cached subscription kept feeding events
 * from the previous node after a switch, which masked test failures:
 * "I switched to my Odroid but I still see the same news posts".
 */
export function switchNode(nodeUrl: string): void {
  switchNodeSilent(nodeUrl);
  // An explicit picker choice may move the pinned network (desktop 1.88.0):
  // the user chose a node on that network. Consumed by the boot after reload.
  allowNetworkAdoption(nodeUrl);
  // Mark this as an EXPLICIT user choice so the post-reload
  // `bootstrapNodeSelection()` honors it instead of re-running its
  // best-ping (or pinned-default) selection and bouncing the user
  // onto a different node. Without this, "switch to X" reloaded, then
  // bootstrap immediately re-picked the lowest-ping candidate — so a
  // manual switch never actually stuck, and switching *back* to a
  // higher-ping original node silently landed somewhere else (which
  // then sat on the loading spinner if that node was flaky). Survives
  // the reload via sessionStorage (cleared once consumed at boot).
  try {
    sessionStorage.setItem('ogmara:explicitNode', nodeUrl);
  } catch {
    /* sessionStorage unavailable — fall back to best-ping after reload */
  }
  // Force a full webview reload so EVERY component refetches against
  // the new node. Without this, every `createResource` in the app
  // keeps serving the previous node's cached payload — channels,
  // news feed, profile, DMs, follow lists, etc. all show stale data
  // until the user manually closes and reopens the app. (Bug
  // observed during cross-node bake-in 2026-05-18.)
  //
  // The setting writes inside `switchNodeSilent` above are
  // synchronous localStorage writes, so they're already persisted
  // by the time reload fires.
  if (typeof window !== 'undefined') {
    window.location.reload();
  }
}

/**
 * Silent variant — switches the active node WITHOUT a webview reload.
 * Used by [`bootstrapNodeSelection`] to land on the chosen node
 * before any component has mounted, so no `createResource` has yet
 * cached the previous node's payload.
 *
 * Never call from user-driven UI — components built against the
 * previous node won't refetch on their own. Use `switchNode` there.
 */
export function switchNodeSilent(nodeUrl: string): void {
  // Validate at this single choke point so EVERY switch path — picker,
  // manual-add, pinned-default, best-ping, and the explicit-flag boot
  // path — is covered uniformly. A compromised current node can
  // advertise arbitrary peer URLs via the peer registry, and best-ping
  // would otherwise switch (and now auto-attach the signer) to them
  // without any check. `allowPrivateHosts: true` keeps LAN/Odroid/dev
  // nodes usable — matching the rest of the desktop's posture — while
  // still rejecting malformed, non-http, over-long, or unparseable
  // URLs. On rejection we keep the current node rather than switch to
  // garbage. (Security audit, v0.19.0 SDK validateNodeUrl.)
  if (!validateNodeUrl(nodeUrl, { allowPrivateHosts: true })) {
    return;
  }
  setSetting('nodeUrl', nodeUrl);
  addKnownNode(nodeUrl);
  resetClient();
  // Only after the reset: on a fresh install this signal mounts the views at
  // once, and they would fetch through the old client with its empty node URL.
  setActiveNodeUrl(nodeUrl);
  // RECONNECT (not just close) the WebSocket so push events follow the
  // new node — but ONLY if a socket is already live. At cold boot the
  // connection is owned by App.tsx's `startWebSocket()` (which attaches
  // the vault signer after `initAuth()`); a concurrent
  // `bootstrapNodeSelection()` switch must not open its own anonymous
  // socket and race to be the last writer (that dropped DM push). Once
  // the app is running, `wsIsActive()` is true and the switch correctly
  // reconnects with the current vault signer (anon only if still
  // locked). `initWs()` closes any existing socket first. Lazy-imported
  // to break the api.ts ↔ ws.ts circular import chain.
  import('./ws').then(({ initWs, wsIsActive }) => {
    if (wsIsActive()) initWs(vaultGetSigner() ?? undefined);
  }).catch(() => {
    // ws module is optional at boot — ignore if not yet loaded.
  });
}

/**
 * User-pinned "always connect here first" node URL (v1.23.0+).
 *
 * Empty string = no pin → [`bootstrapNodeSelection`] picks the
 * lowest-ping node at boot.
 */
export function getDefaultNodeUrl(): string {
  return getSetting('defaultNodeUrl') || '';
}

/**
 * Pin (or clear) the always-connect-here-first node URL. Pass an
 * empty string or `null` to clear the pin and revert to best-ping
 * selection on the next boot. Pinning a URL also adds it to
 * `knownNodes` so the picker keeps surfacing it.
 */
export function setDefaultNodeUrl(url: string | null): void {
  const v = url ?? '';
  setSetting('defaultNodeUrl', v);
  if (v) addKnownNode(v);
}

/**
 * Boot-time node-selection driver (v1.23.0+ / spec 5 §1.1).
 *
 * Decision tree:
 *   1. If `defaultNodeUrl` is pinned: try it with a 3 s ping timeout.
 *      Reach? → land on it. Unreachable? → fall through with a
 *      `default-unreachable-fallback` reason on the result so the
 *      UI can surface a one-time notice.
 *   2. Otherwise (or after step 1's fallback): ping every candidate
 *      from `getAvailableNodes()`, pick the lowest finite ping, but stay on
 *      the node used last while no other one is clearly faster.
 *   3. If no candidate is reachable, leave `nodeUrl` as-is and
 *      return `no-candidates`.
 *
 * Must be called BEFORE any `getClient()` use that fetches data.
 */
export type BootstrapReason =
  | 'default'
  | 'default-unreachable-fallback'
  | 'best-ping'
  | 'no-candidates';

export interface BootstrapResult {
  chosen: string;
  reason: BootstrapReason;
}

// Reactive so the no-node landing gate can tell "boot still running" (null)
// from "boot finished, no node found" (a result with reason 'no-candidates').
const [lastBootstrapResult, setLastBootstrapResult] = createSignal<BootstrapResult | null>(null);

/**
 * Returns the most recent boot-time selection result, or `null` if
 * boot hasn't completed yet. Picker UIs use this to surface a one-
 * time notice when the pinned default was unreachable. Reactive.
 */
export function getLastBootstrapResult(): BootstrapResult | null {
  return lastBootstrapResult();
}

/** At most this many candidates are asked for their network during boot selection. */
const MAX_NETWORK_PROBES = 6;

/**
 * Whether `url` reports the pinned configured network in `/health` (always
 * true before the first pin: that boot adopts the network). Unreachable or
 * unparseable = false.
 */
async function onConfiguredNetwork(url: string): Promise<boolean> {
  if (!networkPinned()) return true;
  const h = await withLimit(new OgmaraClient({ nodeUrl: url, timeout: 3000 }).health(), 3000, null);
  return h !== null && h.network === clientNetwork();
}

/** Before the first pin: whether a node found by the app names no other network than
 *  the one searched, so that one bad entry can't decide the network for good. */
async function onDiscoveryNetwork(url: string): Promise<boolean> {
  const h = await withLimit(new OgmaraClient({ nodeUrl: url, timeout: 3000 }).health(), 3000, null);
  return h !== null && (h.network === undefined || h.network === discoveryNetwork());
}

/**
 * The node to use now: the fastest one on the configured network, or the current
 * one while no other is clearly faster. Null when none answered.
 */
async function fastestNode(): Promise<string | null> {
  const candidates = await getAvailableNodes().catch(() => [] as NodeWithPing[]);
  const reachable = candidates.filter((c) => c.ping !== Infinity);
  reachable.sort((a, b) => a.ping - b.ping);
  // Fastest node ON THE CONFIGURED NETWORK (desktop 1.88.0): a node reporting
  // another network is skipped, never adopted. Bounded: a few health reads.
  // Probed in parallel: the fastest node that passes wins.
  const saved = getCurrentNodeUrl();
  const probed = reachable.filter((c, i) => i < MAX_NETWORK_PROBES || c.url === saved);
  const ok = await Promise.all(probed.map((c) => (
    networkPinned() || c.url === saved ? onConfiguredNetwork(c.url) : onDiscoveryNetwork(c.url)
  )));
  // The node used last is kept unless another one is clearly faster.
  return chooseNode(probed.filter((_, i) => ok[i]), saved);
}

export async function bootstrapNodeSelection(): Promise<BootstrapResult> {
  // One-time cleanup: purge the deprecated hardcoded seed
  // (`node.ogmara.org`) from the user's persisted known-nodes if it's a
  // leftover breadcrumb. It used to be `DEFAULT_NODE_URL`, is now dead, and
  // the picker exempted it from removal — so without this it lingered as an
  // unremovable ∞ row. Idempotent: no-op once it's gone.
  removeKnownNode(DEFAULT_NODE_URL);

  // An explicit user switch (picker / manual-add) triggers a webview
  // reload, which re-enters this function. Honor that choice verbatim
  // — skip pin + best-ping entirely — so the node the user picked is
  // the node they land on. The flag is one-shot: consumed here so the
  // NEXT cold boot resumes normal pinned/best-ping selection.
  let explicit = '';
  try {
    explicit = sessionStorage.getItem('ogmara:explicitNode') || '';
    if (explicit) sessionStorage.removeItem('ogmara:explicitNode');
  } catch {
    /* sessionStorage unavailable — ignore, fall through to normal path */
  }
  if (explicit) {
    if (explicit !== getCurrentNodeUrl()) switchNodeSilent(explicit);
    const result: BootstrapResult = { chosen: explicit, reason: 'default' };
    setLastBootstrapResult(result);
    return result;
  }

  const pinned = getDefaultNodeUrl();
  if (pinned) {
    const ping = await pingNode(pinned, 3000, { allowPrivateHosts: true });
    if (ping !== Infinity && (await onConfiguredNetwork(pinned))) {
      if (pinned !== getCurrentNodeUrl()) switchNodeSilent(pinned);
      const result: BootstrapResult = { chosen: pinned, reason: 'default' };
      setLastBootstrapResult(result);
      return result;
    }
    // Fall through to best-ping with the default-fallback reason.
  }

  const best = await fastestNode();
  if (best) {
    if (best !== getCurrentNodeUrl()) switchNodeSilent(best);
    const result: BootstrapResult = {
      chosen: best,
      reason: pinned ? 'default-unreachable-fallback' : 'best-ping',
    };
    setLastBootstrapResult(result);
    return result;
  }
  const result: BootstrapResult = { chosen: getCurrentNodeUrl(), reason: 'no-candidates' };
  setLastBootstrapResult(result);
  return result;
}

/** Wait before {@link recheckNode}: the first loads after a first start come first. */
const RECHECK_AFTER_MS = 5000;

/** After a node was found without one saved: {@link recheckNode}, once the network is
 *  pinned (before that any network would be accepted). Gives up after a minute. */
export function scheduleRecheck(tries = 12): void {
  setTimeout(() => {
    if (networkPinned()) void recheckNode();
    else if (tries > 1) scheduleRecheck(tries - 1);
  }, RECHECK_AFTER_MS);
}

/**
 * Once after a FIRST start: look again and leave the node when another one is
 * clearly faster. The first search measures during the busiest seconds and knows
 * only the registry; the node found meanwhile lists its peers as well.
 */
async function recheckNode(): Promise<void> {
  const before = getCurrentNodeUrl();
  if (!before || getDefaultNodeUrl()) return;
  const best = await fastestNode().catch(() => null);
  // Pinned or changed by the user meanwhile: that choice stands.
  if (!best || best === before || getDefaultNodeUrl() || getCurrentNodeUrl() !== before) return;
  switchNodeSilent(best);
  // Uploads depend on the node.
  import('./media').then((m) => m.refreshMediaCapability()).catch(() => { /* non-critical */ });
}

/** Get the current node URL, or '' if none selected yet (fresh install
 *  before `bootstrapNodeSelection()` has landed an SC-discovered node). */
export function getCurrentNodeUrl(): string {
  return getSetting('nodeUrl') || '';
}

/** Discover available nodes with ping times, sorted by latency.
 *
 * Desktop opts into `allowPrivateHosts: true` so the user can connect
 * to their own L2 node on the LAN (Odroid, dev box, raspberry pi).
 * The SSRF block in the SDK is only meaningful for the web client.
 *
 * The returned list is the UNION of three sources, deduplicated by URL
 * and sorted by latency:
 *
 * 1. `discoverAndPingNodes` — pings the current node and any peers it
 *    advertises in `/api/v1/network/nodes`. Driven by the current
 *    node's view of the network. Skipped when there's no current node
 *    (fresh install — nothing to ask yet).
 * 2. `discoverNodeUrlsViaSc` — the ON-CHAIN registry (getActiveNodes →
 *    getNodeMetadata → derived HTTPS endpoint). This is the
 *    decentralized seed source that REPLACED the old hardcoded
 *    `DEFAULT_NODE_URL` (`node.ogmara.org`), which was a single point
 *    of failure — when it went down, fresh clients had no bootstrap
 *    seed and it cluttered the picker as a permanently-dead ∞ row.
 *    Best-effort: a Klever RPC hiccup just yields no SC seeds.
 * 3. `knownNodes` — every URL the user has successfully switched to
 *    in the past. Persisted in localStorage by `switchNode`, so a node
 *    the user added stays in the picker even if neither the current
 *    node nor the SC registry lists it back.
 */
export function getAvailableNodes(): Promise<NodeWithPing[]> {
  // The node list and the start selection ask at the same moment: one search does.
  const key = [discoveryNetwork(), getCurrentNodeUrl(), ...getKnownNodes()].join(' ');
  if (runningSearch?.key === key) return runningSearch.nodes;
  const nodes = withLimit(searchNodes(), SEARCH_LIMIT_MS, []).finally(() => {
    if (runningSearch?.nodes === nodes) runningSearch = null;
  });
  runningSearch = { key, nodes };
  return nodes;
}

/** Fastest first, unreachable (Infinity) last. */
const byPing = (a: NodeWithPing, b: NodeWithPing): number => (a.ping === b.ping ? 0 : a.ping - b.ping);

let runningSearch: { key: string; nodes: Promise<NodeWithPing[]> } | null = null;

/** For the current node's peer list and the pings of its peers. */
const PEERS_LIMIT_MS = 12_000;

/**
 * The current node and the peers it lists. A dead one is asked only once: the SDK
 * would wait for its ping and then for its peer list.
 */
async function currentAndPeers(currentUrl: string): Promise<NodeWithPing[]> {
  if (!currentUrl) return [];
  const ping = await pingNode(currentUrl, FIRST_PING_TIMEOUT_MS, { allowPrivateHosts: true });
  const known = { url: currentUrl, ping };
  if (ping === Infinity) return [known];
  return withLimit<NodeWithPing[]>(discoverAndPingNodes(currentUrl, { allowPrivateHosts: true }), PEERS_LIMIT_MS, [known]);
}

async function searchNodes(): Promise<NodeWithPing[]> {
  const currentUrl = getCurrentNodeUrl();
  const network = discoveryNetwork();
  const [discovered, scNodes] = await Promise.all([
    currentAndPeers(currentUrl),
    withLimit(discoverNodesViaSc(network), SOURCE_LIMIT_MS, []),
  ]);

  const discoveredUrls = new Set(discovered.map((n) => n.url));
  // On-chain registry seeds + every user-added URL, even if the current
  // node didn't advertise them. They might be slow/offline (Infinity
  // ping) — still useful info; the user can pick and re-test rather than
  // lose them. SC discovery is best-effort (RPC may be down).
  const nowSecs = Math.floor(Date.now() / 1000);
  const scUrls = recentEndpoints(scNodes, nowSecs);
  const extras: string[] = [];
  const pushExtra = (url: string) => {
    if (!url || discoveredUrls.has(url) || url === currentUrl || extras.includes(url)) {
      return;
    }
    extras.push(url);
  };
  for (const url of scUrls) pushExtra(url);
  for (const url of getKnownNodes()) pushExtra(url);

  const ping = (url: string, timeoutMs = FIRST_PING_TIMEOUT_MS) =>
    pingNode(url, timeoutMs, { allowPrivateHosts: true });
  const extraPings: NodeWithPing[] = await Promise.all(
    extras.map(async (url) => ({ url, ping: await ping(url) })),
  );
  // No node that anchored lately answers: the older ones may still work.
  const older = await pingOlderNodes(scNodes, [...discovered, ...extraPings], ping, async (url) => {
    const h = await withLimit(new OgmaraClient({ nodeUrl: url, timeout: 3000 }).health(), 3000, null);
    return h?.network === network;
  }, nowSecs);

  // Hostname-level dedup. Without this, a node whose `public_url` is
  // misconfigured (e.g. Odroid advertising `https://host` while the
  // user is actually connected via `http://host:41721`) shows up as
  // a duplicate row with the same hostname and an Infinity ping —
  // confusing UX. The right entry to keep when two share a hostname:
  //   1. ALWAYS the currently-selected URL (the user trusts that one).
  //   2. Otherwise the entry with the lowest ping (= what actually works).
  // Anything that can't be URL-parsed is kept as-is keyed by its raw
  // string so a stray bad entry never silently disappears.
  const merged = await pingAgain([...discovered, ...extraPings, ...older], ping);
  const byHost = new Map<string, typeof merged[number]>();
  for (const n of merged) {
    let host: string;
    try { host = new URL(n.url).hostname; } catch { host = n.url; }
    const existing = byHost.get(host);
    if (!existing) {
      byHost.set(host, n);
      continue;
    }
    // Current URL trumps everything else for this hostname.
    if (n.url === currentUrl) { byHost.set(host, n); continue; }
    if (existing.url === currentUrl) { continue; }
    // Otherwise pick the lower ping.
    if (n.ping < existing.ping) byHost.set(host, n);
  }
  return [...byHost.values()].sort(byPing);
}
