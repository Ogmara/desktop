/**
 * Privacy guard: photo metadata (place, time, device) must be removed before a
 * file is encrypted, because neither the node nor the SDK can do it afterwards.
 * The removal itself is tested in sdk-js (`mediaMetadata.test.ts`).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (name: string) => readFileSync(new URL(name, import.meta.url), 'utf8');

test('encrypted uploads encrypt the cleaned bytes', () => {
  const src = read('./mediaCrypto.ts');
  assert.match(src, /const bytes = stripMediaMetadata\([^;]+;\s+const \{ cipher, key, nonce \} = encryptFile\(bytes\);/);
  assert.equal(src.match(/= encryptFile\(/g)?.length, 1, 'a second encryptFile call needs the same treatment');
});
