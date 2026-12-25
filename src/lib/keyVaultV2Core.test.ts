/**
 * Key vault v2 engine (desktop 1.88.0; same engine as web 0.88.0): adopt-first, D34 first mint, blocks,
 * keep-every-slot, read-back, recovery codes, Replace, account switches.
 * Run: node --conditions=browser --test src/lib/keyVaultV2Core.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  encodeVaultV2Header,
  generateRecoveryCode,
  newVaultRootKey,
  openKeyVaultV2,
  sealKeyVaultV2,
  sealSigSlot,
  sealVaultSlot,
  type KeyVaultV2Response,
  type KeyVaultV2SyncData,
  type VaultKeyring,
} from '@ogmara/sdk';
import { createV2Engine, type PeerAnswer, type V2Deps } from './keyVaultV2Core.ts';

const rnd = (n: number) => crypto.getRandomValues(new Uint8Array(n));
const kr = (n: number): VaultKeyring => ({ conv: { [`c:${n}:a`]: new Uint8Array(32).fill(n) }, chan: {} });

function toResp(d: KeyVaultV2SyncData): KeyVaultV2Response {
  return { header: d.header, nonce: d.nonce, encrypted_vault: d.encrypted_vault, format_version: d.format_version };
}

interface World {
  wallet: string;
  generation: number;
  sigKek: Uint8Array;
  walletPubkey: Uint8Array;
  node: KeyVaultV2Response | null;
  supported: boolean;
  seen: boolean | null;
  marker: string | null;
  invalidNotices: number;
  keyring: VaultKeyring;
  imported: VaultKeyring[];
  peers: { n: number; answers: PeerAnswer[] };
  publishes: number;
  publishRequests: number;
  failReadBack: boolean;
  logs: string[];
}

function world(): World {
  return {
    wallet: 'klv1alice', generation: 1, sigKek: rnd(32), walletPubkey: rnd(32),
    node: null, supported: true, seen: false, marker: null, invalidNotices: 0,
    keyring: kr(1), imported: [], peers: { n: 0, answers: [] }, publishes: 0, publishRequests: 0,
    failReadBack: false, logs: [],
  };
}

function engineFor(w: World, over: Partial<V2Deps> = {}) {
  let fetches = 0;
  const deps: V2Deps = {
    currentWallet: () => w.wallet,
    generation: () => w.generation,
    log: (s) => { w.logs.push(s); },
    supported: async () => w.supported,
    ensureKeys: async () => ({ wallet: w.wallet, sigKek: w.sigKek, walletPubkey: w.walletPubkey }),
    fetch: async () => {
      fetches++;
      if (w.failReadBack && w.publishes > 0 && fetches > 1) throw new Error('read-back down');
      return w.node ? { status: 'found', vault: w.node } : { status: 'not_found' };
    },
    publish: async (d) => { w.publishes++; w.node = toResp(d); },
    importKeys: (k) => { w.imported.push(k); return { conv: Object.keys(k.conv).length }; },
    snapshot: () => w.keyring,
    seenMarker: () => w.seen,
    markSeen: () => { w.seen = true; },
    recoveryMarker: () => w.marker,
    setRecoveryMarker: (_w, id) => { w.marker = id; },
    onRecoveryCodeInvalid: () => { w.invalidNotices++; },
    confirmAbsent: async () => w.peers,
    requestPublish: () => { w.publishRequests++; },
    now: () => 1_700_000_000_000,
    ...over,
  };
  return createV2Engine(deps);
}

const stamp = (w: World) => ({ wallet: w.wallet, generation: w.generation });
const flush = () => new Promise((r) => setTimeout(r, 0));

/** A vault on the node sealed by "another device" of the same wallet (same SIG KEK). */
function remoteVault(w: World, keyring: VaultKeyring, extraSlots: ReturnType<typeof sealVaultSlot>[] = []) {
  const vrk = newVaultRootKey();
  const header = { v: 2 as const, slots: [sealSigSlot(w.sigKek, w.walletPubkey, vrk), ...extraSlots.map((f) => f)] };
  const d = sealKeyVaultV2(vrk, header, keyring, { sig: { kek: w.sigKek, walletPubkey: w.walletPubkey } });
  w.node = toResp(d);
  return vrk;
}

