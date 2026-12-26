import test from 'node:test';
import assert from 'node:assert/strict';
import { createTxGuard, TxUnknownError, type ChainTx } from './txGuard.ts';

const S = 'klv1sender';
/** A chain that executes one transaction per nonce, with an index that can be off. */
function setup() {
  const listed = new Map<string, ChainTx>();
  const st = { nonce: 7, t: 0, indexDown: false };
  const saved = new Map<string, string>();
  const make = () => createTxGuard({
    store: { getItem: (k) => saved.get(k) ?? null, setItem: (k, v) => { saved.set(k, v); }, removeItem: (k) => { saved.delete(k); } },
    lookup: async (h) => { if (st.indexDown) throw new Error('down'); return listed.get(h) ?? null; },
    unknownText: () => 'unknown', earlierText: () => 'earlier',
    now: () => st.t, pause: async (ms) => { st.t += ms; },
  });
  const guard = make();
  const next = async () => st.nonce;
  const lost = async () => { throw new Error('timeout'); };
  const accepted = async () => ({ ok: true, status: 200, text: '{"data":{"txsHashes":["H"]},"error":""}' });
  const reject = (text: string) => new Error(`refused ${text}`);
  return { guard, make, saved, listed, st, next, lost, accepted, reject };
}

test('a normal broadcast returns the hash and leaves nothing open', async () => {
  const { guard, next, accepted, reject, st } = setup();
  assert.equal(await guard.broadcast(S, await guard.nonceFor(S, next), 'H', accepted, reject), 'H');
  st.nonce = 8;
  assert.equal(await guard.nonceFor(S, next), 8);
});

test('a lost answer is a success when the chain has the transaction', async () => {
  const { guard, listed, lost, reject } = setup();
  listed.set('A', { status: 'success' });
  assert.equal(await guard.broadcast(S, 7, 'A', lost, reject), 'A');
});

test('after an unknown outcome a new try uses the same nonce', async () => {
  const { guard, next, lost, reject } = setup();
  await assert.rejects(guard.broadcast(S, 7, 'A', lost, reject), (e: unknown) => e instanceof TxUnknownError && e.txHash === 'A');
  assert.equal(await guard.nonceFor(S, next), 7);
});

test('when the first one went through after all, nothing is sent again', async () => {
  const { guard, listed, st, next, lost, reject } = setup();
  await assert.rejects(guard.broadcast(S, 7, 'A', lost, reject));
  listed.set('A', { status: 'success' });
  st.nonce = 8;
  await assert.rejects(guard.nonceFor(S, next), /earlier/);
  assert.equal(await guard.nonceFor(S, next), 8, 'told once, then the next payment is possible');
});

test('no second payment while the chain can not be asked, or the index lags', async () => {
  const { guard, st, next, lost, reject } = setup();
  await assert.rejects(guard.broadcast(S, 7, 'A', lost, reject));
  st.indexDown = true;
  await assert.rejects(guard.nonceFor(S, next), /unknown/);
  st.indexDown = false;
  st.nonce = 8;
  await assert.rejects(guard.nonceFor(S, next), /unknown/);
  st.t += 60_000;
  assert.equal(await guard.nonceFor(S, next), 8, 'not blocked for good');
});

test('the first of two tries is still found after the second one was refused', async () => {
  const { guard, listed, st, next, lost, reject } = setup();
  await assert.rejects(guard.broadcast(S, 7, 'A', lost, reject));
  const refused = async () => ({ ok: false, status: 400, text: '{"data":null,"error":"insufficient"}' });
  await assert.rejects(guard.broadcast(S, await guard.nonceFor(S, next), 'B', refused, reject), /refused/);
  listed.set('A', { status: 'success' });
  await assert.rejects(guard.nonceFor(S, next), /earlier/);
  assert.equal(st.nonce, 7);
});

test('a refusal is final, a proxy error page is not', async () => {
  const { guard, st, next, reject } = setup();
  await assert.rejects(guard.broadcast(S, 7, 'A', async () => ({ ok: false, status: 400, text: '{"error":"bad"}' }), reject), /refused/);
  st.nonce = 9;
  assert.equal(await guard.nonceFor(S, next), 9);
  await assert.rejects(guard.broadcast(S, 9, 'B', async () => ({ ok: false, status: 502, text: '<html>' }), reject), TxUnknownError);
  assert.equal(await guard.nonceFor(S, next), 9);
});

test('a transaction that failed on chain is reported as failed', async () => {
  const { guard, listed, lost, reject } = setup();
  listed.set('A', { status: 'fail', resultCode: 'OutOfFunds' });
  await assert.rejects(guard.broadcast(S, 7, 'A', lost, reject), /OutOfFunds/);
});

