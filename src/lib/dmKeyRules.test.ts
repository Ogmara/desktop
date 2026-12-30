import test from 'node:test';
import assert from 'node:assert/strict';
import { coveredName, coveredWithOtherKeys, furtherKeys, isLockedOut, isSlotTaken, walletCanRead } from './dmKeyRules.ts';

const key = (n: number) => new Uint8Array(32).fill(n);

test('further keys of the backup are found for exactly their name', () => {
  const name = 'c0:5:klv1me';
  const keys = new Map([
    [name, key(1)],
    [`${name}#ns1`, key(2)],
    [`${name}#alt5`, key(3)],
    [`${name}#ovf65`, key(4)],
    // Another author with the same beginning, another epoch, unknown marks.
    ['c0:5:klv1mex', key(5)],
    ['c0:5:klv1mex#ns1', key(6)],
    ['c0:55:klv1me#ns1', key(7)],
    [`${name}#ns0`, key(8)],
    [`${name}#ns`, key(8)],
    [`${name}#other1`, key(8)],
    [`${name}#ns1#ns1`, key(8)],
  ]);
  assert.deepEqual(furtherKeys(keys, name).map((k) => k[0]), [2, 3, 4]);
  assert.deepEqual(furtherKeys(new Map(), name), []);
});

test('a device with a replaced encryption key counts as another one', () => {
  const t = { target: 'klv1a', deviceId: 'AB', encPub: 'CD' };
  assert.equal(coveredName(t), coveredName({ target: 'klv1a', deviceId: 'ab', encPub: 'cd' }));
  assert.notEqual(coveredName(t), coveredName({ ...t, encPub: 'ce' }));
  assert.notEqual(coveredName(t), coveredName({ ...t, deviceId: 'ac' }));
});

test('locked out: the slot is taken and the device has newer keys than the wrap', () => {
  const taken = { msg_id: 'x', key_status: 'already_present' };
  assert.equal(isLockedOut(taken, 101, 100), true);
  assert.equal(isLockedOut(taken, 100, 100), false, 'the keys are not newer');
  assert.equal(isLockedOut(taken, undefined, 100), false, 'an old node gives no time');
  assert.equal(isLockedOut({ key_status: 'stored' }, 101, 100), false);
  assert.equal(isLockedOut({ msg_id: 'x' }, 101, 100), false, 'a node before 0.167.0');
  assert.equal(isLockedOut(undefined, 101, 100), false);
});

test('a device that this app gave the key before, for other encryption keys, is locked out whatever the clocks say', () => {
  const before = { target: 'klv1b', deviceId: 'AA', encPub: '01' };
  const now = { ...before, encPub: '02' };
  const covered = new Set([coveredName(before)]);
  assert.equal(coveredWithOtherKeys(covered, now), true);
  assert.equal(coveredWithOtherKeys(covered, before), false);
  assert.equal(coveredWithOtherKeys(covered, { ...now, deviceId: 'AAB' }), false);
  assert.equal(coveredWithOtherKeys(covered, { ...now, target: 'klv1c' }), false);
  assert.equal(isLockedOut({ key_status: 'already_present' }, 5, 10, true), true);
  assert.equal(isLockedOut({ key_status: 'stored' }, 5, 10, true), false);
  assert.equal(isLockedOut({}, 20, 10, true), false);
});

test('only an explicit answer says that a slot is taken', () => {
  assert.equal(isSlotTaken({ key_status: 'already_present' }), true);
  for (const a of [{ key_status: 'stored' }, {}, null, undefined, 'already_present']) assert.equal(isSlotTaken(a), false);
});

test('a wallet can read with a device that has the key and did not replace its encryption keys', () => {
  const d1 = { target: 'klv1b', deviceId: 'a1', encPub: '01' };
  const d2 = { target: 'klv1b', deviceId: 'a2', encPub: '02' };
  const mine = { target: 'klv1a', deviceId: 'a3', encPub: '03' };
  const covered = new Set([coveredName(d1), coveredName(mine)]);
  assert.equal(walletCanRead(covered, 'klv1b', []), true);
  assert.equal(walletCanRead(covered, 'klv1b', [d1, d2]), true);
  assert.equal(walletCanRead(covered, 'klv1b', [{ ...d1, encPub: '09' }]), false);
  assert.equal(walletCanRead(new Set([coveredName(d1), coveredName(d2)]), 'klv1b', [{ ...d1, encPub: '09' }]), true);
  assert.equal(walletCanRead(new Set([coveredName(mine)]), 'klv1b', []), false);
});