test('node without key_vault_v2: v2 is skipped, v1 publishes as before', async () => {
  const w = world();
  w.supported = false;
  const e = engineFor(w);
  await e.hooks.restore();
  assert.equal(e.status().kind, 'unsupported');
  assert.equal(await e.hooks.publish(), 'skip');
  assert.equal(w.publishes, 0);
});

test('NEW wallet, no other v2 node: mint after the v1 restore, publish, read back', async () => {
  const w = world();
  const e = engineFor(w);
  await e.hooks.restore();
  assert.equal(e.status().kind, 'absent', 'a 404 alone never mints');
  e.hooks.afterV1(stamp(w), 'empty');
  await flush();
  assert.equal(e.status().kind, 'held');
  assert.equal(w.publishRequests, 1);
  assert.equal(await e.hooks.publish(), 'ok');
  assert.equal(w.publishes, 1);
  assert.equal(w.seen, true);
  const o = openKeyVaultV2(w.node!, { sig: { kek: w.sigKek, walletPubkey: w.walletPubkey } });
  assert.equal(o.status, 'opened');
});

test('D34: a wallet that is not new never mints with n = 0; needs min(2, n) confirmations otherwise', async () => {
  for (const [cls, n, confirms, minted] of [
    ['readable', 0, 0, false],
    ['other', 0, 0, false],
    ['empty', 3, 1, false],
    ['empty', 3, 2, true],
    ['readable', 1, 1, true],
    ['readable', 4, 1, false],
  ] as const) {
    const w = world();
    w.peers = { n, answers: [...Array(confirms).fill({ kind: 'confirm' }), { kind: 'deny' }] };
    const e = engineFor(w);
    await e.hooks.restore();
    e.hooks.afterV1(stamp(w), cls);
    await flush();
    assert.equal(e.status().kind === 'held', minted, `${cls} n=${n} confirms=${confirms}`);
  }
});

test('a v1 outcome that changes while the peers are asked decides the mint (stale class after a network change)', async () => {
  for (const [second, n, minted] of [['empty', 0, true], ['other', 0, false]] as const) {
    const w = world();
    let answer!: () => void;
    let asked = 0;
    const e = engineFor(w, {
      confirmAbsent: async () => {
        asked++;
        if (asked === 1) await new Promise<void>((r) => { answer = r; });
        return { n, answers: [] };
      },
    });
    e.hooks.afterV1(stamp(w), 'other'); // left over from the attempt before the change
    await e.hooks.restore();
    await flush();
    assert.equal(asked, 1, 'the leftover class started a decision');
    e.hooks.afterV1(stamp(w), second);
    answer();
    await flush();
    await flush();
    assert.equal(e.status().kind, minted ? 'held' : 'absent');
    assert.equal(w.publishRequests, minted ? 1 : 0);
    assert.equal(asked, 1, 'an unchanged class is not asked about again');
  }
});

test('peers could not be asked while the v1 outcome changed: decided once more, not endlessly', async () => {
  const w = world();
  let asked = 0;
  let fail!: (e: Error) => void;
  const e = engineFor(w, {
    confirmAbsent: () => {
      asked++;
      return asked === 1 ? new Promise((_, no) => { fail = no; }) : Promise.reject(new Error('still down'));
    },
  });
  e.hooks.afterV1(stamp(w), 'other');
  await e.hooks.restore();
  await flush();
  e.hooks.afterV1(stamp(w), 'empty');
  fail(new Error('down'));
  await flush();
  await flush();
  assert.equal(asked, 2);
  assert.equal(e.status().kind, 'absent');
  assert.equal(w.publishRequests, 0);
});

