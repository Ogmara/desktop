/**
 * ChannelCreateView — create a new channel (public or private).
 *
 * Public/ReadOnly: on-chain SC call → get channel_id from event → L2 envelope.
 * Private: L2-only — `OgmaraClient.createChannel` derives channel_id itself
 * (security fix, l2-node 0.139.0: the derivation must use the resolved
 * WALLET identity, verified node-side — centralized in the SDK rather than
 * duplicated here to avoid a wallet-vs-device-address mixup).
 */

import { Component, createSignal, onCleanup, Show } from 'solid-js';
import { newPrivateSlug, SlugField, type SlugView } from '@ogmara/sdk';
import { t } from '../i18n/init';
import { getClient } from '../lib/api';
import { authStatus, walletAddress, getSigner, isRegistered } from '../lib/auth';
import { navigate, goBack } from '../lib/router';
import { kleverAvailable, lookupChannelSlug, registerChannelOnChain } from '../lib/klever';
import { busyWhile } from '../lib/busy';
import { addJoinedChannel } from '../components/Sidebar';
import { addJoinedChannelFor } from '../lib/joined-channels';
import { vaultListAccounts } from '../lib/vault';
import { channelInputProblem, isNotFound, isUnpublished } from '../lib/channelCreate';
import { stillSameAccount } from '../lib/accountGuard';
import { savePinIfAbsent } from '../lib/privateCover';
import { scopedGetFor, scopedSetFor, scopedRemoveFor } from '../lib/walletScope';
import { isPublicRangeChannelId } from '../lib/channelEncryption';

