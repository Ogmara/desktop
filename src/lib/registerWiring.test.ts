/**
 * Wiring guards for registering a wallet on chain: the pages are Solid
 * components and cannot run under `node --test`.
 * Run: node --conditions=browser --test src/lib/registerWiring.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');
const pages = { wallet: src('../pages/WalletView.tsx'), profile: src('../pages/UserProfileView.tsx') };

test('registering stores the key of the wallet, never the key the app signs with', () => {
  // With an external wallet the signer is only this device's key.
  assert.match(src('./klever.ts'), /function registerUser\(\s*wallet: string,[\s\S]{0,600}?!== wallet\) throw new Error\([\s\S]{0,200}?stringToHex\(addressToPubkeyHex\(wallet\)\)/);
  assert.match(pages.wallet, /const registering = walletAddress\(\);[\s\S]*?registerUser\(registering, \{/);
  assert.match(pages.profile, /const wallet = walletAddress\(\);[\s\S]*?registerUser\(wallet, \{/);
  for (const page of Object.values(pages)) assert.doesNotMatch(page, /registerUser\([^,]*publicKeyHex/);
});

test('linking by transaction is offered to registered wallets only, revoking to all', () => {
  const form = pages.wallet.slice(pages.wallet.indexOf('<div class="delegation-form">'));
  const gate = form.indexOf('when={isRegistered()}');
  const end = form.indexOf('\n              </Show>', gate);
  assert.ok(gate > 0 && end > gate);
  assert.ok(form.slice(gate, end).includes("t('wallet_link_register_first')"));
  for (const m of form.matchAll(/handleDelegate\(/g)) assert.ok(m.index > gate && m.index < end);
  assert.ok(form.indexOf('onClick={handleRevoke}') > end);
});

test('opening the link form asks again whether the wallet is registered', () => {
  assert.match(pages.wallet, /toggleDelegation = \(\) => \{[\s\S]{0,250}?!isRegistered\(\)\) void checkRegistrationStatus\(\);/);
  assert.match(pages.wallet, /onClick=\{toggleDelegation\}/);
});