test('a peer serving our v2 vault is adopted (no mint), and the current node gets a copy', async () => {
  const w = world();
  const e = engineFor(w);
  await e.hooks.restore();
  const vrk = remoteVault(w, kr(7));
  const served = w.node!;
  w.node = null; // the current node has none
  w.peers = { n: 1, answers: [{ kind: 'vault', vault: served }] };
  e.hooks.afterV1(stamp(w), 'empty');
  await flush();
  assert.equal(e.status().kind, 'held');
  assert.deepEqual(Object.keys(w.imported.at(-1)!.conv), ['c:7:a']);
  assert.equal(w.publishRequests, 1);
  // Spec audit S1: the publish gives the CURRENT node the peer's vault — same
  // VRK, never `blocked:missing`, never a new mint.
  assert.equal(await e.hooks.publish(), 'ok');
  assert.equal(e.status().kind, 'held');
  const o = openKeyVaultV2(w.node!, { sig: { kek: w.sigKek, walletPubkey: w.walletPubkey } });
  assert.ok(o.status === 'opened' && o.vrk.every((b, i) => b === vrk[i]), 'the peer\'s VRK reached the current node');
  // A later 404 (node lost it again) is then `missing`, as for any vault we published.
  w.node = null;
  assert.equal(await e.hooks.publish(), 'skip');
  assert.deepEqual(e.status(), { kind: 'blocked', reason: 'missing' });
});

test('a 404 with the marker set (or unreadable) is missing, never a mint', async () => {
  for (const seen of [true, null]) {
    const w = world();
    w.seen = seen;
    const e = engineFor(w);
    await e.hooks.restore();
    assert.deepEqual(e.status(), { kind: 'blocked', reason: 'missing' });
    e.hooks.afterV1(stamp(w), 'empty');
    await flush();
    assert.equal(e.status().kind, 'blocked');
  }
});

test('unreadable remote: blocked, v2 publish skipped (v1 continues), never overwritten', async () => {
  const w = world();
  const other = world();
  remoteVault(other, kr(2));
  w.node = other.node;
  const e = engineFor(w);
  await e.hooks.restore();
  assert.deepEqual(e.status(), { kind: 'blocked', reason: 'unreadable' });
  assert.equal(await e.hooks.publish(), 'skip');
  assert.equal(w.publishes, 0);
});

test('needs_update: a newer format blocks and Replace is refused', async () => {
  const w = world();
  remoteVault(w, kr(2));
  w.node = { ...w.node!, format_version: 3 };
  const e = engineFor(w);
  await e.hooks.restore();
  assert.deepEqual(e.status(), { kind: 'blocked', reason: 'needs_update' });
  assert.equal(await e.replace(stamp(w)), 'needs_update');
  assert.equal(w.publishes, 0);
});

test('adopt + re-seal keeps EVERY slot of the re-read header (reserved kinds included)', async () => {
  const w = world();
  const vrkHolder = { v: null as Uint8Array | null };
  // A reserved DEVICE_KEM (3) slot written by a newer client.
  const vrk = newVaultRootKey();
  vrkHolder.v = vrk;
  const header = {
    v: 2 as const,
    slots: [sealSigSlot(w.sigKek, w.walletPubkey, vrk), sealVaultSlot(rnd(32), 3, rnd(16), vrk)],
  };
  w.node = toResp(sealKeyVaultV2(vrk, header, kr(3), { sig: { kek: w.sigKek, walletPubkey: w.walletPubkey } }));
  const e = engineFor(w);
  await e.hooks.restore();
  assert.equal(e.status().kind, 'held');
  assert.equal(await e.hooks.publish(), 'ok');
  const o = openKeyVaultV2(w.node!, { sig: { kek: w.sigKek, walletPubkey: w.walletPubkey } });
  assert.equal(o.status, 'opened');
  if (o.status === 'opened') assert.deepEqual(o.header.slots.map((s) => s.kind), [1, 3]);
});

test('another device won the VRK meanwhile: the re-read adopts it, never seals over it', async () => {
  const w = world();
  const e = engineFor(w);
  await e.hooks.restore();
  e.hooks.afterV1(stamp(w), 'empty');
  await flush(); // minted locally, not published yet
  const theirs = remoteVault(w, kr(9));
  assert.equal(await e.hooks.publish(), 'ok');
  const o = openKeyVaultV2(w.node!, { sig: { kek: w.sigKek, walletPubkey: w.walletPubkey } });
  assert.ok(o.status === 'opened' && o.vrk.every((b, i) => b === theirs[i]), 'the remote VRK was kept');
  assert.ok(w.imported.some((k) => 'c:9:a' in k.conv), 'their keys were merged');
});

