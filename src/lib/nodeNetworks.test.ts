/** Run: node --test src/lib/nodeNetworks.test.ts */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lastNetwork, readNodeNetworks } from './nodeNetworks.ts';

test('last report: only a named network counts', () => {
  const rec = { 'mainnet|https://m.x': 1, 'testnet|https://t.x': 1, 'https://old.x': 1 };
  assert.equal(lastNetwork(rec, 'https://m.x'), 'mainnet');
  assert.equal(lastNetwork(rec, 'https://t.x'), 'testnet');
  assert.equal(lastNetwork(rec, 'https://old.x'), null, 'an older report names no network');
  assert.equal(lastNetwork(rec, 'https://new.x'), null);
});

test('labels: the answer now, else the last report, never a guess', async () => {
  const said: Record<string, unknown> = { m: 'mainnet', t: 'testnet', old: undefined, odd: '<b>' };
  const r = await readNodeNetworks(
    ['m', 't', 'old', 'odd', 'dead', 'gone'],
    async (u) => { if (!(u in said)) throw new Error('down'); return { network: said[u] }; },
    (u) => (u === 'dead' ? 'testnet' : null),
  );
  assert.deepEqual(r, { m: 'mainnet', t: 'testnet', dead: 'testnet' });
});
