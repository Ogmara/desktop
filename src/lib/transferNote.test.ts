import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeTransferNote } from './transferNote.ts';

const decode = (b64: string) => new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from(b64, 'base64'));

test('plain text encodes as before', () => {
  assert.equal(encodeTransferNote('Thanks'), btoa('Thanks'));
});

test('emoji and non-Latin letters survive', () => {
  for (const n of ['Thanks 👌', 'Спасибо', 'ありがとう', 'Grüße €', '👨‍👩‍👧']) assert.equal(decode(encodeTransferNote(n)), n);
});

test('the cut never leaves half an emoji', () => {
  assert.equal(decode(encodeTransferNote('a'.repeat(127) + '👌')), 'a'.repeat(127));
  assert.equal(decode(encodeTransferNote('a'.repeat(126) + '👌x')), 'a'.repeat(126) + '👌');
});
