import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHealthGuard, MAX_AGE_MS, MAX_PER_SEC } from './healthGuard.ts';

const A = 'https://slow.example/api/v1/health';
const B = 'https://fast.example/api/v1/health';

test('many checks of one node never hold up another one', () => {
  const g = createHealthGuard(() => 0);
  for (let i = 0; i < 3 * MAX_PER_SEC; i++) g.check(A);
  assert.equal(g.check(B), 'send');
});

test('the brake repeats the node\'s own recent answer, never another node\'s or an invented one', () => {
  let t = 0;
  const g = createHealthGuard(() => t);
  g.answered(A, 'a');
  for (let i = 0; i < MAX_PER_SEC; i++) { assert.equal(g.check(A), 'send'); g.check(B); }
  assert.deepEqual(g.check(A), { body: 'a' });
  assert.deepEqual(g.check(B), { body: null });
  t = MAX_AGE_MS + 1;
  for (let i = 0; i < MAX_PER_SEC; i++) assert.equal(g.check(A), 'send');
  assert.deepEqual(g.check(A), { body: null });
});

test('a loop still gets its share: at most MAX_PER_SEC requests a second', () => {
  let t = 0;
  let sent = 0;
  const g = createHealthGuard(() => t);
  for (; t < 10_000; t += 10) if (g.check(A) === 'send') sent++;
  assert.ok(sent >= 9 * MAX_PER_SEC && sent <= 10 * MAX_PER_SEC, String(sent));
});
