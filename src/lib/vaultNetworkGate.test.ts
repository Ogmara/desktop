/** Run: node --test src/lib/vaultNetworkGate.test.ts */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createVaultNetworkGate } from './vaultNetworkGate.ts';

function setup(net: string | null) {
  const x = { net, retries: 0, deferred: [] as (() => void)[] };
  const g = createVaultNetworkGate<string>({ network: () => x.net, retry: () => { x.retries++; }, defer: (f) => { x.deferred.push(f); } });
  return { x, g, flush: () => { for (const f of x.deferred.splice(0)) f(); } };
}

test('before the pin nothing is sent; the pin retries exactly once', async () => {
  const { x, g } = setup(null);
  let sent = 0;
  await assert.rejects(g.run(async () => { sent++; }));
  assert.equal(sent, 0);
  x.net = 'testnet';
  g.onPinned(); g.onPinned();
  assert.equal(x.retries, 1);
});

test('a failure the result does not show is retried at the pin as well', () => {
  const { x, g } = setup('testnet');
  g.noteFailure();
  x.net = 'mainnet';
  g.onPinned();
  assert.equal(x.retries, 1);
});

test('nothing asked for, nothing started at the pin (no unasked signature prompt)', async () => {
  const { x, g } = setup('mainnet');
  assert.equal(await g.run(async () => 7), 7);
  g.onPinned();
  assert.equal(x.retries, 0);
});

for (const fails of [false, true]) {
  test(`pin moves while a request is in flight (${fails ? 'fails' : 'answers'}): dropped and retried`, async () => {
    const { x, g, flush } = setup('testnet');
    let done!: () => void;
    const p = g.run(() => new Promise<string>((ok, no) => { done = () => (fails ? no(new Error('mismatch')) : ok('vault')); }));
    x.net = 'mainnet';
    g.onPinned();
    assert.equal(x.retries, 0);
    done();
    await assert.rejects(p);
    flush();
    assert.equal(x.retries, 1);
  });
}

test('a publish accepted before the network moved reports the network it was accepted on', async () => {
  const { x, g } = setup('testnet');
  const late: string[] = [];
  await assert.rejects(g.run(async () => { x.net = 'mainnet'; }, (n) => late.push(n)));
  await assert.rejects(g.run(async () => { throw new Error('refused'); }, (n) => late.push(n)));
  assert.equal(await g.run(async () => 1, (n) => late.push(n)), 1);
  assert.deepEqual(late, ['testnet']);
});

test('an account switch drops the retry, also one already deferred', async () => {
  const { x, g, flush } = setup(null);
  await assert.rejects(g.run(async () => 1));
  g.clear();
  x.net = 'mainnet';
  g.onPinned();
  assert.equal(x.retries, 0);
  const p = g.run(async () => { x.net = 'testnet'; });
  await assert.rejects(p);
  g.clear();
  flush();
  assert.equal(x.retries, 0);
});