test('a failed read-back fails the publish (v1 is then not written)', async () => {
  const w = world();
  remoteVault(w, kr(2));
  w.failReadBack = true;
  const e = engineFor(w);
  await e.hooks.restore();
  assert.equal(await e.hooks.publish(), 'failed');
});

test('recovery code: create on a held vault, verified by read-back; a second create of ours is refused', async () => {
  const w = world();
  remoteVault(w, kr(2));
  const e = engineFor(w);
  await e.hooks.restore();
  const code = generateRecoveryCode();
  assert.equal(await e.createRecoveryCode(code.codeBytes, false), 'done');
  assert.ok(w.marker);
  assert.deepEqual(e.status(), { kind: 'held', hasRecoverySlot: true });
  assert.equal(openKeyVaultV2(w.node!, { recoveryCode: code.codeBytes }).status, 'opened');
  assert.equal(await e.createRecoveryCode(generateRecoveryCode().codeBytes, false), 'exists');
});

test('recovery code with no v2 yet: needs the warning confirmation; a failed publish leaves no minted VRK', async () => {
  const w = world();
  const e = engineFor(w);
  await e.hooks.restore();
  e.hooks.afterV1(stamp(w), 'readable'); // n = 0 and not new: no automatic mint
  await flush();
  assert.equal(e.status().kind, 'absent');
  const code = generateRecoveryCode();
  assert.equal(await e.createRecoveryCode(code.codeBytes, false), 'needs_mint_confirm');
  w.failReadBack = true;
  assert.equal(await e.createRecoveryCode(code.codeBytes, true), 'failed');
  assert.equal(e.status().kind, 'absent', 'reverted: never a minted VRK the user was told failed');
  w.failReadBack = false;
  w.publishes = 0;
  w.node = null;
  assert.equal(await e.createRecoveryCode(code.codeBytes, true), 'done');
  assert.equal(openKeyVaultV2(w.node!, { recoveryCode: code.codeBytes }).status, 'opened');
});

test('restore with recovery code from unreadable: opens, refreshes OUR SIG slot, next session opens with the wallet', async () => {
  const old = world();
  const code = generateRecoveryCode();
  // The vault was sealed when the wallet's SIG KEK was different (old signature).
  const vrk = newVaultRootKey();
  const { sealRecoverySlot } = await import('@ogmara/sdk');
  const w = world();
  w.walletPubkey = old.walletPubkey;
  const header = { v: 2 as const, slots: [sealSigSlot(old.sigKek, old.walletPubkey, vrk), sealRecoverySlot(code.codeBytes, vrk)] };
  w.node = toResp(sealKeyVaultV2(vrk, header, kr(4), { recoveryCode: code.codeBytes }));
  const e = engineFor(w);
  await e.hooks.restore();
  assert.deepEqual(e.status(), { kind: 'blocked', reason: 'unreadable' });
  assert.equal(await e.restoreWithRecoveryCode(generateRecoveryCode().codeBytes), 'wrong_code');
  assert.equal(await e.restoreWithRecoveryCode(code.codeBytes), 'done');
  assert.ok(w.imported.some((k) => 'c:4:a' in k.conv));
  const o = openKeyVaultV2(w.node!, { sig: { kek: w.sigKek, walletPubkey: w.walletPubkey } });
  assert.equal(o.status, 'opened', 'the refreshed SIG slot opens with the current wallet signature');
  if (o.status === 'opened') assert.equal(o.header.slots.filter((s) => s.kind === 1).length, 1, 'our SIG slot replaced, not duplicated');
});

