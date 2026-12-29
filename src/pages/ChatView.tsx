/**
 * ChatView — channel messaging with real-time updates, emoji picker,
 * profile resolution, and optimistic message display.
 */

import { Component, batch, createResource, createSignal, createEffect, createMemo, For, Show, onCleanup, untrack } from 'solid-js';
import { t } from '../i18n/init';
import { getClient, getCurrentNodeUrl } from '../lib/api';
import { readCachedMessages, writeCachedMessages, clearCachedMessages, mergeMessages, isAccessRevokedError } from '../lib/messageCache';
import { avatarUrl } from '../lib/ownAvatar';
import { authStatus, getSigner, walletAddress, isRegistered } from '../lib/auth';
// Desktop tracks `wsConnected` so we can pause polling while the WS is alive
// (avoids the duplicate-messages bug fixed in v1.15.1).
import { onWsEvent, wsSubscribeChannels, wsUnsubscribeChannels, wsConnected } from '../lib/ws';
import { canPost, CHANNEL_TYPE_READ_PUBLIC, CHANNEL_TYPE_PRIVATE } from '@ogmara/sdk';
import { resolveIsEncrypted, isChannelRecordUsable, shouldAutoJoinEncryptedChannel, resolveIsPrivateForCover } from '../lib/channelEncryption';
import { ensureEncryptedChannelMembership } from '../lib/autoJoin';
import { buildEncryptedChannelMsg, decryptChannelMessage, coverChannelMembers, rotateChannelKey, channelKeyStatus, channelKeyWaitMessage, channelDevicesNeedingUpdate, createNewChannelKey } from '../lib/channelCrypto';
import type { DmDisplay } from '../lib/dmCrypto';
import { MentionPopover } from '../components/MentionPopover';
import { CommandPopover } from '../components/CommandPopover';
import { BotBadge } from '../components/BotBadge';
import { MessageButtons } from '../components/MessageButtons';
import { navigate } from '../lib/router';
import { setSetting } from '../lib/settings';
import { FormattedText } from '../components/FormattedText';
import { EmojiPicker } from '../components/EmojiPicker';
import { MediaUpload, type MediaAttachment } from '../components/MediaUpload';
import { confirmDialog, promptDialog } from '../components/Dialogs';
import { encryptAndUploadFile, revokePreviewUrls } from '../lib/mediaCrypto';
import { getPayloadContent, getPayloadAttachments, getPayloadMentions, getPayloadButtons, getPayloadViaButton, decodePayload, rewriteContentInPayload, buildOptimisticChatPayload, safeAttachmentName } from '../lib/payload';
import { resolveProfile, type CachedProfile } from '../lib/profile';
import { showMobileList } from '../lib/mobile-nav';
import { isModernStyle } from '../lib/theme';
import { buildChatShareUrl, copyToClipboard } from '../lib/share';
import { redirectNow, route } from '../lib/router';
import {
  JUMP_PAGE_LIMIT, JUMP_WINDOW_LIMIT, bufferLive, jumpAccountKey, classifyAround, classifyJumpFailure, holdBackRows, httpStatusOf,
  mergeWindowPage, moreAfter, moreBefore, type JumpFailure,
} from '../lib/jumpWindow';
import { isInviteGatedChannel } from '../lib/privateInvite';
import { isAccountChange } from '../lib/routeCarryover';
import { NodeSelector } from '../components/NodeSelector';
import { uploadErrorText } from '../lib/uploadError';

/** Convert a msg_id (hex string, byte array, or Uint8Array) to a consistent hex string. */
function msgIdToHex(msgId: unknown): string {
  if (typeof msgId === 'string') return msgId;
  if (msgId instanceof Uint8Array) {
    return Array.from(msgId).map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  if (Array.isArray(msgId)) {
    return msgId.map((b: number) => b.toString(16).padStart(2, '0')).join('');
  }
  return String(msgId);
}

/** Extract the reply_to msg_id from a message's payload as a hex string, or null. */
function getReplyToHex(msg: any): string | null {
  if (msg.reply_to_preview?.msg_id) return msgIdToHex(msg.reply_to_preview.msg_id);
  try {
    const decoded = decodePayload(msg.payload);
    if (decoded.reply_to) return msgIdToHex(decoded.reply_to);
  } catch { /* ignore */ }
  return null;
}

/** Normalize timestamps — handles ISO strings, numeric strings, and unix seconds/ms. */
function normalizeTs(timestamp: string | number): number {
  if (typeof timestamp === 'string') {
    const parsed = Date.parse(timestamp);
    if (!isNaN(parsed)) return parsed;
    const num = Number(timestamp);
    if (!isNaN(num)) return num < 1e12 ? num * 1000 : num;
    return 0;
  }
  return timestamp < 1e12 ? timestamp * 1000 : timestamp;
}

/** Format message time in user's local timezone. */
function formatMessageTime(timestamp: string | number): string {
  return new Date(normalizeTs(timestamp)).toLocaleTimeString(undefined, {
    hour: '2-digit', minute: '2-digit',
  });
}

/** Get a date label for message grouping. */
function getDateLabel(timestamp: string | number): string {
  const date = new Date(normalizeTs(timestamp));
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const msgDay = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const diff = today.getTime() - msgDay.getTime();
  if (diff === 0) return t('today') || 'Today';
  if (diff === 86400000) return t('yesterday') || 'Yesterday';
  return date.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'short', year: 'numeric' });
}

/** Per-channel role cache. Avoids refetching 200 members on every switch.
 * TTL is long enough for fast back-and-forth navigation, short enough that
 * a freshly-promoted moderator picks up their elevated role within ~minutes.
 * `ROLE_CACHE_MAX` caps the map so a long-running session that visits many
 * channels doesn't accumulate entries indefinitely (oldest evicted on insert). */
const ROLE_CACHE_TTL = 30_000;
const ROLE_CACHE_MAX = 200;
type RoleEntry = { role: 'creator' | 'moderator' | 'member'; expires: number };
const roleCache = new Map<string, RoleEntry>();
function roleCacheKey(channelId: number, address: string): string {
  return `${channelId}:${address}`;
}
function roleCacheGet(channelId: number, address: string): RoleEntry['role'] | null {
  const k = roleCacheKey(channelId, address);
  const e = roleCache.get(k);
  if (!e) return null;
  if (e.expires < Date.now()) { roleCache.delete(k); return null; }
  // Promote on read so LRU eviction prefers truly stale entries.
  roleCache.delete(k);
  roleCache.set(k, e);
  return e.role;
}
function roleCacheSet(channelId: number, address: string, role: RoleEntry['role']): void {
  const k = roleCacheKey(channelId, address);
  roleCache.delete(k);
  roleCache.set(k, { role, expires: Date.now() + ROLE_CACHE_TTL });
  // Evict oldest insertion until under cap. `Map` iterates insertion order.
  while (roleCache.size > ROLE_CACHE_MAX) {
    const oldest = roleCache.keys().next().value;
    if (oldest === undefined) break;
    roleCache.delete(oldest);
  }
}

interface ChatViewProps {
  channelId: number | null;
}

