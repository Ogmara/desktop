import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_OLDER_NODES, pingOlderNodes, recentEndpoints } from './registryNodes.ts';

const NOW = 1_800_000_000;
const DAY = 86_400;
const node = (endpoint: string | null, days: number | null) =>
  ({ endpoint, lastAnchorAt: days === null ? 0 : NOW - days * DAY });

const ours = async () => true;

/** A ping that answers for `up` and records what was asked. */
function pinger(up: string[]) {
  const asked: string[] = [];
  return { asked, ping: async (u: string) => { asked.push(u); return up.includes(u) ? 20 : Infinity; } };
}

test('recent and never-anchored nodes come first; no endpoint, no entry', () => {
  const reg = [node('https://a', 1), node('https://b', 7), node('https://c', 8), node('https://d', null), node(null, 1)];
  assert.deepEqual(recentEndpoints(reg, NOW), ['https://a', 'https://b', 'https://d']);
});

test('every node paused anchoring (testnet, 2026-12): the ones that answer are found', async () => {
  const p = pinger(['https://dark', 'https://free']);
  const reg = [node('https://dark', 25.9), node('https://m1', 24.8), node(null, 222.9), node('https://free', 24.3)];
  assert.deepEqual(recentEndpoints(reg, NOW), []);
  const got = await pingOlderNodes(reg, [], p.ping, ours, NOW);
  assert.deepEqual(p.asked, ['https://free', 'https://m1', 'https://dark']); // newest anchor first
  assert.deepEqual(got.map((n) => n.url), ['https://free', 'https://dark']);
});

test('a recent node answered: older ones are not asked', async () => {
  const p = pinger(['https://old']);
  const reg = [node('https://new', 1), node('https://old', 30)];
  assert.deepEqual(await pingOlderNodes(reg, [{ url: 'https://new', ping: 9 }], p.ping, ours, NOW), []);
  assert.deepEqual(p.asked, []);
});

test('recent nodes are all down: older ones are asked', async () => {
  const p = pinger(['https://old']);
  const reg = [node('https://new', 1), node('https://starting', null), node('https://old', 30)];
  const pinged = [{ url: 'https://new', ping: Infinity }, { url: 'https://starting', ping: Infinity }];
  assert.deepEqual(await pingOlderNodes(reg, pinged, p.ping, ours, NOW), [{ url: 'https://old', ping: 20 }]);
});

test('an answer from a node outside the registry (the other network) does not stop the search', async () => {
  const p = pinger(['https://old']);
  const got = await pingOlderNodes([node('https://old', 30)], [{ url: 'https://mainnet', ping: 5 }], p.ping, ours, NOW);
  assert.deepEqual(got.map((n) => n.url), ['https://old']);
});

test('nothing is asked twice, and the number is capped', async () => {
  const p = pinger([]);
  const reg = Array.from({ length: 40 }, (_, i) => node(`https://n${i}`, 10 + i));
  await pingOlderNodes([...reg, node('https://n1', 10)], [{ url: 'https://n0', ping: Infinity }], p.ping, ours, NOW);
  assert.equal(p.asked.length, MAX_OLDER_NODES);
  assert.equal(new Set(p.asked).size, MAX_OLDER_NODES);
  assert.ok(!p.asked.includes('https://n0'));
});

test('a ping that throws counts as no answer', async () => {
  assert.deepEqual(await pingOlderNodes([node('https://old', 30)], [], async () => { throw new Error('x'); }, ours, NOW), []);
});

test('a recent node that serves another network by now, or fails the check, does not stop the search', async () => {
  const reg = [node('https://moved', null), node('https://broken', 1), node('https://old', 30)];
  const pinged = [{ url: 'https://moved', ping: 5 }, { url: 'https://broken', ping: 5 }];
  const check = async (u: string) => { if (u === 'https://broken') throw new Error('x'); return false; };
  const got = await pingOlderNodes(reg, pinged, pinger(['https://old']).ping, check, NOW);
  assert.deepEqual(got.map((n) => n.url), ['https://old']);
});

test('one recent node of our network is enough, without waiting for a slow one', async () => {
  const p = pinger(['https://old']);
  const reg = [node('https://slow', 1), node('https://new', 1), node('https://old', 30)];
  const pinged = [{ url: 'https://slow', ping: 900 }, { url: 'https://new', ping: 9 }];
  const check = (u: string) => (u === 'https://slow' ? new Promise<boolean>(() => {}) : Promise.resolve(true));
  assert.deepEqual(await pingOlderNodes(reg, pinged, p.ping, check, NOW), []);
  assert.deepEqual(p.asked, []);
});