test('restore with recovery code: other nodes that can\'t be asked are a failure, not "no backup"', async () => {
  const w = world();
  const e = engineFor(w, { confirmAbsent: async () => { throw new Error('storage'); } });
  await e.hooks.restore();
  assert.equal(await e.restoreWithRecoveryCode(rnd(20)), 'failed');
  const none = engineFor(world());
  await none.hooks.restore();
  assert.equal(await none.restoreWithRecoveryCode(rnd(20)), 'not_allowed');
  for (const [n, kinds, want] of [
    [1, ['deny'], 'failed'], [2, ['confirm', 'deny'], 'failed'], [2, ['confirm'], 'failed'], [2, ['confirm', 'confirm'], 'not_allowed'],
  ] as const) {
    const x = world();
    x.seen = true; // never minted here
    x.peers = { n, answers: kinds.map((kind) => ({ kind })) };
    const en = engineFor(x);
    await en.hooks.restore();
    assert.equal(await en.restoreWithRecoveryCode(rnd(20)), want, `${n} ${kinds}`);
  }
});

test('Replace from unreadable mints a NEW VRK; an older recovery code stops working', async () => {
  const other = world();
  const code = generateRecoveryCode();
  const vrk = newVaultRootKey();
  const { sealRecoverySlot } = await import('@ogmara/sdk');
  const header = { v: 2 as const, slots: [sealSigSlot(other.sigKek, other.walletPubkey, vrk), sealRecoverySlot(code.codeBytes, vrk)] };
  const w = world();
  w.node = toResp(sealKeyVaultV2(vrk, header, kr(5), { recoveryCode: code.codeBytes }));
  w.marker = 'stale';
  const e = engineFor(w);
  await e.hooks.restore();
  assert.equal(await e.replace(stamp(w)), 'done');
  assert.equal(w.marker, null);
  assert.equal(openKeyVaultV2(w.node!, { recoveryCode: code.codeBytes }).status, 'unreadable');
  assert.equal(openKeyVaultV2(w.node!, { sig: { kek: w.sigKek, walletPubkey: w.walletPubkey } }).status, 'opened');
});

test('Replace refuses a header with slot kinds it cannot re-create (needs update)', async () => {
  const other = world();
  const vrk = newVaultRootKey();
  const header = { v: 2 as const, slots: [sealSigSlot(other.sigKek, other.walletPubkey, vrk), sealVaultSlot(rnd(32), 4, rnd(8), vrk)] };
  const w = world();
  w.node = toResp(sealKeyVaultV2(vrk, header, kr(5), { sig: { kek: other.sigKek, walletPubkey: other.walletPubkey } }));
  const e = engineFor(w);
  await e.hooks.restore();
  assert.equal(await e.replace(stamp(w)), 'needs_update');
  assert.equal(w.publishes, 0);
});

test('our recovery slot vanished from the remote header: the user is told and the marker cleared', async () => {
  const w = world();
  remoteVault(w, kr(2));
  w.marker = 'aa'.repeat(16);
  const e = engineFor(w);
  await e.hooks.restore();
  assert.equal(w.invalidNotices, 1);
  assert.equal(w.marker, null);
});

test('an account switch mid-restore writes nothing for the new account', async () => {
  const w = world();
  remoteVault(w, kr(2));
  const e = engineFor(w, {
    ensureKeys: async () => {
      const k = { wallet: w.wallet, sigKek: w.sigKek, walletPubkey: w.walletPubkey };
      w.wallet = 'klv1bob';
      w.generation++;
      return k;
    },
  });
  await e.hooks.restore();
  assert.equal(e.status().kind, 'idle');
  assert.equal(w.imported.length, 0);
});

test('afterV1 of another account never drives this account\'s mint', async () => {
  const w = world();
  const e = engineFor(w);
  const old = stamp(w);
  w.generation++;
  e.hooks.afterV1(old, 'empty');
  await e.hooks.restore();
  await flush();
  assert.equal(e.status().kind, 'absent');
  void encodeVaultV2Header;
});

