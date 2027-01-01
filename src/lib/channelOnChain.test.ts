import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findChannel, readChannelType, readChannelView, registerChannel, type ChannelOwner } from './channelOnChain.ts';
import { TxUnknownError } from './txGuard.ts';

const ME = 'aa'.repeat(32);
const OTHER = 'bb'.repeat(32);

function run(finds: Array<ChannelOwner | null | Error>, over: Partial<Parameters<typeof registerChannel>[0]> = {}) {
  let paid = 0;
  const p = registerChannel({
    owner: ME,
    find: async () => {
      const f = finds.length > 1 ? finds.shift()! : finds[0];
      if (f instanceof Error) throw f;
      return f;
    },
    sameAccount: () => true,
    create: async () => { paid++; return 'H'; },
    wait: async () => true,
    takenText: () => 'taken',
    pendingText: () => 'pending',
    pause: async () => {},
    ...over,
  });
  return { p, paid: () => paid };
}

test('a free name is paid once and returns the ID', async () => {
  const r = run([null, null, { id: 7, creator: ME }]);
  assert.equal(await r.p, 7);
  assert.equal(r.paid(), 1);
});

test('nothing is paid for a taken name, an own one, or when the contract can not be asked', async () => {
  let r = run([{ id: 7, creator: OTHER }]);
  await assert.rejects(r.p, /taken/);
  assert.equal(r.paid(), 0);
  r = run([{ id: 7, creator: ME }]);
  assert.equal(await r.p, 7);
  assert.equal(r.paid(), 0);
  r = run([new Error('offline')]);
  await assert.rejects(r.p, /offline/);
  assert.equal(r.paid(), 0);
});

test('an account switched during the check pays nothing', async () => {
  const r = run([null], { sameAccount: () => false });
  assert.equal(await r.p, null);
  assert.equal(r.paid(), 0);
});

test('a lost answer goes on only when the channel is there and ours', async () => {
  const create = async () => { throw new TxUnknownError('unknown', 'H'); };
  assert.equal(await run([null, null, { id: 7, creator: ME }], { create }).p, 7);
  await assert.rejects(run([null], { create }).p, TxUnknownError);
  await assert.rejects(run([null, { id: 7, creator: OTHER }], { create }).p, TxUnknownError);
});

test("someone else's channel is never returned as ours", async () => {
  await assert.rejects(run([null, { id: 7, creator: OTHER }]).p, /pending/);
});

test('a creation that failed or was refused is reported as such', async () => {
  await assert.rejects(run([null], { wait: async () => { throw new Error('Transaction failed: x'); } }).p, /failed/);
  await assert.rejects(run([null], { create: async () => { throw new Error('refused'); } }).p, /refused/);
});

test('paid but not visible yet', async () => {
  await assert.rejects(run([null, new Error('offline')]).p, /pending/);
});

test('only the contract\'s own answer means "free"', () => {
  assert.equal(readChannelView({ data: { data: '03' }, error: '' }), '03');
  assert.equal(readChannelView({ data: { data: null }, error: 'VMUserError:Channel not found no return data' }), null);
  for (const body of [
    null, {}, { data: { data: null }, error: '' }, { data: { data: '' }, error: '' },
    { data: { data: null }, error: 'ContractNotFound:invalid contract code (not found) no return data' },
  ]) assert.throws(() => readChannelView(body));
});

test('findChannel asks for the creator with the ID', async () => {
  const asked: string[] = [];
  const view = (creator: string | null) => async (f: string, a: string) => {
    asked.push(`${f}:${a}`);
    return f === 'getChannelBySlug' ? { data: { data: '0100' }, error: '' } : { data: { data: creator }, error: '' };
  };
  assert.deepEqual(await findChannel('6162', view(ME.toUpperCase())), { id: 256, creator: ME });
  assert.deepEqual(asked, ['getChannelBySlug:6162', 'getChannelCreator:0100']);
  await assert.rejects(findChannel('6162', view('aa')));
});

test('the registered type: an empty answer is 0, an error is no answer', () => {
  const answer = (data: unknown, error = '') => ({ data: { data }, error });
  assert.equal(readChannelType(answer('')), 0);
  assert.equal(readChannelType(answer('01')), 1);
  for (const bad of [answer(null, 'x'), answer('', 'x'), answer('02'), {}, null]) assert.throws(() => readChannelType(bad));
});
