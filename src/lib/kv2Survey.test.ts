/** Run: node --test src/lib/kv2Survey.test.ts */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lookOfFailure, surveyKv2Nodes, SURVEY_MAX, type Kv2Look } from './kv2Survey.ts';
import { noteKv2Node, type Kv2Record } from './vaultMarkers.ts';

type Net = 'mainnet' | 'testnet';
type Answer = { kind: 'confirm' } | { kind: 'vault' } | { kind: 'deny' };
interface Node { net: Net; id?: string; answer?: Answer['kind'] }

const urls = (p: string, n: number) => Array.from({ length: n }, (_, i) => `https://${p}${i}.example.org`);
const all = (us: string[], net: Net): Record<string, Node> => Object.fromEntries(us.map((u) => [u, { net }]));
const list = (n: number, kind: Answer['kind'] = 'confirm') => Array.from({ length: n }, () => ({ kind }));

/** `nodes`: the reachable ones (id = the URL unless given); others are dead, `unknown` ones refuse. */
function setup(rec: Kv2Record, nodes: Record<string, Node>, unknown: string[] = []) {
  const x = { rec, looks: 0, asked: [] as string[] };
  const deps = {
    network: 'mainnet' as const,
    norm: (u: string) => u,
    record: async () => x.rec,
    homeId: async (): Promise<string | null> => 'home',
    look: async (u: string): Promise<Kv2Look> => {
      if (unknown.includes(u)) return 'unknown';
      x.looks++;
      const node = nodes[u];
      if (!node) return 'dead';
      x.rec = noteKv2Node(x.rec, u, node.net, true, 1) ?? x.rec;
      return { id: node.id ?? u };
    },
    ask: async (u: string): Promise<Answer> => {
      x.asked.push(u);
      return { kind: nodes[u] ? nodes[u]!.answer ?? 'confirm' : 'deny' };
    },
  };
  return { x, deps };
}

test('many testnet nodes at the front never hide the mainnet ones', async () => {
  const t = urls('t', 12);
  const m = urls('m', 2);
  const records: Kv2Record[] = [
    {}, // nothing recorded yet
    Object.fromEntries(t.map((u) => [u, 1])), // an older record without networks
    Object.fromEntries(t.map((u) => [`testnet|${u}`, 1])),
  ];
  for (const rec of records) {
    const { x, deps } = setup(rec, { ...all(t, 'testnet'), ...all(m, 'mainnet') });
    assert.deepEqual(await surveyKv2Nodes([...t, ...m], 3, deps), { n: 2, answers: list(2) });
    assert.deepEqual(x.asked, m, 'no signed read goes to a testnet node');
  }
});

test('only nodes of the other network: none counts', async () => {
  const t = urls('t', 12);
  const { deps } = setup({}, all(t, 'testnet'));
  assert.deepEqual(await surveyKv2Nodes(t, 3, deps), { n: 0, answers: [] });
});

test('stops once enough nodes are found', async () => {
  const m = urls('m', 30);
  const { x, deps } = setup({}, all(m, 'mainnet'));
  const r = await surveyKv2Nodes(m, 3, deps);
  assert.deepEqual(r.answers, list(3));
  assert.ok(r.n >= 3);
  assert.equal(x.looks, 8);
  assert.deepEqual(x.asked, m.slice(0, 3));
});

test('a node nothing was learned about counts (fail closed)', async () => {
  const t = urls('t', SURVEY_MAX + 3);
  const a = setup({}, all(t, 'testnet'));
  assert.deepEqual(await surveyKv2Nodes(t, 3, a.deps), { n: 3, answers: [] });
  assert.equal(a.x.looks, SURVEY_MAX);
  const one = urls('x', 1);
  const b = setup({}, {}, one);
  assert.deepEqual(await surveyKv2Nodes(one, 3, b.deps), { n: 1, answers: [] });
});

test('dead nodes: the last report stands, one that never reported does not count', async () => {
  const m = urls('m', 2);
  const { deps } = setup({ [`mainnet|${m[0]}`]: 1 }, {});
  assert.deepEqual(await surveyKv2Nodes(m, 3, deps), { n: 1, answers: list(1, 'deny') });
});

test('dead nodes at the front do not take the place of live ones', async () => {
  const dead = urls('d', 9);
  const m = urls('m', 2);
  const { deps } = setup(Object.fromEntries(dead.map((u) => [`mainnet|${u}`, 1])), all(m, 'mainnet'));
  const r = await surveyKv2Nodes([...dead, ...m], 3, deps);
  assert.equal(r.n, 11);
  assert.equal(r.answers.filter((a) => a.kind === 'confirm').length, 2);
});

test('the current node under a second URL never confirms its own 404', async () => {
  const [a, b] = urls('m', 2) as [string, string];
  const alone = setup({}, { [a]: { net: 'mainnet', id: 'home' } });
  assert.deepEqual(await surveyKv2Nodes([a], 3, alone.deps), { n: 0, answers: [] });
  const both = setup({}, { [a]: { net: 'mainnet', id: 'home' }, [b]: { net: 'mainnet' } });
  assert.deepEqual(await surveyKv2Nodes([a, b], 3, both.deps), { n: 1, answers: list(1) });
});