test('audit W1: a blocked v1 still lets v2 publish on its own (runPublish reports blocked for v1)', async () => {
  const { runPublish } = await import('./keyVaultCore.ts');
  let v2Calls = 0;
  let v1Seals = 0;
  const base = {
    currentWallet: () => 'klv1alice', generation: () => 1, log: () => {},
    ensureBackupKey: async () => ({ key: new Uint8Array(32).fill(7), wallet: 'klv1alice' }),
    fetchVault: async () => null, open: () => kr(1), importKeys: () => ({}), seenMarker: () => false,
    snapshot: () => kr(1), quickEmpty: () => false, isEmpty: () => false,
    seal: () => { v1Seals++; return {}; }, publish: async () => {}, markSeen: () => {},
    canPublish: () => false,
  } as any;
  const out = await runPublish({
    ...base,
    v2: { restore: async () => {}, afterV1: () => {}, ready: () => true, publish: async () => { v2Calls++; return 'ok' as const; } },
  });
  assert.equal(out, 'blocked');
  assert.equal(v2Calls, 1);
  assert.equal(v1Seals, 0, 'v1 is never sealed while blocked');
  const failed = await runPublish({
    ...base,
    v2: { restore: async () => {}, afterV1: () => {}, ready: () => true, publish: async () => 'failed' as const },
  });
  assert.equal(failed, 'failed', 'a failed v2 publish is retried with backoff');
  const notReady = await runPublish({
    ...base,
    v2: { restore: async () => {}, afterV1: () => {}, ready: () => false, publish: async () => { v2Calls++; return 'ok' as const; } },
  });
  assert.equal(notReady, 'blocked');
  assert.equal(v2Calls, 1, 'no v2 publish without a held vault root key');
});

test('audit W-R3-1: a vault this node lacks is adopted from a peer before it is ever "missing" or replaced', async () => {
  const w = world();
  const vrk = remoteVault(w, kr(6));
  const served = w.node!;
  w.node = null;
  w.seen = true; // this device has used the vault before
  w.peers = { n: 1, answers: [{ kind: 'vault', vault: served }] };
  const e = engineFor(w);
  await e.hooks.restore();
  assert.equal(e.status().kind, 'held', 'adopted, not blocked:missing');
  assert.equal(await e.hooks.publish(), 'ok');
  const o = openKeyVaultV2(w.node!, { sig: { kek: w.sigKek, walletPubkey: w.walletPubkey } });
  assert.ok(o.status === 'opened' && o.vrk.every((b, i) => b === vrk[i]), 'the same VRK, copied to this node');

  // Replace after a 404 that a peer can still answer: nothing is replaced.
  const w2 = world();
  const vrk2 = remoteVault(w2, kr(7));
  const served2 = w2.node!;
  w2.node = null;
  w2.seen = true;
  const e2 = engineFor(w2);
  await e2.hooks.restore();
  assert.deepEqual(e2.status(), { kind: 'blocked', reason: 'missing' }, 'no peer knew it at restore time');
  w2.peers = { n: 1, answers: [{ kind: 'vault', vault: served2 }] };
  assert.equal(await e2.replace(stamp(w2)), 'adopted', 'nothing replaced: another node still had it');
  assert.equal(w2.publishes, 0, 'no new VRK was published');
  assert.equal(e2.status().kind, 'held');
  assert.equal(await e2.hooks.publish(), 'ok');
  const o2 = openKeyVaultV2(w2.node!, { sig: { kek: w2.sigKek, walletPubkey: w2.walletPubkey } });
  assert.ok(o2.status === 'opened' && o2.vrk.every((b, i) => b === vrk2[i]));
});

