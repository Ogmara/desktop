/**
 * Whether videos may play inside the page. On Linux the media system can take the whole page
 * process down. The app then reloads the page, and this turns false until the next app start, so
 * that the same video does not bring the page down again.
 */
import { createSignal } from 'solid-js';
import { invoke } from '@tauri-apps/api/core';

/** `undefined` until the app has answered. */
const [allowed, setAllowed] = createSignal<boolean | undefined>(undefined);
let asked = false;

export function inlineVideoAllowed(): boolean | undefined {
  if (!asked) {
    asked = true;
    invoke<boolean>('inline_video_allowed').then(setAllowed, () => setAllowed(true));
  }
  return allowed();
}