test('one other node under two URLs is one confirmation', async () => {
  const [a, b, c] = urls('m', 3) as [string, string, string];
  const { deps } = setup({ [`mainnet|${c}`]: 1 }, { [a]: { net: 'mainnet', id: 'x' }, [b]: { net: 'mainnet', id: 'x' } });
  assert.deepEqual(await surveyKv2Nodes([a, b, c], 3, deps), { n: 2, answers: [...list(1), ...list(1, 'deny')] });
});

test('a false node_id never hides a vault, and an alias that gives no answer still counts', async () => {
  const [a] = urls('m', 1) as [string];
  const vault = setup({}, { [a]: { net: 'mainnet', id: 'home', answer: 'vault' } });
  assert.deepEqual(await surveyKv2Nodes([a], 3, vault.deps), { n: 1, answers: list(1, 'vault') });
  const deny = setup({}, { [a]: { net: 'mainnet', id: 'home', answer: 'deny' } });
  assert.deepEqual(await surveyKv2Nodes([a], 3, deny.deps), { n: 1, answers: list(1, 'deny') });
});

test('a confirmation from a node that never named its id does not confirm', async () => {
  const [a] = urls('m', 1) as [string];
  const { deps } = setup({ [`mainnet|${a}`]: 1 }, {});
  deps.ask = async () => ({ kind: 'confirm' });
  assert.deepEqual(await surveyKv2Nodes([a], 3, deps), { n: 1, answers: list(1, 'deny') });
});

test('the current node\'s id was not learned: a vault is still found, but nothing confirms', async () => {
  const [a, b, c] = urls('m', 3) as [string, string, string];
  for (const homeId of [async () => { throw new Error('down'); }, async () => null]) {
    const { deps } = setup({}, { [a]: { net: 'mainnet', answer: 'vault' }, [b]: { net: 'mainnet' }, [c]: { net: 'mainnet', id: b } });
    const r = await surveyKv2Nodes([a, b, c], 3, { ...deps, homeId });
    assert.deepEqual(r, { n: 3, answers: [...list(1, 'vault'), ...list(2, 'deny')] });
  }
});

test('a live node that names no id does not confirm', async () => {
  const [a] = urls('m', 1) as [string];
  const { x, deps } = setup({}, { [a]: { net: 'mainnet', id: '' } });
  assert.deepEqual(await surveyKv2Nodes([a], 3, deps), { n: 1, answers: list(1, 'deny') });
  assert.deepEqual(x.asked, [a]);
});

test('nodes last seen on the other network are looked at last, and a refusing one does not count', async () => {
  const t = urls('t', 12);
  const m = urls('m', 3);
  const rec = Object.fromEntries(t.map((u) => [`testnet|${u}`, 1]));
  const a = setup(rec, { ...all(t, 'testnet'), ...all(m, 'mainnet') });
  await surveyKv2Nodes([...t, ...m], 3, a.deps);
  assert.equal(a.x.looks, 8, 'the mainnet nodes are in the first batch');
  const b = setup(rec, {}, t);
  assert.deepEqual(await surveyKv2Nodes(t, 3, b.deps), { n: 0, answers: [] });
});

test('bounded: at most `want` nodes and `want` second URLs are asked', async () => {
  const m = urls('m', 8);
  const same = setup({}, Object.fromEntries(m.map((u) => [u, { net: 'mainnet' as const, id: 'home' }])));
  const r = await surveyKv2Nodes(m, 3, same.deps);
  assert.equal(same.x.asked.length, 3);
  assert.deepEqual(r, { n: 5, answers: [] }, 'one that was not asked keeps counting');
  const dead = setup(Object.fromEntries(m.map((u) => [`mainnet|${u}`, 1])), {});
  await surveyKv2Nodes(m, 3, dead.deps);
  assert.equal(dead.x.asked.length, 3);
});

test('a full record: a dead node\'s report still stands when the survey pushes it out', async () => {
  const [m] = urls('m', 1) as [string];
  const t = urls('t', 12);
  const rec: Kv2Record = { [`mainnet|${m}`]: 0, ...Object.fromEntries(urls('old', 255).map((u) => [`testnet|${u}`, 0.5])) };
  const { x, deps } = setup(rec, all(t, 'testnet'));
  assert.deepEqual(await surveyKv2Nodes([m, ...t], 3, deps), { n: 1, answers: list(1, 'deny') });
  assert.ok(!(`mainnet|${m}` in x.rec), 'it was pushed out');
});

test('a failed health read: refused is unknown, unreachable or no Ogmara node is dead', () => {
  for (const s of [302, 429, 500, 503]) assert.equal(lookOfFailure(new Error(`API error (${s}): x`)), 'unknown');
  for (const e of [new Error('API error (404): x'), new TypeError('fetch failed'), undefined]) assert.equal(lookOfFailure(e), 'dead');
});