export const ChatView: Component<ChatViewProps> = (props) => {
  const [messageInput, setMessageInput] = createSignal('');
  // Resolved klever addresses chosen via the @-mention popover. Merged with
  // any raw @klv1... addresses pasted into the text on send.
  const [pendingMentions, setPendingMentions] = createSignal<string[]>([]);
  const [replyTo, setReplyTo] = createSignal<{ msgId: string; author: string; preview: string } | null>(null);
  const [localMessages, setLocalMessages] = createSignal<any[]>([]);
  // Local message-history cache (`lib/messageCache.ts`) — paints a channel
  // instantly from the last-seen snapshot instead of blanking on every
  // (re-)open. Seeded synchronously on channel switch, in the SAME tick as
  // `setLocalMessages([])` below, so `cachedMessages`/`localMessages`
  // themselves never carry the previous channel's rows into the new one;
  // reconciled against the next unconditional fetch via `mergeMessages` (see
  // that function's doc comment for why an `after`-cursor fetch cannot be
  // used to refresh it). Getting THIS signal right doesn't by itself keep the
  // previous channel off screen — `allMessages`'s `apiMsgs` reads the
  // `messages()` resource directly and needs its own `.loading` guard, since
  // `createResource` keeps returning the previous source's resolved value
  // while a switch's fetch is in flight.
  // Ported from web 0.80.0 after 5 audit rounds there — see this file's
  // resource/merge/persist-effect comments below for the load-bearing
  // reasoning, not just what the code does.
  const [cachedMessages, setCachedMessages] = createSignal<any[]>([]);
  const [sending, setSending] = createSignal(false);
  const [showEmoji, setShowEmoji] = createSignal(false);
  const [profiles, setProfiles] = createSignal<Map<string, CachedProfile>>(new Map());
  const [userMenu, setUserMenu] = createSignal<{ x: number; y: number; address: string; msgId: string } | null>(null);
  const [myRole, setMyRole] = createSignal<'creator' | 'moderator' | 'member'>('member');
  const [expandedMuted, setExpandedMuted] = createSignal<Set<string>>(new Set());
  const [editingMsg, setEditingMsg] = createSignal<{ msgId: string; content: string } | null>(null);
  const [sendError, setSendError] = createSignal<string | null>(null);
  const [attachments, setAttachments] = createSignal<MediaAttachment[]>([]);
  const EDIT_WINDOW_MS = 30 * 60 * 1000;
  const GROUP_WINDOW_MS = 2 * 60 * 1000;
  const SCROLL_NEAR_BOTTOM_PX = 150;
  // Signal-backed ref so the MentionPopover's effect re-runs once the
  // textarea is mounted (refs assigned to plain `let` variables aren't
  // reactive). Setter is called from `ref={(el) => setInputRef(el)}`.
  const [inputRef, setInputRef] = createSignal<HTMLTextAreaElement>();
  let messagesRef: HTMLDivElement | undefined;
  const [showScrollBtn, setShowScrollBtn] = createSignal(false);
  const [newMsgCount, setNewMsgCount] = createSignal(0);
  const [floatingDate, setFloatingDate] = createSignal<string | null>(null);
  let floatingDateTimer: ReturnType<typeof setTimeout> | null = null;
  const [ctxEmojiExpanded, setCtxEmojiExpanded] = createSignal(false);
  // Header search — toggled by the magnifying-glass icon in the channel
  // bar. When open, the title row is replaced with an input field and
  // the message list is filtered by substring (case-insensitive) match
  // against decoded payload text.
  const [searchOpen, setSearchOpen] = createSignal(false);
  const [searchQuery, setSearchQuery] = createSignal('');
  let longPressTimer: ReturnType<typeof setTimeout> | null = null;

  // Viewport clamping for context menu
  const MENU_ESTIMATED_WIDTH = 200;
  const MENU_ESTIMATED_HEIGHT = 360;
  const MENU_EDGE_MARGIN = 8;
  const openUserMenu = (clientX: number, clientY: number, address: string, msgId: string) => {
    const maxX = window.innerWidth - MENU_ESTIMATED_WIDTH - MENU_EDGE_MARGIN;
    const maxY = window.innerHeight - MENU_ESTIMATED_HEIGHT - MENU_EDGE_MARGIN;
    setCtxEmojiExpanded(false);
    setUserMenu({
      x: Math.max(MENU_EDGE_MARGIN, Math.min(clientX, maxX)),
      y: Math.max(MENU_EDGE_MARGIN, Math.min(clientY, maxY)),
      address, msgId,
    });
  };

  // Long-press for mobile context menu
  const handleTouchStart = (e: TouchEvent, msg: any) => {
    if (longPressTimer) clearTimeout(longPressTimer);
    const touch = e.touches[0];
    const msgHex = msgIdToHex(msg.msg_id);
    longPressTimer = setTimeout(() => {
      openUserMenu(touch.clientX, touch.clientY, msg.author, msgHex);
    }, 500);
  };
  const cancelLongPress = () => { if (longPressTimer) { clearTimeout(longPressTimer); longPressTimer = null; } };

  // Close user context menu on click outside
  let ctxMenuRef: HTMLDivElement | undefined;
  if (typeof document !== 'undefined') {
    const closeUserMenu = (e: MouseEvent) => {
      if (ctxMenuRef && ctxMenuRef.contains(e.target as Node)) return;
      setUserMenu(null);
    };
    document.addEventListener('click', closeUserMenu);
    onCleanup(() => document.removeEventListener('click', closeUserMenu));
  }

  /** Brief toast shown when a share-link copy succeeds/fails. */
  const [shareToast, setShareToast] = createSignal<string | null>(null);
  let shareToastTimer: ReturnType<typeof setTimeout> | null = null;
  const flashShareToast = (msg: string) => {
    setShareToast(msg);
    if (shareToastTimer) clearTimeout(shareToastTimer);
    shareToastTimer = setTimeout(() => setShareToast(null), 2000);
  };
  onCleanup(() => { if (shareToastTimer) clearTimeout(shareToastTimer); });

  const handleUserAction = async (action: string) => {
    const ctx = userMenu();
    if (!ctx || !props.channelId) return;
    setUserMenu(null);

    const client = getClient();
    const targetMsg = msgById().get(ctx.msgId);
    try {
      switch (action) {
        case 'profile':
          navigate(`/user/${ctx.address}`);
          break;
        case 'copy-link': {
          const url = buildChatShareUrl(props.channelId, ctx.msgId);
          if (!url) { flashShareToast(t('share_link_failed')); break; }
          const ok = await copyToClipboard(url);
          // Private / encrypted channel: the link only opens for members — say
          // so instead of hiding the action (plan §8.6).
          const membersOnly = isPrivate() || isEncrypted();
          flashShareToast(ok ? t(membersOnly ? 'share_link_copied_members' : 'share_link_copied') : t('share_link_failed'));
          break;
        }
        case 'reply':
          if (targetMsg) handleReply(targetMsg);
          break;
        case 'edit':
          if (targetMsg) startEdit(targetMsg);
          break;
        case 'delete':
          if (targetMsg) await handleDelete(targetMsg);
          break;
        case 'kick':
          if (await confirmDialog(`Kick ${ctx.address.slice(0, 12)}...?`))
            await client.kickUser(props.channelId, ctx.address);
          break;
        case 'ban': {
          const reason = await promptDialog(t('channel_ban_reason'));
          if (reason !== null)
            await client.banUser(props.channelId, ctx.address, reason || undefined);
          break;
        }
        case 'mute':
          await client.muteUser({ channelId: props.channelId, targetUser: ctx.address, durationSecs: 3600 });
          break;
        case 'pin':
          await client.pinMessage(props.channelId, ctx.msgId);
          break;
        case 'report': {
          const reason = await promptDialog(t('report_reason'));
          if (reason !== null) {
            await client.reportMessage(ctx.msgId, (reason || 'No reason provided').slice(0, 500), 'other');
          }
          break;
        }
      }
    } catch { /* ignore */ }
  };

  const scrollToBottom = () => {
    if (messagesRef) messagesRef.scrollTo({ top: messagesRef.scrollHeight, behavior: 'smooth' });
  };

  let wasAtBottom = true;
  const handleScroll = () => {
    if (!messagesRef) return;
    const { scrollTop, scrollHeight, clientHeight } = messagesRef;
    const distFromBottom = scrollHeight - scrollTop - clientHeight;
    setShowScrollBtn(distFromBottom >= SCROLL_NEAR_BOTTOM_PX);
    const atBottom = distFromBottom < SCROLL_NEAR_BOTTOM_PX;
    // Detached jump window: its bottom is not the live tail — no read
    // marker, no badge reset; scrolling down pages forward instead.
    const isDetached = detached();
    if (isDetached && distFromBottom < SCROLL_LOAD_OLDER_PX && jumpHasMoreAfter() && !loadingNewer()) {
      void loadNewerMessages();
    }
    if (atBottom && !isDetached) {
      setNewMsgCount(0);
      // Reaching the latest message marks the channel read. Fires once per
      // scroll-to-bottom transition (idempotent server-side).
      if (!wasAtBottom && authStatus() === 'ready' && props.channelId) {
        getClient().markChannelRead(props.channelId).catch(() => {});
      }
    }
    wasAtBottom = atBottom && !isDetached;
    // Lazy-load older messages when user scrolls near the top.
    if (scrollTop < SCROLL_LOAD_OLDER_PX && hasMoreOlder() && !loadingOlder()) {
      loadOlderMessages();
    }
    const rows = messagesRef.querySelectorAll('[data-msg-id]');
    let topDate: string | null = null;
    for (const row of rows) {
      const rect = (row as HTMLElement).getBoundingClientRect();
      if (rect.bottom > messagesRef.getBoundingClientRect().top) {
        const msgId = (row as HTMLElement).dataset.msgId;
        if (msgId) { const msg = msgById().get(msgId); if (msg) topDate = getDateLabel(msg.timestamp); }
        break;
      }
    }
    setFloatingDate(topDate);
    if (floatingDateTimer) clearTimeout(floatingDateTimer);
    floatingDateTimer = setTimeout(() => setFloatingDate(null), 2000);
  };

  let lastChannelId: number | null = null;
  // Tracked alongside `lastChannelId` so an in-place account handover
  // (`disconnectWallet()`'s handover to another held account — desktop-only,
  // no equivalent on web) reseeds `cachedMessages` too. Desktop's account
  // switch repoints the wallet scope WITHOUT unmounting this view (unlike a
  // route change), so `channelId !== lastChannelId` alone missed it: the
  // previous wallet's rows stayed in `cachedMessages` and got merged/persisted
  // into the NEW wallet's cache namespace once its fetch resolved (found in
  // this port's security audit).
  let lastWallet: string | null = null;
  let prevMsgCount = 0;
  let initialLoad = true;
  const [lastReadTs, setLastReadTs] = createSignal<number | null>(null);
  // Dynamic page sizing: 50 by default, grow to fit unread + 20 lines of context.
  // Capped at the node's actual page-size clamp (100 — `l2-node/src/api/
  // routes.rs`; requesting more is silently truncated server-side, so 200
  // here was a no-op ceiling that never took effect) to keep first-paint
  // fast; user can scroll up for more.
  const INITIAL_PAGE = 50;
  const OLDER_PAGE = 50;
  const MAX_INITIAL = 100;
  // Set right before the fetcher returns, so the post-resolve merge effect
  // knows how big a page was actually requested — `mergeMessages` uses it
  // to tell "the cache is a disconnected, unverifiable island older than
  // this full page" apart from "there just isn't more history yet".
  let lastFetchRequestedLimit = INITIAL_PAGE;
  // Hard ceiling on `localMessages` to prevent unbounded growth in a long
  // session of repeated scroll-ups. Higher than `MAX_LOCAL_MESSAGES` (which
  // governs WS receive) because user-initiated scroll-up is intentional and
  // shouldn't drop messages they just brought in.
  const MAX_TOTAL_MESSAGES = 1000;
  const SCROLL_LOAD_OLDER_PX = 80;
  const [hasMoreOlder, setHasMoreOlder] = createSignal(true);
  const [loadingOlder, setLoadingOlder] = createSignal(false);
  // Declared here (not down by its own effect, near `visibleMessages`) and
  // ahead of the `messages` resource below: `createResource`'s fetcher runs
  // SYNCHRONOUSLY up to its first `await` as part of setting up the
  // resource, inline during this component's initial body execution — not
  // deferred to a later microtask the way a plain `async` callback outside
  // Solid's reactive graph would be. The fetcher below calls
  // `setStrandedRecoverAttempts` before any `await`, so if this signal were
  // declared later in the file (as it originally was), that reference would
  // hit the `const`'s temporal dead zone and throw `ReferenceError: Cannot
  // access 'setStrandedRecoverAttempts' before initialization` on every
  // channel open — which is exactly what shipped and broke web AND desktop
  // (same bug, same file shape) until caught by actually running the app.
  const [strandedRecoverAttempts, setStrandedRecoverAttempts] = createSignal(0);
  // AbortController for the in-flight initial fetch, so a fast channel-switch
  // cancels the previous request instead of letting it pile up on the main
  // thread and clobber state out of order.
  let initFetchAbort: AbortController | null = null;
  // Permalink jump (spec 06 §6.5). `null` in the normal flow — every
  // jump-only branch below is gated on it, so a channel opened without `?msg=`
  // behaves exactly as before. `loading`: the single `around` fetch is in
  // flight (the newest page stays on screen under a "Jumping…" overlay).
  // `detached`: `localMessages` IS the jump window — the newest page and the
  // cache seed are hidden (they would leave a silent gap) until the window
  // pages forward into the live tail or the user jumps to the present.
  // Declared ahead of the `messages` resource for the same TDZ reason as
  // `strandedRecoverAttempts` above.
  const [jump, setJump] = createSignal<{ channelId: number; target: string; phase: 'loading' | 'detached' } | null>(null);
  const detached = () => {
    const j = jump();
    return !!j && j.phase === 'detached' && j.channelId === props.channelId;
  };
  // Newer history exists past the window's last row (`has_more_after`).
  const [jumpHasMoreAfter, setJumpHasMoreAfter] = createSignal(false);
  const [loadingNewer, setLoadingNewer] = createSignal(false);
  // Live messages that arrived while detached: held back (not appended, no
  // auto-scroll) and merged in when the window re-attaches to the tail.
  const [jumpBuffer, setJumpBuffer] = createSignal<any[]>([]);
  // Banner count: others' messages only, and not suppressed button presses.
  // Only rows that arrived LIVE while detached count — not the pre-jump rows
  // held back with them (already seen).
  const [jumpLiveIds, setJumpLiveIds] = createSignal<ReadonlySet<string>>(new Set());
  const jumpNewCount = () => jumpBuffer().filter((m) =>
    jumpLiveIds().has(msgIdToHex(m.msg_id)) && m.author !== walletAddress() && !displayViaButton(m)).length;
  // Why the jump could not land (plan §9): `target_found: false` ("isn't on
  // your current node"), or a failed request classified by the channel record.
  const [jumpNotice, setJumpNotice] = createSignal<'not-on-node' | Exclude<JumpFailure, 'error'> | null>(null);
  // The live buffer shed its oldest rows (cap): re-attaching must refetch the
  // newest page instead of trusting the buffer alone.
  let jumpBufferDropped = false;
  // Bumped on every jump start / exit; an `around` / `after` response for an
  // older token is dropped.
  let jumpToken = 0;
  // True between landing the window and scrolling to the target, so the
  // auto-scroll effect cannot drag the view to the bottom first.
  let jumpLanding = false;
  const [messages, { refetch: refetchMessages }] = createResource(
    // `wallet` is tracked here (not just read passively as `me` below via
    // `lastWallet`) so this resource's fetcher is GUARANTEED to re-run on an
    // in-place account handover even if nothing else about the source
    // happens to change. Before this fix, `lastWallet`'s comparison worked
    // only because `disconnectWallet()` also routes `authStatus` through
    // `'none'` before restoring `'ready'`, coincidentally re-triggering the
    // fetcher — a future in-place account switcher that skips that detour
    // (a sidebar account picker, e.g.) would have silently regressed this
    // back to the leak `lastWallet` exists to close. Found in this port's
    // round-2 security re-audit.
    () => ({ channelId: props.channelId, auth: authStatus(), wallet: walletAddress() }),
    async ({ channelId }) => {
      if (!channelId) return [];
      // Clear local messages on a channel switch OR an account handover —
      // see `lastWallet`'s doc comment above for why the wallet has to be
      // part of this condition too.
      const me = walletAddress();
      if (channelId !== lastChannelId || me !== lastWallet) {
        setLocalMessages([]);
        // Seed from the local cache in the SAME tick as the reset above —
        // paints the channel instantly from its last-seen snapshot instead
        // of a blank screen while this fetch is in flight. Validated (or
        // discarded, if stale beyond recovery) once the fetch below
        // resolves; see the merge effect after this resource.
        setCachedMessages(readCachedMessages('ch', channelId, getCurrentNodeUrl()));
        lastChannelId = channelId;
        lastWallet = me;
        prevMsgCount = 0;
        initialLoad = true;
        setLastReadTs(null);
        setHasMoreOlder(true);
        // Reset loading flag so the new channel's first scroll-to-top can
        // load older messages even if the previous channel had a fetch in
        // flight when we switched away.
        setLoadingOlder(false);
        // An attempt count exhausted by a griefed channel must not carry
        // over and deny recovery attempts in the NEXT channel switched to.
        setStrandedRecoverAttempts(0);
      }
      // Mark prior in-flight fetch as stale. The SDK doesn't accept an
      // AbortSignal yet — the underlying fetch still runs to completion,
      // but we discard its result via `myToken.aborted` so state doesn't
      // get clobbered out of order on rapid channel switches.
      if (initFetchAbort) initFetchAbort.abort();
      initFetchAbort = new AbortController();
      const myAbort = initFetchAbort;
      try {
        const client = getClient();
        // Probe channel unread count so we can size the initial page so that
        // the first unread message is visible *with* some older context, not
        // pushed off the top. Only meaningful for signed-in users.
        let limit = INITIAL_PAGE;
        if (authStatus() === 'ready') {
          try {
            const unreadResp = await client.getUnreadCounts();
            if (myAbort.signal.aborted) return [];
            const n = unreadResp?.unread?.[String(channelId)] ?? 0;
            if (n > 0) limit = Math.min(MAX_INITIAL, Math.max(INITIAL_PAGE, n + 20));
          } catch { /* fall back to default page size */ }
        }
        const resp = await client.getChannelMessages(channelId, limit);
        if (myAbort.signal.aborted) return [];
        if (resp.last_read_ts !== undefined) setLastReadTs(resp.last_read_ts);
        // Defensive: hard-cap the response at the requested limit. Protects
        // against a malicious or buggy node returning more rows than asked,
        // which would otherwise blow up render and the profile-resolver fan-out.
        const capped = (resp.messages || []).slice(0, limit);
        // If we got fewer messages than asked for, there's nothing older.
        // (While detached, `hasMoreOlder` describes the jump window instead.)
        if (capped.length < limit && !detached()) setHasMoreOlder(false);
        lastFetchRequestedLimit = limit;
        return capped;
      } catch (e) {
        // A fetch this stale (superseded by a later channel switch OR an
        // account handover — see `lastWallet` above) must not act on its
        // result at all, error included: an unauthenticated request that ran
        // during a handover's brief `authStatus === 'none'` window can 403 on
        // a private channel, and if that rejection is handled AFTER the
        // handover completes, `isAccessRevokedError` below would clear the
        // ARRIVING account's just-seeded cache for this channel, not the
        // departing one's. Self-healing (the next fetch reseeds it) but a
        // needless blank flash; found in this port's round-2 security re-audit.
        if (myAbort.signal.aborted) return [];
        // 403/404 means access was actually revoked (removed from a
        // private channel, channel deleted) — as opposed to a generic
        // network blip, which a stale local cache should survive. Clear
        // the cache too, not just the live view: otherwise the next open
        // paints the same now-inaccessible content from disk again.
        if (isAccessRevokedError(e)) {
          clearCachedMessages('ch', channelId, getCurrentNodeUrl());
          // `clearCachedMessages` only wipes disk + the module's in-memory
          // `warm` layer — the LIVE `cachedMessages` signal, already
          // seeded for this channel earlier in this same fetcher run,
          // would otherwise keep rendering the pre-revocation content for
          // the rest of the session regardless.
          setCachedMessages([]);
          // `localMessages` (WS-delivered rows) also feeds `allMessages`'s
          // persist effect — without this, a pre-revocation row that arrived
          // over WS earlier this session could get re-persisted to disk
          // right after this clear (found in this port's security audit).
          setLocalMessages([]);
        }
        return [];
      }
    },
  );

  // Reconcile the cache seed against the fetch above once it resolves —
  // NOT via an `after`-cursor refresh (see `mergeMessages`'s doc comment
  // for why that can never surface an edit/delete on an already-cached
  // row). An empty/failed fetch (`messages()` still `[]`) is a no-op union
  // that leaves the cache seed exactly as it was, so a transient failure
  // right after a channel switch doesn't wipe the instant-paint content.
  //
  // `createResource` RETAINS the PREVIOUS channel's `value()` while a new
  // fetch is in flight — `messages()` does not become `undefined` on a
  // channel switch, it keeps returning the OLD channel's rows until the
  // NEW fetch's `completeLoad` runs. This effect tracks `props.channelId`
  // (read below) too, so on a switch it re-runs in the SAME reactive
  // batch, BEFORE the new fetch resolves — merging the previous channel's
  // messages into the just-seeded cache for the NEW channel, UNLESS
  // guarded. Closed by `messages.loading` — true for the whole window
  // described above; skipping the merge while it's true defers to the
  // next re-run, which happens once loading flips back to false (i.e.
  // once `value()` is guaranteed to be the CURRENT channel's data). Do
  // NOT "helpfully" add a `channel_id`-based content spot-check here as
  // extra defense-in-depth — web's port of this exact code went through
  // that exact mistake and had to remove it: REST-fetched chat envelopes
  // never carry a `channel_id` field at all (only WS frames do, via a
  // separate path into `localMessages`), so such a check validates
  // nothing today, and would silently disable this effect FOREVER for a
  // channel if the node ever attached `channel_id` in a shape the check
  // doesn't recognize.
  //
  // This effect's resource source (above) is always-truthy
  // (`{ channelId, auth, wallet }`), so `createResource` never short-circuits and
  // `loading` always cycles through its real lifecycle — a conditionally-
  // `undefined` source would bypass this guard entirely (confirmed on
  // web's DM view, which originally had that shape).
  createEffect(() => {
    if (messages.loading) return;
    const fresh = messages();
    const channelId = props.channelId;
    if (!channelId || fresh === undefined) return;
    setCachedMessages((prev) => mergeMessages(prev, fresh, lastFetchRequestedLimit));
  });

  /** Load an older page and prepend it without flicker. */
  const loadOlderMessages = async () => {
    const channelId = props.channelId;
    if (!channelId || loadingOlder() || !hasMoreOlder()) return;
    const all = allMessages();
    if (all.length === 0) return;
    // Find the oldest non-optimistic msg to use as the `before` cursor
    let oldestId: string | null = null;
    for (const m of all) {
      const id = msgIdToHex(m.msg_id);
      if (id && !id.startsWith('local-')) { oldestId = id; break; }
    }
    if (!oldestId) return;
    const jumpAtStart = jump();
    const walletAtStart = walletAddress();
    setLoadingOlder(true);
    // Capture scroll metrics so we can preserve viewport position after prepend
    const el = messagesRef;
    const prevScrollHeight = el?.scrollHeight ?? 0;
    const prevScrollTop = el?.scrollTop ?? 0;
    try {
      const client = getClient();
      const resp = await client.getChannelMessages(channelId, OLDER_PAGE, oldestId);
      // Channel-switch race guard: if the user navigated to a different
      // channel while we were waiting for the response, drop the result —
      // otherwise we'd prepend channel A's history into channel B's state.
      if (props.channelId !== channelId) return;
      // Same for a jump started / left, or an in-place account switch,
      // meanwhile: this page belongs to the view (and account) that asked.
      if (jump() !== jumpAtStart || walletAddress() !== walletAtStart) return;
      // Defensive: hard-cap response at the requested limit (server can be
      // malicious or buggy and return more than asked).
      const older = (resp.messages || []).slice(0, OLDER_PAGE);
      // Jump window: the exact `has_more_before` (legacy `has_more`) per
      // spec 06 §6.5; the normal flow keeps its short-page rule.
      if (detached()) setHasMoreOlder(moreBefore(resp));
      else if (older.length < OLDER_PAGE) setHasMoreOlder(false);
      if (older.length === 0) return;
      if (detached()) {
        // Jump window: the newest end is NOT backed by the (hidden) newest
        // page, so trimming it re-arms forward paging.
        const r = mergeWindowPage(localMessages(), older, 'older', MAX_TOTAL_MESSAGES, (m: any) => msgIdToHex(m.msg_id));
        setLocalMessages(r.rows);
        if (r.trimmed) setJumpHasMoreAfter(true);
      } else setLocalMessages((prev) => {
        const seen = new Set(prev.map((m) => msgIdToHex(m.msg_id)));
        const fresh = older.filter((m: any) => !seen.has(msgIdToHex(m.msg_id)));
        const merged = [...fresh, ...prev];
        // Cap total. Trim the *newest* end (which is API-resourced and will
        // be re-fetched on a future channel revisit) rather than the just-
        // loaded older page the user explicitly requested.
        return merged.length > MAX_TOTAL_MESSAGES
          ? merged.slice(0, MAX_TOTAL_MESSAGES)
          : merged;
      });
      // Restore scroll position so the user stays anchored on the same row
      requestAnimationFrame(() => {
        if (!el) return;
        const delta = el.scrollHeight - prevScrollHeight;
        el.scrollTop = prevScrollTop + delta;
      });
    } catch {
      /* leave hasMoreOlder true so user can retry by scrolling */
    } finally {
      setLoadingOlder(false);
    }
  };

  const [pinnedMessages] = createResource(
    () => ({ channelId: props.channelId, auth: authStatus() }),
    async ({ channelId }) => {
      if (!channelId) return [];
      try {
        const client = getClient();
        const resp = await client.getChannelPins(channelId);
        return resp.pinned_messages;
      } catch {
        return [];
      }
    },
  );

  // Source includes the wallet: an account switch keeps `authStatus()` at
  // 'ready', so without it the PREVIOUS account's view of this channel (e.g.
  // its full, member-level record of a private channel) stayed 'ready' under
  // the new account and was trusted as that account's own. Including it puts
  // the resource back through 'refreshing' — i.e. NOT usable — until the new
  // account's own view arrives (a `restricted` placeholder for a non-member).
  const [channelInfo, { refetch: refetchChannelInfo }] = createResource(
    () => ({ channelId: props.channelId, auth: authStatus(), wallet: walletAddress() }),
    async ({ channelId }) => {
      if (!channelId) return null;
      try { return await getClient().getChannel(channelId); }
      catch { return null; }
    },
  );

  // Fetch current user's channel role for permission gating.
  // Cache hits avoid a 200-member fetch on every channel switch — role rarely
  // changes mid-session, and refetching adds latency and pressure on the node.
  createEffect(() => {
    const id = props.channelId;
    const me = walletAddress();
    if (!id || !me) { setMyRole('member'); return; }
    const cached = roleCacheGet(id, me);
    if (cached) { setMyRole(cached); return; }
    getClient().getChannelMembers(id, { limit: 200 }).then((resp) => {
      const member = resp.members.find((m) => m.address === me);
      const role = (member?.role as any) ?? 'member';
      roleCacheSet(id, me, role);
      setMyRole(role);
    }).catch(() => setMyRole('member'));
  });

  const isMod = () => myRole() === 'moderator' || myRole() === 'creator';

  // P2d: opening a private channel whose key-epoch floor is ahead of our key means a
  // removal happened while we (or all mods) were offline and no one has re-keyed yet.
  // Rotate to the floor (any member may; no-op once someone has). This is the
  // catch-up path that makes rotation robust to nobody being online at removal time.
  createEffect(() => {
    if (!isPrivate() || !props.channelId) return;
    const floor = channelInfo()?.channel?.key_epoch_floor ?? 0;
    if (floor > 0) void rotateChannelKey(props.channelId, floor);
  });

  // Whether the current viewer may post in this channel under the runtime
  // posting policy (protocol spec §3.6). False in `ReadPublic` (broadcast)
  // channels for non-creator/non-mod members. Reactions stay enabled
  // independently — they're rendered per-message, not in the composer.
  const canPostHere = () => {
    const ch = channelInfo()?.channel;
    const me = walletAddress();
    if (!ch || !me) return true; // before-load: don't flash the banner
    return canPost(
      { channel_type: ch.channel_type, creator: ch.creator },
      me,
      isMod(),
    );
  };
  const isBroadcastChannel = () =>
    (channelInfo()?.channel?.channel_type ?? 0) === CHANNEL_TYPE_READ_PUBLIC;

  // P2: private channels are end-to-end encrypted. Only creator/mods may ESTABLISH
  // an epoch key (matches the node's group-key model); regular members fetch + wait.
  const isPrivate = () =>
    (channelInfo()?.channel?.channel_type ?? 0) === CHANNEL_TYPE_PRIVATE;

  // P4: a channel's content is encrypted when the node flags `encryption_enabled`
  // (forced on for new public/ReadPublic channels) OR it is private (always
  // encrypted). This — NOT the channel type — drives encrypt-on-send and
  // decrypt-on-render. Legacy plaintext channels (no flag) stay v1 (dual-read).
  // FAILS CLOSED while `channelInfo` hasn't resolved (see channelEncryption.ts) —
  // never plaintext-upload media just because the channel record isn't in yet.
  const isEncrypted = () =>
    resolveIsEncrypted(channelInfo.state, channelInfo()?.channel, CHANNEL_TYPE_PRIVATE, props.channelId);
  // Verify-before-cover (protocol §3.9.2) channel-type hint: true = verify
  // each member's signed membership evidence first; false = positively
  // public; undefined = not known yet (cover deferred). A private-range id
  // is always true, whatever the node-served record says.
  const coverHint = () =>
    resolveIsPrivateForCover(channelInfo.state, channelInfo()?.channel, CHANNEL_TYPE_PRIVATE, props.channelId);
  // Belt-and-suspenders alongside the fail-closed `isEncrypted()` above: hold
  // the attach UI itself disabled until the channel record is in, so a user
  // can't even try to attach during the exact window `isEncrypted()` used to
  // get wrong.
  const channelInfoResolved = () => channelInfo.state === 'ready';
  // NOTE `channelInfoResolved()` is true even when the fetch FAILED (the
  // fetcher maps errors to `null`, which still resolves 'ready'), so it is not
  // a "record is known" signal. Side effects — auto-join, mark-read, remember
  // as last channel, send/edit — gate on this instead: resolved, present, and
  // not the node's `restricted` non-member placeholder.
  const channelRestricted = () =>
    (channelInfo() as { restricted?: unknown } | null | undefined)?.restricted === true;
  // Also requires the record to be for the channel ON SCREEN: a resource value
  // can briefly belong to the previous channel id across a switch.
  const channelRecordUsable = () => {
    const ch = channelInfo()?.channel;
    if (!isChannelRecordUsable(channelInfo.state, ch, channelRestricted())) return false;
    const id = (ch as { channel_id?: unknown } | undefined)?.channel_id;
    return id === undefined || id === props.channelId;
  };

  // A failed channel fetch resolves to `null` and would otherwise stay that
  // way until the channel is reopened — and send is now blocked on a usable
  // record. Retry a few times, spaced out, per channel+account. Bounded so a
  // channel that genuinely doesn't exist (404) costs at most a handful of
  // requests, not one every few seconds for as long as it is open.
  const CHANNEL_INFO_RETRIES = 4;
  let infoRetryKey: string | null = null;
  let infoRetries = 0;
  createEffect(() => {
    const cid = props.channelId;
    const me = walletAddress();
    if (!cid || channelInfo.state !== 'ready' || channelInfo() != null) return;
    const key = `${me ?? ''}:${cid}`;
    if (key !== infoRetryKey) { infoRetryKey = key; infoRetries = 0; }
    if (infoRetries >= CHANNEL_INFO_RETRIES) return;
    infoRetries++;
    const timer = setTimeout(() => { void refetchChannelInfo(); }, 3000 * infoRetries);
    onCleanup(() => clearTimeout(timer));
  });
  // Public channels have no removal-rotation (anti-bulk-readout only, not member-
  // confidential), so only PRIVATE members are gated to mods for key establishment;
  // in a public encrypted channel ANY member may seed/cover the epoch key.
  const canEstablishKey = () => (isPrivate() ? isMod() : true);
  // The rotation floor only applies to private channels (public never rotates).
  const encFloor = () => (isPrivate() ? (channelInfo()?.channel?.key_epoch_floor ?? 0) : 0);

  // P4: reading or posting in an encrypted channel requires membership — the node
  // only wraps the epoch key to members (anyone may join a public channel
  // permissionlessly and obtain the key). Ensure membership once per account
  // when opening an encrypted PUBLIC channel; private channels use the normal
  // invite/join flow.
  //
  // Gated on POSITIVE evidence (`shouldAutoJoinEncryptedChannel`), never on
  // `isEncrypted()`: that one fails CLOSED — true while the record is loading
  // or after a failed fetch — which is right for "encrypt before upload" and
  // made this effect join ANY channel it was opened on before its record
  // arrived, including another account's private channel carried over by a
  // stale route after an account switch. The node accepted that join, turning
  // a UI glitch into real server-side membership and a key cover.
  createEffect(() => {
    const cid = props.channelId;
    const me = walletAddress();
    if (!cid || !me || authStatus() !== 'ready') return;
    if (!shouldAutoJoinEncryptedChannel(
      channelInfo.state, channelInfo()?.channel, CHANNEL_TYPE_PRIVATE, channelRestricted(),
    )) return;
    ensureEncryptedChannelMembership(cid, me, (id) => {
      // The SDK binds the signer synchronously inside joinChannel; refuse if
      // the client is not (yet / any longer) signing as this account.
      const client = getClient();
      if (client.address !== me) return Promise.reject(new Error('signer/account mismatch'));
      return client.joinChannel(id);
    });
  });

  // Per-message decrypted display for private channels, keyed by msg_id (async).
  const [chanDisplays, setChanDisplays] = createSignal<Record<string, DmDisplay>>({});
  const decodedEditStamp = new Map<string, number>();
  // Shared with the late-key-arrival poll below and the `channel_members_changed`
  // WS handler: a fresh membership change renews the give-up budget, since that
  // event is exactly the signal that a cover is likely in flight.
  let waitTicks = 0;
  // Reset the per-channel decrypt caches when switching channels — also
  // tracks `walletAddress()` unconditionally so this reruns on an in-place
  // account handover even when `props.channelId` doesn't change (desktop's
  // `disconnectWallet()` can hand over to another held account WITHOUT
  // unmounting this view). Without this, an already-decrypted private-channel
  // message stayed resolved in `chanDisplays`/`decodedEditStamp` (component-
  // local, no `registerWalletSwitchReset` covers it) across the handover —
  // the arriving account then rendered the DEPARTING account's decrypted
  // plaintext for any msg_id it had already resolved, instead of getting its
  // own decrypt attempt (or the correct "waiting for key" state if it isn't a
  // member yet). Found in this port's round-2 security re-audit; mirrors the
  // fix already applied to DmConversationView.tsx's `dmDisplays`.
  createEffect(() => {
    props.channelId; // track
    walletAddress(); // track — see comment above
    setChanDisplays({});
    decodedEditStamp.clear();
  });
  createEffect(() => {
    if (!isEncrypted() || !props.channelId) return;
    const msgs = allMessages(); // track
    // Opportunistically wrap the current channel key to any member device that has
    // joined since (throttled, no-op if I don't hold the key yet).
    void coverChannelMembers(props.channelId, untrack(coverHint));
    const cur = untrack(() => chanDisplays());
    for (const msg of msgs) {
      const id = msg.msg_id;
      if (!id) continue;
      const stamp = Number(msg.last_edited_at ?? 0);
      const existing = cur[id];
      if (existing && existing.kind !== 'waiting' && decodedEditStamp.get(id) === stamp) continue;
      decodedEditStamp.set(id, stamp);
      decryptChannelMessage(msg.payload, props.channelId, untrack(coverHint))
        .then((disp) => setChanDisplays((prev) => ({ ...prev, [id]: disp })))
        .catch(() => setChanDisplays((prev) => ({ ...prev, [id]: { kind: 'error' } })));
    }
  });

  // Late channel-key arrival: the decrypt effect above only re-runs when the message
  // LIST changes, so when a brand-new member joins and an existing member's client
  // wraps the key to them moments later, the already-rendered messages would sit on
  // "waiting" until the channel is re-opened. Poll while anything is waiting: re-fetch
  // the key (fetchChannelKey caches only successes, so a retry resolves once the
  // envelope lands) and re-decrypt. Stops once nothing is waiting, on channel switch,
  // or after a bounded number of still-waiting ticks (renewed by the
  // `channel_members_changed` WS handler below, since a cross-node cold topic-mesh
  // + host-notify-mod + gossip-back round trip observed in testnet bake-in can run
  // well past a naive ~1 minute cutoff).
  createEffect(() => {
    const cid = props.channelId;
    if (!isEncrypted() || !cid) return;
    waitTicks = 0;
    const timer = setInterval(() => {
      const displays = untrack(() => chanDisplays());
      const waitingIds = Object.keys(displays).filter((id) => displays[id]?.kind === 'waiting');
      if (waitingIds.length === 0) return; // nothing to retry this tick
      if (++waitTicks > 100) { clearInterval(timer); return; } // ~5min of waiting → give up
      const msgs = untrack(() => allMessages());
      for (const id of waitingIds) {
        const msg = msgs.find((m) => m.msg_id === id);
        if (!msg) continue;
        decryptChannelMessage(msg.payload, cid, untrack(coverHint))
          .then((disp) => {
            if (disp.kind !== 'waiting') {
              setChanDisplays((prev) => ({ ...prev, [id]: disp }));
            }
          })
          .catch(() => { /* keep waiting; next tick retries */ });
      }
    }, 3000);
    onCleanup(() => clearInterval(timer));
  });

  /** Display text for a message body — decrypted for encrypted channels, else plaintext. */
  const displayContent = (msg: any): string => {
    if (!isEncrypted()) return getPayloadContent(msg.payload);
    const d = chanDisplays()[msg.msg_id];
    if (!d) return '…';
    if (d.kind === 'text' || d.kind === 'plain') return d.text;
    if (d.kind === 'waiting') return `🔒 ${t('channel_waiting_for_key')}`;
    return `🔒 ${t('channel_cannot_decrypt')}`;
  };

  /** Decrypted media descriptors for an encrypted-channel message (P5), else undefined. */
  const displayMedia = (msg: any) => {
    if (!isEncrypted()) return undefined;
    const d = chanDisplays()[msg.msg_id];
    return d && (d.kind === 'text' || d.kind === 'plain') ? d.media : undefined;
  };

  /** Plaintext on-wire attachments to render. For an encrypted message these carry
   *  only opaque ciphertext CIDs (the real media comes from `displayMedia`), so we
   *  suppress them there. */
  const displayAttachments = (msg: any) =>
    isEncrypted() ? [] : getPayloadAttachments(msg.payload);

  // `buttons`/`via_button` stay PLAINTEXT even in encrypted channels (protocol
  // §3.3) — same treatment as `mentions`, so no isEncrypted() split.
  const displayButtons = (msg: any) => getPayloadButtons(msg.payload);
  // `getPayloadViaButton` is a full msgpack decode; `displayMessages` below
  // calls this once per message on every `allMessages()` recompute (every WS
  // message, poll tick, reaction, edit). Message objects from `allMessages`
  // are stable references (filtered/sorted, never recreated) and
  // `via_button` never changes for a given message once set, so a WeakMap
  // cache turns this back into O(1) amortized instead of a full re-decode of
  // the whole visible window on every change.
  const viaButtonCache = new WeakMap<object, boolean>();
  const displayViaButton = (msg: any): boolean => {
    if (viaButtonCache.has(msg)) return viaButtonCache.get(msg)!;
    const v = getPayloadViaButton(msg.payload);
    viaButtonCache.set(msg, v);
    return v;
  };

  const MAX_LOCAL_MESSAGES = 200;

  // Apply an in-place update (reaction/edit/delete) to the target message
  // WITHOUT refetching the whole list — a refetch rebuilds every row and loses
  // scroll position. Updates the localMessages copy, or copies the target out
  // of the channel resource into localMessages so it wins the dedup.
  const applyToTarget = (targetId: string, fn: (m: any) => any) => {
    if (detached()) {
      // Jump window: update the row in the window or the held-back live
      // buffer, but never copy a row of the hidden newest page into the window.
      const hit = (m: any) => msgIdToHex(m.msg_id) === msgIdToHex(targetId);
      setLocalMessages((prev) => (prev.some(hit) ? prev.map((m) => (hit(m) ? fn(m) : m)) : prev));
      setJumpBuffer((prev) => (prev.some(hit) ? prev.map((m) => (hit(m) ? fn(m) : m)) : prev));
      return;
    }
    setLocalMessages((prev) => {
      const idx = prev.findIndex((m) => msgIdToHex(m.msg_id) === msgIdToHex(targetId));
      if (idx >= 0) return prev.map((m, i) => (i === idx ? fn(m) : m));
      const fromResource = (messages() || []).find(
        (m) => msgIdToHex(m.msg_id) === msgIdToHex(targetId),
      );
      return fromResource ? [...prev, fn(fromResource)] : prev;
    });
  };

  // Subscribe to channel WebSocket events
  const wsCleanup = onWsEvent((event) => {
    // A membership change on THIS channel may have bumped the key-epoch floor
    // (P2d rotation). Refetch the channel so the send path uses the new floor.
    // The actual re-key is driven app-wide by the Sidebar handler.
    if (event.type === 'channel_members_changed' && event.channel_id === props.channelId) {
      void refetchChannelInfo();
      // Renew the late-key-arrival poll's give-up budget: a membership change is
      // exactly the signal that a key cover may be in flight for a waiting message.
      waitTicks = 0;
      return;
    }
    if (event.type === 'message' && props.channelId) {
      // audit 2026-06-07 B4.1: WS envelopes are loose JSON — msg_type/channel_id
      // arrive as the spec's string names / values here, so widen locally.
      const msg = event.envelope as Omit<typeof event.envelope, 'msg_type' | 'channel_id'> & {
        msg_type: number | string;
        channel_id?: number | string;
      };
      if (msg.channel_id === props.channelId || msg.channel_id === String(props.channelId)) {
        // Reactions: apply the delta IN PLACE (no refetch → no scroll jump).
        // Skip our OWN reaction — handleReact already counted it optimistically.
        if (msg.msg_type === 'ChatReaction') {
          if (msg.author === walletAddress() || !msg.target_msg_id) return;
          const emoji = msg.emoji;
          if (!emoji) return;
          applyToTarget(msg.target_msg_id, (m) => {
            const reactions = { ...(m.reactions || {}) };
            const cur = reactions[emoji] || 0;
            const next = msg.remove ? cur - 1 : cur + 1;
            if (next <= 0) delete reactions[emoji];
            else reactions[emoji] = next;
            return { ...m, reactions };
          });
          return;
        }
        // Edits/deletes: apply in place (covers resource messages too).
        if (msg.msg_type === 'ChatEdit' || msg.msg_type === 'ChatDelete') {
          const targetId = msg.target_msg_id || msg.msg_id;
          if (targetId) {
            applyToTarget(targetId, (m) =>
              msg.msg_type === 'ChatDelete'
                ? { ...m, deleted: true }
                : { ...m, payload: msg.payload, edited: true, last_edited_at: msg.timestamp },
            );
            return;
          }
        }
        if (detached()) {
          // Held back while viewing a jump window (plan §6.1 step 7): no
          // append, no auto-scroll, no read marker. The banner shows the count.
          const r = bufferLive(jumpBuffer(), msg, MAX_TOTAL_MESSAGES, (m: any) => msgIdToHex(m.msg_id));
          if (r.dropped) jumpBufferDropped = true;
          setJumpBuffer(r.rows);
          if (r.rows.includes(msg)) {
            // Keep only ids still in the capped buffer, so the set never
            // outgrows it while the view stays detached.
            const live = new Set<string>();
            const prev = jumpLiveIds();
            for (const m of r.rows) {
              const id = msgIdToHex(m.msg_id);
              if (prev.has(id)) live.add(id);
            }
            live.add(msgIdToHex(msg.msg_id));
            setJumpLiveIds(live);
          }
          return;
        }
        setLocalMessages((prev) => {
          // Remove optimistic messages that match this real message
          // (same author, timestamp within 10s)
          const filtered = prev.filter((m) => {
            if (!m._optimistic) return true;
            return !(m.author === msg.author &&
              Math.abs(normalizeTs(m.timestamp) - normalizeTs(msg.timestamp)) < 10000);
          });
          // Skip if already present (WS can re-deliver)
          if (filtered.some((m) => msgIdToHex(m.msg_id) === msgIdToHex(msg.msg_id))) return filtered;
          const next = [...filtered, msg];
          return next.length > MAX_LOCAL_MESSAGES ? next.slice(-MAX_LOCAL_MESSAGES) : next;
        });
        // Increment new-message badge if user is scrolled away. Skip a
        // button press (protocol §3.3) — it's suppressed from the default
        // feed render (see `displayMessages`), so counting it here would
        // show "N new" with nothing new to scroll to.
        if (messagesRef && msg.author !== walletAddress() && !displayViaButton(msg)) {
          const { scrollTop, scrollHeight, clientHeight } = messagesRef;
          if (scrollHeight - scrollTop - clientHeight >= SCROLL_NEAR_BOTTOM_PX) {
            setNewMsgCount((c) => c + 1);
          }
        }
        // Mark channel as read while viewing so unread badge doesn't appear.
        // Deferred to a microtask so the network request doesn't share the
        // current frame with the WS handler's reactive updates. Re-check
        // `authStatus()` inside the microtask so a logout-in-flight doesn't
        // sign the read-marker with a stale signer.
        if (authStatus() === 'ready') {
          const cid = props.channelId!;
          queueMicrotask(() => {
            if (authStatus() !== 'ready') return;
            getClient().markChannelRead(cid).catch(() => {});
          });
        }
      }
    }
  });
  onCleanup(wsCleanup);

  // Reactive channel subscription — keyed on the channel id ONLY.
  let prevChannelId: string | null = null;
  createEffect(() => {
    const id = props.channelId ? String(props.channelId) : null;
    if (prevChannelId) wsUnsubscribeChannels([prevChannelId]);
    if (id) {
      wsSubscribeChannels([id]);
      setTimeout(() => inputRef()?.focus(), 50);
    }
    prevChannelId = id;
  });

  // Remember the channel as this account's last one and mark it read — only
  // once its record is KNOWN for the active account (see channelRecordUsable),
  // and once per account+channel per visit. These used to fire the instant the
  // route named a channel id, so a route carried over from another account
  // (or a channel whose fetch failed / that this account can't see) was
  // persisted as the new account's `lastChannel` — which the Channels tab and
  // the bare `#/chat` route then reopened — and marked read under its signer.
  let markedFor: string | null = null;
  createEffect(() => {
    const cid = props.channelId;
    const me = walletAddress();
    if (!cid || !me || authStatus() !== 'ready' || !channelRecordUsable()) return;
    // Not while a permalink jump is loading or detached: the viewer is not at
    // the live end. Tracked, so this runs once the view rejoins it (attach to
    // the tail, jump to present, or a jump that fell back to the newest page).
    if (jump()) return;
    const key = `${me}:${cid}`;
    if (markedFor === key) return;
    markedFor = key;
    setSetting('lastChannel', cid);
    // Deferred so the channel-switch click doesn't share a frame with the
    // network request + reactive cascade. Re-checks the account inside the
    // microtask so a switch/logout in flight never signs the read-marker for
    // the wrong wallet.
    queueMicrotask(() => {
      if (authStatus() !== 'ready' || walletAddress() !== me) return;
      try { getClient().markChannelRead(cid).catch(() => {}); }
      catch { /* SDK method may not exist on older builds */ }
    });
  });
  onCleanup(() => {
    if (prevChannelId) wsUnsubscribeChannels([prevChannelId]);
  });

  // Deduplicate and sort messages
  const allMessages = createMemo(() => {
    const seen = new Set<string>();
    // Guarded on `.loading`, not just `|| []` — `messages()` (Solid's
    // `createResource` value) keeps returning the PREVIOUS channel's resolved
    // rows while a switch's fetch is in flight; without this guard those rows
    // rendered under the NEW channel's header for the ~200-400ms of the fetch
    // (found in this port's audit — the cache write path was already correctly
    // guarded, but this render path wasn't; same fix belongs in web).
    // Detached jump window: only the window (`localMessages`) renders.
    const isDetached = detached();
    const apiMsgs = isDetached || messages.loading ? [] : (messages() || []);
    const local = localMessages();
    // Remove optimistic messages that now have a real counterpart (same author,
    // similar timestamp). Match against BOTH the API resource AND the real
    // (non-optimistic) messages already in localMessages — the real message can
    // arrive via the WS echo or the poll (into localMessages), not just the
    // resource, so checking apiMsgs alone left a duplicate until a full reload.
    const realMsgs = [...apiMsgs, ...local.filter((m) => !m._optimistic)];
    const filteredLocal = local.filter((lm) => {
      if (!lm._optimistic) return true;
      return !realMsgs.some((am) =>
        am.author === lm.author &&
        Math.abs(normalizeTs(am.timestamp) - normalizeTs(lm.timestamp)) < 10000,
      );
    });
    // localMessages first so in-place updates (delete, edit, react) applied to
    // the localMessages copy take priority in the dedup; cachedMessages last
    // (lowest priority) — it's already been reconciled against the fetch
    // above by the merge effect, but local/api still win on anything newer
    // than that reconciliation (a WS edit landing mid-fetch, e.g.).
    const combined = [...filteredLocal, ...apiMsgs, ...(isDetached ? [] : cachedMessages())];
    const deduped = combined.filter((msg) => {
      const id = msgIdToHex(msg.msg_id);
      if (!id || seen.has(id)) return false;
      seen.add(id);
      return true;
    });
    deduped.sort((a, b) => normalizeTs(a.timestamp) - normalizeTs(b.timestamp));
    return deduped;
  });

  // Persist the live, merged view (not just the raw fetch — this captures
  // WS-applied edits/deletes/reactions too, since `allMessages()` is the
  // full union). Debounced: an undebounced write would re-serialize the
  // whole conversation on every single WS message.
  //
  // Captures BOTH the channel id and a SNAPSHOT of the message list at
  // SCHEDULE time (synchronously, inside this effect, which re-runs on
  // every `allMessages()`/`channelId`/`loading` change) into
  // `pendingPersist`, and the timeout/flush/cleanup paths write ONLY from
  // that captured snapshot — never re-reading live props/signals at fire
  // time. Ported from web after that exact mistake there: reading
  // `props.channelId`/`allMessages()` INSIDE the `setTimeout` callback (at
  // FIRE time, a full second later) let a channel switch within the
  // debounce window write the OLD channel's content under the NEW
  // channel's cache key — reachable by simply switching channels quickly,
  // no slow network needed, and the `onCleanup` unmount flush hit it on
  // EVERY navigation (by the time a route disposes this component,
  // `props.channelId` already reads `null`).
  //
  // Also gated on `messages.loading` — read unconditionally every run so
  // it stays tracked — for the SAME reason the merge effect above is:
  // `allMessages()` transitively includes `messages()`, which retains the
  // PREVIOUS channel's value while a new fetch is in flight. Arming a new
  // pending write is skipped while loading; this effect re-runs once
  // loading flips back to false, at which point `allMessages()` (re-read
  // fresh on that run) is guaranteed to reflect the CURRENT channel. Do
  // NOT add a `channel_id`-based content filter here either — same
  // reasoning as the merge effect above.
  //
  // `wallet` and `nodeUrl` are captured into `pendingPersist` alongside the
  // channel id, for the same reason the id itself is: an in-place account
  // handover or (in principle, though unreachable today — `NodeSelector`
  // reloads the app) a node switch inside the 1s debounce window must not
  // let a write armed under the OLD identity land under the NEW one's
  // `messageCache.ts` scope key once the timer fires. `writePending` bails
  // rather than writes if either moved between arm and fire time.
  let persistTimer: ReturnType<typeof setTimeout> | null = null;
  let pendingPersist: { channelId: number; wallet: string | null; nodeUrl: string; snapshot: any[] } | null = null;
  const writePending = () => {
    if (!pendingPersist) return;
    const { channelId, wallet, nodeUrl, snapshot } = pendingPersist;
    pendingPersist = null;
    if (walletAddress() !== wallet) return;
    writeCachedMessages('ch', channelId, snapshot, nodeUrl);
  };
  const flushCachePersist = () => {
    if (persistTimer) { clearTimeout(persistTimer); persistTimer = null; }
    writePending();
  };
  createEffect(() => {
    const channelId = props.channelId;
    const snapshot = allMessages(); // always read — keeps this effect's
    const loading = messages.loading; // tracking complete regardless of
    const isDetached = detached();      // which branch below runs.
    if (persistTimer) clearTimeout(persistTimer);
    // A channel switch mid-debounce would otherwise silently drop the
    // PREVIOUS channel's still-unwritten snapshot (about to be overwritten
    // below) — flush it first so a switch loses at most nothing, rather
    // than up to a full debounce window's worth of state.
    if (pendingPersist && pendingPersist.channelId !== channelId) writePending();
    if (!channelId) { pendingPersist = null; return; }
    // Don't arm a write while the resource is between channels — this run
    // will fire again the moment `loading` flips back to `false`, at
    // which point `allMessages()` (re-read fresh on that run) is
    // guaranteed to reflect the CURRENT channel.
    if (loading) return;
    // A jump window is a slice of old history, not the channel's recent
    // snapshot — persisting it would seed the next open with a far-away island.
    if (isDetached) return;
    pendingPersist = { channelId, wallet: walletAddress(), nodeUrl: getCurrentNodeUrl(), snapshot };
    persistTimer = setTimeout(writePending, 1000);
  });
  onCleanup(flushCachePersist);
  if (typeof document !== 'undefined') {
    const onVisChange = () => { if (document.visibilityState === 'hidden') flushCachePersist(); };
    document.addEventListener('visibilitychange', onVisChange);
    onCleanup(() => document.removeEventListener('visibilitychange', onVisChange));
  }

  // Messages actually rendered. Always excludes button-press messages
  // (via_button: true) from the default feed — frontend spec §6.1.3: "the
  // user only wants to see the bot's reply, not their own tap." `allMessages`
  // stays the unfiltered source of truth (reply-preview lookups, edit
  // prefill, scroll-to-message all still need to resolve ANY message by id).
  // When header search is open and the query is non-empty, ALSO filters by
  // case-insensitive substring match against the decoded payload content —
  // note this means search itself cannot surface a hidden press, which is
  // intentional: a compliant client's search over the default feed is a
  // different surface than the moderation/permalink views the spec requires
  // to render every message unconditionally; this in-page quick-search is
  // the former, not the latter.
  // A button-press message (via_button) is suppressed from the default feed
  // render below — but a permalink/share-link (`?msg=`) MUST still be able
  // to land on one (frontend spec §6.1.3: "Search results, permalinks, and
  // any moderation/report view MUST render every message unconditionally").
  // The deep-link effect further down sets this to the target hex id while
  // it's actively trying to resolve `?msg=<hex>`.
  const [deepLinkPinnedId, setDeepLinkPinnedId] = createSignal<string | null>(null);
  // Button-suppressed but NOT search-filtered — the stranding-recovery
  // effect below needs this distinction: a search with zero matches must
  // still show the "no matches" empty state, but a page that's entirely
  // via_button presses (independent of search) must not strand pagination.
  const viaButtonFilteredMessages = createMemo(() => {
    const pinned = deepLinkPinnedId();
    return allMessages().filter((msg) => !displayViaButton(msg) || msgIdToHex(msg.msg_id) === pinned);
  });
  const displayMessages = createMemo(() => {
    const all = viaButtonFilteredMessages();
    if (!searchOpen()) return all;
    const q = searchQuery().trim().toLowerCase();
    if (!q) return all;
    return all.filter((msg) => {
      try {
        const text = getPayloadContent(msg.payload) || '';
        return text.toLowerCase().includes(q);
      } catch {
        return false;
      }
    });
  });

  // `via_button` carries NO server-side authority (protocol §3.3 — any
  // wallet can set it on an ordinary message), so a loaded page that's
  // entirely button-presses is directly attacker-reachable: post enough of
  // them and `viaButtonFilteredMessages()` goes empty while `allMessages()`
  // isn't. `.chat-messages` then has no rendered children, so `scrollHeight
  // === clientHeight` and the scroll-driven `handleScroll` pagination
  // (`loadOlderMessages`'s only other caller besides the deep-link effect)
  // can never fire — the channel would otherwise render permanently blank.
  // Drive recovery from here instead of from a scroll event that can't
  // happen; capped so a very long, entirely-suppressed run can't turn into
  // unbounded background fetching — beyond the cap this falls through to
  // the ordinary empty-state fallback below. (`strandedRecoverAttempts`
  // itself is declared up near `hasMoreOlder`/`loadingOlder` — see that
  // declaration's comment for why.)
  const MAX_STRANDED_RECOVER = 10;
  createEffect(() => {
    if (viaButtonFilteredMessages().length === 0 && allMessages().length > 0
        && hasMoreOlder() && !loadingOlder()) {
      if (strandedRecoverAttempts() < MAX_STRANDED_RECOVER) {
        setStrandedRecoverAttempts((n) => n + 1);
        loadOlderMessages();
      }
    } else if (viaButtonFilteredMessages().length > 0) {
      setStrandedRecoverAttempts(0);
    }
  });

  // Resolve profiles for all unique authors
  createEffect(() => {
    const msgs = allMessages();
    const authors = new Set(msgs.map((m) => m.author));
    // Read `profiles()` via `untrack` so the effect only re-runs when the
    // message list changes — not on every individual setProfiles() resolve.
    // Without this, resolving N authors would re-iterate the full list N
    // times, an O(N²) feedback loop on every channel switch.
    untrack(() => {
      const have = profiles();
      authors.forEach((addr) => {
        if (!have.has(addr)) {
          resolveProfile(addr).then((p) => {
            setProfiles((prev) => {
              const next = new Map(prev);
              next.set(addr, p);
              return next;
            });
          });
        }
      });
    });
  });

  const getProfile = (addr: string) => profiles().get(addr);

  const displayName = (addr: string) => {
    const p = getProfile(addr);
    return p?.display_name || `${addr.slice(0, 8)}...${addr.slice(-4)}`;
  };

  /** Lookup map: hex msg_id -> message object. */
  const msgById = createMemo(() => {
    const map = new Map<string, any>();
    for (const msg of allMessages()) map.set(msgIdToHex(msg.msg_id), msg);
    return map;
  });

  /** Resolve a reply reference. */
  const resolveReply = (msg: any): { author: string; content: string; msgId: string } | null => {
    if (msg.reply_to_preview?.author) {
      return {
        author: msg.reply_to_preview.author,
        content: msg.reply_to_preview.content_preview || '...',
        msgId: msgIdToHex(msg.reply_to_preview.msg_id),
      };
    }
    const replyHex = getReplyToHex(msg);
    if (!replyHex) return null;
    const original = msgById().get(replyHex);
    if (original) {
      const content = getPayloadContent(original.payload);
      return {
        author: original.author,
        content: content.length > 100 ? content.slice(0, 100) + '...' : content,
        msgId: replyHex,
      };
    }
    return { author: '...', content: '(original message not loaded)', msgId: replyHex };
  };

  // Incremental poll fallback every 15s — fetch only new messages since the latest known msg_id
  let pollTimer: ReturnType<typeof setInterval> | null = null;
  const pollNewMessages = async () => {
    const channelId = props.channelId;
    if (!channelId) return;
    // Skip poll when WebSocket is connected — WS delivers messages in real
    // time, so polling would just produce duplicates (v1.15.1 fix).
    if (wsConnected()) return;
    // Detached: forward paging is scroll-driven; a poll `after` the window's
    // last row would silently grow it towards the tail.
    if (detached()) return;
    const msgs = allMessages();
    if (msgs.length === 0) return;
    // Find the latest REAL message (skip optimistic ones with 'local-' ids)
    let latestMsgId: string | null = null;
    for (let i = msgs.length - 1; i >= 0; i--) {
      const id = msgIdToHex(msgs[i].msg_id);
      if (id && !id.startsWith('local-')) { latestMsgId = id; break; }
    }
    if (!latestMsgId) return;
    const walletAtStart = walletAddress();
    try {
      const client = getClient();
      const resp = await client.getChannelMessages(channelId, 50, undefined, latestMsgId);
      // Channel-switch race guard: drop poll results if the user moved on
      // mid-fetch, otherwise we'd land them in the wrong channel's state.
      // An account switch mid-fetch must not land A's page in B's view.
      if (props.channelId !== channelId || walletAddress() !== walletAtStart) return;
      // A jump started while the poll was in flight owns `localMessages` now.
      if (jump()) return;
      // Defensive: hard-cap at 50 in case the server returns more than asked.
      const incoming = (resp.messages || []).slice(0, 50);
      if (incoming.length > 0) {
        setLocalMessages((prev) => {
          // Dedup: only add messages not already in localMessages
          const existingIds = new Set(prev.map((m) => msgIdToHex(m.msg_id)));
          const newMsgs = incoming.filter((m: any) => !existingIds.has(msgIdToHex(m.msg_id)));
          if (newMsgs.length === 0) return prev;
          const next = [...prev, ...newMsgs];
          return next.length > MAX_LOCAL_MESSAGES ? next.slice(-MAX_LOCAL_MESSAGES) : next;
        });
      }
    } catch { /* poll failure is non-critical */ }
  };
  createEffect(() => {
    if (pollTimer) clearInterval(pollTimer);
    if (props.channelId) pollTimer = setInterval(pollNewMessages, 15000);
  });
  onCleanup(() => { if (pollTimer) clearInterval(pollTimer); });

  // Auto-scroll only when new messages arrive and user is near bottom
  createEffect(() => {
    const jumping = jump() !== null; // tracked; always null in the normal flow
    if (messages.loading) return;
    const msgs = allMessages();
    const count = msgs.length;
    // A permalink jump owns the scroll position (it lands on the target, and
    // a detached window must not follow appended pages to the bottom).
    if (jumping || jumpLanding) { prevMsgCount = count; initialLoad = false; return; }
    if (count === 0 || count === prevMsgCount) { prevMsgCount = count; return; }
    const wasMore = count > prevMsgCount;
    const isFirst = initialLoad;
    prevMsgCount = count;
    initialLoad = false;
    if (!wasMore && !isFirst) return;

    if (isFirst) {
      const scrollToEnd = () => {
        if (!messagesRef) return;
        const divider = messagesRef.querySelector('.unread-divider') as HTMLElement | null;
        if (divider) {
          messagesRef.scrollTop = Math.max(0, divider.offsetTop - 8);
        } else {
          messagesRef.scrollTop = messagesRef.scrollHeight;
        }
      };
      setTimeout(() => {
        scrollToEnd();
        if (messagesRef) {
          const imgs = messagesRef.querySelectorAll('img');
          let pending = 0;
          imgs.forEach((img) => {
            if (!img.complete) {
              pending++;
              img.addEventListener('load', () => { pending--; if (pending <= 0) scrollToEnd(); }, { once: true });
              img.addEventListener('error', () => { pending--; if (pending <= 0) scrollToEnd(); }, { once: true });
            }
          });
          setTimeout(scrollToEnd, 300);
        }
      }, 0);
    } else {
      setTimeout(() => {
        if (!messagesRef) return;
        const { scrollTop, scrollHeight, clientHeight } = messagesRef;
        if (scrollHeight - scrollTop - clientHeight < SCROLL_NEAR_BOTTOM_PX) {
          messagesRef.scrollTo({ top: messagesRef.scrollHeight, behavior: 'smooth' });
        }
      }, 0);
    }
  });

  // Permalink consumer (spec 06 §6.5, plan §6.1). The route's `?msg=` is read
  // only from `route().permalink` — the SDK's `parsePermalink` result — so a
  // malformed or hostile link silently opens the channel as normal. ONE
  // `around` fetch replaces the old "paginate back up to N pages" loop.
  //
  // Keyed by (channelId, target) so leaving the channel and returning to the
  // same `?msg=` jumps again instead of silently no-oping.
  let deepLinkSatisfiedKey: string | null = null;
  const idOf = (m: any) => msgIdToHex(m.msg_id);

  /** Drop all jump state (channel switch, link removed, unmount). */
  const resetJump = () => {
    jumpToken++;
    jumpLanding = false;
    jumpBufferDropped = false;
    batch(() => {
      setJump(null);
      setJumpHasMoreAfter(false);
      setLoadingNewer(false);
      setJumpBuffer([]);
      setJumpLiveIds(new Set<string>());
      setJumpNotice(null);
    });
  };
  onCleanup(() => { jumpToken++; clearPermalinkHighlight?.(); });

  /** Scroll to the newest message (or the unread divider) — the normal first
   *  paint, for when a jump falls back to the newest page. */
  const scrollToLatest = () => {
    setTimeout(() => {
      if (!messagesRef) return;
      const divider = messagesRef.querySelector('.unread-divider') as HTMLElement | null;
      messagesRef.scrollTop = divider ? Math.max(0, divider.offsetTop - 8) : messagesRef.scrollHeight;
    }, 0);
  };

  // Flash-then-persist highlight for a permalink target (plan §6.1 step 4):
  // the usual flash plus an accent bar that stays until the user first
  // scrolls / taps / presses a key in the message list, or 10 s pass. A reply-jump keeps the plain flash.
  const PERMALINK_HIGHLIGHT_MS = 10_000;
  let clearPermalinkHighlight: (() => void) | null = null;
  const highlightPermalink = (el: HTMLElement) => {
    clearPermalinkHighlight?.();
    el.classList.add('message-highlight', 'message-permalink');
    const flash = setTimeout(() => el.classList.remove('message-highlight'), 1500);
    const container = messagesRef;
    const events = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const;
    const clear = () => {
      clearTimeout(flash);
      clearTimeout(timer);
      el.classList.remove('message-permalink');
      for (const e of events) container?.removeEventListener(e, clear);
      if (clearPermalinkHighlight === clear) clearPermalinkHighlight = null;
    };
    const timer = setTimeout(clear, PERMALINK_HIGHLIGHT_MS);
    // Registered on the next tick so the click that opened the link does not
    // clear it immediately.
    setTimeout(() => { if (clearPermalinkHighlight === clear) for (const e of events) container?.addEventListener(e, clear, { passive: true }); }, 0);
    clearPermalinkHighlight = clear;
  };

  /** Centre the target and highlight it once rendered (no-op if it never renders). */
  const landOnTarget = (target: string, token: number) => {
    jumpLanding = true;
    // The landing IS the first paint: a newest page resolving later must not
    // run the "scroll to bottom / unread divider" first-load scroll over it.
    initialLoad = false;
    setTimeout(() => {
      jumpLanding = false;
      if (token !== jumpToken || !messagesRef) return;
      const el = messagesRef.querySelector(`[data-msg-id="${CSS.escape(target)}"]`) as HTMLElement | null;
      if (!el) return;
      el.scrollIntoView({ block: 'center' });
      highlightPermalink(el);
      // Late-loading images above the target shift it — re-centre once, unless
      // the user has already started moving (which cleared the highlight).
      setTimeout(() => {
        if (token === jumpToken && el.classList.contains('message-permalink')) el.scrollIntoView({ block: 'center' });
        // A window too short to scroll can never fire the scroll-driven pager.
        if (token === jumpToken && detached() && messagesRef
          && messagesRef.scrollHeight <= messagesRef.clientHeight + SCROLL_LOAD_OLDER_PX) void loadNewerMessages();
      }, 300);
    }, 0);
  };

  /** Fold a newest-page response (legacy node) into the view. */
  const mergeNewestPage = (rows: any[]) => {
    if (rows.length === 0) return;
    setLocalMessages((prev) => mergeWindowPage(prev, rows, 'newer', MAX_TOTAL_MESSAGES, idOf).rows);
  };

  const startJump = async (cid: number, target: string) => {
    resetJump();
    const token = jumpToken;
    const account = jumpAccountKey(walletAddress(), authStatus() === 'ready');
    // Every await below re-checks: same jump, same channel, same account.
    const stale = () => token !== jumpToken || props.channelId !== cid
      || jumpAccountKey(walletAddress(), authStatus() === 'ready') !== account;
    setJump({ channelId: cid, target, phase: 'loading' });
    let resp;
    try {
      resp = await getClient().getChannelMessages(cid, { around: target, limit: JUMP_WINDOW_LIMIT });
    } catch (e) {
      if (stale()) return;
      // Plan §9: tell "no access" apart from "channel no longer exists" via
      // the channel record (a private channel answers with its restricted
      // view, a deleted one 404s); offer Join only for a public channel.
      const status = httpStatusOf(e);
      let failure: JumpFailure = 'error';
      if (status === 403 || status === 404) {
        let record: Parameters<typeof classifyJumpFailure>[1];
        try {
          const detail = await getClient().getChannelDetail(cid);
          const ch = detail?.channel;
          record = ch && ch.channel_id === cid
            // Floor-aware, fail closed (privateInvite.ts): only an explicit
            // Public / ReadPublic type below the private namespace is joinable.
            ? { found: true, isPublic: !isInviteGatedChannel(ch.channel_type, cid) }
            : { found: false, status: null };
        } catch (e2) {
          record = { found: false, status: httpStatusOf(e2) };
        }
        if (stale()) return;
        failure = classifyJumpFailure(status, record);
      }
      setJump(null);
      if (failure === 'error') flashShareToast(t('permalink_load_failed'));
      else setJumpNotice(failure);
      scrollToLatest();
      return;
    }
    if (stale()) return;
    // Defensive cap, as for every other page.
    const rows = (resp.messages || []).slice(0, JUMP_WINDOW_LIMIT);
    const outcome = classifyAround({ target_found: resp.target_found, messages: rows }, target, idOf);
    if (outcome === 'found') {
      // `around` support implies the exact flags; absent → assume more and
      // let forward paging find the tail.
      const more = resp.has_more_after !== false;
      // Set before the batch: its effects flush when it ends, before
      // `landOnTarget` below runs.
      jumpLanding = true;
      initialLoad = false;
      batch(() => {
        // REPLACE the view with the window. Every other row the view held
        // (live messages, unconfirmed sends, older pages) is held back with
        // the live buffer — uncapped, `localMessages` is already bounded —
        // and restored on return to the present; nothing is dropped.
        const held = holdBackRows(localMessages(), rows, idOf);
        setHasMoreOlder(moreBefore(resp));
        if (more) {
          setLocalMessages(rows);
          setJumpBuffer(held);
          setJumpHasMoreAfter(true);
          setJump({ channelId: cid, target, phase: 'detached' });
        } else {
          // The window already reaches the live tail: nothing to detach from.
          setLocalMessages([...rows, ...held]);
          setJump(null);
        }
      });
      landOnTarget(target, token);
      return;
    }
    // Both other outcomes served the newest page instead — the normal flow
    // already shows it. Only a legacy hit folds it in, so the target is
    // rendered even if the regular fetch has not resolved yet.
    const legacyHit = outcome === 'legacy' && rows.some((m) => idOf(m) === target);
    if (legacyHit) { jumpLanding = true; initialLoad = false; }
    batch(() => {
      if (legacyHit) mergeNewestPage(rows);
      setJump(null);
    });
    if (outcome === 'not-on-node') {
      // `target_found: false` — honest, not "not found" (plan §9).
      setJumpNotice('not-on-node');
      scrollToLatest();
      return;
    }
    // Pre-0.150.0 node ignored `around`: the old behaviour — land on the
    // target if it is in the newest page, else say we could not reach it.
    if (legacyHit) {
      landOnTarget(target, token);
    } else {
      flashShareToast(t('permalink_node_outdated'));
      scrollToLatest();
    }
  };

  /** Page forward from the window's newest row; re-attach at the live tail. */
  const loadNewerMessages = async () => {
    const j = jump();
    const channelId = props.channelId;
    if (!j || !detached() || !channelId || loadingNewer() || !jumpHasMoreAfter()) return;
    const rows = localMessages();
    let newestId: string | null = null;
    for (let i = rows.length - 1; i >= 0; i--) {
      const id = idOf(rows[i]);
      if (id && !id.startsWith('local-')) { newestId = id; break; }
    }
    if (!newestId) return;
    const token = jumpToken;
    const wallet = walletAddress();
    setLoadingNewer(true);
    try {
      const resp = await getClient().getChannelMessages(channelId, { after: newestId, limit: JUMP_PAGE_LIMIT });
      if (token !== jumpToken || props.channelId !== channelId || jump() !== j || walletAddress() !== wallet) return;
      const page = (resp.messages || []).slice(0, JUMP_PAGE_LIMIT);
      const more = moreAfter(resp, page.length, JUMP_PAGE_LIMIT);
      // Keep the row at the top of the viewport in place: trimming the old
      // end of the window would otherwise yank the content upwards.
      const anchor = topVisibleRow();
      const r = mergeWindowPage(localMessages(), page, 'newer', MAX_TOTAL_MESSAGES, idOf);
      batch(() => {
        setLocalMessages(r.rows);
        if (r.trimmed) setHasMoreOlder(true);
        if (more) setJumpHasMoreAfter(true);
        else attachToTail();
      });
      if (anchor) restoreAnchor(anchor);
    } catch {
      /* keep jumpHasMoreAfter so the next scroll retries */
    } finally {
      if (token === jumpToken) setLoadingNewer(false);
    }
  };

  /** The window met the live tail: merge the held-back live messages and
   *  resume the normal (bottom-anchored) flow. */
  const attachToTail = () => {
    // The buffer shed rows past its cap: the newest page fills them back in.
    if (jumpBufferDropped) void refetchMessages();
    jumpBufferDropped = false;
    batch(() => {
      const buffered = jumpBuffer();
      if (buffered.length > 0) {
        setLocalMessages((prev) => mergeWindowPage(prev, buffered, 'newer', MAX_TOTAL_MESSAGES + buffered.length, idOf).rows);
      }
      setJumpBuffer([]);
      setJumpLiveIds(new Set<string>());
      setJumpHasMoreAfter(false);
      setJump(null);
      setNewMsgCount(0);
    });
  };

  /** "Jump to present": drop the window and reload the newest page. */
  const jumpToPresent = () => {
    const cid = props.channelId;
    if (!cid) return;
    const buffered = jumpBuffer();
    resetJump();
    clearPermalinkHighlight?.();
    batch(() => {
      setLocalMessages(buffered);
      setHasMoreOlder(true);
      setNewMsgCount(0);
    });
    // The next settle of `allMessages()` is a first paint again (bottom /
    // unread divider) — see the auto-scroll effect.
    initialLoad = true;
    prevMsgCount = 0;
    // Drop `?msg=` so a reload does not jump back (no history entry).
    deepLinkSatisfiedKey = null;
    // No debounced / tab-hide flush may persist the just-replaced view (the
    // buffer alone, before the refetch lands) as the channel's cache.
    if (persistTimer) { clearTimeout(persistTimer); persistTimer = null; }
    pendingPersist = null;
    redirectNow(`/chat/${cid}`);
    void refetchMessages();
  };

  const topVisibleRow = (): { id: string; top: number } | null => {
    if (!messagesRef) return null;
    const box = messagesRef.getBoundingClientRect();
    for (const row of messagesRef.querySelectorAll('[data-msg-id]')) {
      const rect = (row as HTMLElement).getBoundingClientRect();
      if (rect.bottom > box.top) return { id: (row as HTMLElement).dataset.msgId || '', top: rect.top };
    }
    return null;
  };
  const restoreAnchor = (a: { id: string; top: number }) => {
    requestAnimationFrame(() => {
      if (!messagesRef || !a.id) return;
      const el = messagesRef.querySelector(`[data-msg-id="${CSS.escape(a.id)}"]`) as HTMLElement | null;
      if (el) messagesRef.scrollTop += el.getBoundingClientRect().top - a.top;
    });
  };

  /**
   * Leave a detached window without restoring it (link gone / account change).
   * `refetch: false` when the resource's own source (channel / auth / wallet)
   * changed too — it is already re-running, a second fetch would be wasted.
   */
  const dropWindowAndRefetch = (refetch = true) => {
    batch(() => {
      setLocalMessages([]);
      setHasMoreOlder(true);
    });
    initialLoad = true;
    prevMsgCount = 0;
    if (persistTimer) { clearTimeout(persistTimer); persistTimer = null; }
    pendingPersist = null;
    if (refetch) void refetchMessages();
  };

  // The account the current jump / notice was made for (`jumpAccountKey`).
  let jumpAccount: string | null = null;
  // Last NON-null wallet this effect saw, to tell an in-place switch between
  // two accounts (desktop's account switcher / disconnect handover, same rule
  // as `routeCarryover.isAccountChange`) apart from a session restore.
  let jumpLastWallet: string | null = null;
  // `${channelId}:${target}` of a link left behind by an in-place account
  // switch: it belonged to the previous account and is never jumped to as the
  // new one (the router moves the view to the neutral `/chat` route anyway).
  let jumpSuppressed: string | null = null;

  createEffect(() => {
    const channelAtEntry = props.channelId;
    const p = route().permalink;
    const target = p && p.kind === 'chat' && p.channelId === channelAtEntry ? p.msgId : null;
    // Tracked: an account change (incl. the session being restored after first
    // render: no wallet → wallet, auth → ready) RE-ARMS the jump — the old
    // window / in-flight request / notice was for the previous identity (a
    // pre-auth `around` on a private channel can 403), so it is dropped and
    // the link is jumped to again as the current account.
    //
    // Desktop: an in-place switch between two DIFFERENT wallets keeps this
    // view mounted (the router replaces `/chat/<id>?msg=` with the neutral
    // route a microtask later — routeCarryover.ts). That case is NOT re-armed:
    // the jump, its window, live buffer and notice are dropped, and the link
    // is never re-requested as the new account, so no window ever mixes rows
    // fetched for two accounts.
    const wallet = walletAddress() ?? null;
    const account = jumpAccountKey(wallet, authStatus() === 'ready');
    untrack(() => {
      const walletSwitched = isAccountChange(jumpLastWallet, wallet);
      if (wallet) jumpLastWallet = wallet;
      const j = jump();
      const accountChanged = jumpAccount !== null && jumpAccount !== account;
      if ((accountChanged || walletSwitched) && !j) setJumpNotice(null);
      // A jump belongs to one channel + target + account; leaving any ends it
      // (the channel switch / plain `#/chat/<id>` navigation reloads normally).
      if (j && (j.channelId !== channelAtEntry || j.target !== target || accountChanged || walletSwitched)) {
        const wasDetached = j.phase === 'detached' && j.channelId === channelAtEntry;
        resetJump();
        // Same channel, link dropped (e.g. the channel re-selected in the
        // sidebar) or replaced by another permalink: back to the present
        // first, so the old window never mixes with the newest page. On an
        // account change the resource is already refetching (its source
        // tracks wallet + auth), so only the window is dropped here.
        if (wasDetached) dropWindowAndRefetch(!(accountChanged || walletSwitched));
      }
      if (!target) {
        deepLinkSatisfiedKey = null;
        jumpSuppressed = null;
        setDeepLinkPinnedId(null);
        setJumpNotice(null);
        return;
      }
      const linkKey = `${channelAtEntry}:${target}`;
      if (walletSwitched) {
        clearPermalinkHighlight?.();
        setJumpNotice(null);
        jumpSuppressed = linkKey;
      }
      if (jumpSuppressed !== null && jumpSuppressed !== linkKey) jumpSuppressed = null;
      if (jumpSuppressed === linkKey) return;
      const key = `${account}:${linkKey}`;
      if (deepLinkSatisfiedKey === key) return;
      deepLinkSatisfiedKey = key;
      // Exempt the target from the via_button feed filter — a shared link to
      // a button press must still render (see `viaButtonFilteredMessages` above). Kept
      // set after landing so the row does not vanish mid-scroll.
      setDeepLinkPinnedId(target);
      jumpAccount = account;
      void startJump(channelAtEntry!, target);
    });
  });

  // Attach a picked/pasted file to the composer. On an encrypted channel the
  // bytes are sealed before upload (P5) and the per-file key rides in `descriptor`;
  // on a plaintext channel the file uploads as-is. Single path for every inline
  // attach/paste button so encryption is never accidentally skipped.
  const attachChatFile = async (file: File, filename?: string) => {
    try {
      if (isEncrypted()) {
        const named = filename && filename !== file.name
          ? new File([file], filename, { type: file.type }) : file;
        const desc = await encryptAndUploadFile(named);
        setAttachments((prev) => [...prev, {
          cid: desc.cid, mime_type: desc.mime, size_bytes: desc.size,
          filename: desc.name, descriptor: desc, previewUrl: URL.createObjectURL(file),
        }]);
      } else {
        const result = await getClient().uploadMedia(file, filename || file.name);
        setAttachments((prev) => [...prev, {
          cid: result.cid, mime_type: file.type || 'application/octet-stream',
          size_bytes: result.size || file.size, filename: filename || file.name,
          thumbnail_cid: result.thumbnail_cid,
        }]);
      }
    } catch (err: any) {
      setSendError(uploadErrorText(err));
      setTimeout(() => setSendError(null), 6000);
    }
  };

  const handleSend = async () => {
    // Route to edit handler when in edit mode
    if (editingMsg()) { await handleEdit(); return; }

    const text = messageInput().trim();
    const atts = attachments();
    if ((!text && atts.length === 0) || !props.channelId) return;
    if (!getSigner() || !walletAddress()) { navigate('/wallet'); return; }
    // Never send into a channel whose record isn't known for this account:
    // the encrypt/plaintext branch and the membership it implies both depend
    // on it. Keep the draft so the user can simply retry.
    if (!channelRecordUsable()) {
      setSendError(t('chat_channel_info_loading'));
      setTimeout(() => setSendError(null), 6000);
      return;
    }

    setSending(true);
    setSendError(null);
    try {
      const client = getClient();
      const options: any = {};
      if (replyTo()) options.replyTo = replyTo()!.msgId;
      if (atts.length > 0) options.attachments = atts;
      // Merge mentions from two sources:
      //  1. raw @klv1... addresses present in the text (paste / power user)
      //  2. addresses chosen via the @-mention popover (display name resolved)
      const raw = text.match(/@(klv1[a-z0-9]{58})/g) ?? [];
      const merged = new Set([...pendingMentions(), ...raw.map((m) => m.slice(1))]);
      if (merged.size > 0) {
        options.mentions = Array.from(merged);
      }
      if (isEncrypted()) {
        // Encrypt the text under the channel epoch key. `'waiting'` means the key
        // isn't available yet (a non-mod member of a PRIVATE channel before a mod has
        // seeded/covered it). Attachments were encrypted before upload (P5) and ride
        // as `MediaDescriptor`s inside the ciphertext — the node sees only an opaque
        // CID. canEstablishKey(): any member may seed a PUBLIC channel.
        const media = atts.map((a) => a.descriptor).filter((d): d is NonNullable<typeof d> => !!d);
        const built = await buildEncryptedChannelMsg(props.channelId, canEstablishKey(), text, {
          replyTo: options.replyTo, mentions: options.mentions, media,
        }, encFloor(), coverHint());
        if (typeof built === 'string') {
          // 'waiting' (no key yet), 'rekeying' (a rotation finishing, ~2 min)
          // or 'node_problem' (this node cannot establish keys).
          setSendError(t(channelKeyWaitMessage(built)));
          setTimeout(() => setSendError(null), 6000);
          setSending(false);
          return; // keep the text so the user can retry once the key arrives
        }
        await client.sendMessageEnvelope(built);
      } else {
        await client.sendMessage(props.channelId, text, options);
      }

      // Optimistic: add message locally for instant display.
      //
      // We msgpack-encode a payload that mirrors the server's wire shape
      // (content + attachments + mentions + reply_to). Without the
      // encode step, `payload` was a plain string and
      // `getPayloadAttachments` returned [] — so an image / video send
      // showed an empty bubble (just a timestamp) until the user left
      // and re-opened the channel and the WS event repaired it.
      const addr = walletAddress() || '';
      // For encrypted channels the bubble renders from the decrypted display record
      // (`chanDisplays`), not the raw payload's plaintext attachments — so DON'T put
      // the (ciphertext-CID) attachments on the optimistic payload there; seed the
      // display directly with the decrypted media descriptors instead.
      const optimisticPayload = buildOptimisticChatPayload({
        content: text,
        attachments: isEncrypted() ? undefined : atts,
        mentions: options.mentions,
        replyTo: replyTo()?.msgId ?? null,
      });
      const localId = `local-${Date.now()}`;
      // Sending from a jump window: return to the present first, so the
      // optimistic bubble lands at the live tail, not under old history.
      if (detached()) jumpToPresent();
      setLocalMessages((prev) => [...prev, {
        msg_id: localId,
        author: addr,
        timestamp: Date.now(),
        payload: optimisticPayload,
        _optimistic: true,
      }]);
      if (isEncrypted()) {
        const media = atts.map((a) => a.descriptor).filter((d): d is NonNullable<typeof d> => !!d);
        setChanDisplays((prev) => ({ ...prev, [localId]: { kind: 'text', text, media: media.length > 0 ? media : undefined } }));
      }

      setMessageInput('');
      setReplyTo(null);
      setShowEmoji(false);
      revokePreviewUrls(atts);
      setAttachments([]);
      setPendingMentions([]);
    } catch (err: any) {
      console.error('sendMessage failed:', err);
      const msg = err?.message || String(err);
      setSendError(msg);
      // Auto-clear error after 6 seconds
      setTimeout(() => setSendError(null), 6000);
    } finally {
      setSending(false);
      // Focus after sending is cleared (textarea is no longer disabled)
      setTimeout(() => inputRef()?.focus(), 0);
    }
  };

  /**
   * Sends a button press (protocol §3.3): an ordinary signed message whose
   * content is the literal `command`, replying to `origin` and flagged
   * `via_button`. Branches on encryption exactly like `handleSend` above —
   * spec §6.1.3: "Private and encrypted channels. Buttons work there
   * unchanged" — only `content` is ever sealed, so a press needs the
   * channel's epoch key the same way a typed message does. Passed to
   * `MessageButtons` as `onPress`; it has no channel-crypto access itself.
   */
  const pressButton = async (
    origin: { channelId: number; msgId: string; author: string },
    command: string,
  ) => {
    const client = getClient();
    // Same gate as handleSend/handleEdit: until the record is known for this
    // account, canEstablishKey()/encFloor() read defaults (private → not mod,
    // floor 0), so a press could seed an epoch key or post below the floor.
    // Also refuse a press whose origin isn't the channel on screen.
    if (!channelRecordUsable() || origin.channelId !== props.channelId) {
      throw new Error(t('chat_channel_info_loading'));
    }
    if (isEncrypted()) {
      const built = await buildEncryptedChannelMsg(origin.channelId, canEstablishKey(), command, {
        replyTo: origin.msgId, mentions: [origin.author], viaButton: true,
      }, encFloor(), coverHint());
      if (typeof built === 'string') {
        throw new Error(t(channelKeyWaitMessage(built)));
      }
      await client.sendMessageEnvelope(built);
      return;
    }
    await client.pressButton(origin, command);
  };

  /** Everyone who has the channel key is gone: replace it, only after the user confirmed. */
  const handleCreateNewKey = async () => {
    const cid = props.channelId;
    const me = walletAddress();
    if (!cid || !channelRecordUsable()) return;
    if (!(await confirmDialog(t('channel_key_create_new_confirm')))) return;
    // The dialog was about THIS channel and account.
    if (props.channelId !== cid || walletAddress() !== me || !channelRecordUsable()) return;
    const started = await createNewChannelKey(cid, coverHint());
    if (!started && props.channelId === cid) {
      setSendError(t('channel_key_node_problem'));
      setTimeout(() => setSendError(null), 6000);
    }
  };

  const handleReply = (msg: any) => {
    const content = displayContent(msg);
    const preview = content.length > 80 ? content.slice(0, 80) + '...' : content;
    setReplyTo({ msgId: msgIdToHex(msg.msg_id), author: msg.author, preview });
    inputRef()?.focus();
  };

  const insertEmoji = (emoji: string) => {
    const el = inputRef();
    if (!el) return;
    const start = el.selectionStart ?? messageInput().length;
    const end = el.selectionEnd ?? start;
    const current = messageInput();
    setMessageInput(current.slice(0, start) + emoji + current.slice(end));
    // Restore cursor after emoji
    setTimeout(() => {
      el.focus();
      const pos = start + emoji.length;
      el.setSelectionRange(pos, pos);
    }, 0);
  };

  const scrollToMessage = (msgId: string) => {
    const el = document.querySelector(`[data-msg-id="${CSS.escape(msgId)}"]`) as HTMLElement | null;
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el.classList.add('message-highlight');
      setTimeout(() => el.classList.remove('message-highlight'), 1500);
    }
  };

  const cancelReply = () => setReplyTo(null);

  // An optimistic message still carries a `local-<ts>` placeholder id (its real
  // 32-byte msg_id hasn't echoed back yet). Editing/deleting/reacting to it would
  // hex-decode "local-…" → "Invalid hex string", and the failed edit could drop
  // the message from the view (data loss). Block these actions until it confirms.
  const isPending = (msg: any) => String(msg?.msg_id ?? '').startsWith('local-');

  const canEdit = (msg: any) =>
    isRegistered() &&
    msg.author === walletAddress() &&
    !msg.deleted &&
    !isPending(msg) &&
    // Encrypted-channel message edits are a later phase — disable editing on ANY
    // encrypted channel, private OR public-encrypted (P4), to avoid sending the new
    // text as plaintext. Was `!isPrivate()`, which only checked channel TYPE and both
    // missed public-encrypted channels entirely and shared isPrivate()'s fail-open-
    // while-loading gap; `isEncrypted()` is the fail-closed, already-correct check
    // (2026-08-02).
    !isEncrypted() &&
    (Date.now() - normalizeTs(msg.timestamp)) < EDIT_WINDOW_MS;

  const canDelete = (msg: any) =>
    isRegistered() && msg.author === walletAddress() && !msg.deleted && !isPending(msg);

  const startEdit = (msg: any) => {
    if (isPending(msg)) return; // unconfirmed message has no real msg_id to edit yet
    setEditingMsg({ msgId: msgIdToHex(msg.msg_id), content: getPayloadContent(msg.payload) });
    setMessageInput(getPayloadContent(msg.payload));
    inputRef()?.focus();
  };

  const cancelEdit = () => {
    setEditingMsg(null);
    setMessageInput('');
  };

  const handleEdit = async () => {
    const edit = editingMsg();
    const newContent = messageInput().trim();
    if (!edit || !newContent || !props.channelId) return;
    if (!channelRecordUsable()) {
      setSendError(t('chat_channel_info_loading'));
      setTimeout(() => setSendError(null), 6000);
      return;
    }
    // Edits are sent as PLAINTEXT and only offered on non-encrypted channels
    // (canEdit). If the record now says encrypted (edit started before it
    // resolved, or the channel changed), never send — leave edit mode and keep
    // the typed text in the composer so nothing is lost.
    if (isEncrypted()) {
      setEditingMsg(null);
      return;
    }
    setSending(true);
    setSendError(null);
    try {
      const client = getClient();
      await client.editMessage(props.channelId, edit.msgId, newContent);
      // Optimistic update — add/update in localMessages so it wins in dedup.
      // We rebuild the payload via msgpack so attachments, mentions, tags
      // and any other fields survive the edit visually; previously this
      // assigned a plain string to `payload`, which made
      // `getPayloadAttachments` return [] and the image/video would
      // disappear from the bubble until the server WS update repaired it.
      setLocalMessages((prev) => {
        const original = prev.find((m) => msgIdToHex(m.msg_id) === edit.msgId)
          ?? allMessages().find((m) => msgIdToHex(m.msg_id) === edit.msgId);
        const rewritten = original ? rewriteContentInPayload(original.payload, newContent) : null;
        const newPayload = rewritten ?? newContent; // fall back to plain text if re-encode fails
        const updates = { payload: newPayload, edited: true, last_edited_at: Date.now() };
        const exists = prev.some((m) => msgIdToHex(m.msg_id) === edit.msgId);
        if (exists) return prev.map((m) => msgIdToHex(m.msg_id) === edit.msgId ? { ...m, ...updates } : m);
        return original ? [...prev, { ...original, ...updates }] : prev;
      });
      setEditingMsg(null);
      setMessageInput('');
    } catch (err: any) {
      // Surface the failure in the existing send-error banner so the user
      // gets feedback instead of a silent no-op. Previously this only
      // logged to console.warn, which is why edit failures in Modern
      // (where the only edit affordance is the right-click menu) felt
      // like the click did nothing at all.
      console.error('editMessage failed:', err);
      setSendError(err?.message || 'Edit failed');
      setTimeout(() => setSendError(null), 6000);
    } finally { setSending(false); }
  };

  const handleDelete = async (msg: any) => {
    if (!props.channelId) return;
    if (isPending(msg)) return; // can't delete an unconfirmed (local-) message
    if (!(await confirmDialog(t('chat_delete_confirm')))) return;
    try {
      const client = getClient();
      await client.deleteMessage(props.channelId, msgIdToHex(msg.msg_id));
      // Optimistic update — add/update in localMessages so it wins in dedup
      setLocalMessages((prev) => {
        const id = msgIdToHex(msg.msg_id);
        const exists = prev.some((m) => msgIdToHex(m.msg_id) === id);
        if (exists) return prev.map((m) => msgIdToHex(m.msg_id) === id ? { ...m, deleted: true } : m);
        return [...prev, { ...msg, deleted: true }];
      });
    } catch (e) {
      console.warn('Delete message failed:', e);
    }
  };

  // Track own reactions for highlighting
  const [ownReactions, setOwnReactions] = createSignal<Map<string, Set<string>>>(new Map());
  const hasOwnReaction = (msgId: string, emoji: string): boolean => {
    return ownReactions().get(msgId)?.has(emoji) ?? false;
  };

  const handleReact = async (msg: any, emoji: string) => {
    if (!props.channelId || !walletAddress()) return;
    if (isPending(msg)) return; // can't react to an unconfirmed (local-) message
    try {
      const client = getClient();
      await client.reactToMessage(props.channelId, msgIdToHex(msg.msg_id), emoji);
      // Optimistic update — increment reaction count locally
      const id = msgIdToHex(msg.msg_id);
      const updateReactions = (m: any) => {
        const reactions = { ...(m.reactions || {}) };
        reactions[emoji] = (reactions[emoji] || 0) + 1;
        return { ...m, reactions };
      };
      setLocalMessages((prev) => {
        const exists = prev.some((m) => msgIdToHex(m.msg_id) === id);
        if (exists) return prev.map((m) => msgIdToHex(m.msg_id) === id ? updateReactions(m) : m);
        return [...prev, updateReactions(msg)];
      });
      // Track own reaction for badge highlighting
      setOwnReactions((prev) => {
        const next = new Map(prev);
        const set = new Set(next.get(id) || []);
        set.add(emoji);
        next.set(id, set);
        return next;
      });
    } catch (e) {
      console.warn('React to message failed:', e);
    }
  };

  return (
    <div class="chat-view">
      <Show
        when={props.channelId}
        fallback={<div class="chat-empty"><p>{t('chat_no_channel')}</p></div>}
      >
        {/* Channel header bar */}
        <Show when={isModernStyle()} fallback={
          <div class="channel-bar">
            <Show when={pinnedMessages() && pinnedMessages()!.length > 0}>
              <span class="pinned-info">
                <span class="pinned-icon">📌</span>
                <span class="pinned-count">{pinnedMessages()!.length} {t('channel_pins')}</span>
              </span>
            </Show>
            <button class="channel-settings-btn" onClick={() => navigate(`/chat/${props.channelId}/settings`)} title={t('channel_settings')}>⚙</button>
          </div>
        }>
          <div class="channel-bar">
            <button class="channel-back-btn content-back-btn" onClick={() => showMobileList()}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 12H5"/><polyline points="12 19 5 12 12 5"/></svg>
            </button>
            <Show when={!searchOpen()} fallback={
              <div class="channel-bar-search">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
                <input
                  ref={(el: HTMLInputElement) => setTimeout(() => el?.focus(), 30)}
                  class="channel-search-input"
                  type="text"
                  placeholder={t('chat_search_placeholder')}
                  value={searchQuery()}
                  onInput={(e) => setSearchQuery(e.currentTarget.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') { setSearchOpen(false); setSearchQuery(''); }
                  }}
                />
                <button class="channel-action-btn" title={t('cancel')}
                  onClick={() => { setSearchOpen(false); setSearchQuery(''); }}>
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
                </button>
              </div>
            }>
              <div class="channel-bar-info" onClick={() => navigate(`/chat/${props.channelId}/settings`)}>
                <div class="channel-bar-avatar">
                  <Show
                    when={channelInfo()?.channel?.logo_cid}
                    fallback={<span>{(channelInfo()?.channel?.display_name || 'C').slice(0, 1).toUpperCase()}</span>}
                  >
                    <img class="channel-bar-avatar-img" src={getClient().getMediaUrl(channelInfo()!.channel!.logo_cid!)} alt="" />
                  </Show>
                </div>
                <div class="channel-bar-text">
                  <div class="channel-bar-title">{channelInfo()?.channel?.display_name || channelInfo()?.channel?.slug || `Channel #${props.channelId}`}</div>
                  <div class="channel-bar-meta">
                    <span class="channel-bar-members">{t('chat_member_count', { count: channelInfo()?.member_count || '?' })}</span>
                    <Show when={isEncrypted()}>
                      <span class="channel-bar-encrypted" title={isPrivate() ? t('channel_encrypted_private') : t('channel_encrypted_public')}>
                        🔒 {isPrivate() ? t('channel_encrypted_private') : t('channel_encrypted_public')}
                      </span>
                    </Show>
                  </div>
                </div>
              </div>
            </Show>
            <Show when={!searchOpen()}>
              <div class="channel-bar-actions">
                <button class="channel-action-btn" title={t('nav_search')} onClick={() => setSearchOpen(true)}>
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
                </button>
                <button class="channel-action-btn" onClick={() => navigate(`/chat/${props.channelId}/settings`)} title={t('channel_settings')}>
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="5" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="12" cy="19" r="1.5"/></svg>
                </button>
              </div>
            </Show>
          </div>
        </Show>

        <div class="chat-messages-wrap" style="position:relative; flex:1; display:flex; flex-direction:column; overflow:hidden">
          <Show when={floatingDate()}>
            <div class="chat-date-float">
              <span class="date-separator-label">{floatingDate()}</span>
            </div>
          </Show>
        <div class="chat-messages" ref={messagesRef} onScroll={handleScroll}>
          <Show
            // During an active search, gate on the search-filtered list — a
            // genuine "no matches" must still show that empty state.
            // Otherwise, stay "shown" (rendering nothing, which is fine — the
            // effect above drives recovery without needing a scroll event)
            // only while recovery is actually still possible: there's more
            // older history to fetch AND we haven't exhausted the attempt
            // cap. `hasMoreOlder() === false` means every message in this
            // channel is already loaded and they're all suppressed presses —
            // no further fetch will ever change that, so this must fall
            // through to the empty-state text instead of looping the
            // condition true forever (`strandedRecoverAttempts` only
            // increments inside the `hasMoreOlder()` branch of the effect
            // above, so without this check it would stay under the cap, and
            // thus "shown", forever).
            when={searchOpen() && searchQuery().trim()
              ? displayMessages().length > 0
              : viaButtonFilteredMessages().length > 0
                || (allMessages().length > 0 && hasMoreOlder() && strandedRecoverAttempts() < MAX_STRANDED_RECOVER)}
            fallback={<div class="chat-empty"><p>{searchOpen() && searchQuery().trim() ? t('chat_search_no_matches') : t('chat_no_messages')}</p></div>}
          >
            <For each={displayMessages()}>
              {(msg, index) => {
                const msgs = displayMessages();
                const prevMsg = index() > 0 ? msgs[index() - 1] : null;
                const currentDate = getDateLabel(msg.timestamp);
                const prevDate = prevMsg ? getDateLabel(prevMsg.timestamp) : null;
                const showDateSep = currentDate !== prevDate;
                const reply = resolveReply(msg);
                const prof = () => getProfile(msg.author);
                const isOwn = msg.author === walletAddress();
                const isContinuation = !showDateSep && !reply && prevMsg
                  && prevMsg.author === msg.author
                  && !prevMsg.deleted && !msg.deleted
                  && (Math.abs(normalizeTs(msg.timestamp) - normalizeTs(prevMsg.timestamp)) < GROUP_WINDOW_MS);

                const readTs = lastReadTs();
                const msgTs = normalizeTs(msg.timestamp);
                const prevMsgTs = prevMsg ? normalizeTs(prevMsg.timestamp) : 0;
                const showUnreadDivider = readTs !== null && msgTs > readTs && (prevMsgTs <= readTs || !prevMsg) && !isOwn;
                const msgHex = msgIdToHex(msg.msg_id);
                // Highlight bubbles where the viewer (wallet address) is @-mentioned
                // — but skip own messages so self-mentions don't light up.
                const viewerAddr = walletAddress();
                const mentionedHere = !isOwn && !msg.deleted && !msg.muted && !!viewerAddr
                  && getPayloadMentions(msg.payload).includes(viewerAddr);

                return (
                  <>
                    <Show when={showUnreadDivider}>
                      <div class="unread-divider"><span class="unread-divider-label">{t('chat_new_messages')}</span></div>
                    </Show>
                    <Show when={showDateSep}>
                      <div class="date-separator"><span class="date-separator-label">{currentDate}</span></div>
                    </Show>
                    <Show when={isModernStyle()} fallback={
                      /* ---------- CLASSIC / OTHER STYLES ---------- */
                      <div
                        class={`message ${isOwn ? 'own' : ''} ${msg.deleted ? 'deleted' : ''} ${msg.muted ? 'muted' : ''} ${isContinuation ? 'continuation' : ''} ${mentionedHere ? 'mentioned' : ''}`}
                        data-msg-id={msgHex}
                        title={mentionedHere ? t('chat_mention_you') : undefined}
                        onContextMenu={(e) => { e.preventDefault(); openUserMenu(e.clientX, e.clientY, msg.author, msgHex); }}
                        onTouchStart={(e) => handleTouchStart(e, msg)} onTouchEnd={cancelLongPress} onTouchMove={cancelLongPress}
                      >
                        <Show when={reply && !msg.deleted}>
                          <div class="reply-preview" onClick={() => scrollToMessage(reply!.msgId)}>
                            <span class="reply-preview-author">{displayName(reply!.author)}</span>
                            <span class="reply-preview-text">{reply!.content}</span>
                          </div>
                        </Show>
                        <Show when={!isContinuation}>
                          <div class="message-header">
                            <Show when={prof()?.avatar_cid} fallback={
                              <span class="msg-avatar-placeholder">{(prof()?.display_name || msg.author).slice(0, 2).toUpperCase()}</span>
                            }>
                              <img class="msg-avatar" src={avatarUrl(prof()!.avatar_cid!)} alt="" />
                            </Show>
                            <span class="message-author" onClick={() => navigate(`/user/${msg.author}`)}>{displayName(msg.author)}</span>
                            <Show when={prof()?.verified}><span class="msg-verified">✓</span></Show>
                            {/* Beside the verified badge, never merged with it:
                                verified is paid + on-chain, bot is free and
                                self-declared. Shown for every bot, verified or
                                not — an unverified bot is the one most worth
                                labelling. */}
                            <BotBadge isBot={prof()?.is_bot} />
                            <span class="message-time">{formatMessageTime(msg.timestamp)}<Show when={msg.edited}><span class="edited-indicator"> ({t('message_edited')})</span></Show></span>
                          </div>
                        </Show>
                        <Show when={!msg.deleted} fallback={<div class="message-body message-deleted-text">{t('message_deleted')}</div>}>
                          <Show when={!msg.muted || expandedMuted().has(msgHex)} fallback={
                            <div class="message-body message-muted-text" onClick={() => setExpandedMuted(prev => { const next = new Set(prev); next.add(msgHex); return next; })}>{t('message_muted_show')}</div>
                          }>
                            <div class="message-body"><FormattedText content={displayContent(msg)} attachments={displayAttachments(msg)} encryptedMedia={displayMedia(msg)} /></div>
                          </Show>
                        </Show>
                        <Show when={!msg.deleted && (!msg.muted || expandedMuted().has(msgHex))}>
                          <Show when={canPostHere()}>
                            <MessageButtons rows={displayButtons(msg)} channelId={props.channelId!} msgId={msgHex} author={msg.author} onPress={pressButton} />
                          </Show>
                        </Show>
                        <Show when={walletAddress() && !msg.deleted}>
                          <div class="msg-react-hover">
                            {['👍', '👎', '❤️', '🔥', '😂', '😮'].map((emoji) => (
                              <button class="react-hover-btn" onClick={() => handleReact(msg, emoji)}>{emoji}</button>
                            ))}
                          </div>
                        </Show>
                        <Show when={msg.reactions && Object.keys(msg.reactions).length > 0}>
                          <div class="message-reactions">
                            {Object.entries(msg.reactions as Record<string, number>).map(([emoji, count]) => (
                              <span class="reaction-badge">{emoji} {count}</span>
                            ))}
                          </div>
                        </Show>
                      </div>
                    }>
                      {/* ---------- MODERN STYLE ---------- */}
                      <div
                        class={`message-row ${isOwn ? 'own' : ''} ${msg.deleted ? 'deleted' : ''} ${msg.muted ? 'muted' : ''} ${isContinuation ? 'continuation' : ''}`}
                        data-msg-id={msgHex}
                        onContextMenu={(e) => { e.preventDefault(); openUserMenu(e.clientX, e.clientY, msg.author, msgHex); }}
                        onTouchStart={(e) => handleTouchStart(e, msg)} onTouchEnd={cancelLongPress} onTouchMove={cancelLongPress}
                      >
                        <Show when={!isOwn}>
                          <div class="message-avatar-col">
                            <Show when={!isContinuation}>
                              <Show when={prof()?.avatar_cid} fallback={
                                <div class="msg-avatar-placeholder" onClick={() => navigate(`/user/${msg.author}`)}>{(prof()?.display_name || msg.author).slice(0, 2).toUpperCase()}</div>
                              }>
                                <img class="msg-avatar" src={avatarUrl(prof()!.avatar_cid!)} alt="" onClick={() => navigate(`/user/${msg.author}`)} />
                              </Show>
                            </Show>
                          </div>
                        </Show>
                        <div
                          class={`message-bubble ${isOwn ? 'own' : ''} ${msg.deleted ? 'deleted' : ''} ${mentionedHere ? 'mentioned' : ''}`}
                          title={mentionedHere ? t('chat_mention_you') : undefined}
                        >
                          <Show when={reply && !msg.deleted}>
                            <div class="reply-preview" onClick={() => scrollToMessage(reply!.msgId)}>
                              <span class="reply-preview-author">{displayName(reply!.author)}</span>
                              <span class="reply-preview-text">{reply!.content}</span>
                            </div>
                          </Show>
                          <Show when={!isContinuation && !isOwn}>
                            <div class="message-header">
                              <span class="message-author" onClick={() => navigate(`/user/${msg.author}`)}>{displayName(msg.author)}</span>
                              <Show when={prof()?.verified}><span class="msg-verified">✓</span></Show>
                            {/* Beside the verified badge, never merged with it:
                                verified is paid + on-chain, bot is free and
                                self-declared. Shown for every bot, verified or
                                not — an unverified bot is the one most worth
                                labelling. */}
                            <BotBadge isBot={prof()?.is_bot} />
                            </div>
                          </Show>
                          <Show when={!msg.deleted} fallback={<div class="message-body message-deleted-text">{t('message_deleted')}</div>}>
                            <Show when={!msg.muted || expandedMuted().has(msgHex)} fallback={
                              <div class="message-body message-muted-text" onClick={() => setExpandedMuted(prev => { const next = new Set(prev); next.add(msgHex); return next; })}>{t('message_muted_show')}</div>
                            }>
                              <div class="message-body">
                                <FormattedText content={displayContent(msg)} attachments={displayAttachments(msg)} encryptedMedia={displayMedia(msg)} />
                                <span class="message-meta-inline">
                                  <Show when={msg.edited}><span class="edited-indicator">{t('message_edited')}</span></Show>
                                  <span class="message-time">{formatMessageTime(msg.timestamp)}</span>
                                </span>
                              </div>
                            </Show>
                          </Show>
                          <Show when={!msg.deleted && (!msg.muted || expandedMuted().has(msgHex))}>
                            <Show when={canPostHere()}>
                              <MessageButtons rows={displayButtons(msg)} channelId={props.channelId!} msgId={msgHex} author={msg.author} onPress={pressButton} />
                            </Show>
                          </Show>
                          <Show when={msg.reactions && Object.keys(msg.reactions).length > 0}>
                            <div class="message-reactions">
                              {Object.entries(msg.reactions as Record<string, number>).map(([emoji, count]) => (
                                <button class={`reaction-badge ${hasOwnReaction(msgHex, emoji) ? 'reaction-own' : ''}`}
                                  onClick={() => walletAddress() && handleReact(msg, emoji)} disabled={!walletAddress()}>
                                  <span class="reaction-emoji">{emoji}</span><span class="reaction-count">{count}</span>
                                </button>
                              ))}
                            </div>
                          </Show>
                        </div>
                      </div>
                    </Show>
                  </>
                );
              }}
            </For>
          </Show>
        </div>

        {/* Send error banner */}
        <Show when={sendError()}>
          <div class="send-error-banner" onClick={() => setSendError(null)}>
            {sendError()}
          </div>
        </Show>

        {/* Channel key state (node-arbitrated epochs): a rotation waits until
            its epoch is final (~2 min), or this node cannot establish keys. */}
        <Show when={isEncrypted() && props.channelId ? channelKeyStatus(props.channelId) : null}>
          {(s) => (
            <div class="broadcast-banner" role="status" aria-live="polite">
              <span class="broadcast-banner-text">
                {t(channelKeyWaitMessage(s()))}
              </span>
              <Show when={s() === 'key_elsewhere'}>
                <button class="broadcast-banner-btn" onClick={() => void handleCreateNewKey()}>
                  {t('channel_key_create_new')}
                </button>
              </Show>
            </div>
          )}
        </Show>

        {/* Devices that can't take the channel key until they update (protocol §8.1.6). */}
        <Show when={isEncrypted() && props.channelId != null && channelDevicesNeedingUpdate(props.channelId).members > 0}>
          <div class="broadcast-banner" role="status">
            <span class="broadcast-banner-text">{t('channel_member_devices_need_update', { count: channelDevicesNeedingUpdate(props.channelId!).members })}</span>
          </div>
        </Show>
        <Show when={isEncrypted() && props.channelId != null && channelDevicesNeedingUpdate(props.channelId).mine > 0}>
          <div class="broadcast-banner" role="status">
            <span class="broadcast-banner-text">{t('channel_own_devices_need_update', { count: channelDevicesNeedingUpdate(props.channelId!).mine })}</span>
          </div>
        </Show>

        {/* Broadcast (read-only) channel banner — shown to non-creator/non-mod
            members when channel_type is ReadPublic. Replaces the composer
            stack. Reactions on existing messages remain functional. */}
        <Show when={!canPostHere() && isBroadcastChannel()}>
          <div class="broadcast-banner" role="status" aria-live="polite">
            <span class="broadcast-banner-icon" aria-hidden="true">📢</span>
            <span class="broadcast-banner-text">{t('chat_broadcast_only')}</span>
          </div>
        </Show>

        {/* Edit mode indicator */}
        <Show when={canPostHere() && editingMsg()}>
          <div class="edit-indicator">
            <span class="edit-indicator-label">✏ {t('chat_edit_mode')}</span>
            <button class="edit-cancel" onClick={cancelEdit}>{t('chat_edit_cancel')}</button>
          </div>
        </Show>

        {/* Reply indicator */}
        <Show when={canPostHere() && replyTo() && !editingMsg()}>
          <div class="reply-indicator">
            <div class="reply-indicator-content">
              <span class="reply-indicator-author">{displayName(replyTo()!.author)}</span>
              <span class="reply-indicator-text">{replyTo()!.preview}</span>
            </div>
            <button class="reply-cancel" onClick={cancelReply}>✕</button>
          </div>
        </Show>

        {/* Media attachments */}
        <Show when={canPostHere() && walletAddress() && !editingMsg()}>
          <div class="chat-media-bar">
            <MediaUpload
              encrypted={isEncrypted()}
              attachments={attachments()}
              onAttach={(a) => setAttachments((prev) => [...prev, a])}
              onRemove={(i) => setAttachments((prev) => prev.filter((_, idx) => idx !== i))}
              disabled={sending() || !channelInfoResolved()}
            />
          </div>
        </Show>
          <Show when={showScrollBtn() && !detached()}>
            <button class="scroll-to-bottom-btn" onClick={() => { scrollToBottom(); setNewMsgCount(0); setShowScrollBtn(false); }}>
              <Show when={newMsgCount() > 0}><span class="scroll-badge">{newMsgCount()}</span></Show>
              <span class="scroll-arrow">↓</span>
            </button>
          </Show>
          {/* Permalink jump (spec 06 §6.5): the single `around` fetch in flight. */}
          <Show when={jump()?.phase === 'loading' && jump()?.channelId === props.channelId}>
            <div class="jump-loading" role="status">
              <span class="jump-loading-text">{t('permalink_jumping')}</span>
            </div>
          </Show>
          {/* Detached from the live tail: way back + count of held-back live messages. */}
          <Show when={detached()}>
            <div class="jump-banner" role="status">
              <span class="jump-banner-text">{t('permalink_viewing_older')}</span>
              <button class="jump-banner-btn" onClick={jumpToPresent}>
                {jumpNewCount() > 0
                  ? t('permalink_jump_present_new', { count: jumpNewCount() })
                  : t('permalink_jump_present')} ↓
              </button>
            </div>
          </Show>
          {/* Why the jump could not land (plan §9). `not-on-node`: offer the
              node picker (a switch reloads the webview at the same hash, so
              the link is retried on the new node). */}
          <Show when={jumpNotice()}>
            <div class="jump-notice" role="status">
              <span class="jump-notice-text">{t({
                'not-on-node': 'permalink_not_on_node',
                'no-access': 'permalink_no_access',
                'no-access-joinable': 'permalink_no_access',
                'channel-gone': 'permalink_channel_gone',
              }[jumpNotice()!])}</span>
              <Show when={jumpNotice() === 'not-on-node'}>
                <span class="jump-notice-try">{t('permalink_try_other_node')}</span>
                <NodeSelector />
              </Show>
              <Show when={jumpNotice() === 'no-access-joinable' && props.channelId}>
                <button class="jump-banner-btn" onClick={() => navigate(`/join/${props.channelId}`)}>{t('permalink_join_channel')}</button>
              </Show>
              <button class="jump-notice-close" onClick={() => setJumpNotice(null)} aria-label={t('media_close')}>✕</button>
            </div>
          </Show>
        </div>

        {/* Input area — hidden in broadcast (ReadPublic) channels for non-mod members */}
        <Show when={canPostHere()}>
        {/* @-mention autocomplete popover — anchored to whichever textarea
            is currently bound to inputRef (Modern or Legacy). Inserts
            `@<DisplayName>` into the visible content while pushing the
            resolved klv1... address into pendingMentions, which the send
            handler merges with raw @klv1 mentions in the text. */}
        <MentionPopover
          textareaRef={inputRef}
          onSelect={(hit, range) => {
            const el = inputRef();
            if (!el) return;
            const insert = `@${hit.display_name && hit.display_name.trim() ? hit.display_name : hit.address.slice(0, 12)}`;
            const v = messageInput();
            const next = `${v.slice(0, range.start)}${insert} ${v.slice(range.end)}`;
            setMessageInput(next);
            setPendingMentions((prev) => Array.from(new Set([...prev, hit.address])));
            const newCursor = range.start + insert.length + 1;
            queueMicrotask(() => {
              el.focus();
              el.setSelectionRange(newCursor, newCursor);
              el.style.height = 'auto';
              el.style.height = Math.min(el.scrollHeight, 160) + 'px';
            });
          }}
        />
        {/* `/`-command autocomplete (frontend §6.1.2). Channel composers only,
            and only at position 0 — a mid-message `/` is a path or a date.
            Picking a command sends an ordinary chat message (`/name ...`); when
            two bots in the channel expose the same command name it also pushes
            the bot's wallet into pendingMentions, so the ADDRESS routes rather
            than the self-declared, non-unique handle. */}
        <CommandPopover
          textareaRef={inputRef}
          channelId={() => props.channelId ?? undefined}
          onSelect={(insertValue, botAddress) => {
            const el = inputRef();
            if (!el) return;
            setMessageInput(insertValue);
            if (botAddress) {
              setPendingMentions((prev) => Array.from(new Set([...prev, botAddress])));
            }
            queueMicrotask(() => {
              el.focus();
              el.setSelectionRange(insertValue.length, insertValue.length);
              el.style.height = 'auto';
              el.style.height = Math.min(el.scrollHeight, 160) + 'px';
            });
          }}
        />
        <Show when={isModernStyle()} fallback={
          <div class="chat-input-area">
            <div class="chat-input">
              <textarea
                ref={(el) => setInputRef(el)}
                class="chat-textarea"
                rows={3}
                placeholder={authStatus() === 'ready' ? t('chat_placeholder') : t('auth_connect_prompt')}
                value={messageInput()}
                onInput={(e) => setMessageInput(e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey && (messageInput().trim() || attachments().length > 0)) {
                    e.preventDefault();
                    handleSend();
                  }
                }}
                onPaste={(e) => {
                  if (!walletAddress()) return;
                  // Try web API first (clipboardData.items / .files)
                  let file: File | null = null;
                  const items = e.clipboardData?.items;
                  if (items) {
                    const imageItem = Array.from(items).find((i) => i.type.startsWith('image/'));
                    if (imageItem) file = imageItem.getAsFile();
                  }
                  if (!file && e.clipboardData?.files) {
                    file = Array.from(e.clipboardData.files).find((f) => f.type.startsWith('image/')) ?? null;
                  }
                  if (file) {
                    e.preventDefault();
                    const filename = `paste-${Date.now()}.${file.type.split('/')[1] || 'png'}`;
                    void attachChatFile(file, filename);
                    return;
                  }
                  // Tauri clipboard plugin fallback for webkit2gtk (Linux).
                  // The web API doesn't expose clipboard images on webkit2gtk;
                  // Tauri's plugin-clipboard-manager bridges to GTK directly.
                  const textBefore = messageInput();
                  (async () => {
                    try {
                      const { readImage } = await import('@tauri-apps/plugin-clipboard-manager');
                      const img = await readImage();
                      const { width, height } = await img.size();
                      if (width > 4096 || height > 4096) {
                        setSendError('Image too large (max 4096x4096)');
                        setTimeout(() => setSendError(null), 4000);
                        return;
                      }
                      // Image found — revert any text the default handler pasted.
                      setMessageInput(textBefore);
                      const rgba = await img.rgba();
                      const canvas = document.createElement('canvas');
                      canvas.width = width;
                      canvas.height = height;
                      const ctx = canvas.getContext('2d')!;
                      const imageData = new ImageData(new Uint8ClampedArray(rgba), width, height);
                      ctx.putImageData(imageData, 0, 0);
                      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
                      if (!blob) return;
                      const pasteFile = new File([blob], `paste-${Date.now()}.png`, { type: 'image/png' });
                      await attachChatFile(pasteFile);
                    } catch {
                      // No image in clipboard — text paste already happened.
                    }
                  })();
                }}
                disabled={sending() || !walletAddress()}
              />
              <div class="chat-input-actions">
                <div class="emoji-container">
                  <button class="emoji-toggle" onClick={() => walletAddress() && setShowEmoji(!showEmoji())} title="Emoji" disabled={!walletAddress()}>😊</button>
                  <Show when={showEmoji()}><EmojiPicker onSelect={insertEmoji} onClose={() => setShowEmoji(false)} /></Show>
                </div>
                <button class="send-btn" onClick={handleSend} disabled={sending() || (!messageInput().trim() && attachments().length === 0) || !walletAddress() || !channelRecordUsable()}>{t('chat_send')}</button>
              </div>
            </div>
          </div>
        }>
          {/* Modern input: [emoji] [attach] [textarea] [send] */}
          <div class="chat-input-area">
            {/* Attachment preview strip. The `.chat-media-bar` (which
                holds the classic MediaUpload preview) is hidden in
                modern via design-styles.css, so without this strip the
                user sees no feedback after picking a file or pasting
                an image — the upload succeeds silently and the message
                looks empty. Each chip can be removed individually. */}
            <Show when={attachments().length > 0}>
              <div class="modern-attachments-preview">
                <For each={attachments()}>
                  {(att, i) => (
                    <div class="modern-attach-chip">
                      <Show
                        when={att.mime_type.startsWith('image/')}
                        fallback={<span class="modern-attach-icon">{att.mime_type.startsWith('video/') ? '🎬' : '📎'}</span>}
                      >
                        <img
                          class="modern-attach-thumb"
                          src={att.previewUrl || getClient().getMediaUrl(att.thumbnail_cid || att.cid)}
                          alt={att.filename || ''}
                          loading="lazy"
                        />
                      </Show>
                      <span class="modern-attach-name">{safeAttachmentName(att, 10)}</span>
                      <button
                        class="modern-attach-remove"
                        onClick={() =>
                          setAttachments((prev) => {
                            // Revoke the removed item's local plaintext preview URL.
                            const gone = prev[i()];
                            if (gone?.previewUrl) URL.revokeObjectURL(gone.previewUrl);
                            return prev.filter((_, idx) => idx !== i());
                          })
                        }
                        title={t('cancel')}
                      >
                        ✕
                      </button>
                    </div>
                  )}
                </For>
              </div>
            </Show>
            <div class="chat-input">
              <div class="emoji-container">
                <button class="input-icon-btn" onClick={() => walletAddress() && setShowEmoji(!showEmoji())} disabled={!walletAddress()}>😊</button>
                <Show when={showEmoji()}><EmojiPicker onSelect={insertEmoji} onClose={() => setShowEmoji(false)} /></Show>
              </div>
              <button class="input-icon-btn" onClick={() => walletAddress() && channelInfoResolved() && document.querySelector<HTMLInputElement>('.modern-attach-input')?.click()} disabled={!walletAddress() || !channelInfoResolved()}>
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" /></svg>
              </button>
              <input type="file" class="modern-attach-input" style="display:none" onChange={(e) => {
                const file = e.currentTarget.files?.[0];
                if (file && walletAddress()) void attachChatFile(file);
                e.currentTarget.value = '';
              }} />
              <textarea
                ref={(el) => setInputRef(el)}
                class="chat-textarea"
                rows={1}
                placeholder={authStatus() === 'ready' ? t('chat_placeholder') : t('auth_connect_prompt')}
                value={messageInput()}
                onInput={(e) => { setMessageInput(e.currentTarget.value); e.currentTarget.style.height = 'auto'; e.currentTarget.style.height = Math.min(e.currentTarget.scrollHeight, 160) + 'px'; }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey && (messageInput().trim() || attachments().length > 0)) { e.preventDefault(); handleSend(); }
                }}
                onPaste={(e) => {
                  if (!walletAddress()) return;
                  // Try web API first (clipboardData.items / .files)
                  let file: File | null = null;
                  const items = e.clipboardData?.items;
                  if (items) {
                    const imageItem = Array.from(items).find((i) => i.type.startsWith('image/'));
                    if (imageItem) file = imageItem.getAsFile();
                  }
                  if (!file && e.clipboardData?.files) {
                    file = Array.from(e.clipboardData.files).find((f) => f.type.startsWith('image/')) ?? null;
                  }
                  if (file) {
                    e.preventDefault();
                    const filename = `paste-${Date.now()}.${file.type.split('/')[1] || 'png'}`;
                    void attachChatFile(file, filename);
                    return;
                  }
                  // Tauri clipboard plugin fallback for webkit2gtk (Linux).
                  const textBefore = messageInput();
                  (async () => {
                    try {
                      const { readImage } = await import('@tauri-apps/plugin-clipboard-manager');
                      const img = await readImage();
                      const { width, height } = await img.size();
                      if (width > 4096 || height > 4096) {
                        setSendError('Image too large (max 4096x4096)');
                        setTimeout(() => setSendError(null), 4000);
                        return;
                      }
                      setMessageInput(textBefore);
                      const rgba = await img.rgba();
                      const canvas = document.createElement('canvas');
                      canvas.width = width;
                      canvas.height = height;
                      const ctx = canvas.getContext('2d')!;
                      const imageData = new ImageData(new Uint8ClampedArray(rgba), width, height);
                      ctx.putImageData(imageData, 0, 0);
                      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
                      if (!blob) return;
                      const pasteFile = new File([blob], `paste-${Date.now()}.png`, { type: 'image/png' });
                      await attachChatFile(pasteFile);
                    } catch {
                      // No image in clipboard — text paste already happened.
                    }
                  })();
                }}
                disabled={sending() || !walletAddress()}
              />
              <button
                class="send-btn"
                onClick={handleSend}
                disabled={sending() || (!messageInput().trim() && attachments().length === 0) || !walletAddress() || !channelRecordUsable()}
                title={channelRecordUsable() ? t('chat_send') : t('chat_channel_info_loading')}
              >
                <svg class="send-btn-icon" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="19" x2="12" y2="5" /><polyline points="5 12 12 5 19 12" /></svg>
              </button>
            </div>
          </div>
        </Show>
        </Show>
      </Show>

      {/* User context menu */}
      <Show when={userMenu()}>
        <div
          class="user-context-menu"
          style={{ left: `${userMenu()!.x}px`, top: `${userMenu()!.y}px` }}
          ref={(el) => {
            ctxMenuRef = el;
            // Re-measure once mounted: the openUserMenu() pre-clamp uses an
            // estimated size; if the menu is taller (e.g. all moderator
            // actions visible), nudge it back into the viewport.
            if (!el) return;
            requestAnimationFrame(() => {
              const rect = el.getBoundingClientRect();
              if (rect.bottom > window.innerHeight - MENU_EDGE_MARGIN) {
                el.style.top = `${Math.max(MENU_EDGE_MARGIN, window.innerHeight - rect.height - MENU_EDGE_MARGIN)}px`;
              }
              if (rect.right > window.innerWidth - MENU_EDGE_MARGIN) {
                el.style.left = `${Math.max(MENU_EDGE_MARGIN, window.innerWidth - rect.width - MENU_EDGE_MARGIN)}px`;
              }
            });
          }}
        >
          {/* Emoji reactions — modern style shows expandable grid */}
          <Show when={isModernStyle() && walletAddress() && !msgById().get(userMenu()!.msgId)?.deleted}>
            {(() => {
              const quickEmojis = ['❤️', '😂', '👍', '🙏', '🔥', '👎'];
              const extraEmojis = ['😊','😍','🤔','😢','😤','🤯','🥳','👏','🤝','✌️','💪','👋','🧡','💛','💚','💙','💜','⭐','✨','💎','🎉','🎊'];
              const reactTo = (emoji: string) => {
                const m = msgById().get(userMenu()!.msgId);
                if (m) handleReact(m, emoji);
                setUserMenu(null);
              };
              return (
                <div style="border-bottom:1px solid var(--color-border); margin-bottom:4px">
                  <div style="display:flex; align-items:center; gap:2px; padding:4px 6px">
                    {quickEmojis.map((emoji) => (
                      <button style="font-size:20px; padding:4px 5px; border-radius:var(--radius-sm); cursor:pointer; line-height:1; transition:transform 0.1s" onClick={() => reactTo(emoji)}>{emoji}</button>
                    ))}
                    <button style="display:flex; align-items:center; justify-content:center; color:var(--color-text-secondary); margin-left:2px; padding:4px 5px; cursor:pointer"
                      onClick={(e) => { e.stopPropagation(); setCtxEmojiExpanded(!ctxEmojiExpanded()); }}>
                      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <path d={ctxEmojiExpanded() ? 'M18 15l-6-6-6 6' : 'M6 9l6 6 6-6'} />
                      </svg>
                    </button>
                  </div>
                  <Show when={ctxEmojiExpanded()}>
                    <div style="display:flex; flex-wrap:wrap; gap:2px; padding:4px 6px; max-width:240px">
                      {extraEmojis.map((emoji) => (
                        <button style="font-size:20px; padding:4px 5px; border-radius:var(--radius-sm); cursor:pointer; line-height:1; transition:transform 0.1s" onClick={() => reactTo(emoji)}>{emoji}</button>
                      ))}
                    </div>
                  </Show>
                </div>
              );
            })()}
          </Show>
          <button class="ctx-item" onClick={() => handleUserAction('reply')}>↩ {t('chat_reply')}</button>
          <Show when={(() => { const m = msgById().get(userMenu()!.msgId); return m && canEdit(m); })()}>
            <button class="ctx-item" onClick={() => handleUserAction('edit')}>✏ {t('chat_edit')}</button>
          </Show>
          <Show when={(() => { const m = msgById().get(userMenu()!.msgId); return m && canDelete(m); })()}>
            <button class="ctx-item ctx-danger" onClick={() => handleUserAction('delete')}>🗑 {t('chat_delete')}</button>
          </Show>
          <div class="ctx-divider" />
          <button class="ctx-item" onClick={() => handleUserAction('profile')}>👤 {t('channel_view_profile')}</button>
          <button class="ctx-item" onClick={() => handleUserAction('copy-link')}>🔗 {t('share_message_link')}</button>
          <Show when={isMod()}>
            <button class="ctx-item" onClick={() => handleUserAction('pin')}>📌 {t('channel_pin_message')}</button>
          </Show>
          <Show when={walletAddress() && userMenu()!.address !== walletAddress()}>
            <button class="ctx-item" onClick={() => handleUserAction('report')}>🚩 {t('report_title')}</button>
          </Show>
          <Show when={isMod() && userMenu()!.address !== walletAddress()}>
            <div class="ctx-divider" />
            <button class="ctx-item ctx-warn" onClick={() => handleUserAction('mute')}>🔇 {t('channel_mute')}</button>
            <button class="ctx-item ctx-warn" onClick={() => handleUserAction('kick')}>⚡ {t('channel_kick')}</button>
            <button class="ctx-item ctx-danger" onClick={() => handleUserAction('ban')}>⛔ {t('channel_ban')}</button>
          </Show>
        </div>
      </Show>

      <Show when={shareToast()}>
        <div class="share-toast">{shareToast()}</div>
      </Show>

      <style>{`
        .chat-view { display: flex; flex-direction: column; height: 100%; height: 100dvh; max-height: -webkit-fill-available; }
        .chat-messages { flex: 1; overflow-y: auto; padding: var(--spacing-md); display: flex; flex-direction: column; }
        .chat-messages > * + * { margin-top: var(--spacing-sm); }
        .chat-messages > .message.continuation { margin-top: 0; }
        .chat-empty { display: flex; align-items: center; justify-content: center; height: 100%; color: var(--color-text-secondary); }
        .unread-divider {
          display: flex;
          align-items: center;
          gap: var(--spacing-sm);
          padding: var(--spacing-sm) 0;
        }
        .unread-divider::before, .unread-divider::after {
          content: '';
          flex: 1;
          border-top: 2px solid var(--color-accent-primary);
        }
        .unread-divider-label {
          font-size: var(--font-size-xs);
          color: var(--color-accent-primary);
          white-space: nowrap;
          font-weight: 700;
        }
        .date-separator {
          display: flex;
          align-items: center;
          gap: var(--spacing-sm);
          padding: var(--spacing-sm) 0;
        }
        .date-separator::before, .date-separator::after {
          content: '';
          flex: 1;
          border-top: 1px solid var(--color-border);
        }
        .date-separator-label {
          font-size: var(--font-size-xs);
          color: var(--color-text-secondary);
          white-space: nowrap;
          font-weight: 600;
          background: var(--color-bg-tertiary);
          padding: 3px 10px;
          border-radius: var(--radius-full);
          border: 1px solid var(--color-border);
        }
        .chat-date-float {
          position: absolute; top: 8px; left: 50%; transform: translateX(-50%);
          z-index: 5; pointer-events: none;
        }
        .chat-date-float .date-separator-label { pointer-events: auto; }
        .scroll-to-bottom-btn {
          position: absolute; bottom: var(--spacing-md); right: var(--spacing-md);
          width: 44px; height: 44px; border-radius: var(--radius-full);
          background: var(--color-bg-secondary); border: 1px solid var(--color-border);
          color: var(--color-text-primary); display: flex; align-items: center; justify-content: center;
          cursor: pointer; box-shadow: 0 2px 8px rgba(0,0,0,0.25); z-index: 5;
        }
        .scroll-to-bottom-btn:hover { background: var(--color-bg-tertiary); }
        .scroll-arrow { font-size: 18px; }
        .scroll-badge {
          position: absolute; top: -6px; right: -6px; min-width: 20px; height: 20px;
          border-radius: var(--radius-full); background: var(--color-accent-primary);
          color: var(--color-text-inverse); font-size: 11px; font-weight: 700;
          display: flex; align-items: center; justify-content: center; padding: 0 5px;
        }
        .message {
          padding: var(--spacing-sm) var(--spacing-md);
          border-radius: var(--radius-lg);
          max-width: 85%;
          align-self: flex-start;
          background: var(--color-bg-secondary);
          border: 1px solid var(--color-border);
        }
        .message.continuation {
          border-top-left-radius: var(--radius-sm);
          border-top-right-radius: var(--radius-sm);
          padding-top: 2px;
          border-top-color: transparent;
        }
        .message.own.continuation {
          border-top-right-radius: var(--radius-sm);
          border-top-left-radius: var(--radius-sm);
        }
        .msg-react-hover {
          display: none;
          position: absolute;
          top: -14px;
          right: var(--spacing-sm);
          background: var(--color-bg-secondary);
          border: 1px solid var(--color-border);
          border-radius: var(--radius-full);
          padding: 1px 4px;
          gap: 2px;
          box-shadow: 0 1px 4px rgba(0,0,0,0.2);
          z-index: 10;
        }
        .message { position: relative; }
        .message:has(.message-reactions) { min-width: 120px; }
        .message:hover .msg-react-hover { display: flex; }
        .message.own .msg-react-hover { right: auto; left: var(--spacing-sm); }
        .react-hover-btn {
          font-size: 14px;
          padding: 1px 3px;
          border-radius: var(--radius-sm);
          cursor: pointer;
          line-height: 1;
        }
        .react-hover-btn:hover { background: var(--color-bg-tertiary); transform: scale(1.2); }
        .message.own {
          align-self: flex-end;
          background: color-mix(in srgb, var(--color-accent-primary) 15%, var(--color-bg-secondary));
          color: var(--color-text-primary);
          border-color: color-mix(in srgb, var(--color-accent-primary) 40%, var(--color-border));
        }
        .message.own .message-author { color: var(--color-accent-primary); }
        .message.own .message-time { color: var(--color-text-secondary); }
        .message.own .reply-preview { background: rgba(0,0,0,0.15); border-left-color: var(--color-accent-primary); }
        .message-header { display: flex; gap: var(--spacing-sm); align-items: center; }
        .msg-avatar {
          width: 22px;
          height: 22px;
          border-radius: var(--radius-full);
          object-fit: cover;
          flex-shrink: 0;
        }
        .msg-avatar-placeholder {
          width: 22px;
          height: 22px;
          border-radius: var(--radius-full);
          background: var(--color-accent-secondary);
          color: var(--color-text-inverse);
          display: flex;
          align-items: center;
          justify-content: center;
          font-size: 9px;
          font-weight: 700;
          flex-shrink: 0;
        }
        .message-author {
          font-weight: 600;
          font-size: var(--font-size-sm);
          color: var(--color-accent-primary);
          cursor: pointer;
        }
        .message-author:hover { text-decoration: underline; }
        .msg-verified {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          width: 14px;
          height: 14px;
          border-radius: var(--radius-full);
          background: var(--color-accent-primary);
          color: var(--color-text-inverse);
          font-size: 9px;
          font-weight: 700;
          flex-shrink: 0;
        }
        .message-time { font-size: var(--font-size-xs); color: var(--color-text-secondary); }
        .message-body { margin-top: var(--spacing-xs); font-size: var(--font-size-md); line-height: 1.5; }
        .message.deleted .message-header { opacity: 0.5; }
        .message-deleted-text { font-style: italic; color: var(--color-text-secondary); opacity: 0.6; }
        .message.muted { opacity: 0.4; }
        .message-muted-text { font-style: italic; color: var(--color-text-secondary); cursor: pointer; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .message-muted-text:hover { opacity: 0.8; }
        .edited-indicator { font-size: var(--font-size-xs); color: var(--color-text-secondary); }
        .message-reactions { display: flex; flex-wrap: wrap; gap: 4px; margin-top: var(--spacing-xs); }
        .reaction-badge {
          display: inline-flex;
          align-items: center;
          gap: 2px;
          padding: 2px 6px;
          font-size: var(--font-size-xs);
          background: var(--color-bg-tertiary);
          border: 1px solid var(--color-border);
          border-radius: var(--radius-full);
        }
        .inline-react-picker {
          display: flex;
          gap: 4px;
          padding: var(--spacing-xs) 0;
        }
        .inline-react-btn {
          font-size: var(--font-size-md);
          padding: 2px 4px;
          border-radius: var(--radius-sm);
          cursor: pointer;
        }
        .inline-react-btn:hover { background: var(--color-bg-tertiary); }
        .send-error-banner {
          padding: var(--spacing-xs) var(--spacing-md);
          background: var(--color-error);
          color: white;
          font-size: var(--font-size-sm);
          cursor: pointer;
          text-align: center;
        }
        .edit-indicator {
          display: flex;
          align-items: center;
          justify-content: space-between;
          padding: var(--spacing-xs) var(--spacing-md);
          background: var(--color-bg-tertiary);
          border-top: 1px solid var(--color-accent-primary);
          font-size: var(--font-size-sm);
        }
        .edit-indicator-label { color: var(--color-accent-primary); font-weight: 600; }
        .edit-cancel {
          font-size: var(--font-size-xs);
          color: var(--color-text-secondary);
          cursor: pointer;
          padding: var(--spacing-xs) var(--spacing-sm);
          border-radius: var(--radius-sm);
        }
        .edit-cancel:hover { background: var(--color-bg-secondary); color: var(--color-text-primary); }

        .reply-preview {
          display: flex;
          flex-direction: column;
          border-left: 3px solid var(--color-accent-primary);
          background: var(--color-bg-tertiary);
          border-radius: 0 var(--radius-sm) var(--radius-sm) 0;
          padding: var(--spacing-xs) var(--spacing-sm);
          margin-bottom: var(--spacing-xs);
          cursor: pointer;
          transition: background 0.15s;
          max-width: 400px;
        }
        .reply-preview:hover { background: var(--color-bg-secondary); }
        .reply-preview-author {
          font-size: var(--font-size-xs);
          font-weight: 700;
          color: var(--color-accent-primary);
          line-height: 1.3;
        }
        .reply-preview-text {
          font-size: var(--font-size-xs);
          color: var(--color-text-secondary);
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
          line-height: 1.3;
        }

        .message-highlight { animation: msg-flash 1.5s ease-out; }
        .message-permalink { box-shadow: inset 3px 0 0 var(--color-accent-primary); background: var(--color-accent-bg, color-mix(in srgb, var(--color-accent-primary) 12%, transparent)); border-radius: var(--radius-sm); }
        .jump-loading {
          position: absolute; inset: 0; z-index: 6;
          display: flex; align-items: center; justify-content: center;
          background: var(--color-bg-primary); opacity: 0.92;
        }
        .jump-loading-text { color: var(--color-text-secondary); font-size: var(--font-size-sm); }
        .jump-banner {
          position: absolute; top: var(--spacing-sm); left: 50%; transform: translateX(-50%); z-index: 5;
          display: flex; align-items: center; gap: var(--spacing-sm); flex-wrap: wrap; justify-content: center;
          max-width: calc(100% - 2 * var(--spacing-md));
          padding: var(--spacing-xs) var(--spacing-sm);
          background: var(--color-bg-secondary); color: var(--color-text-primary);
          border: 1px solid var(--color-border); border-radius: var(--radius-md);
          box-shadow: 0 2px 8px rgba(0,0,0,0.15); font-size: var(--font-size-sm);
        }
        .jump-banner-text { color: var(--color-text-secondary); }
        .jump-banner-btn {
          background: var(--color-accent-primary); color: var(--color-text-inverse);
          border: none; border-radius: var(--radius-sm); padding: 2px var(--spacing-sm);
          font-size: var(--font-size-sm); cursor: pointer;
        }
        .jump-notice {
          position: absolute; bottom: var(--spacing-sm); left: var(--spacing-md); right: var(--spacing-md); z-index: 5;
          display: flex; align-items: center; gap: var(--spacing-sm); flex-wrap: wrap;
          padding: var(--spacing-sm);
          background: var(--color-bg-secondary); color: var(--color-text-primary);
          border: 1px solid var(--color-warning); border-radius: var(--radius-md);
          font-size: var(--font-size-sm);
        }
        .jump-notice-text { font-weight: 600; }
        .jump-notice-try { color: var(--color-text-secondary); }
        .jump-notice-close {
          margin-left: auto; background: none; border: none; cursor: pointer;
          color: var(--color-text-secondary); font-size: var(--font-size-sm);
        }
        @keyframes msg-flash {
          0% { background: var(--color-accent-primary); border-radius: var(--radius-sm); }
          100% { background: transparent; }
        }

        /* @-mention highlight: when a message @-mentions the viewer, render
           the bubble with a clearly different fill, an accent stripe on the
           left, and a soft outer glow so it's obvious at a glance. Uses
           existing theme accent tokens so it works in both light and dark. */
        .message.mentioned {
          background: color-mix(in srgb, var(--color-accent-primary) 16%, transparent);
          border-left: 3px solid var(--color-accent-primary);
          padding-left: calc(var(--spacing-md) - 3px);
          border-radius: var(--radius-sm);
        }
        .message-bubble.mentioned {
          /* Stronger tint than non-mention bubbles, plus a thicker accent
             border. The pseudo-element below paints a left stripe so the
             highlight is unmistakable even when the bubble sits flush with
             the avatar column. */
          position: relative;
          background: color-mix(in srgb, var(--color-accent-primary) 28%, var(--color-bg-secondary));
          border: 1px solid color-mix(in srgb, var(--color-accent-primary) 65%, transparent);
          box-shadow: 0 0 0 1px color-mix(in srgb, var(--color-accent-primary) 35%, transparent),
                      0 2px 12px color-mix(in srgb, var(--color-accent-primary) 18%, transparent);
        }
        .message-bubble.mentioned::before {
          content: '';
          position: absolute;
          left: 0;
          top: 0;
          bottom: 0;
          width: 3px;
          background: var(--color-accent-primary);
          border-top-left-radius: inherit;
          border-bottom-left-radius: inherit;
        }
        .message-bubble.mentioned.own {
          background: color-mix(in srgb, var(--color-accent-primary) 35%, var(--color-accent-secondary, var(--color-accent-primary)));
        }

        /* Transient bottom-of-screen toast for share-link copy feedback. */
        .share-toast {
          position: fixed;
          left: 50%;
          bottom: 80px;
          transform: translateX(-50%);
          background: var(--color-bg-secondary);
          color: var(--color-text-primary);
          border: 1px solid var(--color-border);
          padding: var(--spacing-sm) var(--spacing-md);
          border-radius: var(--radius-md);
          box-shadow: 0 4px 16px rgba(0,0,0,0.3);
          z-index: 200;
          font-size: var(--font-size-sm);
          pointer-events: none;
          animation: share-toast-in 0.2s ease-out;
        }
        @keyframes share-toast-in {
          from { opacity: 0; transform: translate(-50%, 10px); }
          to   { opacity: 1; transform: translate(-50%, 0); }
        }

        .reply-indicator {
          display: flex;
          align-items: stretch;
          gap: var(--spacing-sm);
          padding: var(--spacing-xs) var(--spacing-md);
          background: var(--color-bg-tertiary);
          border-top: 1px solid var(--color-border);
        }
        .reply-indicator-content {
          flex: 1;
          display: flex;
          flex-direction: column;
          border-left: 3px solid var(--color-accent-primary);
          padding-left: var(--spacing-sm);
          min-width: 0;
        }
        .reply-indicator-author { font-size: var(--font-size-xs); font-weight: 700; color: var(--color-accent-primary); }
        .reply-indicator-text {
          font-size: var(--font-size-xs);
          color: var(--color-text-secondary);
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .reply-cancel {
          cursor: pointer;
          color: var(--color-text-secondary);
          font-size: var(--font-size-md);
          align-self: center;
          padding: var(--spacing-xs);
        }
        .reply-cancel:hover { color: var(--color-text-primary); }

        .channel-bar {
          display: flex;
          align-items: center;
          justify-content: space-between;
          padding: var(--spacing-xs) var(--spacing-md);
          border-bottom: 1px solid var(--color-border);
          font-size: var(--font-size-sm);
          color: var(--color-text-secondary);
        }
        .pinned-info { display: flex; align-items: center; gap: var(--spacing-xs); }
        .pinned-icon { font-size: var(--font-size-md); }
        .pinned-count { color: var(--color-accent-primary); font-weight: 600; }
        .channel-settings-btn {
          font-size: var(--font-size-md);
          color: var(--color-text-secondary);
          cursor: pointer;
          padding: var(--spacing-xs);
          border-radius: var(--radius-sm);
        }
        .channel-settings-btn:hover { background: var(--color-bg-tertiary); color: var(--color-text-primary); }
        .user-context-menu {
          position: fixed;
          background: var(--color-bg-secondary);
          border: 1px solid var(--color-border);
          border-radius: var(--radius-md);
          box-shadow: 0 2px 12px rgba(0,0,0,0.3);
          z-index: 100;
          padding: 4px;
          min-width: 170px;
        }
        .ctx-item {
          display: block;
          width: 100%;
          text-align: left;
          padding: var(--spacing-sm) var(--spacing-md);
          font-size: var(--font-size-sm);
          border-radius: var(--radius-sm);
          cursor: pointer;
          color: var(--color-text-primary);
        }
        .ctx-item:hover { background: var(--color-bg-tertiary); }
        .ctx-warn { color: var(--color-text-secondary); }
        .ctx-danger { color: #f44; }
        .ctx-danger:hover { background: rgba(255,68,68,0.1); }
        .ctx-divider { height: 1px; background: var(--color-border); margin: 4px 0; }

        .chat-media-bar {
          padding: var(--spacing-xs) var(--spacing-md);
          border-top: 1px solid var(--color-border);
        }
        .chat-input-area {
          border-top: 1px solid var(--color-border);
          padding: var(--spacing-sm) var(--spacing-md);
        }
        .chat-input {
          display: flex;
          gap: var(--spacing-sm);
          align-items: flex-end;
        }
        .chat-textarea {
          flex: 1;
          padding: var(--spacing-sm) var(--spacing-md);
          border: 1px solid var(--color-border);
          border-radius: var(--radius-md);
          background: var(--color-bg-tertiary);
          color: var(--color-text-primary);
          font-family: inherit;
          font-size: var(--font-size-md);
          resize: none;
          line-height: 1.4;
        }
        .chat-textarea:focus { outline: none; border-color: var(--color-accent-primary); }
        .chat-textarea:disabled { opacity: 0.6; }
        .chat-input-actions {
          display: flex;
          flex-direction: column;
          gap: var(--spacing-xs);
          align-items: center;
        }
        .emoji-container { position: relative; }
        .emoji-toggle {
          font-size: var(--font-size-lg);
          padding: var(--spacing-xs);
          border-radius: var(--radius-sm);
          cursor: pointer;
        }
        .emoji-toggle:hover { background: var(--color-bg-tertiary); }
        .send-btn {
          padding: var(--spacing-sm) var(--spacing-lg);
          background: var(--color-accent-primary);
          color: var(--color-text-inverse);
          border-radius: var(--radius-md);
          font-weight: 600;
          font-size: var(--font-size-sm);
          white-space: nowrap;
        }
        .send-btn:hover { opacity: 0.9; }
        .send-btn:disabled { opacity: 0.5; cursor: not-allowed; }
      `}</style>
    </div>
  );
};