test('audit W-R4-1/W-R4-2: peers\' copies of one vault are merged; an unreadable or newer-format peer copy blocks instead of "missing"', async () => {
  const { sealRecoverySlot } = await import('@ogmara/sdk');
  // Two copies under the SAME root key: P1 lags (no recovery slot, key 1), P2 is newer (recovery slot, keys 1+2).
  const w = world();
  const vrk = newVaultRootKey();
  const sig = sealSigSlot(w.sigKek, w.walletPubkey, vrk);
  const code = generateRecoveryCode();
  const unlock = { sig: { kek: w.sigKek, walletPubkey: w.walletPubkey } };
  const p1 = toResp(sealKeyVaultV2(vrk, { v: 2, slots: [sig] }, kr(1), unlock));
  const both: VaultKeyring = { conv: { ...kr(1).conv, ...kr(2).conv }, chan: {} };
  const p2 = toResp(sealKeyVaultV2(vrk, { v: 2, slots: [sig, sealRecoverySlot(code.codeBytes, vrk)] }, both, unlock));
  w.seen = true;
  w.peers = { n: 2, answers: [{ kind: 'vault', vault: p1 }, { kind: 'vault', vault: p2 }] };
  w.keyring = { conv: {}, chan: {} };
  const e = engineFor(w, { snapshot: () => ({ conv: Object.assign({}, ...w.imported.map((k) => k.conv)), chan: {} }) });
  await e.hooks.restore();
  assert.equal(e.status().kind, 'held');
  assert.equal(await e.hooks.publish(), 'ok');
  assert.equal(openKeyVaultV2(w.node!, { recoveryCode: code.codeBytes }).status, 'opened', 'the newer copy\'s recovery slot survived');
  const o = openKeyVaultV2(w.node!, unlock);
  assert.ok(o.status === 'opened' && 'c:2:a' in o.keyring.conv, 'the newer copy\'s keys survived');

  // A peer copy this wallet can't open → unreadable (recovery code), never missing / Replace.
  const other = world();
  remoteVault(other, kr(3));
  const w2 = world();
  w2.seen = true;
  w2.peers = { n: 1, answers: [{ kind: 'vault', vault: other.node! }] };
  const e2 = engineFor(w2);
  await e2.hooks.restore();
  assert.deepEqual(e2.status(), { kind: 'blocked', reason: 'unreadable' });

  // A newer-format peer copy → needs_update; Replace refuses.
  const w3 = world();
  remoteVault(w3, kr(4));
  const newer = { ...w3.node!, format_version: 3 };
  w3.node = null;
  w3.seen = true;
  const e3 = engineFor(w3);
  await e3.hooks.restore();
  assert.deepEqual(e3.status(), { kind: 'blocked', reason: 'missing' });
  w3.peers = { n: 1, answers: [{ kind: 'vault', vault: newer }] };
  assert.equal(await e3.replace(stamp(w3)), 'needs_update');
  assert.equal(w3.publishes, 0, 'nothing minted over a vault this client cannot read');
});

test('audit W-R5-1/2/3: a newer-format peer copy wins; a different-root copy\'s keys are merged; the recovery code opens a peer\'s copy', async () => {
  const unlockOf = (w: World) => ({ sig: { kek: w.sigKek, walletPubkey: w.walletPubkey } });
  // W-R5-1: an openable older copy + a format-3 copy → needs_update, nothing published.
  const w = world();
  remoteVault(w, kr(1));
  const older = w.node!;
  const newer = { ...older, format_version: 3 };
  w.node = null;
  w.seen = true;
  w.peers = { n: 2, answers: [{ kind: 'vault', vault: older }, { kind: 'vault', vault: newer }] };
  const e = engineFor(w);
  await e.hooks.restore();
  assert.deepEqual(e.status(), { kind: 'blocked', reason: 'needs_update' });
  assert.equal(await e.hooks.publish(), 'skip');
  assert.equal(w.publishes, 0);

  // W-R5-2: two copies under DIFFERENT root keys → one root kept, both keyrings merged.
  const w2 = world();
  remoteVault(w2, kr(5));
  const a = w2.node!;
  remoteVault(w2, kr(6));
  const b = w2.node!;
  w2.node = null;
  w2.seen = true;
  w2.peers = { n: 2, answers: [{ kind: 'vault', vault: a }, { kind: 'vault', vault: b }] };
  const e2 = engineFor(w2);
  await e2.hooks.restore();
  assert.equal(e2.status().kind, 'held');
  const merged = Object.assign({}, ...w2.imported.map((k) => k.conv));
  assert.ok('c:5:a' in merged && 'c:6:a' in merged, 'keys of both lineages were imported');

  // W-R5-3: the copy only a peer holds opens with the recovery code and reaches this node.
  const { sealRecoverySlot } = await import('@ogmara/sdk');
  const old = world();
  const code = generateRecoveryCode();
  const vrk = newVaultRootKey();
  const w3 = world();
  w3.walletPubkey = old.walletPubkey;
  const peerCopy = toResp(sealKeyVaultV2(vrk, { v: 2, slots: [sealSigSlot(old.sigKek, old.walletPubkey, vrk), sealRecoverySlot(code.codeBytes, vrk)] }, kr(8), { recoveryCode: code.codeBytes }));
  w3.seen = true;
  w3.peers = { n: 1, answers: [{ kind: 'vault', vault: peerCopy }] };
  const e3 = engineFor(w3);
  await e3.hooks.restore();
  assert.deepEqual(e3.status(), { kind: 'blocked', reason: 'unreadable' });
  assert.equal(await e3.restoreWithRecoveryCode(code.codeBytes), 'done');
  assert.equal(openKeyVaultV2(w3.node!, unlockOf(w3)).status, 'opened', 'copied to this node, openable with the wallet');
});

