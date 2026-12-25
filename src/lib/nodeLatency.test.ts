import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chooseNode, MIN_GAIN_MS, pingAgain, SECOND_PING_TIMEOUT_MS, withLimit, quickPick, rememberNodes, startCandidates, MAX_REMEMBERED } from './nodeLatency.ts';

test('a lost packet in the first ping does not make the fastest node the slowest', async () => {
  const first = [{ url: 'https://near', ping: 1090 }, { url: 'https://far', ping: 900 }];
  assert.equal(chooseNode(first, ''), 'https://far');
  const nodes = await pingAgain(first, async (u) => (u === 'https://near' ? 25 : 299));
  assert.deepEqual(nodes.map((n) => n.ping), [25, 299]);
  assert.equal(chooseNode(nodes, ''), 'https://near');
});

test('the better time counts, also when the second ping fails', async () => {
  const nodes = [{ url: 'a', ping: 30 }, { url: 'b', ping: 40 }, { url: 'c', ping: 50 }];
  const got = await pingAgain(nodes, async (u) => {
    if (u === 'a') return 70;
    if (u === 'b') return Infinity;
    throw new Error('x');
  });
  assert.deepEqual(got, nodes);
});

test('a node that did not answer is not asked again; other fields stay', async () => {
  const asked: [string, number][] = [];
  const got = await pingAgain(
    [{ url: 'up', ping: 90, nodeId: 'n1' }, { url: 'down', ping: Infinity, nodeId: 'n2' }],
    async (u, ms) => { asked.push([u, ms]); return 20; },
  );
  assert.deepEqual(asked, [['up', SECOND_PING_TIMEOUT_MS]]);
  assert.deepEqual(got, [{ url: 'up', ping: 20, nodeId: 'n1' }, { url: 'down', ping: Infinity, nodeId: 'n2' }]);
});

test('first start: the fastest node, whatever the order', () => {
  assert.equal(chooseNode([{ url: 'far', ping: 299 }, { url: 'near', ping: 25 }], ''), 'near');
});

test('next start: the saved node is kept until another one is clearly faster', () => {
  const at = (ping: number) => [{ url: 'other', ping: 25 }, { url: 'saved', ping }];
  assert.equal(chooseNode(at(27), 'saved'), 'saved');
  assert.equal(chooseNode(at(25 + MIN_GAIN_MS - 1), 'saved'), 'saved');
  assert.equal(chooseNode(at(25 + MIN_GAIN_MS), 'saved'), 'other');
  assert.equal(chooseNode(at(Infinity), 'saved'), 'other');
});

test('no node answered: none; an empty list: none', () => {
  assert.equal(chooseNode([{ url: 'a', ping: Infinity }], 'a'), null);
  assert.equal(chooseNode([], 'a'), null);
});

test('work that hangs or fails gives the fallback; finished work its result', async () => {
  assert.equal(await withLimit(new Promise<number>(() => {}), 10, -1), -1);
  assert.equal(await withLimit(Promise.reject(new Error('x')), 1000, -1), -1);
  assert.equal(await withLimit(Promise.resolve(7), 1000, -1), 7);
});

const after = (ms: number, ok = true) => new Promise<boolean>((r) => setTimeout(() => r(ok), ms));
const asker = (t: Record<string, [number, boolean?]>) => (u: string) => after(t[u][0], t[u][1] ?? true);

test('quick start: the first answer wins, without waiting for the slow saved node', async () => {
  const t0 = Date.now();
  const r = await quickPick(['syd', 'home', 'fr'], 'syd', asker({ syd: [900], home: [20], fr: [90] }));
  assert.equal(r, 'home');
  assert.ok(Date.now() - t0 < 400);
});

test('quick start: the saved node is kept when it is nearly as fast', async () => {
  assert.equal(await quickPick(['a', 'b'], 'a', asker({ a: [30], b: [5] })), 'a');
});

test('quick start: wrong network, failure and silence never win', async () => {
  const ask = (u: string) => (u === 'x' ? Promise.reject(new Error('down')) : asker({ wrong: [1, false], ok: [40], syd: [900] })(u));
  assert.equal(await quickPick(['wrong', 'x', 'ok', 'syd'], 'syd', ask), 'ok');
  assert.equal(await quickPick(['wrong', 'x'], 'wrong', ask), null);
  assert.equal(await quickPick(['hang'], 'hang', () => new Promise(() => {}), 20), null);
  assert.equal(await quickPick([], '', ask), null);
});

test('quick start: the slow saved node is used when it is the only one', async () => {
  assert.equal(await quickPick(['syd', 'dead'], 'syd', asker({ syd: [60], dead: [70, false] })), 'syd');
});

test('remembered nodes: fastest first, a node that missed one search stays', () => {
  assert.deepEqual(rememberNodes(['syd'], ['home', 'syd', 'fr']), ['syd', 'home', 'fr']);
  assert.equal(rememberNodes(Array.from({ length: 20 }, (_, i) => `n${i}`), ['old']).length, MAX_REMEMBERED);
  assert.deepEqual(startCandidates('syd', ['home'], ['old', 'home', 'new']), ['syd', 'home', 'new', 'old']);
  assert.deepEqual(startCandidates('', [], ['a']), ['a']);
});
