import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CHECK_EVERY_MS, LATER_MS, checkDue, isHigher, noticeVisible, releasePage } from './updateRules.ts';

const read = (name: string) => readFileSync(new URL(name, import.meta.url), 'utf8');
const NOW = 1_800_000_000_000;

test('checks once a day, never when switched off', () => {
  assert.equal(checkDue(NOW, 0, true), true);
  assert.equal(checkDue(NOW, NOW - CHECK_EVERY_MS + 1, true), false);
  assert.equal(checkDue(NOW, NOW - CHECK_EVERY_MS, true), true);
  assert.equal(checkDue(NOW, NOW + 1, true), true, 'a clock that was set back does not stop the checks');
  assert.equal(checkDue(NOW, 0, false), false);
});

test('later and skip hide one version only', () => {
  assert.equal(noticeVisible('', '', null, NOW), false);
  assert.equal(noticeVisible('1.2.3', '', null, NOW), true);
  assert.equal(noticeVisible('1.2.3', '1.2.3', null, NOW), false);
  assert.equal(noticeVisible('1.2.4', '1.2.3', null, NOW), true);
  const later = { version: '1.2.3', until: NOW + LATER_MS };
  assert.equal(noticeVisible('1.2.3', '', later, NOW), false);
  assert.equal(noticeVisible('1.2.3', '', later, NOW + LATER_MS), true);
  assert.equal(noticeVisible('1.2.4', '', later, NOW), true);
});

test('versions are compared as numbers', () => {
  assert.equal(isHigher('1.10.0', '1.9.9'), true);
  assert.equal(isHigher('1.9.9', '1.10.0'), false);
  assert.equal(isHigher('1.9.9', '1.9.9'), false);
  assert.equal(isHigher('', '1.9.9'), false);
  assert.equal(isHigher('<b>9', '1.9.9'), false);
});

test('only our own release pages are opened', () => {
  assert.equal(releasePage('1.2.3', false), 'https://github.com/Ogmara/desktop/releases/tag/v1.2.3');
  for (const v of ['', '../../x', '1.2.3-x']) assert.equal(releasePage(v, false), 'https://github.com/Ogmara/desktop/releases');
});

test('the page has no access to the update plugin itself', () => {
  const caps = read('../../src-tauri/capabilities/default.json');
  assert.doesNotMatch(caps, /updater/);
  const conf = JSON.parse(read('../../src-tauri/tauri.conf.json'));
  assert.equal(conf.plugins.updater.requireSignedVersion, true);
  assert.equal(conf.bundle.createUpdaterArtifacts, undefined, 'the key must not be needed in the build jobs');
});

test('payments, changes of the wallet store and uploads hold back the restart', () => {
  assert.match(read('./klever.ts'), /txInFlight = true;\n\s+txDone = beginBusy\(\);/);
  assert.match(read('./klever.ts'), /txInFlight = false;\n\s+txDone\(\);/);
  assert.match(read('./network-activity.ts'), /method === 'GET' \|\| method === 'HEAD' \? undefined : beginBusy\(\)/);
  const store = read('./secureStore.ts');
  for (const command of ['set', 'delete', 'delete_many', 'wipe_vault']) {
    assert.match(store, new RegExp(`whileBusy\\(\\(\\) => invoke\\('secure_store_${command}'`));
  }
  assert.match(read('../pages/ChannelCreateView.tsx'), /busyWhile\(submitting\)/);
  assert.match(read('../components/RecoveryCodeSettings.tsx'), /busyWhile\(/);
});

test('every language has the update texts', () => {
  const load = (l: string) => JSON.parse(read(`../i18n/locales/${l}.json`)) as Record<string, string>;
  const en = load('en');
  const keys = Object.keys(en).filter((k) => /^(settings_)?updates?_/.test(k));
  assert.ok(keys.length >= 30);
  for (const l of ['de', 'es', 'pt', 'ru', 'ja', 'zh']) {
    const other = load(l);
    for (const k of keys) {
      assert.ok(other[k], `${l}: ${k}`);
      assert.deepEqual(other[k].match(/\{\{\w+\}\}/g)?.sort(), en[k].match(/\{\{\w+\}\}/g)?.sort(), `${l}: ${k}`);
    }
  }
});
