import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chooseNode, MIN_GAIN_MS, pingAgain, SECOND_PING_TIMEOUT_MS, withLimit } from './nodeLatency.ts';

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
