/**
 * Post-quantum wrap policy rules (desktop 1.88.0; same rules as web 0.88.0).
 * Run: node --conditions=browser --test src/lib/pqPolicy.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { DeviceEncKeyRecord, EncKeyKemVerdict } from '@ogmara/sdk';
import {
  nodePqStateOf, nodeErrorCode, kemPubFromVerdict, createKemVerdictCache,
  KEY_WRAP_PQ_REQUIRED, ENC_KEY_REVOKED,
} from './pqPolicy.ts';

test('node state: features read from /health, activation judged for the CONFIGURED network', () => {
  const h = { features: ['pq_kem_v1', 'key_vault_v2'], pq_kem_activation_ms: 0 };
  assert.deepEqual(nodePqStateOf(h, 'mainnet'), { pqKem: true, vaultV2: true, activationMatches: true, reachable: true });
  // A node claiming mainnet's value while we are configured for testnet (2027-01-08) is a mismatch.
  assert.equal(nodePqStateOf(h, 'testnet').activationMatches, false);
  // Testnet: the node must report the same compiled instant (sdk-js 0.75.0 / l2-node 0.157.0).
  assert.equal(nodePqStateOf({ features: [], pq_kem_activation_ms: 1_799_366_400_000 }, 'testnet').activationMatches, true);
  assert.equal(nodePqStateOf({ features: [] }, 'testnet').activationMatches, false, 'a node without the value (pre-0.157) is a mismatch');
  assert.equal(nodePqStateOf({ features: [] }, 'mainnet').activationMatches, false, 'mainnet requires 0 from the node');
  assert.deepEqual(nodePqStateOf(null, 'testnet'), { pqKem: false, vaultV2: false, activationMatches: false, reachable: false });
});

test('node error codes: only the 400 JSON body, only a plain code', () => {
  assert.equal(nodeErrorCode(new Error('API error (400): {"error":"key_wrap_pq_required","message":"x"}')), KEY_WRAP_PQ_REQUIRED);
  assert.equal(nodeErrorCode(new Error('API error (400): {"error":"enc_key_revoked"}')), ENC_KEY_REVOKED);
  assert.equal(nodeErrorCode(new Error('API error (409): {"error":"enc_key_revoked"}')), null);
  assert.equal(nodeErrorCode(new Error('API error (400): enc_key_revoked')), null);
  assert.equal(nodeErrorCode(new Error('API error (400): {"error":"Bad Code!"}')), null);
  // A body cut at 200 characters still yields its code.
  assert.equal(nodeErrorCode(new Error('API error (400): {"error":"enc_key_revoked","message":"' + 'x'.repeat(170))), ENC_KEY_REVOKED);
  assert.equal(nodeErrorCode('nope'), null);
});

const row = { device_id: 'AB'.repeat(32), enc_pub: 'CD'.repeat(32), kem_bound: true, kem_pub: 'ee', kem_ts: 1, kem_alg: 1, kem_wallet_signature: 'Sig=' } as unknown as DeviceEncKeyRecord;

test('a KEM key is used only from a bound verdict for exactly this row', () => {
  const kem = new Uint8Array([1, 2, 3]);
  const bound: EncKeyKemVerdict = { status: 'bound', kemPub: kem, deviceId: 'ab'.repeat(32), encPub: 'cd'.repeat(32) };
  assert.equal(kemPubFromVerdict(row, bound), kem);
  assert.equal(kemPubFromVerdict(row, { ...bound, deviceId: 'ff'.repeat(32) }), undefined, 'another device');
  assert.equal(kemPubFromVerdict(row, { ...bound, encPub: 'ff'.repeat(32) }), undefined, 'another enc_pub');
  assert.equal(kemPubFromVerdict(row, { status: 'none' }), undefined);
  assert.equal(kemPubFromVerdict(row, { status: 'invalid', reason: 'bad_kem_key' }), undefined);
});

test('verdict cache: memoized per exact row; a changed field or signature case re-verifies; internal errors never cached', async () => {
  let calls = 0;
  let next: EncKeyKemVerdict = { status: 'none' };
  const c = createKemVerdictCache(async () => { calls++; return next; }, 2);
  await c.get(row, 'klv1a', 'testnet');
  await c.get(row, 'klv1a', 'testnet');
  assert.equal(calls, 1);
  await c.get({ ...row, kem_wallet_signature: 'sig=' } as DeviceEncKeyRecord, 'klv1a', 'testnet');
  assert.equal(calls, 2, 'base64 is case-sensitive: a different signature is a different row');
  await c.get(row, 'klv1a', 'mainnet');
  assert.equal(calls, 3);
  next = { status: 'invalid', reason: 'internal_error' };
  const r2 = { ...row, kem_ts: 2 } as DeviceEncKeyRecord;
  await c.get(r2, 'klv1a', 'testnet');
  await c.get(r2, 'klv1a', 'testnet');
  assert.equal(calls, 5);
  // A row without a served KEM key is not memoized (nothing to verify, cheap).
  await c.get({ ...row, kem_bound: false } as DeviceEncKeyRecord, 'klv1a', 'testnet');
  await c.get({ ...row, kem_bound: false } as DeviceEncKeyRecord, 'klv1a', 'testnet');
  assert.equal(calls, 7);
  c.clear();
  next = { status: 'none' };
  await c.get(row, 'klv1a', 'testnet');
  assert.equal(calls, 8);
});