export const ChannelCreateView: Component = () => {
  const [displayName, setDisplayName] = createSignal('');
  const [description, setDescription] = createSignal('');
  const [channelType, setChannelType] = createSignal(0); // 0=Public, 1=ReadPublic, 2=Private
  const [rules, setRules] = createSignal('');
  const [submitting, setSubmitting] = createSignal(false);
  // Between the payment and the publishing.
  busyWhile(submitting);
  const [error, setError] = createSignal('');

  const [status, setStatus] = createSignal('');
  /** i18n key of an "account switched mid-creation" notice. Rendered OUTSIDE
   *  the auth/registration-gated form: every account switch resets
   *  `isRegistered()` to false until re-checked, so a notice inside the form
   *  would be hidden exactly when the user needs it. */
  const [interrupted, setInterrupted] = createSignal<string | null>(null);

  // The slug field: follows the display name until the user types a slug, and
  // asks the contract whether it is free. Never for a private channel: its name
  // must not leave the device, and its slug is internal.
  const [slugView, setSlugView] = createSignal<SlugView>({ slug: '', state: { kind: 'idle' } });
  const slugField = new SlugField({
    lookup: (s) => lookupChannelSlug(s, walletAddress() ?? ''),
    wallet: () => walletAddress() ?? '',
    onChange: setSlugView,
  });
  onCleanup(() => slugField.dispose());
  const isPrivateType = () => channelType() === 2;
  const chooseType = (type: number) => {
    setChannelType(type);
    setError('');
    slugField.setActive(type !== 2);
  };
  /** Not while the check runs: a suggested slug may still change then. */
  const slugReady = () => ['free', 'mine', 'unknown'].includes(slugView().state.kind);
  const slugNote = (): { text: string; kind: 'ok' | 'bad' | 'info' } | null => {
    const { state, replaced } = slugView();
    switch (state.kind) {
      case 'checking': return { text: t('channel_slug_checking'), kind: 'info' };
      case 'free': return replaced
        ? { text: t('channel_slug_replaced', { slug: replaced }), kind: 'info' }
        : { text: `✓ ${t('channel_slug_free')}`, kind: 'ok' };
      case 'taken': return { text: `✗ ${t('channel_slug_taken')}`, kind: 'bad' };
      case 'mine': return { text: t('channel_slug_mine'), kind: 'info' };
      case 'unknown': return { text: t('channel_slug_unknown'), kind: 'info' };
      case 'invalid': return { text: t('channel_slug_invalid'), kind: 'bad' };
      default: return null;
    }
  };
  const freeAlternative = () => {
    const { state } = slugView();
    return state.kind === 'taken' || state.kind === 'mine' ? state.alternative : null;
  };

  const handleCreate = async () => {
    // Read once: the form stays usable while the payment is confirmed.
    const type = channelType();
    const isPrivate = type === 2;
    const s = isPrivate ? newPrivateSlug() : slugView().slug;
    const name = displayName().trim();
    const about = description().trim();
    if (isPrivate && !name) { setError(t('channel_name_required')); return; }
    const problem = channelInputProblem(s, name, about);
    if (problem) { setError(t(problem)); return; }
    // The account that starts the creation must be the one that signs the L2
    // envelope and owns the joined-channels entry. The client is SHARED and an
    // account switch re-points its signer, while the on-chain confirmation
    // below can take ~40s — see `sameAccount` checks after each await.
    const me = walletAddress();
    if (!getSigner() || !me) { setError(t('auth_required')); return; }
    const sameAccount = () => stillSameAccount(me, walletAddress(), getClient().address);

    // Public/ReadOnly channels require Klever Extension for SC call
    if (!isPrivate && !kleverAvailable()) {
      setError(t('channel_extension_required'));
      return;
    }

    setSubmitting(true);
    setError('');
    setInterrupted(null);

    try {
      const client = getClient();
      let channelId: number | undefined;

      if (!isPrivate) {
        // Public/ReadOnly channels: on-chain SC call → extract channel_id from event
        setStatus(t('channel_create_onchain'));
        const registered = await registerChannelOnChain(s, type, me, sameAccount,
          () => setStatus(t('channel_create_confirming')));
        if (!registered) {
          // Switched before anything was paid.
          setInterrupted('channel_create_interrupted_private');
          return;
        }
        if (registered.registeredType !== undefined) {
          // This wallet registered the name before. Complete the channel only
          // if it was never published; a finished one must not be overwritten.
          let known;
          try {
            known = await client.getChannel(registered.id);
          } catch (e) {
            // Any other error says nothing about the channel: shown as it is.
            if (!isNotFound(e)) throw e;
          }
          if (!sameAccount()) { setInterrupted('channel_create_interrupted_private'); return; }
          // Deleted, or registered a moment ago and not seen by this node yet.
          if (!known?.channel) { setError(t('channel_unknown_to_node')); return; }
          if (!isUnpublished(known.channel)) { setError(t('channel_already_yours')); return; }
          // The registered type counts. Show it and let the user decide.
          if (registered.registeredType !== type) {
            chooseType(registered.registeredType);
            setError(t('channel_type_registered'));
            return;
          }
        }
        channelId = registered.id;
        // Switched accounts during the on-chain step: the on-chain registration
        // is done, but the L2 ChannelCreate must NOT be signed by the other
        // account. Stop and tell the user where the channel went.
        if (!sameAccount()) {
          setInterrupted('channel_create_interrupted');
          return;
        }
      }
      // Private: channelId stays undefined — createChannel derives it.
      // (Only reachable for a private channel: the public path has no await
      // since the check above.) Nothing has been signed or paid for yet.
      if (!sameAccount()) {
        setInterrupted('channel_create_interrupted_private');
        return;
      }

      // Publish L2 ChannelCreate envelope with the assigned/derived channel_id
      setStatus(t(isPrivate ? 'channel_create_deriving' : 'channel_create_publishing'));
      const resp = await client.createChannel({
        channelId,
        slug: s,
        channelType: type,
        displayName: name || undefined,
        description: about || undefined,
        rules: rules().trim() || undefined,
        // P4: all new channels are E2E-encrypted (forced on, no toggle). Public
        // channels are anti-bulk-readout (not member-confidential); private are
        // fully confidential. The node also defaults private→encrypted regardless.
        encryptionEnabled: true,
      });

      // createChannel signed as `me` (checked synchronously above, the SDK
      // binds the signer at call time); don't file it under a different
      // account that became active while it was publishing — but tell the
      // user: the channel now exists under the PREVIOUS account, outside its
      // joined list.
      if (!sameAccount()) {
        // Still file it into the CREATING account's joined set (it created and
        // owns the channel) — but only if that account is still held: writing
        // a `::<address>` key for a removed account would resurrect it through
        // the vault index's recovery scan.
        const held = await vaultListAccounts().catch(() => []);
        if (held.some((e) => e.a === me)) addJoinedChannelFor(me, resp.channel_id);
        setInterrupted('channel_create_interrupted_published');
        return;
      }
      addJoinedChannel(resp.channel_id);
      // Only for an id in the PRIVATE range (>= the floor): the SDK returns the
      // node's `channel_id` (it cannot hand back the locally derived id yet),
      // so a hostile node answering with some other channel's id must at
      // least not be able to make us pin ourselves on a public-range channel.
      if (isPrivate && me && Number.isSafeInteger(resp.channel_id) && !isPublicRangeChannelId(resp.channel_id)) {
        // Verify-before-cover root of trust (desktop 1.85.0, spec 05 §8.4
        // item 5): pin ourselves as this channel's creator from first contact,
        // so a node can never later serve a different ChannelCreate for it.
        // Best-effort — without it the derived create establishes the same
        // pin on the first cover. Written under the CREATING account only,
        // and only while it is still the active one.
        const createdId = resp.channel_id;
        void client.getNetwork().then((network) => {
          if (!sameAccount()) return;
          savePinIfAbsent({ get: scopedGetFor, set: scopedSetFor, remove: scopedRemoveFor }, me, network, createdId, me);
        }).catch(() => { /* no network binding: the first cover pins instead */ });
      }
      window.dispatchEvent(new Event('ogmara:channels-changed'));
      navigate(`/chat/${resp.channel_id}`);
    } catch (e: any) {
      // Keep this slug and ask again who holds it: it may be registered by now, and a
      // new suggestion would make the user pay for a second channel.
      if (!isPrivate) { slugField.setSlug(s); slugField.recheck(); }
      setError(e?.message || t('channel_create_failed'));
    } finally {
      setSubmitting(false);
      setStatus('');
    }
  };

  return (
    <div class="channel-create-view">
      <div class="create-header">
        <button class="create-back" onClick={() => goBack()}>← {t('nav_back')}</button>
        <h2>{t('channel_create')}</h2>
      </div>

      <Show when={interrupted()}>
        {(key) => <div class="create-error" role="alert">{t(key())}</div>}
      </Show>

      <Show when={authStatus() !== 'ready'}>
        <div class="create-auth-prompt">
          <button onClick={() => navigate('/wallet')}>{t('auth_connect_prompt')}</button>
        </div>
      </Show>

      <Show when={authStatus() === 'ready' && !isRegistered()}>
        <div class="create-auth-prompt">
          <p>{t('verification_required')}</p>
          <button onClick={() => navigate('/wallet')}>{t('verification_go_to_wallet')}</button>
        </div>
      </Show>

      <Show when={authStatus() === 'ready' && isRegistered()}>
        <div class="create-form">
          <label class="create-label" for="channel-type">{t('channel_create_type')}</label>
          <select
            id="channel-type"
            class="create-select"
            value={channelType()}
            disabled={submitting()}
            onChange={(e) => chooseType(parseInt(e.currentTarget.value, 10))}
          >
            <option value={0}>{t('channel_type_public')}</option>
            <option value={1}>{t('channel_type_read_public')}</option>
            <option value={2}>{t('channel_type_private')}</option>
          </select>
          <Show when={isPrivateType()}>
            <span class="create-hint">{t('channel_private_hint')}</span>
          </Show>

          <label class="create-label" for="channel-name">{t('channel_name_label')}</label>
          <input
            id="channel-name"
            class="create-input"
            type="text"
            maxLength={64}
            placeholder={t('channel_create_name')}
            value={displayName()}
            onInput={(e) => { setError(''); setDisplayName(e.currentTarget.value); slugField.setName(e.currentTarget.value); }}
          />

          <Show when={!isPrivateType()}>
            <label class="create-label" for="channel-slug">{t('channel_create_slug')}</label>
            <input
              id="channel-slug"
              class="create-input"
              type="text"
              maxLength={64}
              placeholder="my-channel"
              aria-describedby="channel-slug-note"
              value={slugView().slug}
              onInput={(e) => {
                setError('');
                slugField.setSlug(e.currentTarget.value);
                // The cleaned text can equal the old one; then nothing re-renders.
                e.currentTarget.value = slugView().slug;
              }}
              onBlur={() => slugField.blur()}
            />
            <span class="create-hint">{t('channel_slug_hint')}</span>
            <div id="channel-slug-note" class={`create-slug-note ${slugNote()?.kind ?? ''}`} role="status">{slugNote()?.text}</div>
            <Show when={freeAlternative()}>
              {(free) => (
                <button type="button" class="create-slug-use" onClick={() => slugField.useAlternative()}>
                  {t('channel_slug_use', { slug: free() })}
                </button>
              )}
            </Show>
          </Show>

          <label class="create-label" for="channel-description">{t('channel_description_label')}</label>
          <textarea
            id="channel-description"
            class="create-textarea"
            rows={3}
            maxLength={256}
            placeholder={t('channel_create_description')}
            value={description()}
            onInput={(e) => setDescription(e.currentTarget.value)}
          />

          <Show when={channelType() !== 2 && !kleverAvailable()}>
            <div class="create-warning">
              {t('channel_extension_required')}
            </div>
          </Show>

          <Show when={error()}>
            <div class="create-error" role="alert">{error()}</div>
          </Show>

          <Show when={status()}>
            <div class="create-status">{status()}</div>
          </Show>

          <button
            class="create-submit"
            onClick={handleCreate}
            disabled={submitting() || (isPrivateType() ? !displayName().trim() : !slugReady()) || (channelType() !== 2 && !kleverAvailable())}
          >
            {submitting() ? status() || t('loading') : t('channel_create')}
          </button>
        </div>
      </Show>

      <style>{`
        .channel-create-view { padding: var(--spacing-md); max-width: 500px; overflow-y: auto; height: 100%; }
        .create-header { display: flex; align-items: center; gap: var(--spacing-md); margin-bottom: var(--spacing-lg); }
        .create-header h2 { font-size: var(--font-size-xl); }
        .create-back { font-size: var(--font-size-sm); color: var(--color-text-secondary); }
        .create-back:hover { color: var(--color-text-primary); }
        .create-auth-prompt {
          text-align: center;
          padding: var(--spacing-xl);
          color: var(--color-text-secondary);
        }
        .create-auth-prompt button {
          color: var(--color-accent-primary);
          font-weight: 600;
        }
        .create-form { display: flex; flex-direction: column; gap: var(--spacing-sm); }
        .create-label { font-size: var(--font-size-sm); font-weight: 600; margin-top: var(--spacing-sm); }
        .create-input, .create-textarea, .create-select {
          padding: var(--spacing-sm) var(--spacing-md);
          border: 1px solid var(--color-border);
          border-radius: var(--radius-md);
          background: var(--color-bg-tertiary);
          color: var(--color-text-primary);
          font-family: inherit;
          font-size: var(--font-size-md);
        }
        .create-input:focus, .create-textarea:focus, .create-select:focus {
          outline: none;
          border-color: var(--color-accent-primary);
        }
        .create-textarea { resize: none; line-height: 1.4; }
        /* Tauri's WebKitGTK webview on Linux ignores most CSS on native <select>
           elements and renders them with system colors (white/grey), making the
           selected option unreadable in dark mode. Strip the native chrome and
           paint our own dropdown arrow so the field matches the form's theme. */
        .create-select {
          cursor: pointer;
          appearance: none;
          -webkit-appearance: none;
          -moz-appearance: none;
          /* Right-aligned chevron drawn via SVG, tinted with the primary text color */
          background-image: url("data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='12' height='8' viewBox='0 0 12 8' fill='none' stroke='%23bfc7d4' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'><polyline points='1,1 6,7 11,1'/></svg>");
          background-repeat: no-repeat;
          background-position: right var(--spacing-md) center;
          padding-right: calc(var(--spacing-md) * 2 + 12px);
        }
        /* Option list itself is OS-controlled, but most webviews honour a
           background+color on <option> for the popup panel. */
        .create-select option {
          background: var(--color-bg-secondary);
          color: var(--color-text-primary);
        }
        .create-slug-note { font-size: var(--font-size-sm); min-height: 1.4em; color: var(--color-text-secondary); }
        .create-slug-note.ok { color: var(--color-success, #22c55e); }
        .create-slug-note.bad { color: #f44; }
        .create-slug-use { align-self: flex-start; font-size: var(--font-size-sm); font-weight: 600; color: var(--color-accent-primary); }
        .create-hint { font-size: var(--font-size-xs); color: var(--color-text-secondary); }
        .create-error {
          white-space: pre-line; overflow-wrap: anywhere;
          padding: var(--spacing-sm);
          background: rgba(255,0,0,0.1);
          border-radius: var(--radius-sm);
          color: #f44;
          font-size: var(--font-size-sm);
        }
        .create-submit {
          margin-top: var(--spacing-md);
          padding: var(--spacing-sm) var(--spacing-lg);
          background: var(--color-accent-primary);
          color: var(--color-text-inverse);
          border-radius: var(--radius-md);
          font-weight: 600;
          font-size: var(--font-size-md);
        }
        .create-submit:disabled { opacity: 0.5; cursor: default; }
        .create-warning {
          padding: var(--spacing-sm);
          background: rgba(255,165,0,0.1);
          border: 1px solid rgba(255,165,0,0.3);
          border-radius: var(--radius-sm);
          color: #fa0;
          font-size: var(--font-size-sm);
        }
        .create-status {
          font-size: var(--font-size-sm);
          color: var(--color-accent-primary);
        }
      `}</style>
    </div>
  );
};
