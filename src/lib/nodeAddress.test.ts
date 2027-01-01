import test from 'node:test';
import assert from 'node:assert/strict';
import { nodeAddress } from './nodeAddress.ts';

const only = (...up: string[]) => async (u: string) => up.includes(u);

test('a bare host gets https when the node answers there, also when http answers too', async () => {
  assert.equal(await nodeAddress(' n.example/ ', only('https://n.example', 'http://n.example')), 'https://n.example');
});
test('a node with http only is still found', async () => {
  assert.equal(await nodeAddress('192.168.1.5:41721', only('http://192.168.1.5:41721')), 'http://192.168.1.5:41721');
});
test('nobody answers, or the question fails: no address, never a silent http', async () => {
  assert.equal(await nodeAddress('n.example', only()), null);
  assert.equal(await nodeAddress('n.example', async () => { throw new Error('x'); }), null);
});
test('a typed scheme stays and nothing is asked', async () => {
  const never = async () => { throw new Error('asked'); };
  assert.equal(await nodeAddress('http://n.example/', never), 'http://n.example');
  assert.equal(await nodeAddress('HTTPS://n.example', never), 'HTTPS://n.example');
  assert.equal(await nodeAddress('  ', never), '');
});
