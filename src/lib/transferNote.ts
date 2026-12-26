/**
 * The free-text note of a transfer, as the Klever `data` field takes it: base64
 * of the UTF-8 bytes. (`btoa` alone throws on emoji and most non-Latin letters.)
 */
import { bytesToBase64 } from '@ogmara/sdk';

/** Longest note in UTF-16 units, the same as the input field's limit. */
export const NOTE_MAX = 128;

export function encodeTransferNote(note: string): string {
  // Do not leave half an emoji at the cut.
  const cut = note.slice(0, NOTE_MAX).replace(/[\uD800-\uDBFF]$/, '');
  return bytesToBase64(new TextEncoder().encode(cut));
}
