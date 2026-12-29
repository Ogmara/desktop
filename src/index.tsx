/* @refresh reload */
import { render } from 'solid-js/web';
import { fetch as tauriFetch } from '@tauri-apps/plugin-http';
import { App } from './App';
import { initI18n } from './i18n/init';
import { initTheme } from './lib/theme';
import { setContractAddress, setKleverNetwork } from './lib/klever';
import { getClient, bootstrapNodeSelection, getCurrentNodeUrl, scheduleRecheck, resetClient, getClientNodeUrl } from './lib/api';
import { withLimit } from './lib/nodeLatency';
import { decideNodeNetwork, networkPinned, pinSavedNetwork, previousNetwork, takeNetworkAdoption } from './lib/clientNetwork';
import { migrateVaultMarkers } from './lib/vaultMarkers';
import { getSetting } from './lib/settings';
import { installNetworkActivityTracker } from './lib/network-activity';
import { isNoRedirect } from './lib/epochPeers';
import { openExternal } from './lib/open-external';
// Side-effect import: registers the E2E key-recovery vault (P3) backup/restore hooks
// into the DM + channel key caches.
import { onVaultNetworkPinned } from './lib/keyVault';
import './styles/global.css';
import './styles/design-styles.css';
import './styles/chat-view.css';

// Override global fetch for external URLs only (bypasses CORS for API calls).
// Internal/local requests (Vite HMR, local assets) use the original browser fetch.
if ((window as any).__TAURI_INTERNALS__) {
  const originalFetch = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    // Use Tauri HTTP plugin for external HTTPS/HTTP URLs (bypasses webview CORS)
    if (url.startsWith('https://') || (url.startsWith('http://') && !url.includes('localhost') && !url.includes('127.0.0.1'))) {
      // Tauri's HTTP plugin can't handle Blob/File in FormData.
      // Manually build a multipart body with the correct boundary.
      if (init?.body instanceof FormData) {
        return (async () => {
          const randBytes = crypto.getRandomValues(new Uint8Array(16));
          const boundary = '----TauriBoundary' + Array.from(randBytes).map(b => b.toString(16).padStart(2, '0')).join('');
          const parts: Uint8Array[] = [];
          const enc = new TextEncoder();
          for (const [key, value] of (init.body as FormData).entries()) {
            if (value instanceof Blob) {
              const filename = ((value as File).name || 'file').replace(/[\r\n"]/g, '_');
              const mime = value.type || 'application/octet-stream';
              parts.push(enc.encode(
                `--${boundary}\r\nContent-Disposition: form-data; name="${key}"; filename="${filename}"\r\nContent-Type: ${mime}\r\n\r\n`
              ));
              parts.push(new Uint8Array(await value.arrayBuffer()));
              parts.push(enc.encode('\r\n'));
            } else {
              // Non-file form fields are emitted as plain multipart fields. This is
              // how the P5 `encrypted=1` flag reaches the node: the SDK's
              // `uploadMedia(..., { encrypted: true })` does `formData.append("encrypted", "1")`,
              // so the node accepts the opaque ciphertext blob (spec 04 §9.4).
              parts.push(enc.encode(
                `--${boundary}\r\nContent-Disposition: form-data; name="${key}"\r\n\r\n${value}\r\n`
              ));
            }
          }
          parts.push(enc.encode(`--${boundary}--\r\n`));
          // Concatenate all parts
          const totalLen = parts.reduce((s, p) => s + p.length, 0);
          const body = new Uint8Array(totalLen);
          let offset = 0;
          for (const p of parts) { body.set(p, offset); offset += p.length; }
          const headers = { ...(init.headers as Record<string, string> || {}) };
          headers['Content-Type'] = `multipart/form-data; boundary=${boundary}`;
          return (tauriFetch as any)(input, { ...init, body, headers, ...(isNoRedirect(url) ? { maxRedirections: 0 } : {}) });
        })();
      }
      // Peer nodes queried for split detection get signed requests: never let
      // them redirect those to another host (plugin-http follows redirects by default).
      return (tauriFetch as any)(input, isNoRedirect(url) ? { ...init, maxRedirections: 0 } : init);
    }
    // Use native browser fetch for local/internal requests
    return originalFetch(input, init);
  };
}

// Install the network-activity tracker AFTER the Tauri-fetch wrapper above
// so the tracker wraps the Tauri implementation (not the original browser
// fetch). The tracker only updates UI signals based on the URL pattern;
// Tauri behavior is preserved.
installNetworkActivityTracker();

// Initialize i18n before rendering
initI18n();

// Apply theme before first paint (prevents flash)
initTheme();

// Apply compact layout class if saved
if (getSetting('compactLayout')) {
  document.documentElement.classList.add('compact');
}

// Auth + WebSocket initialization happens in App.tsx after vault migrations.
// We start WS here only as a fallback for the no-wallet case.
// App.tsx calls initAuth() after runVaultMigrations(), then the WS
// connection is properly started with the signer if available.

// Key-vault markers became per network: take over the older rows while the
// saved network is still the one they were written on, i.e. BEFORE the boot
// below can move it (a node switch reloads into this very code).
migrateVaultMarkers(localStorage, previousNetwork());

/** The network was just pinned. */
function applyNetworkPin(): void {
  // Re-create the API client (and socket) so they carry `expectedNetwork`.
  resetClient();
  void Promise.all([import('./lib/ws'), import('./lib/vault')]).then(([w, v]) => {
    if (w.wsIsActive()) w.initWs(v.vaultGetSigner() ?? undefined);
  }).catch(() => undefined);
  onVaultNetworkPinned();
}

/** Wait before asking the node again for its config, while that failed. */
const NODE_CONFIG_RETRY_MS = [5_000, 15_000, 60_000];

/**
 * Fetch the node config for on-chain operations (contract address + network),
 * and pin the network. Repeated until it worked: before the first pin no key
 * backup runs, so one failed call must not decide the whole session.
 */
function loadNodeConfig(attempt = 0): void {
  const again = () => {
    setTimeout(() => loadNodeConfig(attempt + 1), NODE_CONFIG_RETRY_MS[Math.min(attempt, NODE_CONFIG_RETRY_MS.length - 1)]);
  };
  const client = getClient();
  const url = getClientNodeUrl();
  client.networkStats().then((stats: any) => {
    // The client was replaced meanwhile: this answer is not from our node.
    if (getClient() !== client) return loadNodeConfig(attempt);
    if (stats?.contract_address) setContractAddress(stats.contract_address);
    // The CONFIGURED network is pinned (desktop 1.88.0): a node's value is
    // adopted only on the first boot or right after the user picked this node.
    // The user's choice is only used up by an answer that names a network.
    const named = stats?.network === 'mainnet' || stats?.network === 'testnet';
    const d = decideNodeNetwork(stats?.network, named && takeNetworkAdoption(url));
    if (d.mismatch) console.warn('[network] the node reports another network than the configured one — it is not used for signing');
    setKleverNetwork(d.network);
    if (d.pinChanged) applyNetworkPin();
    if (!networkPinned()) again(); // the node named no usable network
  }).catch(() => {
    if (pinSavedNetwork()) applyNetworkPin();
    again();
  });
}

/** Longest wait for the node choice before the app is shown. */
const START_WAIT_MS = 300;

// Bootstrap node selection (v1.23.0+ / spec 5 §1.1): land on the
// pinned default if set and reachable, otherwise pick the lowest-
// ping candidate (the node used last is kept while none is clearly
// faster). Runs BEFORE the networkStats fetch so on-chain config comes from the right node.
const returning = !!getCurrentNodeUrl();
const nodeChosen = bootstrapNodeSelection();
nodeChosen
  .catch(() => { /* leave nodeUrl as-is */ })
  .finally(() => {
    loadNodeConfig();
    // Probe whether this node can host media (IPFS up). Gates the
    // attach button + image placeholders. Fire-and-forget — the signal
    // defaults to "available" until this resolves with an explicit false.
    import('./lib/media').then(({ refreshMediaCapability }) => {
      refreshMediaCapability();
    }).catch(() => { /* non-critical */ });
    if (getCurrentNodeUrl()) scheduleRecheck();
  });

// Disable native browser context menu globally so only in-app right-click menus appear.
// Allow native context menu on text inputs/textareas for paste/spellcheck.
document.addEventListener('contextmenu', (e) => {
  const target = e.target as HTMLElement;
  if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable) return;
  e.preventDefault();
});

// Links open in the system browser, never in the app window (src-tauri/src/navigation.rs refuses
// that too). A middle click has no `click` event, so the links' own handlers don't see it. On
// `window`, so that those handlers run first.
for (const type of ['click', 'auxclick'] as const) {
  window.addEventListener(type, (e) => {
    const link = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
    if (!link || e.defaultPrevented || e.button > 1) return;
    const external = /^https?:$/.test(link.protocol) && link.origin !== window.location.origin;
    // The app's own links work as usual, but only on a normal click.
    if (type === 'click' && !external) return;
    e.preventDefault();
    if (external) openExternal(link.href);
  });
}

const root = document.getElementById('root');
if (root) {
  // A returning user's views load as soon as they mount: give the remembered nodes a
  // moment to answer, so they load from the fast one instead of the one used last.
  const settled = returning
    ? withLimit(nodeChosen.then(() => undefined), START_WAIT_MS, undefined)
    : Promise.resolve();
  void settled.then(() => render(() => <App />, root));
}
