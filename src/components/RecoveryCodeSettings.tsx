/**
 * Settings → Recovery code: the key vault v2 recovery code (desktop 1.88.0,
 * same flow as web 0.88.0; clients
 * §8.5.1 "Recovery code").
 *
 * - **Create:** 160 random bits shown ONCE as 9 groups of 4 characters, then
 *   the user retypes 2 randomly chosen code groups; only then is the
 *   RECOVERY_CODE slot added. With no v2 vault confirmed yet, the mint first
 *   shows the warning "No existing v2 backup could be confirmed…" and needs
 *   the user's OK. Success is shown only after the node served the vault
 *   back with the new slot opening (keyVault.ts).
 * - **Restore with recovery code** while the v2 backup can't be opened with
 *   this wallet (`v2-unreadable`). A typo (format / checksum) is reported as a
 *   typo before any slot is tried.
 *
 * The code bytes live only in this component's memory until the action ends
 * and are wiped then.
 */
import { Component, For, Show, createSignal, onCleanup, onMount } from 'solid-js';
import { busyWhile } from '../lib/busy';
import { formatRecoveryCode, generateRecoveryCode, parseRecoveryCode } from '@ogmara/sdk';
import { t } from '../i18n/init';
import {
  createKeyVaultRecoveryCode,
  ensureKeyVaultRestored,
  keyVaultV2Status,
  restoreKeyVaultWithRecoveryCode,
} from '../lib/keyVault';
import type { V2ActionResult } from '../lib/keyVaultV2Core';
import { confirmDialog } from './Dialogs';

/** Normalize one typed group the way `parseRecoveryCode` does. */
const normGroup = (s: string) => s.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');

const RESULT_KEYS: Record<V2ActionResult, string> = {
  done: 'recovery_created',
  adopted: 'recovery_status_set', // unreachable here (only Replace returns it); completes the map
  needs_mint_confirm: 'recovery_failed',
  exists: 'recovery_exists',
  not_allowed: 'recovery_not_allowed',
  needs_update: 'recovery_needs_update',
  unreadable: 'recovery_not_allowed',
  wrong_code: 'recovery_wrong_code',
  failed: 'recovery_failed',
  stale: 'recovery_failed',
  unavailable: 'recovery_unavailable',
};

