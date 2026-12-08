/**
 * Key-vault banner — surfaces when message-key backups are paused to protect
 * the remote key vault (lib/keyVault.ts). Desktop counterpart of web's
 * `KeyVaultBanner` (web 0.84.0), without the wallet-mismatch state: desktop
 * only has the built-in signer, which always signs as the connected account.
 *
 *  - `unreadable` / `missing`: the node's vault can't be opened with this
 *    wallet's key, or the node has no copy of a vault this device has seen.
 *    Backups wait. Retry re-reads the node's vault (e.g. after switching
 *    node); "Replace backup" (behind a confirm) overwrites the node's vault
 *    with this device's keys, which can lose keys only the old backup had.
 *  - `paused`: the channel keyring refused to export (desktop 1.85.0, SDK
 *    `ChannelKeyring`), so NOTHING new is backed up — never shown as backed
 *    up. `too_large`: the user may free space one ladder step per click,
 *    least risky first (see `handlePrune`), each a dry run whose counts the
 *    confirm shows; the backup is then retried. Retry tries again.
 *
 * The confirm is the app's own `confirmDialog` — `window.confirm` is broken
 * in the Tauri webview (see components/Dialogs.tsx).
 */

import { Component, Show, createSignal, createEffect } from 'solid-js';
import { t } from '../i18n/init';
import { authStatus } from '../lib/auth';
import {
  keyVaultIssue, retryKeyVault, replaceKeyVault, previewKeyVaultPrune, pruneAndRetryBackup, keyVaultGeneration,
  replaceKeyVaultV2, restoreKeyVaultWithRecoveryCode, dismissKeyVaultCodeNotice,
  keyVaultRecoveryNudge, dismissKeyVaultRecoveryNudge,
} from '../lib/keyVault';
import { navigate } from '../lib/router';
import { replaceResultMessageKey } from '../lib/keyVaultCore';
import { parseRecoveryCode } from '@ogmara/sdk';
import { confirmDialog, promptDialog } from './Dialogs';

