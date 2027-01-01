/**
 * Save a file, usually a decrypted one (`blob:` URL), through the native dialog. WebKitGTK refuses downloads of
 * `blob:` URLs, so a plain `<a download>` does nothing on Linux.
 */
import { invoke } from '@tauri-apps/api/core';
import { whileBusy } from './busy.ts';

/** Resolves to false when the user closed the dialog. */
export async function saveBlobUrl(url: string, name: string): Promise<boolean> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`could not load the file (${res.status})`);
  const bytes = await res.arrayBuffer();
  // The sender chose the name. The app shortens it properly; this only bounds the header.
  const short = name.length > 300 ? name.slice(0, 250) + name.slice(-50) : name;
  return whileBusy(() => invoke<boolean>('save_decrypted_file', bytes, {
    // Without replacing them, half a surrogate pair makes encodeURIComponent throw.
    headers: { 'x-filename': encodeURIComponent(short.replace(/\p{Surrogate}/gu, '_')) },
  }));
}
