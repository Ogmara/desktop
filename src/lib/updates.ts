/**
 * App updates, the page's half. The checks that matter (address, signature, version)
 * are in `src-tauri/src/updates.rs`. Nothing is downloaded or installed without a click.
 */
import { createSignal } from 'solid-js';
import { Channel, invoke } from '@tauri-apps/api/core';
import { getSetting, setSetting } from './settings';
import { openExternal } from './open-external';
import { isBusy } from './busy';
import { checkDue, isHigher, LATER_MS, noticeVisible, releasePage } from './updateRules';

declare const __APP_VERSION__: string;
export const APP_VERSION = __APP_VERSION__;

export interface UpdateInfo {
  /** install: by itself. download: the user installs. notice: only told. off: switched off by the packager. */
  mode: 'install' | 'download' | 'notice' | 'off';
  package: string | null;
  beta: boolean;
}

export type UpdatePhase =
  | { kind: 'idle' }
  | { kind: 'checking' }
  | { kind: 'current' }
  | { kind: 'downloading'; received: number; total: number }
  | { kind: 'ready' }
  | { kind: 'saved'; path: string }
  | { kind: 'installing' }
  | { kind: 'error'; code: string };

const [info, setInfo] = createSignal<UpdateInfo | null>(null);
const [phase, setPhase] = createSignal<UpdatePhase>({ kind: 'idle' });
const [available, setAvailable] = createSignal('');
const [lastCheck, setLastCheck] = createSignal(getSetting('updateLastSuccess'));
/** Raised by "later", "skip" and time passing: the settings are not reactive. */
const [tick, setTick] = createSignal(0);
const [closed, setClosed] = createSignal(false);

export { info as updateInfo, phase as updatePhase, available as availableUpdate, lastCheck as lastUpdateCheck };

const working = () => ['checking', 'downloading', 'installing'].includes(phase().kind);

export function updateNoticeVisible(): boolean {
  tick();
  if (closed()) return false;
  const kind = phase().kind;
  // The user started it, so it stays visible whatever was skipped before.
  if (['downloading', 'ready', 'saved', 'installing'].includes(kind)) return true;
  return noticeVisible(available(), getSetting('updateSkipped'), getSetting('updateLater'), Date.now());
}

function found(version: string): void {
  if (version !== available()) {
    setClosed(false);
    // The saved file is an older one now.
    if (phase().kind === 'saved') setPhase({ kind: 'idle' });
  }
  setAvailable(version);
  setSetting('updateFound', version);
}

/** `manual`: the user asked, so the result is shown also when there is nothing new. */
export async function checkForUpdate(manual: boolean): Promise<void> {
  // A downloaded update waits for its restart; a new check would not improve it.
  if (working() || phase().kind === 'ready' || info()?.mode === 'off') return;
  const before = phase();
  const known = available();
  if (manual) setPhase({ kind: 'checking' });
  setSetting('updateLastCheck', Date.now());
  try {
    const version = await invoke<string | null>('update_check');
    if (!manual && working()) return; // the user started a download meanwhile
    setLastCheck(Date.now());
    setSetting('updateLastSuccess', Date.now());
    found(version ?? '');
    if (manual) {
      setSetting('updateSkipped', '');
      setSetting('updateLater', null);
      setClosed(false);
      // The file that was saved for this version is still the right one.
      if (before.kind === 'saved' && version === known) setPhase(before);
      else setPhase({ kind: version ? 'idle' : 'current' });
    }
  } catch (e) {
    console.warn('[updates] check failed:', e);
    if (manual) setPhase({ kind: 'error', code: String(e) });
  }
}

export async function downloadUpdate(): Promise<void> {
  if (working()) return;
  setPhase({ kind: 'downloading', received: 0, total: 0 });
  const progress = new Channel<{ received: number; total: number }>();
  progress.onmessage = (p) => {
    if (phase().kind === 'downloading') setPhase({ kind: 'downloading', ...p });
  };
  try {
    const done = await invoke<{ version: string; path: string | null }>('update_download', { progress });
    found(done.version);
    setPhase(done.path ? { kind: 'saved', path: done.path } : { kind: 'ready' });
  } catch (e) {
    const code = String(e);
    if (code === 'current') found('');
    setPhase(code === 'cancelled' ? { kind: 'idle' } : code === 'current' ? { kind: 'current' } : { kind: 'error', code });
  }
}

export function cancelDownload(): void {
  void invoke('update_cancel');
}

/** Ends the app. Only returns when that failed. */
export async function installUpdate(): Promise<void> {
  if (phase().kind !== 'ready' || isBusy()) return;
  setPhase({ kind: 'installing' });
  (document.activeElement as HTMLElement | null)?.blur();
  try {
    await invoke('update_install');
  } catch (e) {
    setPhase({ kind: 'error', code: String(e) });
  }
}

export function updateLater(): void {
  setSetting('updateLater', { version: available(), until: Date.now() + LATER_MS });
  setTick((n) => n + 1);
}

export function skipUpdate(): void {
  setSetting('updateSkipped', available());
  setTick((n) => n + 1);
}

/** Hides the notice until the app starts again or a newer version is found. */
export const closeUpdateNotice = (): void => { setClosed(true); };

export const openReleasePage = (): void => openExternal(releasePage(available(), info()?.beta ?? false));

/** First look a while after the start, then once a day. The app often runs for weeks. */
export function startUpdateChecks(): void {
  const saved = getSetting('updateFound');
  if (isHigher(saved, APP_VERSION)) setAvailable(saved);
  else if (saved) setSetting('updateFound', '');

  void invoke<UpdateInfo>('update_info').then(setInfo).catch(() => undefined);
  const look = () => {
    setTick((n) => n + 1);
    if (checkDue(Date.now(), getSetting('updateLastCheck'), getSetting('updateCheck'))) void checkForUpdate(false);
  };
  setTimeout(look, 60_000 + Math.random() * 60_000);
  setInterval(look, 3600_000);
}
