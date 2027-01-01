/**
 * Tells about a new version and leads through the update. Shown on the lock screen and
 * without a node too: a broken version must be replaceable from there.
 */
import { Component, createEffect, Match, onCleanup, Show, Switch } from 'solid-js';
import { t } from '../i18n/init';
import { isBusy } from '../lib/busy';
import {
  availableUpdate, cancelDownload, closeUpdateNotice, downloadUpdate, installUpdate,
  openReleasePage, skipUpdate, updateInfo, updateLater, updateNoticeVisible, updatePhase,
} from '../lib/updates';

const KNOWN_ERRORS = ['network', 'no_info', 'signature', 'write', 'disk_full', 'restart'];
export const updateErrorText = (code: string): string =>
  t(`update_error_${KNOWN_ERRORS.includes(code) ? code : 'failed'}`);

const megabytes = (bytes: number) => Math.round(bytes / 1_000_000);

const shellQuoted = (path: string) => `'${path.replaceAll("'", "'\\''")}'`;

/** What to do now, in words. Also used in the settings. */
export const UpdateStatus: Component = () => {
  const downloading = () => {
    const p = updatePhase();
    return p.kind === 'downloading' ? p : null;
  };
  const saved = () => {
    const p = updatePhase();
    return p.kind === 'saved' ? p.path : '';
  };
  const error = () => {
    const p = updatePhase();
    return p.kind === 'error' ? p.code : '';
  };
  return (
    <div class="update-status" role="status">
      <Show when={availableUpdate()}>
        <strong>{t('update_available', { version: availableUpdate() })}</strong>
      </Show>
      <Switch>
        <Match when={downloading()}>
          {(d) => (
            <span>
              {d().total
                ? t('update_downloading', { done: megabytes(d().received), total: megabytes(d().total) })
                : t('update_connecting')}
              <progress max={d().total || 1} value={d().received} />
            </span>
          )}
        </Match>
        <Match when={updatePhase().kind === 'ready'}>
          <span>
            {t(isBusy() ? 'update_wait_busy' : 'update_ready')}
            {updateInfo()?.package === 'Msi' ? ` ${t('update_ready_admin')}` : ''}
          </span>
        </Match>
        <Match when={updatePhase().kind === 'installing'}><span>{t('update_installing')}</span></Match>
        <Match when={saved()}>
          <span>
            {t(updateInfo()?.package === 'AppImage' ? 'update_saved_appimage' : 'update_saved')}{' '}
            <code>{updateInfo()?.package === 'Deb' ? `sudo apt install ${shellQuoted(saved())}` : saved()}</code>
          </span>
        </Match>
        <Match when={error()}><span class="update-error">{updateErrorText(error())}</span></Match>
      </Switch>
    </div>
  );
};

/** The buttons that fit the current step. Also used in the settings. */
export const UpdateActions: Component = () => {
  const idle = () => availableUpdate() && ['idle', 'error', 'current'].includes(updatePhase().kind);
  const canDownload = () => ['install', 'download'].includes(updateInfo()?.mode ?? '');
  return (
    <>
      <Show when={idle() && canDownload()}>
        <button type="button" class="update-btn" onClick={() => void downloadUpdate()}>
          {t(updateInfo()?.mode === 'install' ? 'update_now' : 'update_download')}
        </button>
      </Show>
      <Show when={updatePhase().kind === 'downloading'}>
        <button type="button" class="update-btn-secondary" onClick={cancelDownload}>{t('cancel')}</button>
      </Show>
      <Show when={updatePhase().kind === 'ready'}>
        <button type="button" class="update-btn" disabled={isBusy()} onClick={() => void installUpdate()}>
          {t('update_restart')}
        </button>
      </Show>
      <Show when={availableUpdate() && updatePhase().kind !== 'installing'}>
        <button type="button" class="update-btn-secondary" onClick={openReleasePage}>
          {t(canDownload() ? 'update_whats_new' : 'update_release_page')}
        </button>
      </Show>
    </>
  );
};

/** Nothing new may be started while the app is being replaced. */
export const UpdateCurtain: Component = () => {
  // The curtain stops the mouse only. Tab and Enter would still reach the buttons below it.
  createEffect(() => {
    if (updatePhase().kind !== 'installing') return;
    const stop = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    window.addEventListener('keydown', stop, true);
    onCleanup(() => window.removeEventListener('keydown', stop, true));
  });
  return (
    <Show when={updatePhase().kind === 'installing'}>
      <div class="update-curtain" role="alert">{t('update_installing')}</div>
    </Show>
  );
};

export const UpdateBanner: Component<{ floating?: boolean }> = (props) => {
  const fresh = () => ['idle', 'error', 'current', 'checking'].includes(updatePhase().kind);
  return (
    <Show when={updateNoticeVisible()}>
      <div class="update-banner" classList={{ 'update-banner-floating': props.floating }}>
        <UpdateStatus />
        <div class="update-actions">
          <UpdateActions />
          <Show when={fresh()} fallback={
            <Show when={['ready', 'saved'].includes(updatePhase().kind)}>
              <button type="button" class="update-btn-secondary" onClick={closeUpdateNotice}>{t('update_hide')}</button>
            </Show>
          }>
            <button type="button" class="update-btn-secondary" onClick={updateLater}>{t('update_later')}</button>
            <button type="button" class="update-btn-secondary" onClick={skipUpdate}>{t('update_skip')}</button>
          </Show>
        </div>
      </div>
    </Show>
  );
};