test('delivered twice: "nonce already used" is not a failure of this payment', async () => {
  const { guard, listed, st, next, reject } = setup();
  const used = async () => ({ ok: false, status: 400, text: '{"error":"validation error: invalid transaction lowerNonceInTx: true, veryHighNonceInTx: false"}' });
  await assert.rejects(guard.broadcast(S, 7, 'A', used, reject), TxUnknownError);
  st.nonce = 8;
  await assert.rejects(guard.nonceFor(S, next), /unknown/, 'the nonce is not moved on');
  listed.set('A', { status: 'success' });
  assert.equal(await guard.broadcast(S, 7, 'A', used, reject), 'A');
});

test('a nonce that is too high was never accepted', async () => {
  const { guard, st, next, reject } = setup();
  const high = async () => ({ ok: false, status: 400, text: '{"error":"lowerNonceInTx: false, veryHighNonceInTx: true"}' });
  await assert.rejects(guard.broadcast(S, 40, 'A', high, reject), /refused/);
  assert.equal(await guard.nonceFor(S, next), st.nonce);
});

test('the wait for the index starts when the nonce is seen used, not at the broadcast', async () => {
  const { guard, st, next, lost, reject } = setup();
  await assert.rejects(guard.broadcast(S, 7, 'A', lost, reject));
  st.t += 120_000;
  st.nonce = 8;
  await assert.rejects(guard.nonceFor(S, next), /unknown/);
  st.t += 59_000;
  await assert.rejects(guard.nonceFor(S, next), /unknown/);
  st.t += 1000;
  assert.equal(await guard.nonceFor(S, next), 8);
});

test('an app restart does not forget it', async () => {
  const { guard, make, listed, st, next, lost, reject, saved } = setup();
  await assert.rejects(guard.broadcast(S, 7, 'A', lost, reject));
  listed.set('A', { status: 'success' });
  st.nonce = 8;
  await assert.rejects(make().nonceFor(S, next), /earlier/);
  assert.equal(saved.size, 0);
  assert.equal(await make().nonceFor(S, next), 8);
});

test('unreadable storage or no storage never stops a payment', async () => {
  const { make, saved, next, accepted, reject } = setup();
  saved.set(`ogmara.openTx.${S}`, '{"nonce":"x"');
  assert.equal(await make().nonceFor(S, next), 7);
  const bad = () => { throw new Error('full'); };
  const g = createTxGuard({ lookup: async () => null, unknownText: () => 'u', earlierText: () => 'e', store: { getItem: bad, setItem: bad, removeItem: bad }, pause: async () => {} });
  assert.equal(await g.broadcast(S, 7, 'A', accepted, reject), 'H');
  await assert.rejects(g.broadcast(S, 7, 'A', async () => { throw new Error('x'); }, reject), TxUnknownError);
  assert.equal(await g.nonceFor(S, next), 7);
});

test('a corrected device clock does not block payments', async () => {
  const { guard, st, next, lost, reject } = setup();
  await assert.rejects(guard.broadcast(S, 7, 'A', lost, reject));
  st.nonce = 8;
  await assert.rejects(guard.nonceFor(S, next), /unknown/);
  st.t -= 365 * 86_400_000;
  await assert.rejects(guard.nonceFor(S, next), /unknown/);
  st.t += 60_000;
  assert.equal(await guard.nonceFor(S, next), 8);
});

test('a storage that can not delete does not repeat a settled transaction', async () => {
  const { listed, st, next, lost, reject } = setup();
  const kept = new Map<string, string>();
  const g = createTxGuard({
    lookup: async (h) => listed.get(h) ?? null, unknownText: () => 'unknown', earlierText: () => 'earlier',
    store: { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => { kept.set(k, v); }, removeItem: () => { throw new Error('x'); } },
    pause: async () => {},
  });
  await assert.rejects(g.broadcast(S, 7, 'A', lost, reject));
  listed.set('A', { status: 'success' });
  st.nonce = 8;
  await assert.rejects(g.nonceFor(S, next), /earlier/);
  assert.equal(await g.nonceFor(S, next), 8);
});

test('another tab sees what this one left open, also after a payment of its own', async () => {
  const { guard, make, listed, st, next, accepted, lost, reject } = setup();
  await guard.broadcast(S, 7, 'A', accepted, reject);
  st.nonce = 8;
  await assert.rejects(make().broadcast(S, 8, 'B', lost, reject));
  listed.set('B', { status: 'success' });
  st.nonce = 9;
  await assert.rejects(guard.nonceFor(S, next), /earlier/);
});