test('audit W-R6-1/W-R6-2: the recovery code merges every copy it opens; peer garbage never outranks a good copy', async () => {
  const { sealRecoverySlot } = await import('@ogmara/sdk');
  const old = world();
  const code = generateRecoveryCode();
  const vrk = newVaultRootKey();
  const header = { v: 2 as const, slots: [sealSigSlot(old.sigKek, old.walletPubkey, vrk), sealRecoverySlot(code.codeBytes, vrk)] };
  const lagging = toResp(sealKeyVaultV2(vrk, header, kr(1), { recoveryCode: code.codeBytes }));
  const code2 = generateRecoveryCode();
  const newerHeader = { v: 2 as const, slots: [...header.slots, sealRecoverySlot(code2.codeBytes, vrk)] };
  const newer = toResp(sealKeyVaultV2(vrk, newerHeader, { conv: { ...kr(1).conv, ...kr(2).conv }, chan: {} }, { recoveryCode: code.codeBytes }));
  const w = world();
  w.walletPubkey = old.walletPubkey;
  w.seen = true;
  w.peers = { n: 2, answers: [{ kind: 'vault', vault: lagging }, { kind: 'vault', vault: newer }] };
  w.keyring = { conv: {}, chan: {} };
  const e = engineFor(w, { snapshot: () => ({ conv: Object.assign({}, ...w.imported.map((k) => k.conv)), chan: {} }) });
  await e.hooks.restore();
  assert.deepEqual(e.status(), { kind: 'blocked', reason: 'unreadable' });
  assert.equal(await e.restoreWithRecoveryCode(code.codeBytes), 'done');
  const o = openKeyVaultV2(w.node!, { sig: { kek: w.sigKek, walletPubkey: w.walletPubkey } });
  assert.ok(o.status === 'opened' && 'c:2:a' in o.keyring.conv, 'the newer copy\'s key survived the code restore');
  assert.equal(openKeyVaultV2(w.node!, { recoveryCode: code2.codeBytes }).status, 'opened', 'the newer copy\'s extra recovery slot survived too');

  // W-R6-2: an unparseable peer record does not block an openable copy.
  const w2 = world();
  remoteVault(w2, kr(3));
  const good = w2.node!;
  w2.node = null;
  w2.seen = true;
  const junk = { ...good, header: [1, 2, 3] };
  w2.peers = { n: 2, answers: [{ kind: 'vault', vault: junk }, { kind: 'vault', vault: good }] };
  const e2 = engineFor(w2);
  await e2.hooks.restore();
  assert.equal(e2.status().kind, 'held', 'garbage from one peer did not block the good copy');
});

test('Replace never mints when the other nodes cannot be asked (peers unknown → failed)', async () => {
  const w = world();
  w.seen = true; // a v2 vault this device has seen; this node has no copy
  const e = engineFor(w, { confirmAbsent: async () => { throw new Error('peers unreachable'); } });
  await e.hooks.restore();
  assert.deepEqual(e.status(), { kind: 'blocked', reason: 'missing' });
  assert.equal(await e.replace(stamp(w)), 'failed');
  assert.equal(w.publishes, 0, 'nothing minted or published');
  assert.equal(w.node, null);
});