export const KeyVaultBanner: Component = () => {
  const [busy, setBusy] = createSignal(false);
  const [resultMsg, setResultMsg] = createSignal('');
  // Dismissible per occurrence: a NEW issue (kind or wallet change) re-shows it.
  const [dismissed, setDismissed] = createSignal(false);
  let lastKey = '';
  createEffect(() => {
    const issue = keyVaultIssue();
    const key = issue ? `${issue.kind}:${issue.pause ?? ''}:${issue.wallet}` : '';
    if (key !== lastKey) {
      setDismissed(false);
      if (key) setResultMsg('');
    }
    lastKey = key;
  });

  const visible = () => authStatus() === 'ready' && !!keyVaultIssue() && !dismissed();

  const body = () => {
    const issue = keyVaultIssue();
    if (!issue) return '';
    if (issue.kind === 'paused') {
      return issue.pause === 'too_large' ? t('keyvault_paused_too_large_body')
        : issue.pause === 'overflow' ? t('keyvault_paused_overflow_body') : t('keyvault_paused_error_body');
    }
    switch (issue.kind) {
      case 'v2-unreadable': return t('keyvault_v2_unreadable_body');
      case 'v2-missing': return t('keyvault_v2_missing_body');
      case 'v2-needs-update': return t('keyvault_v2_needs_update_body');
      case 'v2-code-invalid': return t('keyvault_v2_code_invalid_body');
      case 'unreadable': return t('keyvault_unreadable_body');
      default: return t('keyvault_missing_body');
    }
  };

  const isPaused = () => keyVaultIssue()?.kind === 'paused';
  /** Vault v2 issues (desktop 1.88.0): their own actions, never the v1 Replace. */
  const v2Kind = () => {
    const k = keyVaultIssue()?.kind;
    return k && k.startsWith('v2-') ? k : null;
  };
  const canPrune = () => keyVaultIssue()?.pause === 'too_large';

  /**
   * The user-confirmed prune ladder (one level per click, least risky first):
   * node-served keys → the most-flooded channel's member wraps → restored
   * alternates (warns that some may be the user's own outranked keys) →
   * restored primary-name keys (last resort, two confirmations). Each step is
   * a dry run whose per-class counts the confirm shows, then the prune and a
   * backup retry.
   */
  const handlePrune = async () => {
    if (busy()) return;
    // Captured before any modal wait: the prune runs only for THIS account and generation.
    const issue = keyVaultIssue();
    if (!issue || issue.pause !== 'too_large') return;
    const gen = keyVaultGeneration();
    setResultMsg('');
    // Busy for the whole dialog: no double click, no second confirm in parallel.
    setBusy(true);
    try {
      // At most a few rounds: keys arriving while a dialog is open re-show it with the new counts.
      for (let round = 0; round < 3; round++) {
        const plan = previewKeyVaultPrune();
        if (!plan) {
          setResultMsg(t('keyvault_prune_nothing'));
          return;
        }
        const kb = (bytes: number) => Math.max(1, Math.round(bytes / 1024));
        const cls = plan.result.byClass;
        let ok = false;
        switch (plan.level) {
          case 'nodeServed':
            ok = await confirmDialog(t('keyvault_prune_confirm', { count: cls.nodeServed.count, kb: kb(cls.nodeServed.bytes) }));
            break;
          case 'memberWraps':
            ok = await confirmDialog(t('keyvault_prune_members_confirm', { count: cls.memberWraps.count, kb: kb(cls.memberWraps.bytes) }));
            break;
          case 'restoredAlternates':
            ok = await confirmDialog(t('keyvault_prune_alternates_confirm', {
              count: cls.restoredAlternates.count, kb: kb(cls.restoredAlternates.bytes), atRisk: cls.ownAlternatesAtRisk.count,
            }));
            break;
          case 'restoredPrimaries':
            ok = await confirmDialog(t('keyvault_prune_primaries_confirm', { count: cls.restoredPrimaries.count, kb: kb(cls.restoredPrimaries.bytes) }))
              && await confirmDialog(t('keyvault_prune_primaries_confirm2', { count: cls.restoredPrimaries.count }));
            break;
        }
        if (!ok) return;
        const n = pruneAndRetryBackup(issue.wallet, gen, plan);
        if (n === 'changed') continue;
        if (n !== null) setResultMsg(n > 0 ? t('keyvault_pruned', { count: n }) : t('keyvault_prune_nothing'));
        return;
      }
    } finally {
      setBusy(false);
    }
  };

  const handleRetry = () => {
    setResultMsg('');
    retryKeyVault();
  };

  /**
   * v2 Replace: TWO separate, labelled confirmations (clients §8.5.1); the
   * second names what is lost — every key only the old v2 backup holds and
   * every existing recovery code.
   */
  const handleReplaceV2 = async () => {
    const issue = keyVaultIssue();
    if (!issue) return;
    const gen = keyVaultGeneration();
    if (!(await confirmDialog(t('keyvault_v2_replace_confirm1')))) return;
    if (!(await confirmDialog(t('keyvault_v2_replace_confirm2')))) return;
    setBusy(true);
    setResultMsg('');
    try {
      const out = await replaceKeyVaultV2(issue.wallet, gen);
      // 'adopted': another node still had the vault — nothing was replaced, old codes still work.
      // 'unreadable': another node holds a copy this wallet can't open — nothing replaced.
      setResultMsg(out === 'adopted' ? '' : out === 'unreadable' ? t('keyvault_v2_peer_unreadable') : out === 'done' ? t('keyvault_v2_replaced') : out === 'needs_update' ? t('keyvault_v2_needs_update_body') : out === 'stale' ? '' : t('keyvault_replace_failed'));
    } finally {
      setBusy(false);
    }
  };

  const handleRecoveryCode = async () => {
    const input = await promptDialog(t('recovery_restore_explain'), { password: true });
    if (!input) return;
    const p = parseRecoveryCode(input);
    if (!p.ok) {
      setResultMsg(t('recovery_check_code'));
      return;
    }
    setBusy(true);
    setResultMsg('');
    try {
      const out = await restoreKeyVaultWithRecoveryCode(p.codeBytes);
      setResultMsg(out === 'done' ? t('recovery_restored')
        : out === 'wrong_code' ? t('recovery_wrong_code')
          : out === 'not_allowed' ? t('recovery_no_v2_backup')
            : out === 'needs_update' ? t('recovery_needs_update') : t('recovery_restore_failed'));
    } finally {
      p.codeBytes.fill(0);
      setBusy(false);
    }
  };

  const handleReplace = async () => {
    // The confirmation is for THIS account: capture it before the (modal,
    // unbounded) wait so a switch while the dialog is open can't redirect it.
    const issue = keyVaultIssue();
    if (!issue) return;
    const gen = keyVaultGeneration();
    if (!(await confirmDialog(t('keyvault_replace_confirm')))) return;
    setBusy(true);
    setResultMsg('');
    try {
      const out = await replaceKeyVault(issue.wallet, gen);
      // 'empty' unblocked backups but published nothing: never claim "replaced".
      const msgKey = replaceResultMessageKey(out);
      if (msgKey) setResultMsg(t(msgKey));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Show when={visible()}>
        <div class="keyvault-banner" role="alert">
          <div class="keyvault-banner-text">
            <strong>{t('keyvault_blocked_title')}</strong>
            <span>{body()}</span>
          </div>
          <div class="keyvault-banner-actions">
            <Show when={v2Kind() !== 'v2-code-invalid'}>
              <button type="button" class="keyvault-banner-btn" onClick={handleRetry} disabled={busy()}>
                {t('keyvault_retry')}
              </button>
            </Show>
            <Show when={v2Kind() === 'v2-unreadable'}>
              <button type="button" class="keyvault-banner-btn-secondary" onClick={handleRecoveryCode} disabled={busy()}>
                {t('recovery_restore')}
              </button>
            </Show>
            <Show when={v2Kind() === 'v2-unreadable' || v2Kind() === 'v2-missing'}>
              <button type="button" class="keyvault-banner-btn-secondary" onClick={handleReplaceV2} disabled={busy()}>
                {t('keyvault_v2_replace')}
              </button>
            </Show>
            <Show when={canPrune()}>
              <button type="button" class="keyvault-banner-btn-secondary" onClick={handlePrune} disabled={busy()}>
                {t('keyvault_prune')}
              </button>
            </Show>
            <Show when={!isPaused() && !v2Kind()}>
              <button
                type="button"
                class="keyvault-banner-btn-secondary"
                onClick={handleReplace}
                disabled={busy()}
              >
                {t('keyvault_replace')}
              </button>
            </Show>
            <button
              type="button"
              class="keyvault-banner-dismiss"
              title={t('keyvault_dismiss')}
              aria-label={t('keyvault_dismiss')}
              onClick={() => {
                if (v2Kind() === 'v2-code-invalid') dismissKeyVaultCodeNotice();
                setDismissed(true);
              }}
            >
              ✕
            </button>
          </div>
        </div>
      </Show>
      {/* One-time nudge after the first v1 → v2 migration (clients §8.5.1). */}
      <Show when={authStatus() === 'ready' && !keyVaultIssue() && keyVaultRecoveryNudge()}>
        <div class="keyvault-banner keyvault-banner-result" role="status">
          <span>{t('recovery_nudge')}</span>
          <div class="keyvault-banner-actions">
            <button
              type="button"
              class="keyvault-banner-btn"
              onClick={() => { dismissKeyVaultRecoveryNudge(); navigate('/settings'); }}
            >
              {t('recovery_create')}
            </button>
            <button
              type="button"
              class="keyvault-banner-dismiss"
              title={t('keyvault_dismiss')}
              aria-label={t('keyvault_dismiss')}
              onClick={() => dismissKeyVaultRecoveryNudge()}
            >
              ✕
            </button>
          </div>
        </div>
      </Show>
      <Show when={resultMsg()}>
        <div class="keyvault-banner keyvault-banner-result" role="status" aria-live="polite">
          <span>{resultMsg()}</span>
          <button
            type="button"
            class="keyvault-banner-dismiss"
            title={t('keyvault_dismiss')}
            aria-label={t('keyvault_dismiss')}
            onClick={() => setResultMsg('')}
          >
            ✕
          </button>
        </div>
      </Show>
      <style>{`
        .keyvault-banner {
          display: flex; flex-wrap: wrap; gap: var(--spacing-md);
          align-items: center; justify-content: space-between;
          padding: var(--spacing-sm) var(--spacing-md);
          background: color-mix(in srgb, var(--color-warning) 14%, var(--color-bg-secondary));
          border-bottom: 1px solid var(--color-warning);
          color: var(--color-text-primary);
          font-size: var(--font-size-sm);
          flex-shrink: 0;
        }
        .keyvault-banner-result {
          background: var(--color-bg-secondary);
          border-bottom: 1px solid var(--color-border);
        }
        .keyvault-banner-text {
          display: flex; flex-direction: column; gap: 2px;
          flex: 1; min-width: 240px;
        }
        .keyvault-banner-text strong { font-weight: 600; }
        .keyvault-banner-actions { display: flex; flex-wrap: wrap; gap: var(--spacing-xs); flex-shrink: 0; }
        .keyvault-banner-btn {
          background: var(--color-warning); color: #1a1a1a;
          border: none; padding: 6px 14px; border-radius: var(--radius-sm);
          font-weight: 600; cursor: pointer; font-size: var(--font-size-sm);
        }
        .keyvault-banner-btn-secondary {
          background: transparent; color: var(--color-text-primary);
          border: 1px solid var(--color-border);
          padding: 6px 14px; border-radius: var(--radius-sm);
          cursor: pointer; font-size: var(--font-size-sm);
        }
        .keyvault-banner-btn:disabled,
        .keyvault-banner-btn-secondary:disabled { opacity: 0.6; cursor: not-allowed; }
        .keyvault-banner-dismiss {
          background: transparent; color: var(--color-text-secondary);
          border: none; padding: 4px 8px; border-radius: var(--radius-sm);
          cursor: pointer; font-size: var(--font-size-md); line-height: 1;
        }
        .keyvault-banner-dismiss:hover { color: var(--color-text-primary); }
        .keyvault-banner button:focus-visible {
          outline: 2px solid var(--color-accent-primary); outline-offset: 2px;
        }
      `}</style>
    </>
  );
};
