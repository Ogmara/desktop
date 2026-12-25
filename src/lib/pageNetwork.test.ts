/** Run: node --test src/lib/pageNetwork.test.ts */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPageNetwork, type Network } from './pageNetwork.ts';

function disk(saved: Network | null = null, pinned = false) {
  const d = { saved, pinned, full: false };
  return {
    d,
    /** A new tab on the same storage. */
    page: () => createPageNetwork({
      saved: () => d.saved, pinned: () => d.pinned,
      store: (n) => { if (d.full) throw new Error('quota'); d.saved = n; d.pinned = true; },
    }),
  };
}

test('first boot: unknown until a node names the network, then pinned', () => {
  const p = disk().page();
  assert.deepEqual([p.network(), p.pinned(), p.known(), p.previous()], ['mainnet', false, null, null]);
  assert.deepEqual(p.decide('nonsense', false), { network: 'mainnet', pinChanged: false, mismatch: false });
  assert.equal(p.pinned(), false);
  assert.deepEqual(p.decide('testnet', false), { network: 'testnet', pinChanged: true, mismatch: false });
  assert.equal(p.known(), 'testnet');
  assert.deepEqual(p.decide('mainnet', false), { network: 'testnet', pinChanged: false, mismatch: true });
});

test('another tab moving the pin does not move this page', () => {
  const x = disk('testnet', true);
  const a = x.page();
  assert.equal(a.known(), 'testnet');
  const b = x.page();
  b.decide('mainnet', true);
  assert.equal(a.known(), 'testnet');
  assert.equal(a.network(), 'testnet');
  assert.equal(x.page().known(), 'mainnet', 'the next page starts on it');
});

test('two fresh tabs: the second never overwrites the first one\'s pin with the default', () => {
  for (const how of ['decide', 'pinSaved'] as const) {
    const x = disk();
    const a = x.page();
    const b = x.page();
    assert.equal(b.network(), 'mainnet');
    a.decide('testnet', false);
    assert.equal(b.known(), null, 'b\'s client has no expected network yet');
    if (how === 'decide') assert.deepEqual(b.decide('testnet', false), { network: 'testnet', pinChanged: true, mismatch: false });
    else assert.equal(b.pinSaved(), true);
    assert.equal(b.known(), 'testnet');
    assert.equal(x.d.saved, 'testnet');
  }
});

test('a network saved before the pin existed is pinned as it is', () => {
  const p = disk('testnet').page();
  assert.equal(p.previous(), 'testnet');
  assert.equal(p.known(), null);
  assert.deepEqual(p.decide('mainnet', false), { network: 'testnet', pinChanged: true, mismatch: true });
  assert.equal(disk().page().pinSaved(), false);
});

test('an explicit choice wins over a saved, not yet pinned network', () => {
  const p = disk('testnet').page();
  assert.deepEqual([p.network(), p.known()], ['testnet', null], 'read live, but not known yet');
  assert.deepEqual(p.decide('mainnet', true), { network: 'mainnet', pinChanged: true, mismatch: false });
  assert.equal(p.known(), 'mainnet');
});

test('storage full: pinned for this page, no throw', () => {
  const x = disk();
  x.d.full = true;
  const p = x.page();
  assert.equal(p.decide('testnet', false).pinChanged, true);
  assert.equal(p.known(), 'testnet');
  assert.equal(x.d.pinned, false);
});
