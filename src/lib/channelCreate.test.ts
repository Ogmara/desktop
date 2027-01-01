import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { OgmaraClient } from '@ogmara/sdk';
import { channelInputProblem, channelTextProblem, isDefaultChannel, isNotFound, isUnpublished } from './channelCreate.ts';

const page = readFileSync(new URL('../pages/ChannelCreateView.tsx', import.meta.url), 'utf8');

test('slugs follow the contract rules', () => {
  for (const ok of ['a', '7', 'my-channel', 'a--b', 'a'.repeat(64)]) assert.equal(channelInputProblem(ok, '', ''), null, ok);
  for (const bad of ['', '-', '-a', 'a-', 'A', 'a b', 'ä', 'a\n', 'a'.repeat(65)]) {
    assert.equal(channelInputProblem(bad, '', ''), 'channel_slug_invalid', JSON.stringify(bad));
  }
});

test('name and description are limited in bytes, like on the node', () => {
  assert.equal(channelInputProblem('a', 'я'.repeat(32), '频'.repeat(85)), null);
  assert.equal(channelInputProblem('a', 'я'.repeat(33), ''), 'channel_name_too_long');
  assert.equal(channelInputProblem('a', '频'.repeat(22), ''), 'channel_name_too_long');
  assert.equal(channelInputProblem('a', '', '频'.repeat(86)), 'channel_desc_too_long');
});

test('the page checks the input before it pays', () => {
  const check = page.indexOf('channelInputProblem(s, name, about)');
  assert.ok(check > 0 && check < page.indexOf('registerChannelOnChain(s, type,'));
});

test('only a channel that was paid for and never published is completed', () => {
  // The record a node makes from the chain alone.
  const scanned = { channel_id: 7, slug: 'a', creator: 'klv1', channel_type: 0, created_at: 1, display_name: null, description: null, member_count: 1 };
  assert.equal(isUnpublished(scanned), true);
  assert.equal(isUnpublished({ ...scanned, display_name: 'A' }), false);
  assert.equal(isUnpublished({ ...scanned, description: 'A' }), false);
  assert.equal(isUnpublished({ ...scanned, encryption_enabled: true }), false);
  assert.equal(isUnpublished({ ...scanned, encryption_enabled: false }), false);
  assert.equal(isUnpublished({ ...scanned, logo_cid: 'Qm' }), false);
  assert.equal(isUnpublished({ ...scanned, website_url: 'https://a' }), false);
  assert.equal(isUnpublished({ ...scanned, history_visibility: 0 }), false);
  assert.equal(isUnpublished({ ...scanned, threads_enabled: false }), false);
  assert.equal(isUnpublished({ ...scanned, tags: [] }), true);
});

test('the page asks the node before it publishes to a channel it did not just pay for', () => {
  const ask = page.indexOf('if (registered.registeredType !== undefined)');
  assert.ok(ask > page.indexOf('registerChannelOnChain(s, type,') && ask < page.indexOf('client.createChannel({'));
  assert.match(page.slice(ask), /^if \(registered\.registeredType !== undefined\) \{[\s\S]{0,800}?if \(!isUnpublished\(known\.channel\)\) \{ setError\(t\('channel_already_yours'\)\); return; \}/);
});

test('the type is read once: changing it during the payment has no effect', () => {
  const create = page.slice(page.indexOf('const handleCreate'), page.indexOf('return (\n'));
  assert.equal(create.match(/channelType\(\)/g)?.length, 1);
  // A name registered with another type is never published without asking again.
  assert.match(create, /if \(registered\.registeredType !== type\) \{[\s\S]{0,200}?return;/);
});

test('only a real 404 of the node means that it does not know the channel', async () => {
  const realFetch = globalThis.fetch;
  const errorFor = async (status: number, body: string) => {
    globalThis.fetch = (async () => new Response(body, { status })) as typeof fetch;
    return new OgmaraClient({ nodeUrl: 'https://node.test' }).getChannel(7).then(() => null, (e: unknown) => e);
  };
  try {
    const missing = await errorFor(404, 'channel not found');
    assert.ok(missing instanceof Error && isNotFound(missing), String(missing));
    assert.equal(isNotFound(await errorFor(500, 'API error (404)')), false);
    assert.equal(isNotFound(new Error('Failed to fetch')), false);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('a private channel named like the official one is not the official one', () => {
  assert.equal(isDefaultChannel({ slug: 'ogmara', channel_type: 0, channel_id: 1 }), true);
  assert.equal(isDefaultChannel({ slug: 'ogmara', channel_type: 2, channel_id: 2 ** 40 }), false);
  // A node that names another type does not help: the ID range decides too.
  assert.equal(isDefaultChannel({ slug: 'ogmara', channel_type: 0, channel_id: 2 ** 40 }), false);
  assert.equal(isDefaultChannel({ slug: 'ogmara', channel_id: 2 ** 40 }), false);
  assert.equal(isDefaultChannel({ slug: 'other', channel_type: 0, channel_id: 1 }), false);
});

test('name and description alone: private channels and channel settings', () => {
  assert.equal(channelTextProblem('a', ''), null);
  assert.equal(channelTextProblem('я'.repeat(33), ''), 'channel_name_too_long');
});

test('the form: no check for a private channel, its slug is internal, and a failure keeps a public slug', () => {
  assert.match(page, /slugField\.setActive\(type !== 2\)/);
  assert.equal(page.match(/setChannelType\(/g)?.length, 1, 'only chooseType changes the type');
  assert.match(page, /isPrivate \? newPrivateSlug\(\) : slugView/);
  assert.match(page, /catch \(e: any\) \{[\s\S]{0,300}?if \(!isPrivate\) \{ slugField\.setSlug\(s\); slugField\.recheck\(\); \}/);
});
