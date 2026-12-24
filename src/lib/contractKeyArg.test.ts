/**
 * Run: node --conditions=browser --test src/lib/contractKeyArg.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { publicKeyArg } from './contractKeyArg.ts';

test('sends the 64-character text, not the 32 raw bytes', () => {
  const arg = publicKeyArg('ab'.repeat(32));
  assert.equal(arg, '6162'.repeat(32));
  assert.equal(Buffer.from(arg, 'hex').length, 64);
});

test('keeps the case, so an entry stored in uppercase can be revoked', () => {
  assert.equal(publicKeyArg(` ${'AB'.repeat(32)} `), '4142'.repeat(32));
});

test('refuses anything that is not a 32-byte hex key', () => {
  for (const bad of ['', 'ab', 'zz'.repeat(32), 'ab'.repeat(33)]) assert.throws(() => publicKeyArg(bad));
});
