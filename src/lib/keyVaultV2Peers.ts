/**
 * Vault v2 first-mint confirmation on OTHER nodes (desktop 1.88.0, mirrors
 * web 0.88.0 `keyVaultV2Peers.ts`; clients §8.5.1 "Confirmation", D34).
 *
 * Records which nodes last reported `key_vault_v2` in `/health` (`kv2Nodes`,
 * per URL): the first-mint rule's `n` counts them, reachable or not.
 */
import { OgmaraClient, type Health, type KeyVaultV2Response } from '@ogmara/sdk';
import { getSetting, setSetting } from './settings';
import { getCurrentNodeUrl, getKnownNodes } from './api';
import { clientNetwork } from './clientNetwork';
import { MAX_PEERS, markNoRedirect, selectPeerCandidates } from './epochPeers';
import { vaultGetSigner } from './vault';
import type { PeerAnswer } from './keyVaultV2Core';

const PEER_TIMEOUT_MS = 8_000;

/** Entries kept in the per-node feature record. */
const KV2_NODES_MAX = 64;

export const normNodeUrl = (u: string) => u.replace(/\/+$/, '').toLowerCase();

/** Record what `url`'s `/health` said about `key_vault_v2`. */
export function noteNodeVaultV2(url: string, health: Pick<Health, 'features'> | null): void {
  if (!url || !health) return;
  const key = normNodeUrl(url);
  const has = Array.isArray(health.features) && health.features.includes('key_vault_v2');
  const cur = { ...(getSetting('kv2Nodes') ?? {}) } as Record<string, number>;
  if (has) cur[key] = Date.now();
  else if (key in cur) delete cur[key];
  else return;
  const entries = Object.entries(cur).sort((a, b) => b[1] - a[1]).slice(0, KV2_NODES_MAX);
  setSetting('kv2Nodes', Object.fromEntries(entries));
}

/**
 * Body cap for a peer's v2 answer (desktop audit W1): a 2 MiB vault
 * (`MAX_KEY_VAULT_V2_SIZE`) as a JSON byte array is up to ~4 characters per
 * byte, plus the 64 KiB header. Enforced WHILE streaming.
 */
const PEER_V2_BODY_MAX_BYTES = 10 * 1024 * 1024;

async function readBodyCapped(body: ReadableStream<Uint8Array> | null, max: number): Promise<string> {
  if (!body) return '';
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => undefined);
      throw new Error(`peer body exceeds ${max} bytes`);
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let o = 0;
  for (const c of chunks) {
    out.set(c, o);
    o += c.byteLength;
  }
  return new TextDecoder().decode(out);
}

/** One authenticated v2 read on a peer (no redirects, capped body), classified. */
async function askPeer(url: string, signer: NonNullable<ReturnType<typeof vaultGetSigner>>): Promise<PeerAnswer> {
  try {
    const client = new OgmaraClient({ nodeUrl: url, timeout: PEER_TIMEOUT_MS, expectedNetwork: clientNetwork() }).withSigner(signer);
    const path = '/api/v1/key-vault-v2';
    const headers = await client.authHeaders('GET', path);
    const resp = await fetch(`${url}${path}`, {
      headers: { ...headers }, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(PEER_TIMEOUT_MS),
    });
    // A response without a body stream (plugin quirk) falls back to a length-checked text().
    let text: string;
    if (resp.body) text = await readBodyCapped(resp.body, PEER_V2_BODY_MAX_BYTES);
    else {
      text = await resp.text();
      if (text.length > PEER_V2_BODY_MAX_BYTES) return { kind: 'deny' };
    }
    const body = JSON.parse(text) as unknown;
    if (!body || typeof body !== 'object') return { kind: 'deny' };
    if (resp.status === 404) {
      const b = body as { error?: unknown; dm_sync_head?: unknown };
      return b.error === 'not_found' && 'dm_sync_head' in b ? { kind: 'confirm' } : { kind: 'deny' };
    }
    if (resp.status === 200) return { kind: 'vault', vault: body as KeyVaultV2Response };
    return { kind: 'deny' };
  } catch {
    return { kind: 'deny' };
  }
}

/**
 * The D34 first-mint confirmation: refresh the record for the other known
 * nodes, then ask up to {@link MAX_PEERS} of those that reported
 * `key_vault_v2` for our v2 vault. Peers: the user's known nodes (never the
 * current one), configured network only, redirects off (`markNoRedirect`,
 * honoured by the fetch wrapper in index.tsx — a peer whose redirects can't
 * be turned off is not asked). Only a 404 with `dm_sync_head` confirms; a
 * served vault is returned to adopt / block on. Bodies are capped.
 */
export async function confirmV2AbsentOnPeers(): Promise<{ n: number; answers: PeerAnswer[] }> {
  const others = selectPeerCandidates({ known: getKnownNodes(), registry: [], home: getCurrentNodeUrl() })
    .filter((u) => markNoRedirect(u));
  await Promise.all(
    others.map(async (u) => {
      try {
        const h = await new OgmaraClient({ nodeUrl: u, timeout: PEER_TIMEOUT_MS }).health();
        if (h.network !== clientNetwork()) return; // not one of ours: never counted
        noteNodeVaultV2(u, h);
      } catch {
        /* unreachable: its last report stands (it still counts, answers nothing) */
      }
    }),
  );
  const rec = getSetting('kv2Nodes') ?? {};
  const kv2 = others.filter((u) => normNodeUrl(u) in rec);
  const signer = vaultGetSigner();
  const answers = await Promise.all(
    kv2.slice(0, MAX_PEERS).map((u): Promise<PeerAnswer> => (signer ? askPeer(u, signer) : Promise.resolve({ kind: 'deny' }))),
  );
  return { n: kv2.length, answers };
}
