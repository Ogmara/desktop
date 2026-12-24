/**
 * Run: node --conditions=browser --test src/lib/contractTx.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { activeKeySpelling, isUnrevokedDelegation, waitForTransaction } from './contractTx.ts';

const lower = 'ab'.repeat(32);
const upper = lower.toUpperCase();
const mixed = 'Ab'.repeat(32);

test('revoke finds the spelling that is active on-chain', async () => {
  for (const active of [lower, upper, mixed]) {
    assert.equal(await activeKeySpelling(mixed, async (k) => k === active), active);
  }
  assert.equal(await activeKeySpelling(upper, async (k) => k === lower), lower, 'typed uppercase, stored lowercase');
});

test('nothing active, or no answer: lowercase', async () => {
  assert.equal(await activeKeySpelling(upper, async () => false), lower);
  assert.equal(await activeKeySpelling(upper, async () => { throw new Error('offline'); }), lower);
});

test('one unanswered spelling does not hide another', async () => {
  const isActive = async (k: string) => {
    if (k === lower) throw new Error('timeout');
    return k === upper;
  };
  assert.equal(await activeKeySpelling(lower, isActive), upper);
});

test('reads the delegation record', () => {
  const record = (expires: number, revoked: number) => {
    const b = Buffer.alloc(25);
    b[0] = 7;
    b.writeBigUInt64BE(BigInt(expires), 1);
    b.writeBigUInt64BE(1_798_000_000n, 9);
    b.writeBigUInt64BE(BigInt(revoked), 17);
    return b.toString('base64');
  };
  assert.equal(isUnrevokedDelegation(record(0, 0)), true);
  assert.equal(isUnrevokedDelegation(record(5, 0)), true, 'expired can still be revoked');
  assert.equal(isUnrevokedDelegation(record(0, 1_798_000_001)), false);
  assert.equal(isUnrevokedDelegation(undefined), false);
  assert.equal(isUnrevokedDelegation(''), false);
});

test('waits for the on-chain result', async () => {
  const answers = [null, { status: 'pending' }, { status: 'success' }];
  assert.equal(await waitForTransaction(async () => answers.shift() ?? null, { delayMs: 0 }), true);
  assert.equal(await waitForTransaction(async () => null, { timeoutMs: 20, delayMs: 1 }), false);
  assert.equal(await waitForTransaction(() => new Promise(() => {}), { timeoutMs: 20 }), false, 'a hanging request');
  let calls = 0;
  const flaky = async () => {
    if (calls++ === 0) throw new Error('network');
    return { status: 'success' };
  };
  assert.equal(await waitForTransaction(flaky, { delayMs: 0 }), true, 'a failed poll is not a failed transaction');
  await assert.rejects(
    waitForTransaction(async () => ({ status: 'fail', resultCode: 'VMUserError' }), { delayMs: 0 }),
    /VMUserError/,
  );
});