export const RecoveryCodeSettings: Component = () => {
  const [step, setStep] = createSignal<'intro' | 'show' | 'verify'>('intro');
  const [display, setDisplay] = createSignal('');
  const [checkIdx, setCheckIdx] = createSignal<[number, number]>([0, 1]);
  const [typed, setTyped] = createSignal<[string, string]>(['', '']);
  const [msg, setMsg] = createSignal('');
  const [busy, setBusy] = createSignal(false);
  const [restoreInput, setRestoreInput] = createSignal('');
  // The code is shown only once.
  busyWhile(() => step() !== 'intro' || busy());
  let codeBytes: Uint8Array | null = null;

  const wipe = () => {
    codeBytes?.fill(0);
    codeBytes = null;
    setDisplay('');
    setTyped(['', '']);
  };
  onCleanup(wipe);
  // Settings opened: make sure this session's restore ran, so the v2 state is real.
  onMount(() => ensureKeyVaultRestored());

  const status = () => keyVaultV2Status();
  const statusText = () => {
    const s = status();
    switch (s.kind) {
      case 'unsupported': return t('recovery_status_unsupported');
      case 'idle': return t('recovery_status_checking');
      case 'held': return s.hasRecoverySlot ? t('recovery_status_set') : t('recovery_status_none');
      case 'absent': return t('recovery_status_none');
      case 'blocked':
        return s.reason === 'needs_update' ? t('recovery_needs_update') : t('recovery_status_blocked');
    }
  };
  const canCreate = () => {
    const s = status();
    return (s.kind === 'held' && !s.hasRecoverySlot) || s.kind === 'absent';
  };

  const start = () => {
    wipe();
    setMsg('');
    const c = generateRecoveryCode();
    codeBytes = c.codeBytes;
    setDisplay(c.display);
    // Two different code groups (never the checksum group, index 8).
    const a = crypto.getRandomValues(new Uint32Array(1))[0]! % 8;
    let b = crypto.getRandomValues(new Uint32Array(1))[0]! % 7;
    if (b >= a) b++;
    setCheckIdx(a < b ? [a, b] : [b, a]);
    setStep('show');
  };

  const cancel = () => {
    wipe();
    setStep('intro');
  };

  const confirmAndCreate = async () => {
    if (!codeBytes) return;
    const groups = formatRecoveryCode(codeBytes).split('-');
    const [i, j] = checkIdx();
    const [x, y] = typed();
    if (normGroup(x) !== groups[i] || normGroup(y) !== groups[j]) {
      setMsg(t('recovery_retype_mismatch'));
      return;
    }
    setBusy(true);
    setMsg('');
    try {
      let out = await createKeyVaultRecoveryCode(codeBytes, false);
      if (out === 'needs_mint_confirm') {
        if (!(await confirmDialog(t('recovery_mint_warning')))) {
          setMsg(t('recovery_cancelled'));
          return;
        }
        out = await createKeyVaultRecoveryCode(codeBytes, true);
      }
      setMsg(t(RESULT_KEYS[out]));
      // `stale`: the account changed — never offer this code to the new one.
      if (out === 'done' || out === 'exists' || out === 'stale') {
        wipe();
        setStep('intro');
      }
    } finally {
      setBusy(false);
    }
  };

  const restore = async () => {
    const p = parseRecoveryCode(restoreInput());
    if (!p.ok) {
      setMsg(t('recovery_check_code'));
      return;
    }
    setBusy(true);
    setMsg('');
    try {
      const out = await restoreKeyVaultWithRecoveryCode(p.codeBytes);
      setMsg(out === 'done' ? t('recovery_restored')
        : out === 'wrong_code' ? t('recovery_wrong_code')
          : out === 'not_allowed' ? t('recovery_no_v2_backup')
            : out === 'needs_update' ? t('recovery_needs_update') : t('recovery_restore_failed'));
    } finally {
      // Never leave a typed recovery code in the field (audit N-R3-7).
      setRestoreInput('');
      p.codeBytes.fill(0);
      setBusy(false);
    }
  };

  return (
    <section class="settings-section">
      <h3>{t('recovery_title')}</h3>
      <p class="recovery-text">{t('recovery_explain')}</p>
      <p class="recovery-text"><strong>{statusText()}</strong></p>

      <Show when={step() === 'intro' && canCreate()}>
        <button class="settings-wallet-btn" onClick={start} disabled={busy()}>{t('recovery_create')}</button>
      </Show>

      <Show when={step() === 'show'}>
        <p class="recovery-warning">{t('recovery_write_down')}</p>
        <div class="recovery-code" aria-label={t('recovery_title')}>
          <For each={display().split('-')}>{(g) => <span>{g}</span>}</For>
        </div>
        <div class="recovery-actions">
          <button class="settings-wallet-btn" onClick={() => setStep('verify')}>{t('recovery_written')}</button>
          <button class="settings-wallet-btn" onClick={cancel}>{t('recovery_cancel')}</button>
        </div>
      </Show>

      <Show when={step() === 'verify'}>
        <p class="recovery-text">{t('recovery_retype', { a: checkIdx()[0] + 1, b: checkIdx()[1] + 1 })}</p>
        <div class="recovery-actions">
          <input
            class="settings-input recovery-group-input" maxLength={4} autocomplete="off" spellcheck={false}
            placeholder={`#${checkIdx()[0] + 1}`}
            value={typed()[0]}
            onInput={(e) => setTyped([e.currentTarget.value, typed()[1]])}
          />
          <input
            class="settings-input recovery-group-input" maxLength={4} autocomplete="off" spellcheck={false}
            placeholder={`#${checkIdx()[1] + 1}`}
            value={typed()[1]}
            onInput={(e) => setTyped([typed()[0], e.currentTarget.value])}
          />
        </div>
        <div class="recovery-actions">
          <button class="settings-wallet-btn" onClick={confirmAndCreate} disabled={busy()}>{t('recovery_confirm')}</button>
          <button class="settings-wallet-btn" onClick={() => setStep('show')} disabled={busy()}>{t('recovery_back')}</button>
          <button class="settings-wallet-btn" onClick={cancel} disabled={busy()}>{t('recovery_cancel')}</button>
        </div>
      </Show>

      <Show when={status().kind === 'blocked' && (status() as { reason?: string }).reason === 'unreadable'}>
        <p class="recovery-text">{t('recovery_restore_explain')}</p>
        <div class="recovery-actions">
          <input
            class="settings-input" autocomplete="off" spellcheck={false}
            placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX"
            value={restoreInput()}
            onInput={(e) => setRestoreInput(e.currentTarget.value)}
          />
          <button class="settings-wallet-btn" onClick={restore} disabled={busy()}>{t('recovery_restore')}</button>
        </div>
      </Show>

      <Show when={msg()}>
        <div class="settings-status" role="status">{msg()}</div>
      </Show>

      <style>{`
        .recovery-text { font-size: var(--font-size-sm); color: var(--color-text-secondary); margin: var(--spacing-xs) 0; }
        .recovery-warning { font-size: var(--font-size-sm); color: var(--color-warning); font-weight: 600; margin: var(--spacing-sm) 0; }
        .recovery-code {
          display: grid; grid-template-columns: repeat(3, auto); gap: var(--spacing-xs) var(--spacing-md);
          font-family: var(--font-mono, monospace); font-size: var(--font-size-lg); letter-spacing: 0.08em;
          padding: var(--spacing-md); border-radius: var(--radius-md);
          background: var(--color-bg-tertiary, var(--color-bg-secondary)); user-select: all; width: fit-content;
        }
        .recovery-actions { display: flex; flex-wrap: wrap; gap: var(--spacing-sm); margin-top: var(--spacing-sm); align-items: center; }
        .recovery-group-input { width: 6em; font-family: var(--font-mono, monospace); text-transform: uppercase; }
      `}</style>
    </section>
  );
};
