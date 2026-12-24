/**
 * Encode an Ed25519 public key as a contract argument.
 *
 * The contract stores keys as their 64-character hex TEXT, so the argument is
 * the hex of that text. Passing the key's hex directly sends 32 raw bytes,
 * and the contract refuses it ("Invalid key length").
 *
 * The contract compares the text, so the spelling matters: `abc…` and `ABC…`
 * are different entries. The case is kept as given; callers that create an
 * entry should pass lowercase.
 */
export function publicKeyArg(publicKeyHex: string): string {
  const key = publicKeyHex.trim();
  if (!/^[0-9a-fA-F]{64}$/.test(key)) throw new Error('Public key must be 64 hex characters');
  return Array.from(key, (ch) => ch.charCodeAt(0).toString(16).padStart(2, '0')).join('');
}
