/**
 * Key-vault markers per wallet and network, the take-over of the older rows,
 * and which nodes count for the v2 first-mint confirmation.
 * Run: node --test src/lib/vaultMarkers.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MARKER_SEEN, MARKER_V2_CODE_INVALID, MARKER_V2_NUDGE, MARKER_V2_RECOVERY, MARKER_V2_SEEN,
  isKv2Node, isOtherNetworkNode, markerKey, migrateVaultMarkers, noteKv2Node, readMarker, readSeen, writeMarker, writeSeen,
  type MarkerStorage,
} from './vaultMarkers.ts';

const W = 'klv1alice';
const V = 'klv1bob';

function store(init: Record<string, string> = {}, fail: { get?: boolean; set?: boolean } = {}) {
  const m = new Map(Object.entries(init));
  const s: MarkerStorage = {
    get length() { return m.size; },
    key: (i) => [...m.keys()][i] ?? null,
    getItem: (k) => { if (fail.get) throw new Error('read'); return m.get(k) ?? null; },
    setItem: (k, v) => { if (fail.set) throw new Error('quota'); m.set(k, v); },
    removeItem: (k) => { m.delete(k); },
  };
  return { s, m, fail };
}
const old = (base: string, w = W) => `${base}::${w}`;

test('a vault seen on testnet is not "seen" on mainnet (the reported bug)', () => {
  const { s } = store();
  writeSeen(s, MARKER_V2_SEEN, 'testnet', W);
  assert.equal(readSeen(s, MARKER_V2_SEEN, 'testnet', W), true);
  assert.equal(readSeen(s, MARKER_V2_SEEN, 'mainnet', W), false);
  assert.equal(readSeen(s, MARKER_SEEN, 'testnet', W), false, 'v1 and v2 are separate');
  assert.equal(readSeen(s, MARKER_V2_SEEN, 'testnet', V), false, 'wallets are separate');
});

test('unknown network or a failed read = can\'t tell, never "not seen"', () => {
  assert.equal(readSeen(store().s, MARKER_SEEN, null, W), null);
  assert.equal(readSeen(store({}, { get: true }).s, MARKER_SEEN, 'mainnet', W), null);
});

test('rows end in ::<wallet>, so the sign-out wipe finds them', () => {
  assert.ok(markerKey(MARKER_SEEN, 'mainnet', W).endsWith(`::${W}`));
});

test('take-over: older rows go to the network they were written on, for every account', () => {
  const { s, m } = store({
    [old(MARKER_SEEN)]: JSON.stringify(W), [old(MARKER_V2_SEEN)]: JSON.stringify(W),
    [old(MARKER_V2_RECOVERY)]: '"ab12"', [old(MARKER_V2_NUDGE)]: '"done"',
    [old(MARKER_SEEN, V)]: V, // plain (mobile)
  });
  migrateVaultMarkers(s, 'testnet');
  for (const [b, w] of [[MARKER_SEEN, W], [MARKER_V2_SEEN, W], [MARKER_SEEN, V]] as const) {
    assert.equal(readSeen(s, b, 'testnet', w), true);
    assert.equal(readSeen(s, b, 'mainnet', w), false);
  }
  assert.equal(readMarker(s, MARKER_V2_RECOVERY, 'testnet', W), 'ab12');
  assert.equal(readMarker(s, MARKER_V2_RECOVERY, 'mainnet', W), '');
  assert.equal(readMarker(s, MARKER_V2_NUDGE, 'testnet', W), 'done');
  assert.equal(m.get(old(MARKER_SEEN)), JSON.stringify(W), 'kept for an older app version still running');
  const before = JSON.stringify([...m]);
  migrateVaultMarkers(s, 'mainnet'); // a later boot on the other network changes nothing
  assert.equal(JSON.stringify([...m]), before);
});

test('take-over: network not known, or traces of the other network = seen on both', () => {
  const a = store({ [old(MARKER_SEEN)]: `"${W}"` });
  migrateVaultMarkers(a.s, null);
  assert.equal(readSeen(a.s, MARKER_SEEN, 'mainnet', W), true);
  assert.equal(readSeen(a.s, MARKER_SEEN, 'testnet', W), true);
  for (const trace of [
    { [`ogmara.pchanPin.mainnet.7::${W}`]: 'x' },
    { [`ogmara.pchan.seen.mainnet:7::${W}`]: 'x' },
    { [`ogmara.pchanCreatorPins::${W}`]: '{"mainnet:7":"klv1x"}' },
  ]) {
    const { s } = store({ [old(MARKER_SEEN)]: `"${W}"`, [old(MARKER_SEEN, V)]: `"${V}"`, ...(trace as Record<string, string>) });
    migrateVaultMarkers(s, 'testnet');
    assert.equal(readSeen(s, MARKER_SEEN, 'mainnet', W), true, Object.keys(trace)[0]);
    assert.equal(readSeen(s, MARKER_SEEN, 'mainnet', V), true, 'the install was on mainnet: every account counts');
  }
});

test('take-over after a move to mainnet BEFORE the update: testnet stays protected', () => {
  const { s } = store({ [old(MARKER_SEEN)]: `"${W}"` });
  migrateVaultMarkers(s, 'mainnet');
  assert.equal(readSeen(s, MARKER_SEEN, 'testnet', W), true);
  assert.equal(readSeen(s, MARKER_SEEN, 'mainnet', W), true);
});

test('after a sign-out wiped every row, a new older row is taken over again', () => {
  const { s, m } = store({ [old(MARKER_SEEN)]: `"${W}"` });
  migrateVaultMarkers(s, 'testnet');
  for (const k of [...m.keys()]) if (k.endsWith(`::${W}`)) m.delete(k);
  m.set(old(MARKER_SEEN), `"${W}"`);
  assert.equal(readSeen(s, MARKER_SEEN, 'mainnet', W), true, 'not taken over yet: counts everywhere');
  migrateVaultMarkers(s, 'testnet');
  assert.equal(readSeen(s, MARKER_SEEN, 'mainnet', W), false);
});

test('take-over: a marker already written per network is no trace of the other one', () => {
  const { s } = store({ [old(MARKER_SEEN)]: `"${W}"`, [markerKey(MARKER_V2_SEEN, 'mainnet', W)]: W });
  migrateVaultMarkers(s, 'testnet');
  assert.equal(readSeen(s, MARKER_SEEN, 'mainnet', W), false);
});

test('take-over that cannot write keeps the older row, which then counts everywhere', () => {
  const x = store({ [old(MARKER_SEEN)]: `"${W}"` }, { set: true });
  migrateVaultMarkers(x.s, 'testnet');
  assert.equal(readSeen(x.s, MARKER_SEEN, 'mainnet', W), true);
  assert.equal(readSeen(x.s, MARKER_SEEN, 'testnet', W), true);
  x.fail.set = false;
  migrateVaultMarkers(x.s, 'testnet');
  assert.equal(readSeen(x.s, MARKER_SEEN, 'mainnet', W), false);
  assert.equal(readSeen(x.s, MARKER_SEEN, 'testnet', W), true);
});

test('take-over: never replaces a newer per-network value; all-digit ids and flags survive', () => {
  const { s } = store({ [old(MARKER_V2_RECOVERY)]: '1234', [old(MARKER_V2_CODE_INVALID)]: '1', [old(MARKER_V2_NUDGE)]: 'pending' });
  writeMarker(s, MARKER_V2_NUDGE, 'testnet', W, 'done');
  migrateVaultMarkers(s, 'testnet');
  assert.equal(readMarker(s, MARKER_V2_RECOVERY, 'testnet', W), '1234');
  assert.equal(readMarker(s, MARKER_V2_CODE_INVALID, 'testnet', W), '1');
  assert.equal(readMarker(s, MARKER_V2_NUDGE, 'testnet', W), 'done');
});

test('a row holding another wallet is not a seen marker', () => {
  const { s } = store({ [old(MARKER_SEEN)]: `"${V}"` });
  assert.equal(readSeen(s, MARKER_SEEN, 'mainnet', W), false);
  migrateVaultMarkers(s, 'mainnet');
  assert.equal(readSeen(s, MARKER_SEEN, 'mainnet', W), false);
});

test('a node counts only on the network it reports', () => {
  const u = 'https://n.example';
  let r = noteKv2Node({ [u]: 1 }, u, 'testnet', true, 5)!; // older entry, node turns out to be testnet
  assert.equal(isKv2Node(r, u, 'mainnet'), false);
  assert.equal(isKv2Node(r, u, 'testnet'), true);
  assert.equal(isOtherNetworkNode(r, u, 'mainnet'), true);
  r = noteKv2Node(r, u, 'mainnet', true, 6)!; // it moved
  assert.equal(isKv2Node(r, u, 'mainnet'), true);
  assert.equal(isKv2Node(r, u, 'testnet'), false);
});

test('an older entry of a node that cannot be asked still counts (fail closed)', () => {
  assert.equal(isKv2Node({ 'https://down.example': 1 }, 'https://down.example', 'mainnet'), true);
});

test('node record: no v2 removes it, unknown networks and no-ops change nothing, capped at 256', () => {
  const u = 'https://n.example';
  assert.deepEqual(noteKv2Node({ [`mainnet|${u}`]: 1 }, u, 'mainnet', false, 2), {});
  assert.equal(noteKv2Node({}, u, 'mainnet', false, 2), null);
  assert.equal(noteKv2Node({ [u]: 1 }, u, 'devnet', true, 2), null);
  const full = Object.fromEntries(Array.from({ length: 256 }, (_, i) => [`mainnet|https://${i}.x`, i + 1]));
  const r = noteKv2Node(full, u, 'mainnet', true, 100)!;
  assert.equal(Object.keys(r).length, 256);
  assert.ok(`mainnet|${u}` in r && !('mainnet|https://0.x' in r));
});

test('boot takes the older rows over before the network can move', async () => {
  const src = await (await import('node:fs/promises')).readFile('src/index.tsx', 'utf8');
  const mig = src.indexOf('migrateVaultMarkers(localStorage');
  assert.ok(mig > 0 && mig < src.indexOf('= bootstrapNodeSelection()') && mig < src.indexOf('= decideNodeNetwork('));
});
