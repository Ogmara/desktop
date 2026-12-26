/**
 * Sidebar — main navigation with collapsible channels.
 *
 * Structure: News, Channels (collapsible, default collapsed),
 * Messages, Bookmarks, Search, Settings.
 */

import { Component, JSX, createResource, createSignal, createEffect, createMemo, on, batch, untrack, For, Show, onCleanup } from 'solid-js';
import {
  DragDropProvider,
  DragDropSensors,
  DragOverlay,
  createDraggable,
  createDroppable,
  closestCenter,
  type DragEvent,
} from '@thisbeyond/solid-dnd';
import { t } from '../i18n/init';
import { getClient, getCurrentNodeUrl } from '../lib/api';
import { clearCachedMessages } from '../lib/messageCache';
import { onWsEvent } from '../lib/ws';

// Per-node cache of the last-seen channel/DM lists. A REST fetch failure
// (e.g. the desktop app's pooled Tauri HTTP connection not recovering
// cleanly after the underlying l2-node process restarts, while the
// WebSocket reconnects fine) must NOT blank the sidebar to "no channels" /
// "no conversations" while the node is otherwise healthy — that reads as
// data loss. Fall back to the last-known-good list instead; the periodic
// refetch below keeps retrying until a request actually succeeds.
const CHANNELS_CACHE_PREFIX = 'channelsCache:';
const DM_CACHE_PREFIX = 'dmConvsCache:';
// Keyed by node AND wallet: channel visibility (private channels) and DM
// conversations are both wallet-specific, so a cache keyed on node alone
// would leak the previous wallet's private channels/DMs into a freshly
// connected different wallet's sidebar (same node, same browser profile)
// until the first successful refetch overwrites it.
function channelsCacheKey(): string {
  try { return CHANNELS_CACHE_PREFIX + (getCurrentNodeUrl() || '') + ':' + (walletAddress() || ''); } catch { return CHANNELS_CACHE_PREFIX; }
}
function dmCacheKey(): string {
  try { return DM_CACHE_PREFIX + (getCurrentNodeUrl() || '') + ':' + (walletAddress() || ''); } catch { return DM_CACHE_PREFIX; }
}
function getCachedChannels(): any[] {
  try { const raw = localStorage.getItem(channelsCacheKey()); return raw ? JSON.parse(raw) : []; } catch { return []; }
}
function setCachedChannels(channels: any[]): void {
  try { localStorage.setItem(channelsCacheKey(), JSON.stringify(channels)); } catch { /* quota/private mode — ignore */ }
}
function getCachedDmConvs(): any[] {
  try { const raw = localStorage.getItem(dmCacheKey()); return raw ? JSON.parse(raw) : []; } catch { return []; }
}
function setCachedDmConvs(convs: any[]): void {
  try { localStorage.setItem(dmCacheKey(), JSON.stringify(convs)); } catch { /* quota/private mode — ignore */ }
}
import { coverChannelMembers, rotateChannelKey, resumePendingEpochKeys } from '../lib/channelCrypto';
import { authStatus, walletAddress } from '../lib/auth';
import { navigate, route } from '../lib/router';
import { getSetting, setSetting } from '../lib/settings';
import { resolveProfile, type CachedProfile } from '../lib/profile';
import { ownAvatar } from '../lib/ownAvatar';
import { isMobileViewport, showMobileDetail, showMobileList, mobileListOpen } from '../lib/mobile-nav';
import { isModernStyle } from '../lib/theme';
import { getTheme, setTheme } from '../lib/theme';
import { disconnectWallet } from '../lib/auth';
// Desktop-only: tray icon badge — reflects total unread count on the OS tray.
import { updateTrayBadge } from '../lib/trayBadge';
import {
  joinedSignal,
  addJoinedChannel,
  removeJoinedChannel,
  syncJoinedWithApi,
} from '../lib/joined-channels';
import {
  channelOrg,
  resolveSidebarLayout,
  isGroupCollapsed,
  toggleGroupCollapsed,
  createGroup,
  renameGroup,
  deleteGroup,
  reorderGroups,
  setBucketOrder,
  assignChannel,
  clearPlacement,
  resetToAlphabetical,
  DEFAULT_CHANNEL_SLUG,
  type OrgChannel,
  type ResolvedGroup,
} from '../lib/channel-org';
import { downloadChannelOrg } from '../lib/settings-sync';
import { NewsFeedTopics } from './NewsFeedTopics';
import { confirmDialog, promptDialog } from './Dialogs';
import { hideConversation, isConversationHidden } from '../lib/dm-hide';
import { keepMenuInViewport } from '../lib/menu-position';
import { scopedGet, scopedSet } from '../lib/walletScope';
import { sumVisibleUnread } from '../lib/unreadTotals';
import { isUnreadBaselinePending, clearUnreadBaselinePending } from '../lib/unreadBaseline';
import { canUseLiveChannelList, createOwnedMemory } from '../lib/sidebarState';

// Re-exported for existing importers (ChannelJoinView, ChannelCreateView) that
// historically imported these from the Sidebar; the implementation now lives in
// lib/joined-channels so non-UI code can auto-join without importing this file.
export { addJoinedChannel, removeJoinedChannel };

/** Sentinel droppable id for the ungrouped bucket (group ids are uuids). */
const UNGROUPED_BUCKET = '__ungrouped__';

/**
 * A channel row that is both draggable (by channel id) and a droppable target
 * (so other channels can be positioned relative to it). The actual row markup
 * is supplied by the caller as children, so each sidebar style keeps its own
 * look. The dragged original is dimmed; a DragOverlay renders the floating copy.
 */
const DraggableChannel: Component<{ id: number; children: JSX.Element }> = (props) => {
  const draggable = createDraggable(props.id);
  const droppable = createDroppable(props.id);
  return (
    <div
      ref={(el) => { draggable.ref(el); droppable.ref(el); }}
      {...draggable.dragActivators}
      class="org-channel-draggable"
      classList={{ 'org-drop-over': droppable.isActiveDroppable }}
      style={draggable.isActiveDraggable ? 'opacity:0.4; touch-action:none' : 'touch-action:none'}
    >
      {props.children}
    </div>
  );
};

/** A bucket container (a group body or the ungrouped list) that accepts drops. */
const DroppableBucket: Component<{ id: string; children: JSX.Element }> = (props) => {
  const droppable = createDroppable(props.id);
  return (
    <div
      ref={droppable.ref}
      class="org-bucket"
      classList={{ 'org-drop-over': droppable.isActiveDroppable }}
    >
      {props.children}
    </div>
  );
};

// Sidebar minimum is set so the Modern header (burger + search input + bell)
// always has room to render legibly with visual breathing room around each
// control. Earlier values (200, 280, 320) all left the bell button flush
// against the sidebar's right edge — and because the 1px border between
// sidebar and right pane is barely distinguishable from the surrounding
// dark-blue surfaces, users perceived the bell as "spilling" into the main
// pane. 360px gives the bell ~28px of clear space from the divider, which
// reads as proper separation.
const SIDEBAR_MIN_W = 360;
const SIDEBAR_MAX_W = 600;
const SIDEBAR_DEFAULT_W = 320;

export const Sidebar: Component<{ onNavigate?: () => void }> = (props) => {
  const [channelsOpen, setChannelsOpen] = createSignal(getSetting('channelsExpanded'));
  const [contextMenu, setContextMenu] = createSignal<{ x: number; y: number; channelId: number; creator?: string } | null>(null);
  const [dmContextMenu, setDmContextMenu] = createSignal<{ x: number; y: number; address: string; unread: number } | null>(null);

  const savedW = parseInt(localStorage.getItem('ogmara.sidebarWidth') || '', 10);
  const [sidebarWidth, setSidebarWidth] = createSignal(
    Number.isFinite(savedW) ? Math.max(SIDEBAR_MIN_W, Math.min(SIDEBAR_MAX_W, savedW)) : SIDEBAR_DEFAULT_W,
  );
  let dragging = false;
  const onResizeStart = (e: MouseEvent) => {
    e.preventDefault();
    dragging = true;
    const onMove = (ev: MouseEvent) => {
      if (!dragging) return;
      setSidebarWidth(Math.max(SIDEBAR_MIN_W, Math.min(SIDEBAR_MAX_W, ev.clientX)));
    };
    const onUp = () => {
      dragging = false;
      localStorage.setItem('ogmara.sidebarWidth', String(sidebarWidth()));
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
  };

  // Member profiles — shared between classic sidebar and modern sidebar
  const [memberProfiles, setMemberProfiles] = createSignal<Map<string, CachedProfile>>(new Map());

  // --- Modern style: burger menu + tabbed sidebar ---
  type SidebarTab = 'chats' | 'feed' | 'dms';

  /**
   * Which tab a route belongs to, or `null` for a view that isn't owned by
   * any of the three (Settings, Wallet, Accounts, Bookmarks, Search, …,
   * reached via the profile menu, not a sidebar tab) — the sidebar should
   * keep showing whatever tab the user was last on rather than jump when one
   * of those opens.
   */
  const tabForView = (view: ReturnType<typeof route>['view']): SidebarTab | null => {
    switch (view) {
      case 'chat':
      case 'channel-create':
      case 'channel-settings':
      case 'channel-join':
        return 'chats';
      case 'news':
      case 'news-detail':
      case 'compose':
        return 'feed';
      case 'dm':
      case 'dm-conversation':
        return 'dms';
      default:
        return null;
    }
  };

  // Seeded from the ACTUAL initial route, not a hardcoded tab — `router.ts`
  // already resolves the boot route from `defaultLandingView`, so reading it
  // here is what keeps the tab pill in sync with what actually renders.
  // Hardcoding 'chats' was the bug: choosing "News" as the landing view
  // opened on the News pane while the sidebar still showed the Chat tab.
  const [activeTab, setActiveTab] = createSignal<SidebarTab>(tabForView(route().view) ?? 'chats');

  // Keep the tab in sync with navigation that doesn't go through this
  // sidebar's own pill buttons — a deep link, a mention inside a post, the
  // back button — so the sidebar never again shows a different section than
  // the one actually on screen.
  createEffect(() => {
    const tab = tabForView(route().view);
    if (tab) setActiveTab(tab);
  });
  const [searchQuery, setSearchQuery] = createSignal('');
  const [burgerOpen, setBurgerOpen] = createSignal(false);
  const [currentTheme, setCurrentTheme] = createSignal(getTheme());
  const [burgerProfile, setBurgerProfile] = createSignal<CachedProfile>({});

  if (typeof document !== 'undefined') {
    const closeBurger = (e: MouseEvent) => {
      if (!(e.target as HTMLElement).closest('.sidebar-burger-wrap')) setBurgerOpen(false);
    };
    document.addEventListener('click', closeBurger);
    onCleanup(() => document.removeEventListener('click', closeBurger));
  }

  createEffect(() => {
    const addr = walletAddress();
    if (addr) resolveProfile(addr).then(setBurgerProfile);
  });

  // Avatar shown in the burger menu (the OWN user). Prefer the locally-cached
  // own avatar (renders on any node, even IPFS-less ones); else the node's
  // media URL if the profile carries an avatar_cid; else null → initials.
  const burgerAvatarSrc = (): string | null => {
    const cached = ownAvatar();
    if (cached) return cached.dataUrl;
    const cid = burgerProfile().avatar_cid;
    return cid ? getClient().getMediaUrl(cid) : null;
  };

  const modernNavTo = (path: string) => {
    setBurgerOpen(false);
    navigate(path);
    if (isMobileViewport()) showMobileDetail();
  };

  const toggleTheme = () => {
    const next = currentTheme() === 'dark' ? 'light' : 'dark';
    setTheme(next);
    setCurrentTheme(next);
  };

  const handleLogout = async () => {
    setBurgerOpen(false);
    await disconnectWallet();
    navigate('/news');
  };

  // Shared across both the Modern tabbed sidebar and the Classic/
  // Glassmorphism nav-item sidebar — keeps the "which pill is lit"
  // logic identical between design styles. The URL query wins when
  // present (set by the pill click handlers via `?feed=`), otherwise
  // we fall back to the saved default. Re-evaluated reactively because
  // it calls `route()`.
  const currentFeedMode = (): 'global' | 'following' => {
    const q = route().query.feed;
    if (q === 'following' || q === 'global') return q;
    return getSetting('defaultFeed') === 'following' ? 'following' : 'global';
  };

  // Remember last route per tab so switching tabs restores the previous view.
  //
  // These are per-ACCOUNT: `Sidebar` never unmounts on an account switch, so a
  // plain closure variable carried the previous account's DM peer into the new
  // account's DMs tab. The memory is now OWNED by a wallet
  // (lib/sidebarState.ts `createOwnedMemory`): every read and write names the
  // active wallet and resets it if that isn't the owner, and the wallet effect
  // below also resets it eagerly — so even a click racing that effect cannot
  // use another account's route. The Channels tab keeps no closure memory at
  // all: it reads the account-scoped `lastChannel` setting and only honours it
  // when that channel is in this account's visible list (see `goChatsTab`).
  const defaultFeedRoute = () =>
    `/news?feed=${getSetting('defaultFeed') === 'following' ? 'following' : 'global'}`;
  const tabMemory = createOwnedMemory(
    () => ({ feed: defaultFeedRoute(), dm: '/dm' }),
    untrack(walletAddress),
  );
  const activeWallet = () => untrack(walletAddress);

  // Track current route changes to update last-per-tab.
  // Only stick on the LIST views (`/news`, `/dm`) — clicking the tab should
  // always return to the feed/list, not to a previously-open detail or
  // compose screen.
  createEffect(() => {
    const r = route();
    if (r.view === 'news') {
      // Preserve the active feed mode so clicking the News tab from
      // Chat/DMs lands back on the same Global/Following view the user
      // was reading. Falls back to the saved default when no query is
      // present, mirroring `resolveFeedMode()` in NewsView.
      const q = r.query.feed;
      const mode = q === 'following' || q === 'global'
        ? q
        : (getSetting('defaultFeed') === 'following' ? 'following' : 'global');
      tabMemory.write(activeWallet(), { feed: `/news?feed=${mode}` });
    }
    if (r.view === 'dm-conversation' && r.params.address) {
      tabMemory.write(activeWallet(), { dm: `/dm/${r.params.address}` });
    }
  });

  // DM conversations for modern sidebar.
  // Source includes walletAddress(): an account switch must invalidate any
  // fetch still in flight for the PREVIOUS wallet. Solid's createResource only
  // discards an out-of-order resolution when a newer load has actually been
  // started (it compares the in-flight promise reference) — keying on a
  // boolean that stays `true` across the switch (tab unchanged, still
  // authenticated) never starts that newer load, so a conversation list
  // fetched under the old signer can land and render after the switch.
  const [dmConversations, { refetch: refetchDmConvs, mutate: mutateDmConvs }] = createResource(
    () => (activeTab() === 'dms' && authStatus() === 'ready') ? walletAddress() : false,
    async (walletKey) => {
      if (!walletKey) return [];
      try {
        const resp = await getClient().getDmConversations({ limit: 50 });
        // The account can switch again while this request is in flight.
        // Solid already discards the STALE RESOURCE VALUE in that case (it
        // tracks the in-flight promise reference), but this fetcher body
        // keeps running to completion regardless — so without this check the
        // cache write below would still land under the NOW-active wallet's
        // key, poisoning it with the previous account's DM peer list.
        //
        // `walletAddress()` alone (not the `switchGeneration` counter used in
        // channelCrypto.ts/dmCrypto.ts/keyVault.ts for actual key material)
        // is sufficient HERE: this cache holds plaintext DM METADATA (peer
        // addresses, timestamps) rather than key material, the write target
        // (`dmCacheKey()` above) resolves `walletAddress()` live at write
        // time regardless of this check, and there's no nested read-back call
        // like the crypto layer's first-write-wins fetch — a single recheck
        // right before the one write fully covers this function. Don't
        // "upgrade" this to `switchGeneration` reflexively; it's not wrong to
        // do so, just unnecessary complexity for UI list state.
        if (walletAddress() !== walletKey) return getCachedDmConvs();
        setCachedDmConvs(resp.conversations);
        return resp.conversations;
      } catch {
        // On failure keep showing the cached list rather than emptying the
        // sidebar — a transient fetch error (e.g. right after a node
        // restart) is not the same thing as "no conversations".
        return getCachedDmConvs();
      }
    },
    { initialValue: getCachedDmConvs() },
  );

  // Conversations hidden via "Delete conversation" — filtered out until the
  // peer sends new activity (see lib/dm-hide.ts).
  const visibleDmConversations = () => (dmConversations() ?? []).filter(
    (conv) => !isConversationHidden(conv.peer, conv.last_message_at),
  );

  // Resolve peer profiles for whatever is currently visible, regardless of
  // which path populated `dmConversations` (fresh fetch, the cached
  // `initialValue`, the stale-wallet early return, or the catch fallback —
  // all of those bypassed profile resolution entirely before this fix).
  // Guarded on "no display_name yet" rather than "key not yet in the map",
  // so a transient/empty lookup RETRIES the next time this effect runs
  // instead of sticking forever (the original bug: a failed lookup cached
  // `{}`, and the old `.has()` guard read that as permanently resolved).
  //
  // `memberProfiles()` is read via `untrack` DELIBERATELY — an earlier
  // version of this effect read it directly, which made the effect
  // subscribe to its OWN write. `setMemberProfiles` always produces a new
  // Map reference (for the reactivity below the DM list to see the update
  // at all), so for any peer that resolves to "still no display_name"
  // (any never-registered wallet, or a transient fetch failure — both
  // common, neither attacker-specific) that formed a synchronous,
  // self-retriggering loop: effect runs -> resolveProfile (cache hit) ->
  // .then microtask -> setMemberProfiles -> Solid re-runs this effect
  // synchronously inside that write -> repeat. Measured at ~2.3M calls/sec
  // with the render thread never yielding to a macrotask (not even
  // `setTimeout`) — a full UI hang, not a slowdown, and reachable by simply
  // opening the DM view with an unregistered wallet in your conversation
  // list. `untrack` makes this effect re-run only when the visible
  // conversation list itself changes (matching `DmConversationView.tsx`'s
  // header, which never reads its own `peerProfile()` signal inside its
  // resolving effect either) — writes to `memberProfiles` still propagate
  // to every consumer that reads it directly in render, just not back into
  // this effect's own trigger set.
  createEffect(() => {
    for (const conv of visibleDmConversations()) {
      if (!untrack(() => memberProfiles().get(conv.peer)?.display_name)) {
        resolveProfile(conv.peer).then((p) => {
          setMemberProfiles((prev) => { const next = new Map(prev); next.set(conv.peer, p); return next; });
        });
      }
    }
  });

  const channelInitial = (ch: { display_name?: string; slug: string }) =>
    (ch.display_name || ch.slug || '#').slice(0, 1).toUpperCase();


  const handleContextMenu = (e: MouseEvent, channelId: number, creator?: string) => {
    e.preventDefault();
    setContextMenu({ x: e.clientX, y: e.clientY, channelId, creator });
  };

  const handleMarkRead = async () => {
    const ctx = contextMenu();
    if (!ctx) return;
    setContextMenu(null);
    try {
      await getClient().markChannelRead(ctx.channelId);
      setUnreadCounts((prev) => {
        const next = { ...prev };
        delete next[String(ctx.channelId)];
        return next;
      });
    } catch { /* ignore */ }
  };

  // Right-click "mark as read" for a DM conversation (mirrors the channel menu).
  const handleDmContextMenu = (e: MouseEvent, address: string, unread: number) => {
    e.preventDefault();
    setDmContextMenu({ x: e.clientX, y: e.clientY, address, unread });
  };

  const handleDmMarkRead = async () => {
    const ctx = dmContextMenu();
    if (!ctx) return;
    setDmContextMenu(null);
    try {
      await getClient().markDmRead(ctx.address);
      setDmUnreadTotal((t) => Math.max(0, t - (ctx.unread || 0)));
      refetchDmConvs();
    } catch { /* ignore */ }
  };

  // "Delete conversation" — hides it from this user's list (see lib/dm-hide.ts);
  // reappears automatically if the peer sends a new message. No server call:
  // purely local, synced cross-device via the encrypted SettingsSync blob.
  const handleDmDelete = async () => {
    const ctx = dmContextMenu();
    const ctxOwner = walletAddress();
    setDmContextMenu(null);
    if (!ctx) return;
    if (!(await confirmDialog(t('dm_delete_confirm')))) return;
    // The dialog awaited; if the account switched meanwhile, this menu
    // belonged to the other account — don't hide its peer in this one's list.
    if (ctxOwner !== walletAddress()) return;
    hideConversation(ctx.address);
    // A hidden conversation must stop counting toward the DM / tray badge:
    // clear its unread server-side too (best-effort; it reappears — with a
    // fresh count — when the peer writes again).
    getClient().markDmRead(ctx.address)
      .then(() => { if (ctxOwner === walletAddress()) setDmUnreadTotal((n) => Math.max(0, n - (ctx.unread || 0))); })
      .catch(() => {});
    if (route().view === 'dm-conversation' && route().params.address === ctx.address) {
      navigate('/dm');
    }
    // Deferred so a flush triggered by the navigate's unmount (the open
    // conversation's persist effect writing its last snapshot) lands FIRST —
    // otherwise that flush would silently resurrect the cache entry immediately
    // after this clears it. Ported from web 0.80.0's Sidebar.tsx.
    setTimeout(() => clearCachedMessages('dm', ctx.address, getCurrentNodeUrl()), 0);
  };

  // Close context menus on any click
  const closeContextMenu = () => { setContextMenu(null); setDmContextMenu(null); };
  if (typeof document !== 'undefined') {
    document.addEventListener('click', closeContextMenu);
    onCleanup(() => document.removeEventListener('click', closeContextMenu));
  }
  const [unreadCounts, setUnreadCounts] = createSignal<Record<string, number>>({});
  // Per-channel count of unread messages that @-mention the viewer. Used to
  // show an `@` indicator next to the unread badge so users see *where* they
  // were pinged at a glance. Older nodes don't return this — treat as empty.
  const [mentionCounts, setMentionCounts] = createSignal<Record<string, number>>({});
  const [dmUnreadTotal, setDmUnreadTotal] = createSignal(0);
  const [notifUnread, setNotifUnread] = createSignal(0);

  // --- Private channel member list (collapsible per channel) ---
  const [expandedMembers, setExpandedMembers] = createSignal<Set<number>>(new Set());
  const [channelMembers, setChannelMembers] = createSignal<Record<number, { address: string; role: string }[]>>({});

  const toggleMembers = async (channelId: number) => {
    const expanded = new Set(expandedMembers());
    if (expanded.has(channelId)) {
      expanded.delete(channelId);
      setExpandedMembers(expanded);
      return;
    }
    expanded.add(channelId);
    setExpandedMembers(expanded);
    // Fetch members if not already loaded
    if (!channelMembers()[channelId]) {
      try {
        const resp = await getClient().getChannelMembers(channelId, { limit: 100 });
        // Resolve profiles first, then sort
        const members = resp.members;
        for (const m of members) {
          // Guard on "has a display_name yet", not "key present at all"
          // (re-audit finding: the DM list's identical sticky-`.has()` bug
          // — a failed/empty lookup cached `{}` forever — lives on this
          // SAME `memberProfiles` map, and a DM peer who is also a channel
          // member could already have that empty entry written here before
          // this function ever runs, permanently blocking resolution for
          // the member list too). This call site is a plain async event
          // handler, not a `createEffect`, so there's no risk of the
          // self-retriggering loop that guard's naive fix caused elsewhere
          // — it only needs to actually retry.
          if (!memberProfiles().get(m.address)?.display_name) {
            resolveProfile(m.address).then((p) => {
              setMemberProfiles((prev) => { const next = new Map(prev); next.set(m.address, p); return next; });
              // Re-sort after profile resolves
              sortAndStoreMembers(channelId, members);
            });
          }
        }
        sortAndStoreMembers(channelId, members);
      } catch { /* ignore */ }
    }
  };

  /** Sort members: creator > moderator > named users > wallets, alphabetically within each. */
  const sortAndStoreMembers = (channelId: number, members: { address: string; role: string }[]) => {
    const roleOrder = (role: string) => role === 'creator' ? 0 : role === 'moderator' ? 1 : 2;
    const sorted = [...members].sort((a, b) => {
      const ra = roleOrder(a.role), rb = roleOrder(b.role);
      if (ra !== rb) return ra - rb;
      const nameA = memberProfiles().get(a.address)?.display_name || '';
      const nameB = memberProfiles().get(b.address)?.display_name || '';
      // Named users before wallets
      if (nameA && !nameB) return -1;
      if (!nameA && nameB) return 1;
      // Alphabetical within group
      const labelA = (nameA || a.address).toLowerCase();
      const labelB = (nameB || b.address).toLowerCase();
      return labelA.localeCompare(labelB);
    });
    setChannelMembers((prev) => ({ ...prev, [channelId]: sorted }));
  };

  const memberDisplayName = (addr: string) => {
    const p = memberProfiles().get(addr);
    return p?.display_name || `${addr.slice(0, 8)}...${addr.slice(-4)}`;
  };

  // --- Member context menu (right-click on member in sidebar) ---
  const [memberMenu, setMemberMenu] = createSignal<{
    x: number; y: number; channelId: number; address: string; role: string; creator?: string;
  } | null>(null);

  const closeMemberMenu = () => setMemberMenu(null);
  if (typeof document !== 'undefined') {
    document.addEventListener('click', closeMemberMenu);
    onCleanup(() => document.removeEventListener('click', closeMemberMenu));
  }

  // Account switch: drop everything this component holds for the PREVIOUS
  // account — tab route memory, fetched private-channel member lists (and
  // which were expanded), and any open context menu (whose action would
  // otherwise run against the old account's channel/peer under the new
  // account's signer). Keyed on `walletAddress` ONLY: a broader dependency
  // would also wipe this state on unrelated changes.
  createEffect(on(walletAddress, () => {
    tabMemory.reset(activeWallet());
    setChannelMembers({});
    setExpandedMembers(new Set<number>());
    setContextMenu(null);
    setDmContextMenu(null);
    setMemberMenu(null);
  }, { defer: true }));

  /** Get the current user's role in a channel from the cached member list. */
  const myRoleIn = (channelId: number): string => {
    const members = channelMembers()[channelId];
    if (!members) return 'member';
    const me = walletAddress();
    const entry = members.find((m) => m.address === me);
    return entry?.role || 'member';
  };

  const isModOrOwner = (channelId: number) => {
    const role = myRoleIn(channelId);
    return role === 'creator' || role === 'moderator';
  };

  const isOwner = (channelId: number) => myRoleIn(channelId) === 'creator';

  /** Refresh member list for a channel after moderation action. */
  const refreshMembers = async (channelId: number) => {
    try {
      const resp = await getClient().getChannelMembers(channelId, { limit: 100 });
      setChannelMembers((prev) => ({ ...prev, [channelId]: resp.members }));
      for (const m of resp.members) {
        // Same sticky-`.has()` fix as `toggleMembers` above.
        if (!memberProfiles().get(m.address)?.display_name) {
          resolveProfile(m.address).then((p) => {
            setMemberProfiles((prev) => { const next = new Map(prev); next.set(m.address, p); return next; });
          });
        }
      }
    } catch { /* ignore */ }
  };

  const handleMemberAction = async (action: string) => {
    const ctx = memberMenu();
    if (!ctx) return;
    setMemberMenu(null);
    const client = getClient();
    try {
      switch (action) {
        case 'profile':
          go(`/user/${ctx.address}`);
          break;
        case 'kick':
          if (await confirmDialog(`Kick ${memberDisplayName(ctx.address)}?`))  {
            await client.kickUser(ctx.channelId, ctx.address);
            await refreshMembers(ctx.channelId);
          }
          break;
        case 'ban': {
          const reason = await promptDialog(t('channel_ban_reason'));
          if (reason !== null) {
            await client.banUser(ctx.channelId, ctx.address, reason || undefined);
            await refreshMembers(ctx.channelId);
          }
          break;
        }
        case 'promote': {
          await client.addModerator(ctx.channelId, ctx.address);
          await refreshMembers(ctx.channelId);
          break;
        }
        case 'demote': {
          await client.removeModerator(ctx.channelId, ctx.address);
          await refreshMembers(ctx.channelId);
          break;
        }
      }
    } catch (e: any) {
      alert(e?.message || 'Action failed');
    }
  };

  /** Navigate and auto-close sidebar on mobile. */
  const go = (path: string) => {
    navigate(path);
    props.onNavigate?.();
  };

  const [channelVersion, setChannelVersion] = createSignal(0);
  const [hasLoadedOnce, setHasLoadedOnce] = createSignal(false);
  // Source includes walletAddress(): without it, an account switch never
  // starts a newer load, so a listChannels() response still in flight for the
  // PREVIOUS account (e.g. the 12s poll firing right as the user switches)
  // resolves after the switch and is applied as if it were the new account's
  // list — including that account's private channels. syncJoinedWithApi()
  // below then persists them into the (possibly brand-new) active wallet's
  // own joined-channels storage, permanently, because a fresh account has
  // `storageInitialized() === false` and seeds any channel_type===2 entry it
  // is handed. See project memory: cross-account private channel leak,
  // 2026-09-04.
  // Which wallet the CURRENT `allChannels()` value was fetched live for, or
  // null while it is a cache fallback / in flight. Defence in depth for the
  // joined-channels sync below: that sync persists into the active account's
  // storage, so it must only ever run on a list this account's own signer
  // fetched — never on a value Solid is still showing from the previous
  // account during a switch, nor on a cached fallback.
  let liveListOwner: string | null = null;
  const [allChannels, { refetch: refetchChannels, mutate: mutateAllChannels }] = createResource(
    () => [channelVersion(), walletAddress()] as const,
    async ([, wallet]) => {
      liveListOwner = null;
      try {
        const client = getClient();
        const resp = await client.listChannels(1, 50);
        // See the walletKey check in the dmConversations fetcher above: this
        // body keeps running after a mid-flight account switch even though
        // Solid discards the stale RESOURCE value, so the cache write and the
        // syncJoinedWithApi() effect below it must not see the old account's
        // response as if it belonged to the now-active wallet.
        if (walletAddress() !== wallet) return getCachedChannels();
        setCachedChannels(resp.channels);
        liveListOwner = wallet;
        return resp.channels;
      } catch {
        // On failure keep showing the cached list rather than emptying the
        // sidebar (which would also drop private/joined channels the user
        // owns or is a member of).
        return getCachedChannels();
      } finally {
        setHasLoadedOnce(true);
      }
    },
    { initialValue: getCachedChannels() },
  );

  // The instant the wallet changes, clear both list resources' DISPLAYED
  // value to THIS account's own cache instead of leaving the PREVIOUS
  // account's real channel/DM list on screen for the one round trip it
  // takes the fresh fetch — already correctly re-triggered by including
  // walletAddress() in each resource's source (see the comments on
  // `allChannels`/`dmConversations` above) — to resolve. Without this,
  // `createResource` keeps rendering its last-resolved value across a
  // source change; since `Sidebar` never unmounts on a switch, that stale
  // value is the other account's real private-channel list / DM peer list,
  // not an inert placeholder. `mutate()` only changes what's rendered — it
  // doesn't skip, cancel, or interfere with the real fetch the source
  // change already started.
  createEffect(() => {
    walletAddress(); // establishes the reactive dependency
    mutateAllChannels(getCachedChannels());
    mutateDmConvs(getCachedDmConvs());
  });

  // Sync joined set with API data whenever the channel list refreshes.
  // Handles first-time migration and auto-adds private channels.
  createEffect(() => {
    const all = allChannels();
    const me = walletAddress();
    if (!canUseLiveChannelList({
      loading: allChannels.loading, liveOwner: liveListOwner, wallet: me, authReady: authStatus() === 'ready',
    })) return;
    if (all && all.length > 0) {
      syncJoinedWithApi(all);
    }
  });

  // Fresh-account unread baseline (see lib/unreadBaseline.ts): a brand-new
  // wallet has never read the default channel, so the node reports it fully
  // unread. Once THIS wallet's first live list is in, mark the default channel
  // read and clear the flag. Same live-ownership gate as the sync above.
  let baselineInFlight: string | null = null;
  createEffect(() => {
    const all = allChannels();
    const me = walletAddress();
    if (!me || !canUseLiveChannelList({
      loading: allChannels.loading, liveOwner: liveListOwner, wallet: me, authReady: authStatus() === 'ready',
    })) return;
    if (baselineInFlight === me || !isUnreadBaselinePending(me)) return;
    const def = (all ?? []).find((ch) => ch.slug === DEFAULT_CHANNEL_SLUG);
    if (!def) return; // retried on the next live list
    baselineInFlight = me;
    getClient().markChannelRead(def.channel_id)
      .then(() => {
        clearUnreadBaselinePending(me);
        if (walletAddress() !== me) return;
        setUnreadCounts((prev) => {
          const key = String(def.channel_id);
          if (!(key in prev)) return prev;
          const next = { ...prev };
          delete next[key];
          return next;
        });
      })
      .catch(() => { /* flag stays set; retried on a later live list */ })
      .finally(() => { if (baselineInFlight === me) baselineInFlight = null; });
  });

  // Filter: show only joined channels + default "ogmara" channel.
  // Unauthenticated users see only the default channel.
  const channels = createMemo(() => {
    const all = allChannels() || [];
    if (authStatus() !== 'ready') {
      return all.filter((ch) => ch.slug === DEFAULT_CHANNEL_SLUG);
    }
    const joined = joinedSignal(); // reactive — memo re-runs when join/leave changes it
    return all.filter((ch) =>
      ch.slug === DEFAULT_CHANNEL_SLUG || joined.has(ch.channel_id),
    );
  });

  // Channel ids actually rendered in the sidebar — the only channels whose
  // unread counts the user can see or clear. The node reports counts for every
  // readable public channel (see lib/unreadTotals.ts); badges sum only these.
  const visibleChannelIds = createMemo(
    () => new Set(channels().map((ch) => String(ch.channel_id))) as ReadonlySet<string>,
  );
  const visibleChannelUnread = createMemo(() => sumVisibleUnread(unreadCounts(), visibleChannelIds()));

  /** Channels tab: reopen this account's last channel, but only if it is one
   *  of the channels this account's sidebar actually lists. `lastChannel` is
   *  account-scoped, yet can name a channel the account merely viewed (or one
   *  it has since left) — never navigate the user into a channel the sidebar
   *  doesn't show. Otherwise behave as with no memory: just switch the tab. */
  const goChatsTab = () => {
    const last = getSetting('lastChannel');
    if (last && visibleChannelIds().has(String(last))) go(`/chat/${last}`);
  };

  // --- Channel organization (groups + custom ordering) ---
  // Resolved, ordered sidebar layout. Reacts to both the channel list and the
  // synced organization. The search box still filters within the resolved list.
  const layout = createMemo(() => resolveSidebarLayout(channels() as OrgChannel[], channelOrg()));

  // Apply a free-text filter to a list of channels (Modern search box).
  const filterList = (list: OrgChannel[]): OrgChannel[] => {
    const q = searchQuery().trim().toLowerCase();
    if (!q) return list;
    return list.filter((ch) =>
      (ch.display_name || '').toLowerCase().includes(q) || ch.slug.toLowerCase().includes(q),
    );
  };

  // Auto-pull the synced objects (channel org, hidden DMs, followed topics)
  // once when the wallet becomes ready, and again on the `settings_changed`
  // WS nudge (l2-node 0.124.0+). Best-effort, LWW-guarded.
  // Tracks the wallet the last pull ran for, not just whether one ran —
  // `authStatus()` returns to the same 'ready' value on every account switch,
  // so a plain boolean latch never re-arms and channel-org sync silently
  // stops working for every account after the first one switched to in a
  // session.
  let orgPulledFor: string | null = null;
  // downloadChannelOrg captures the account and exports ITS key itself; it
  // must not be handed a key exported here first (mid-switch that key can
  // already belong to the next account while every account check still names
  // this one — see settings-sync.ts `keyForCaptured`).
  const pullSyncedObjects = () => {
    downloadChannelOrg().catch(() => {});
  };
  createEffect(() => {
    const addr = walletAddress();
    if (authStatus() === 'ready' && addr && orgPulledFor !== addr) {
      orgPulledFor = addr;
      pullSyncedObjects();
    }
  });
  let settingsChangedTimer: ReturnType<typeof setTimeout> | null = null;
  const settingsChangedCleanup = onWsEvent((event) => {
    if (event.type !== 'settings_changed') return;
    if (settingsChangedTimer) clearTimeout(settingsChangedTimer);
    settingsChangedTimer = setTimeout(pullSyncedObjects, 1000);
  });
  onCleanup(() => {
    if (settingsChangedTimer) clearTimeout(settingsChangedTimer);
    settingsChangedCleanup();
  });

  // --- Group editing UI state ---
  const [groupMenu, setGroupMenu] = createSignal<{ x: number; y: number; groupId: string } | null>(null);
  const [renamingGroup, setRenamingGroup] = createSignal<string | null>(null);
  // Close on any click OUTSIDE the trigger button or the menu itself. We cannot
  // rely on stopPropagation here: SolidJS delegates onClick to the document, so
  // the opening click reaches this sibling document listener regardless — a
  // target check is the robust pattern (same as the burger menu).
  const closeGroupMenu = (e: MouseEvent) => {
    const tgt = e.target as HTMLElement;
    if (tgt.closest('.org-group-menu-btn') || tgt.closest('.sidebar-context-menu')) return;
    setGroupMenu(null);
  };
  if (typeof document !== 'undefined') {
    document.addEventListener('click', closeGroupMenu);
    onCleanup(() => document.removeEventListener('click', closeGroupMenu));
  }

  const handleNewGroup = () => {
    const id = createGroup(t('sidebar_new_group_default'));
    if (id) setRenamingGroup(id);
  };

  const commitRename = (id: string, value: string) => {
    const v = value.trim();
    if (v) renameGroup(id, v);
    setRenamingGroup(null);
  };

  const handleDeleteGroup = async (id: string) => {
    setGroupMenu(null);
    if (await confirmDialog(t('sidebar_delete_group_confirm'))) deleteGroup(id);
  };

  const moveGroup = (id: string, dir: -1 | 1) => {
    setGroupMenu(null);
    const ids = layout().groups.map((rg) => rg.group.id);
    const i = ids.indexOf(id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    reorderGroups(ids);
  };

  // Aggregate unread for a collapsed group header.
  const groupUnread = (g: ResolvedGroup): number =>
    g.channels.reduce((sum, ch) => sum + (unreadCounts()[String(ch.channel_id)] ?? 0), 0);

  // --- Channel drag-and-drop (reorder within / move across groups) ---
  // Droppable ids are bucket ids (group uuid or UNGROUPED_BUCKET, both strings);
  // draggable ids are channel ids (numbers). That type split lets us tell a drop
  // onto a container apart from a drop onto another channel.
  const [draggedChannel, setDraggedChannel] = createSignal<OrgChannel | null>(null);

  /** The ordered channel ids currently shown in a bucket. */
  const bucketIds = (bucket: string): number[] => {
    const l = layout();
    if (bucket === UNGROUPED_BUCKET) return l.ungrouped.map((c) => c.channel_id);
    const g = l.groups.find((rg) => rg.group.id === bucket);
    return g ? g.channels.map((c) => c.channel_id) : [];
  };

  /** Which bucket a channel currently lives in. */
  const bucketOfChannel = (channelId: number): string => {
    const l = layout();
    for (const g of l.groups) {
      if (g.channels.some((c) => c.channel_id === channelId)) return g.group.id;
    }
    return UNGROUPED_BUCKET;
  };

  const onDragStart = ({ draggable }: DragEvent) => {
    const id = Number(draggable.id);
    const ch = (channels() as OrgChannel[]).find((c) => c.channel_id === id) ?? null;
    setDraggedChannel(ch);
  };

  const onDragEnd = ({ draggable, droppable }: DragEvent) => {
    setDraggedChannel(null);
    if (!draggable || !droppable) return;
    const draggedId = Number(draggable.id);
    const overId = droppable.id;
    let targetBucket: string;
    let index: number;
    if (typeof overId === 'number') {
      targetBucket = bucketOfChannel(overId);
      const ids = bucketIds(targetBucket);
      index = ids.indexOf(overId);
    } else {
      targetBucket = String(overId);
      index = bucketIds(targetBucket).length; // dropped on the container → append
    }
    if (index < 0) index = bucketIds(targetBucket).length;

    const ids = bucketIds(targetBucket).filter((id) => id !== draggedId);
    ids.splice(Math.min(index, ids.length), 0, draggedId);
    const groupId = targetBucket === UNGROUPED_BUCKET ? null : targetBucket;
    setBucketOrder(groupId, ids);
  };

  // --- Shared grouped-list rendering (used by both Modern and Classic) ---

  /** A group section header: collapse toggle, name / inline rename, kebab menu. */
  const groupHeader = (rg: ResolvedGroup) => {
    const g = rg.group;
    return (
      <div class="org-group-header">
        <Show
          when={renamingGroup() === g.id}
          fallback={
            <button class="org-group-toggle" onClick={() => toggleGroupCollapsed(g.id)} title={g.name}>
              <span class={`collapse-arrow ${!isGroupCollapsed(g.id) ? 'open' : ''}`}>▸</span>
              <span class="org-group-name">{g.name}</span>
              <Show when={isGroupCollapsed(g.id) && groupUnread(rg) > 0}>
                <span class="unread-badge">{groupUnread(rg)}</span>
              </Show>
            </button>
          }
        >
          {/* Rename input is a SIBLING of the toggle button, never nested inside
              it (an <input> in a <button> is invalid and not editable). */}
          <input
            class="org-group-rename"
            value={g.name}
            ref={(el) => setTimeout(() => el.focus(), 0)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commitRename(g.id, e.currentTarget.value);
              else if (e.key === 'Escape') setRenamingGroup(null);
            }}
            onBlur={(e) => commitRename(g.id, e.currentTarget.value)}
          />
        </Show>
        <Show when={renamingGroup() !== g.id}>
          <button
            class="org-group-menu-btn"
            title={t('sidebar_group_options')}
            onClick={(e) => { e.stopPropagation(); setGroupMenu({ x: e.clientX, y: e.clientY, groupId: g.id }); }}
          >⋯</button>
        </Show>
      </div>
    );
  };

  /** The floating group context menu (rename / delete / move up-down). */
  const groupMenuEl = () => (
    <Show when={groupMenu()} keyed>
      {(menu) => (
        <div ref={keepMenuInViewport} class="sidebar-context-menu" style={`left:${menu.x}px; top:${menu.y}px`} onClick={(e) => e.stopPropagation()}>
          <button onClick={() => { setRenamingGroup(menu.groupId); setGroupMenu(null); }}>{t('sidebar_rename_group')}</button>
          <button onClick={() => moveGroup(menu.groupId, -1)}>{t('sidebar_move_up')}</button>
          <button onClick={() => moveGroup(menu.groupId, 1)}>{t('sidebar_move_down')}</button>
          <button class="danger" onClick={() => handleDeleteGroup(menu.groupId)}>{t('sidebar_delete_group')}</button>
        </div>
      )}
    </Show>
  );

  /**
   * Render the full grouped + drag-and-drop channel list. `renderRow` supplies
   * each style's own channel-row markup; the default channel is pinned first and
   * is never draggable.
   */
  const renderGroupedChannels = (renderRow: (ch: OrgChannel) => JSX.Element) => {
    const l = layout();
    return (
      <DragDropProvider collisionDetector={closestCenter} onDragStart={onDragStart} onDragEnd={onDragEnd}>
        <DragDropSensors />
        <Show when={l.defaultChannel}>{renderRow(l.defaultChannel!)}</Show>
        <For each={l.groups}>
          {(rg) => (
            <div class="org-group">
              {groupHeader(rg)}
              <Show when={!isGroupCollapsed(rg.group.id)}>
                <DroppableBucket id={rg.group.id}>
                  <For each={filterList(rg.channels)}>
                    {(ch) => <DraggableChannel id={ch.channel_id}>{renderRow(ch)}</DraggableChannel>}
                  </For>
                  <Show when={rg.channels.length === 0}>
                    <div class="org-group-empty">{t('sidebar_group_empty')}</div>
                  </Show>
                </DroppableBucket>
              </Show>
            </div>
          )}
        </For>
        {/* Divider before the ungrouped channels, but only when there is at
            least one group above them — keeps the un-customized list clean.
            It can collapse exactly like a real group (via the same sentinel
            id DroppableBucket already uses for the drop target); with no
            groups there is no header at all, so nothing to collapse. */}
        <Show when={l.groups.length > 0 && filterList(l.ungrouped).length > 0}>
          <div class="org-group-header org-ungrouped-header">
            <button class="org-group-toggle" onClick={() => toggleGroupCollapsed(UNGROUPED_BUCKET)}>
              <span class={`collapse-arrow ${!isGroupCollapsed(UNGROUPED_BUCKET) ? 'open' : ''}`}>▸</span>
              <span class="org-group-name">{t('sidebar_ungrouped')}</span>
            </button>
          </div>
        </Show>
        <Show when={l.groups.length === 0 || !isGroupCollapsed(UNGROUPED_BUCKET)}>
          <DroppableBucket id={UNGROUPED_BUCKET}>
            <For each={filterList(l.ungrouped)}>
              {(ch) => <DraggableChannel id={ch.channel_id}>{renderRow(ch)}</DraggableChannel>}
            </For>
          </DroppableBucket>
        </Show>
        <DragOverlay>
          <Show when={draggedChannel()}>
            <div class="org-drag-overlay">
              {(draggedChannel()!.display_name || draggedChannel()!.slug)}
            </div>
          </Show>
        </DragOverlay>
      </DragDropProvider>
    );
  };

  // Listen for channel list changes (create/leave/delete)
  if (typeof window !== 'undefined') {
    const onChannelsChanged = () => setChannelVersion(v => v + 1);
    window.addEventListener('ogmara:channels-changed', onChannelsChanged);
    onCleanup(() => window.removeEventListener('ogmara:channels-changed', onChannelsChanged));
  }

  // Poll unread counts + refresh channel list every 30 seconds when authenticated
  let pollTimer: ReturnType<typeof setInterval> | null = null;
  const pollData = async () => {
    if (authStatus() !== 'ready') return;
    // Captured up front: if the account switches while this poll is in
    // flight, its results belong to the OLD account and must not be applied
    // to counters/badges the UI now attributes to whichever account is
    // active when the poll resolves (same class of cross-account bug as the
    // channel/DM list leak this poll's refetchChannels() call feeds into).
    const polledFor = walletAddress();
    try {
      const client = getClient();
      const lastSeenNotif = parseInt(scopedGet('ogmara.lastSeenNotifTs') || '0', 10);
      const [unread, dmUnread, notifResp] = await Promise.all([
        // audit 2026-06-07 B4.1: fallback must include `mentions` so the union keeps the field
        client.getUnreadCounts().catch(() => ({ unread: {}, mentions: {} })),
        client.getDmUnread().catch(() => ({ unread: {} })),
        client.getNotifications(lastSeenNotif || undefined, 50).catch(() => ({ notifications: [] })),
        // Refresh channel list
        refetchChannels(),
      ]);
      if (walletAddress() !== polledFor) return;
      const dmCounts = dmUnread.unread ?? {};
      const dmTotal = Object.values(dmCounts).reduce((a: number, b: number) => a + b, 0);
      const notifCount = (notifResp as any).notifications?.length ?? 0;
      // Batched so the reactive tray-badge writer below sees one consistent
      // total per poll instead of three intermediate ones.
      batch(() => {
        setUnreadCounts(unread.unread ?? {});
        setMentionCounts(unread.mentions ?? {});
        setDmUnreadTotal(dmTotal);
        setNotifUnread(notifCount);
      });
      // Keep the DM conversation list fresh while sitting on the DMs tab — the
      // resource otherwise only refetches on tab change / mark-read, so a brand-new
      // incoming conversation wouldn't appear until you navigated away and back.
      if (activeTab() === 'dms') refetchDmConvs();
      // The tray badge is NOT written here — see the single reactive writer
      // below, which also limits channel unreads to the visible channels.
    } catch { /* ignore */ }
  };
  createEffect(() => {
    // Track walletAddress() too, not just authStatus() — authStatus() stays
    // 'ready' across an account switch (same value in, same value out), so a
    // switch never re-triggered this effect on its own. The OLD interval
    // just kept ticking on its OLD 12s cadence, and until it happened to
    // fire again, the tray badge / sidebar unread counts kept showing
    // whatever the PREVIOUS account's last poll computed — up to 12 seconds
    // of a stale cross-account number on screen, and indefinitely on a full
    // disconnect (authStatus() -> 'none' cleared the timer but never zeroed
    // the display). Re-arming here, keyed on the wallet, closes both: a
    // switch restarts polling immediately under the new account, and the
    // reset below means nothing stale is ever left on screen in between.
    const wallet = walletAddress();
    if (pollTimer) clearInterval(pollTimer);
    setUnreadCounts({});
    setMentionCounts({});
    setDmUnreadTotal(0);
    setNotifUnread(0);
    if (authStatus() === 'ready' && wallet) {
      // untrack: the poll reads other signals (settings, the channel list) before
      // its first request; tracked, each of them ran it again, six times per start.
      void untrack(pollData);
      pollTimer = setInterval(pollData, 12000);
      // Resume channel key epochs a previous session left unfinished (the
      // persisted epoch NUMBER, never a key) for channels still joined.
      void resumePendingEpochKeys((id) => untrack(() => joinedSignal()).has(id));
    }
  });
  onCleanup(() => { if (pollTimer) clearInterval(pollTimer); });

  // Desktop tray badge — the ONE writer. Reactive, so every change (poll,
  // mark-read, join/leave, account switch, sign-out) updates it immediately,
  // and it counts only channels the sidebar shows plus DMs and notifications.
  createEffect(() => {
    const ready = authStatus() === 'ready' && !!walletAddress();
    updateTrayBadge(ready ? visibleChannelUnread() + dmUnreadTotal() + notifUnread() : 0);
  });

  // Live: a new incoming DM should surface a brand-new conversation in the list
  // immediately (not only after the 12s poll or a tab switch).
  const dmWsCleanup = onWsEvent((event) => {
    if (event.type === 'dm') {
      refetchDmConvs();
      void pollData();
    }
  });
  onCleanup(dmWsCleanup);

  const currentChannelId = () => {
    const r = route();
    if (r.view === 'chat' && r.params.channelId) {
      return parseInt(r.params.channelId, 10);
    }
    return null;
  };

  // Live private-channel membership changes (member-targeted push from our node):
  //  - someone joined a channel I'm in → wrap the channel epoch key to them so they
  //    can read (E2E: only a member's client holds the key — no node custody). This
  //    is the reliable key-delivery path; it no longer depends on me actively viewing
  //    the channel when a new member joins.
  //  - I got kicked/banned → drop the channel locally + bounce out of its view.
  const memberWsCleanup = onWsEvent((event) => {
    if (event.type !== 'channel_members_changed') return;
    const ev = event as { channel_id: number; action: string; member: string; key_epoch_floor?: number };
    const me = walletAddress();
    const isMe = !!me && !!ev.member && ev.member.toLowerCase() === me.toLowerCase();
    if (isMe && (ev.action === 'kick' || ev.action === 'ban')) {
      removeJoinedChannel(ev.channel_id);
      window.dispatchEvent(new Event('ogmara:channels-changed'));
      if (currentChannelId() === ev.channel_id) navigate('/news');
      return;
    }
    // Verify-before-cover (protocol §3.9.2) type hint from the sidebar's
    // list: undefined when the channel isn't in it (cover deferred below the
    // private id floor; a private-range id is always verified regardless).
    const coverHint = (): boolean | undefined => {
      const ch = untrack(() => channels()).find((c) => c.channel_id === ev.channel_id);
      return typeof ch?.channel_type === 'number' ? ch.channel_type === 2 : undefined;
    };
    if (ev.action === 'join' && !isMe && joinedSignal().has(ev.channel_id)) {
      // A member-change event: one immediate (bounded) pass, not throttled.
      void coverChannelMembers(ev.channel_id, coverHint(), { immediate: true });
    }
    // P2d: a removal raised the channel's key-epoch floor — re-key to it (wrapping
    // a fresh key to the remaining members only) so the removed member can't read
    // future messages. Any remaining member may rotate; the node arbitrates. Runs app-wide
    // (even if I'm not viewing the channel) so rotation isn't deferred to a mod's view.
    if ((ev.action === 'kick' || ev.action === 'ban' || ev.action === 'leave')
        && !isMe && ev.key_epoch_floor && joinedSignal().has(ev.channel_id)) {
      // Node-arbitrated epoch (SDK establishEpochKey): concurrent rotators
      // converge on the node's one winner. A no-op for public-range channels
      // without a creator pin (id-floor rule).
      void rotateChannelKey(ev.channel_id, ev.key_epoch_floor);
    }
  });
  onCleanup(memberWsCleanup);

  // Channel deleted by its creator: drop it locally + bounce out of its view,
  // same as the kick/ban handling above. Reaches every member's node (host or
  // federated) via the node's channel_deleted broadcast — without this the
  // channel just sits in the sidebar forever since "joined channels" is a
  // client-local list, not something that resyncs from the server on its own.
  const channelDeletedWsCleanup = onWsEvent((event) => {
    if (event.type !== 'channel_deleted') return;
    const ev = event as { channel_id: number };
    removeJoinedChannel(ev.channel_id);
    window.dispatchEvent(new Event('ogmara:channels-changed'));
    if (currentChannelId() === ev.channel_id) navigate('/news');
  });
  onCleanup(channelDeletedWsCleanup);

  const isView = (view: string) => {
    const r = route();
    if (view === 'news') return r.view === 'news' || r.view === 'news-detail' || r.view === 'compose';
    if (view === 'dm') return r.view === 'dm' || r.view === 'dm-conversation';
    if (view === 'bookmarks') return r.view === 'bookmarks';
    if (view === 'search') return r.view === 'search';
    if (view === 'settings') return r.view === 'settings' || r.view === 'topics-settings' || r.view === 'accounts' || r.view === 'accounts-add';
    return false;
  };

  // --- Modern sidebar render ---
  const modernSidebar = () => (
    <aside
      class={`sidebar ${isMobileViewport() ? 'mobile-open' : ''}`}
      style={isMobileViewport()
        ? { display: 'flex', 'flex-direction': 'column', width: '100%', height: '100%', position: 'relative' }
        : { display: 'flex', 'flex-direction': 'column', width: `${sidebarWidth()}px`, 'min-width': `${sidebarWidth()}px`, height: '100%', position: 'relative' }
      }
    >
      <div class="sidebar-header" style="display:flex; align-items:center; gap:8px; padding:8px 16px 8px 12px; border-bottom:1px solid var(--color-border)">
        <div class="sidebar-burger-wrap" style="position:relative; flex-shrink:0">
          <Show
            when={isMobileViewport() && !mobileListOpen()}
            fallback={
              <button style="width:38px; height:38px; border-radius:50%; color:var(--color-text-secondary); display:flex; align-items:center; justify-content:center"
                onClick={(e) => { e.stopPropagation(); setBurgerOpen(!burgerOpen()); }}>
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/>
                </svg>
              </button>
            }
          >
            <button style="width:38px; height:38px; border-radius:50%; color:var(--color-text-secondary); display:flex; align-items:center; justify-content:center"
              onClick={() => showMobileList()}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M19 12H5"/><polyline points="12 19 5 12 12 5"/>
              </svg>
            </button>
          </Show>
          <Show when={burgerOpen()}>
            <div style="position:absolute; top:42px; left:0; background:var(--color-bg-secondary); border:1px solid var(--color-border); border-radius:var(--radius-md); box-shadow:0 4px 16px rgba(0,0,0,0.35); z-index:10000; padding:4px; min-width:220px" role="menu">
              <Show when={authStatus() === 'ready' && walletAddress()}>
                <button style="display:flex; align-items:center; gap:8px; padding:8px 12px; width:100%; text-align:left; border-radius:var(--radius-sm); cursor:pointer"
                  onClick={() => modernNavTo(`/user/${walletAddress()}`)}>
                  <Show
                    when={burgerAvatarSrc()}
                    fallback={
                      <span style="width:36px; height:36px; border-radius:50%; background:var(--color-accent-bg); color:var(--color-accent-primary); display:flex; align-items:center; justify-content:center; font-size:13px; font-weight:700; flex-shrink:0">
                        {(burgerProfile().display_name || walletAddress() || '').slice(0, 2).toUpperCase()}
                      </span>
                    }
                  >
                    <img src={burgerAvatarSrc()!} alt="" style="width:36px; height:36px; border-radius:50%; object-fit:cover; flex-shrink:0" />
                  </Show>
                  <div style="overflow:hidden">
                    <div style="font-weight:600; font-size:var(--font-size-sm); color:var(--color-text-primary); white-space:nowrap; overflow:hidden; text-overflow:ellipsis">
                      {burgerProfile().display_name || `${walletAddress()?.slice(0, 8)}...${walletAddress()?.slice(-4)}`}
                    </div>
                    <div style="font-size:11px; color:var(--color-text-secondary)">{walletAddress()?.slice(0, 12)}…{walletAddress()?.slice(-6)}</div>
                  </div>
                </button>
                <div style="height:1px; background:var(--color-border); margin:4px 0" />
              </Show>
              <Show when={authStatus() === 'ready'}>
                <button class="modern-menu-item" onClick={() => modernNavTo(`/user/${walletAddress()}`)}>{t('menu_my_profile')}</button>
                <button class="modern-menu-item" onClick={() => modernNavTo('/wallet/tokens')}>{t('menu_wallet')}</button>
                <button class="modern-menu-item" onClick={() => modernNavTo('/wallet')}>{t('menu_account_security')}</button>
                <button class="modern-menu-item" onClick={() => modernNavTo('/accounts')}>{t('accounts_manage')}</button>
                <div style="height:1px; background:var(--color-border); margin:4px 0" />
                <button class="modern-menu-item" onClick={() => modernNavTo('/channel/create')}>{t('menu_new_channel')}</button>
                <div style="height:1px; background:var(--color-border); margin:4px 0" />
                <button class="modern-menu-item" onClick={() => { scopedSet('ogmara.lastSeenNotifTs', Date.now().toString()); modernNavTo('/notifications'); }}>{t('menu_notifications')}</button>
              </Show>
              <button class="modern-menu-item" onClick={() => modernNavTo('/search')}>{t('menu_search')}</button>
              <button class="modern-menu-item" onClick={() => modernNavTo('/bookmarks')}>{t('menu_bookmarks')}</button>
              <button class="modern-menu-item" onClick={() => modernNavTo('/settings')}>{t('menu_settings')}</button>
              <button class="modern-menu-item" onClick={(e) => { e.stopPropagation(); toggleTheme(); }}>
                {currentTheme() === 'dark' ? t('menu_theme_dark') : t('menu_theme_light')}
              </button>
              <Show when={authStatus() === 'ready'}>
                <div style="height:1px; background:var(--color-border); margin:4px 0" />
                <button class="modern-menu-item" style="color:#f44" onClick={handleLogout}>{t('menu_disconnect')}</button>
              </Show>
              <Show when={authStatus() !== 'ready'}>
                <div style="height:1px; background:var(--color-border); margin:4px 0" />
                <button class="modern-menu-item" onClick={() => modernNavTo('/wallet')}>{t('wallet_connect')}</button>
              </Show>
            </div>
          </Show>
        </div>
        <div style="flex:1; display:flex; align-items:center; gap:6px; background:var(--color-bg-tertiary); border-radius:var(--radius-md); padding:6px 10px">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--color-text-secondary)" stroke-width="2"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
          <input type="text" placeholder={t('nav_search')} value={searchQuery()} onInput={(e) => setSearchQuery(e.currentTarget.value)}
            style="flex:1; background:none; border:none; outline:none; color:var(--color-text-primary); font-size:var(--font-size-sm); font-family:inherit" />
          <Show when={searchQuery()}>
            <button onClick={() => setSearchQuery('')} style="color:var(--color-text-secondary); font-size:14px; cursor:pointer">✕</button>
          </Show>
        </div>
        <Show when={authStatus() === 'ready'}>
          <button style="position:relative; width:38px; height:38px; border-radius:50%; color:var(--color-text-secondary); display:flex; align-items:center; justify-content:center; flex-shrink:0"
            onClick={() => { scopedSet('ogmara.lastSeenNotifTs', Date.now().toString()); setNotifUnread(0); go('/notifications'); }}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>
            <Show when={notifUnread() > 0}>
              <span style="position:absolute; top:4px; right:4px; min-width:16px; height:16px; border-radius:9999px; background:var(--color-accent-primary); color:var(--color-text-inverse); font-size:10px; font-weight:700; display:flex; align-items:center; justify-content:center; padding:0 4px">{notifUnread()}</span>
            </Show>
          </button>
        </Show>
      </div>

      {/* Tab bar — pill buttons with accent-bg tint on active */}
      <div style="display:flex; gap:4px; padding:8px 12px; border-bottom:1px solid var(--color-border)">
        <button style={`flex:1; padding:8px 10px; font-size:var(--font-size-sm); font-weight:600; border-radius:9999px; transition:background 0.15s, color 0.15s; text-align:center; ${activeTab() === 'chats' ? 'background:var(--color-accent-bg); color:var(--color-accent-primary)' : 'background:transparent; color:var(--color-text-secondary)'}`}
          onClick={() => { setActiveTab('chats'); goChatsTab(); }}>{t('nav_chat')}</button>
        <button style={`flex:1; padding:8px 10px; font-size:var(--font-size-sm); font-weight:600; border-radius:9999px; transition:background 0.15s, color 0.15s; text-align:center; ${activeTab() === 'feed' ? 'background:var(--color-accent-bg); color:var(--color-accent-primary)' : 'background:transparent; color:var(--color-text-secondary)'}`}
          onClick={() => { setActiveTab('feed'); go(tabMemory.read(activeWallet()).feed); }}>{t('nav_news')}</button>
        <button style={`flex:1; padding:8px 10px; font-size:var(--font-size-sm); font-weight:600; border-radius:9999px; transition:background 0.15s, color 0.15s; text-align:center; ${activeTab() === 'dms' ? 'background:var(--color-accent-bg); color:var(--color-accent-primary)' : 'background:transparent; color:var(--color-text-secondary)'}`}
          onClick={() => { setActiveTab('dms'); const dm = tabMemory.read(activeWallet()).dm; if (dm !== '/dm') go(dm); }}>{t('nav_dms')}</button>
      </div>

      {/* Tab content */}
      <div style="flex:1; overflow-y:auto">
        <Show when={activeTab() === 'chats'}>
          {/* Organize bar: create a new group / reset to alphabetical */}
          <Show when={authStatus() === 'ready'}>
            <div class="org-toolbar">
              <button class="org-toolbar-btn" onClick={handleNewGroup} title={t('sidebar_new_group')}>
                <span style="font-size:14px">🗂</span> {t('sidebar_new_group')}
              </button>
              <button class="org-toolbar-btn" onClick={resetToAlphabetical} title={t('sidebar_sort_az')}>A→Z</button>
            </div>
          </Show>
          {renderGroupedChannels((channel) => {
            const unread = () => unreadCounts()[String(channel.channel_id)] ?? 0;
            const mentioned = () => (mentionCounts()[String(channel.channel_id)] ?? 0) > 0;
            const isActive = () => currentChannelId() === channel.channel_id;
            return (
              <button
                style={`display:flex; align-items:center; gap:10px; padding:10px 12px; width:100%; text-align:left; cursor:pointer; transition:background 0.1s; background:${isActive() ? 'var(--color-chat-active-bg)' : 'transparent'}`}
                onClick={() => go(`/chat/${channel.channel_id}`)}
                onContextMenu={(e) => handleContextMenu(e, channel.channel_id, channel.creator)}
              >
                <div style="width:48px; height:48px; border-radius:50%; background:linear-gradient(135deg, var(--color-accent-primary), var(--color-accent-secondary)); color:#fff; display:flex; align-items:center; justify-content:center; font-weight:700; font-size:20px; flex-shrink:0; overflow:hidden">
                  <Show when={channel.logo_cid} fallback={<span>{channelInitial(channel)}</span>}>
                    <img src={getClient().getMediaUrl(channel.logo_cid!)} alt="" style="width:48px; height:48px; border-radius:50%; object-fit:cover" />
                  </Show>
                </div>
                <div style="flex:1; overflow:hidden">
                  <div style="display:flex; justify-content:space-between; align-items:center">
                    <span style="font-weight:600; font-size:var(--font-size-sm); color:var(--color-text-primary); white-space:nowrap; overflow:hidden; text-overflow:ellipsis">
                      <Show when={channel.channel_type === 2}>
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" style="margin-right:4px; vertical-align:-1px">
                          <rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>
                        </svg>
                      </Show>
                      <Show when={channel.channel_type === 1}>
                        <span style="margin-right:4px; vertical-align:-1px" title={t('sidebar_broadcast_channel')}>📢</span>
                      </Show>
                      {channel.display_name || channel.slug}
                    </span>
                  </div>
                  <div style="display:flex; justify-content:space-between; align-items:center; margin-top:2px">
                    <span style="font-size:var(--font-size-xs); color:var(--color-text-secondary); white-space:nowrap; overflow:hidden; text-overflow:ellipsis">
                      {channel.description || (channel.channel_type === 2
                        ? t('sidebar_private_channel')
                        : channel.channel_type === 1
                          ? t('sidebar_broadcast_channel')
                          : t('sidebar_public_channel'))}
                    </span>
                    <Show when={mentioned()}>
                      <span class="mention-badge" title={t('sidebar_mentioned_here')}
                        style="min-width:20px; height:20px; border-radius:9999px; background:var(--color-warning, #f59e0b); color:#fff; font-size:11px; font-weight:700; display:flex; align-items:center; justify-content:center; padding:0 5px; flex-shrink:0; margin-left:4px">
                        @
                      </span>
                    </Show>
                    <Show when={unread() > 0}>
                      <span style="min-width:20px; height:20px; border-radius:9999px; background:var(--color-accent-primary); color:var(--color-text-inverse); font-size:11px; font-weight:700; display:flex; align-items:center; justify-content:center; padding:0 5px; flex-shrink:0; margin-left:4px">
                        {unread()}
                      </span>
                    </Show>
                  </div>
                </div>
              </button>
            );
          })}
          {groupMenuEl()}
        </Show>

        <Show when={activeTab() === 'feed'}>
          {/* Feed-mode picker. The two entries map 1:1 to NewsView's
              fetch source (`client.listNews()` vs `client.getFeed()`).
              Active highlight follows the live URL query so opening a
              detail then coming back keeps the right pill lit. The
              clicked mode is also persisted as the default feed via
              NewsView's createEffect, so a power user who always wants
              'Following' on launch gets that by simply ever using it. */}
          {(() => {
            // `currentFeedMode` is now hoisted to the component scope so the
            // Classic/Glassmorphism sidebar below shares the same logic. Kept
            // as a function call (not memoised here) because the surrounding
            // JSX is already inside a `<Show when={...}>` reactive block.
            const pillStyle = (active: boolean, disabled: boolean) =>
              `display:flex; align-items:center; gap:10px; padding:10px 12px; width:100%; text-align:left; cursor:pointer; transition:background 0.1s; background:${active ? 'var(--color-chat-active-bg)' : 'transparent'}; ${disabled ? 'opacity:0.55' : ''}`;
            const iconStyle =
              'width:32px; height:32px; border-radius:50%; background:var(--color-bg-tertiary); display:flex; align-items:center; justify-content:center; font-size:16px; flex-shrink:0';
            const labelStyle = (active: boolean) =>
              `font-weight:600; font-size:var(--font-size-sm); color:${active ? 'var(--color-accent-primary)' : 'var(--color-text-primary)'}`;
            const subStyle =
              'font-size:var(--font-size-xs); color:var(--color-text-secondary); margin-top:2px';
            return (
              <>
                <button
                  style={pillStyle(currentFeedMode() === 'global', false)}
                  onClick={() => go('/news?feed=global')}
                  title={t('news_feed_global_desc')}
                >
                  <div style={iconStyle}>🌐</div>
                  <div style="flex:1; overflow:hidden">
                    <div style={labelStyle(currentFeedMode() === 'global')}>
                      {t('news_feed_global')}
                    </div>
                    <div style={subStyle}>{t('news_feed_global_desc')}</div>
                  </div>
                </button>
                <button
                  style={pillStyle(
                    currentFeedMode() === 'following',
                    authStatus() !== 'ready',
                  )}
                  onClick={() => go('/news?feed=following')}
                  title={
                    authStatus() !== 'ready'
                      ? t('news_feed_following_locked_hint')
                      : t('news_feed_following_desc')
                  }
                >
                  <div style={iconStyle}>👥</div>
                  <div style="flex:1; overflow:hidden">
                    <div style={labelStyle(currentFeedMode() === 'following')}>
                      {t('news_feed_following')}
                      <Show when={authStatus() !== 'ready'}>
                        <span style="margin-left:6px; font-size:11px">🔒</span>
                      </Show>
                    </div>
                    <div style={subStyle}>
                      {authStatus() !== 'ready'
                        ? t('news_feed_following_locked_hint')
                        : t('news_feed_following_desc')}
                    </div>
                  </div>
                </button>
              </>
            );
          })()}
          <NewsFeedTopics onNavigate={props.onNavigate} />
        </Show>

        <Show when={activeTab() === 'dms'}>
          <Show when={authStatus() === 'ready'} fallback={
            <div style="padding:40px 20px; text-align:center; color:var(--color-text-secondary)">
              <div style="font-size:28px; margin-bottom:8px">✉️</div>
              <p>{t('auth_connect_prompt')}</p>
            </div>
          }>
            <Show when={visibleDmConversations().length > 0} fallback={
              <div style="padding:40px 20px; text-align:center; color:var(--color-text-secondary)">
                <div style="font-size:28px; margin-bottom:8px">✉️</div>
                <p>{t('dm_empty')}</p>
              </div>
            }>
              <For each={visibleDmConversations()}>
                {(conv) => {
                  const isActive = () => route().view === 'dm-conversation' && route().params.address === conv.peer;
                  const dmProf = () => memberProfiles?.().get(conv.peer);
                  const dmName = () => dmProf()?.display_name || `${conv.peer.slice(0, 8)}...${conv.peer.slice(-4)}`;
                  return (
                    <button
                      style={`display:flex; align-items:center; gap:10px; padding:10px 12px; width:100%; text-align:left; cursor:pointer; background:${isActive() ? 'var(--color-accent-bg)' : 'transparent'}`}
                      onClick={() => go(`/dm/${conv.peer}`)}
                      onContextMenu={(e) => handleDmContextMenu(e, conv.peer, conv.unread_count)}
                    >
                      <div style="width:42px; height:42px; border-radius:50%; background:var(--color-dm); color:#fff; display:flex; align-items:center; justify-content:center; font-weight:700; font-size:var(--font-size-md); flex-shrink:0; overflow:hidden">
                        <Show when={dmProf()?.avatar_cid} fallback={<span>{dmName().slice(0, 1).toUpperCase()}</span>}>
                          <img src={getClient().getMediaUrl(dmProf()!.avatar_cid!)} alt="" style="width:42px; height:42px; border-radius:50%; object-fit:cover" />
                        </Show>
                      </div>
                      <div style="flex:1; overflow:hidden">
                        <div style="display:flex; justify-content:space-between; align-items:center">
                          <span style="font-weight:600; font-size:var(--font-size-sm); color:var(--color-text-primary); white-space:nowrap; overflow:hidden; text-overflow:ellipsis">{dmName()}</span>
                          <Show when={conv.last_message_at}>
                            <span style="font-size:11px; color:var(--color-text-secondary); flex-shrink:0; margin-left:8px">{new Date(conv.last_message_at < 1e12 ? conv.last_message_at * 1000 : conv.last_message_at).toLocaleDateString()}</span>
                          </Show>
                        </div>
                        <div style="display:flex; justify-content:space-between; align-items:center; margin-top:2px">
                          <span style="font-size:var(--font-size-xs); color:var(--color-text-secondary); white-space:nowrap; overflow:hidden; text-overflow:ellipsis">{conv.last_message_preview || (conv.last_message_at ? `🔒 ${t('dm_encrypted_preview')}` : '...')}</span>
                          <Show when={conv.unread_count > 0 && !isActive()}>
                            <span style="min-width:20px; height:20px; border-radius:9999px; background:var(--color-accent-primary); color:var(--color-text-inverse); font-size:11px; font-weight:700; display:flex; align-items:center; justify-content:center; padding:0 5px; flex-shrink:0; margin-left:4px">{conv.unread_count}</span>
                          </Show>
                        </div>
                      </div>
                    </button>
                  );
                }}
              </For>
            </Show>
          </Show>
        </Show>
      </div>

      <Show when={authStatus() !== 'ready'}>
        <div style="padding:12px; border-top:1px solid var(--color-border)">
          <button style="width:100%; padding:10px; background:var(--color-accent-primary); color:var(--color-text-inverse); border-radius:var(--radius-md); font-weight:600; cursor:pointer"
            onClick={() => go('/wallet')}>{t('wallet_connect')}</button>
        </div>
      </Show>

      <style>{`
        .modern-menu-item {
          display:block; width:100%; text-align:left; padding:8px 12px;
          font-size:var(--font-size-sm); border-radius:var(--radius-sm); cursor:pointer;
          color:var(--color-text-primary);
        }
        .modern-menu-item:hover { background:var(--color-bg-tertiary); }
      `}</style>
      <Show when={!isMobileViewport()}>
        <div class="sidebar-resize-handle" onMouseDown={onResizeStart} />
      </Show>
    </aside>
  );

  // Channel & member context menus shared between Modern and Classic styles.
  // Previously these lived inside the classic-fallback aside, so Modern users
  // got the right-click event handler but no menu UI ever mounted — meaning
  // no way to leave/delete a channel, no way to kick/ban a member, etc.
  //
  // The inline <style> block here is critical: the `.channel-context-menu`
  // rules used to live inside the classic aside's <style>, which never
  // renders in Modern. Without `position: fixed` and `display: block` on
  // items, the menu becomes a flex child of `.app-body` and consumes layout
  // space, breaking the main window. Co-locating the CSS with the menus
  // ensures it applies in any style.
  const sharedContextMenus = () => (
    <>
      <style>{`
        .channel-context-menu {
          position: fixed;
          background: var(--color-bg-secondary);
          border: 1px solid var(--color-border);
          border-radius: var(--radius-md);
          box-shadow: 0 2px 8px rgba(0,0,0,0.3);
          z-index: 100;
          padding: 4px;
          min-width: 160px;
          /* A menu taller than the window (e.g. many "move to group" targets)
             is pinned to the top by keepMenuInViewport — let it scroll rather
             than run off the bottom edge. */
          max-height: calc(100vh - 16px);
          overflow-y: auto;
        }
        .context-menu-item {
          display: block;
          width: 100%;
          text-align: left;
          padding: var(--spacing-sm) var(--spacing-md);
          font-size: var(--font-size-sm);
          border-radius: var(--radius-sm);
          cursor: pointer;
          color: var(--color-text-primary);
        }
        .context-menu-item:hover { background: var(--color-bg-tertiary); }
        .context-menu-warn { color: var(--color-text-secondary); }
        .context-menu-danger { color: #f44; }
        .context-menu-danger:hover { background: rgba(255,68,68,0.1); }
        .ctx-divider { height: 1px; background: var(--color-border); margin: 4px 0; }
      `}</style>
      {/* Channel context menu */}
      <Show when={contextMenu()} keyed>
        <div
          ref={keepMenuInViewport}
          class="channel-context-menu"
          style={{ left: `${contextMenu()!.x}px`, top: `${contextMenu()!.y}px` }}
        >
          <button class="context-menu-item" onClick={handleMarkRead}>
            ✓ {t('channel_mark_read')}
          </button>
          <button class="context-menu-item" onClick={() => {
            const ctx = contextMenu();
            setContextMenu(null);
            if (ctx) navigate(`/chat/${ctx.channelId}/settings`);
          }}>
            ⚙ {t('channel_settings')}
          </button>
          {/* Move-to-group submenu — keyboard/touch-accessible alternative to drag */}
          <Show when={contextMenu()?.channelId !== undefined}>
            <div class="context-menu-label">{t('sidebar_move_to_group')}</div>
            <button class="context-menu-item" onClick={() => {
              const ctx = contextMenu(); setContextMenu(null);
              if (ctx) assignChannel(ctx.channelId, null);
            }}># {t('sidebar_ungrouped')}</button>
            <For each={layout().groups}>
              {(rg) => (
                <button class="context-menu-item" onClick={() => {
                  const ctx = contextMenu(); setContextMenu(null);
                  if (ctx) assignChannel(ctx.channelId, rg.group.id);
                }}>🗂 {rg.group.name}</button>
              )}
            </For>
            <button class="context-menu-item" onClick={() => {
              const ctx = contextMenu(); setContextMenu(null);
              if (!ctx) return;
              const id = createGroup(t('sidebar_new_group_default'));
              if (id) { assignChannel(ctx.channelId, id); setRenamingGroup(id); }
            }}>＋ {t('sidebar_new_group')}</button>
          </Show>
          <button class="context-menu-item context-menu-danger" onClick={async () => {
            const ctx = contextMenu();
            setContextMenu(null);
            if (!ctx) return;
            if (!(await confirmDialog(t('channel_leave_confirm')))) return;
            try {
              await getClient().leaveChannel(ctx.channelId);
              removeJoinedChannel(ctx.channelId);
              clearPlacement(ctx.channelId); // drop its group placement (syncs)
              window.dispatchEvent(new Event('ogmara:channels-changed'));
              navigate('/news');
              // Deferred: see the DM-delete handler above for why (lets the
              // navigate-triggered unmount's own cache flush land first).
              setTimeout(() => clearCachedMessages('ch', ctx.channelId, getCurrentNodeUrl()), 0);
            } catch (e: any) {
              alert(e?.message || 'Failed to leave channel');
            }
          }}>
            ✕ {t('channel_leave')}
          </button>
          <Show when={contextMenu()?.creator === walletAddress()}>
            <button class="context-menu-item context-menu-danger" onClick={async () => {
              const ctx = contextMenu();
              setContextMenu(null);
              if (!ctx) return;
              if (!(await confirmDialog(t('channel_delete_confirm')))) return;
              try {
                await getClient().deleteChannel(ctx.channelId);
                removeJoinedChannel(ctx.channelId);
                clearPlacement(ctx.channelId); // drop its group placement (syncs)
                window.dispatchEvent(new Event('ogmara:channels-changed'));
                navigate('/news');
                setTimeout(() => clearCachedMessages('ch', ctx.channelId, getCurrentNodeUrl()), 0);
              } catch (e: any) {
                alert(e?.message || 'Failed to delete channel');
              }
            }}>
              🗑 {t('channel_delete')}
            </button>
          </Show>
        </div>
      </Show>

      {/* DM right-click menu — mark as read / delete conversation */}
      <Show when={dmContextMenu()} keyed>
        <div
          ref={keepMenuInViewport}
          class="channel-context-menu"
          style={{ left: `${dmContextMenu()!.x}px`, top: `${dmContextMenu()!.y}px` }}
        >
          <button class="context-menu-item" onClick={handleDmMarkRead}>
            ✓ {t('channel_mark_read')}
          </button>
          <button class="context-menu-item context-menu-danger" onClick={handleDmDelete}>
            🗑 {t('dm_delete')}
          </button>
        </div>
      </Show>

      {/* Member context menu (right-click on member in sidebar) */}
      <Show when={memberMenu()} keyed>
        <div
          ref={keepMenuInViewport}
          class="channel-context-menu"
          style={{ left: `${memberMenu()!.x}px`, top: `${memberMenu()!.y}px` }}
        >
          <button class="context-menu-item" onClick={() => handleMemberAction('profile')}>
            👤 {t('channel_view_profile')}
          </button>
          {/* Kick/ban: visible to mods and owner, but not on yourself or the owner */}
          <Show when={
            isModOrOwner(memberMenu()!.channelId) &&
            memberMenu()!.address !== walletAddress() &&
            memberMenu()!.role !== 'creator'
          }>
            <div class="ctx-divider" />
            <button class="context-menu-item context-menu-warn" onClick={() => handleMemberAction('kick')}>
              ⚡ {t('channel_kick')}
            </button>
            <button class="context-menu-item context-menu-danger" onClick={() => handleMemberAction('ban')}>
              ⛔ {t('channel_ban')}
            </button>
          </Show>
          {/* Promote/demote: owner only, not on yourself */}
          <Show when={
            isOwner(memberMenu()!.channelId) &&
            memberMenu()!.address !== walletAddress()
          }>
            <div class="ctx-divider" />
            <Show when={memberMenu()!.role !== 'moderator'}>
              <button class="context-menu-item" onClick={() => handleMemberAction('promote')}>
                ⬆ {t('channel_promote_mod')}
              </button>
            </Show>
            <Show when={memberMenu()!.role === 'moderator'}>
              <button class="context-menu-item context-menu-warn" onClick={() => handleMemberAction('demote')}>
                ⬇ {t('channel_demote_mod')}
              </button>
            </Show>
          </Show>
        </div>
      </Show>
    </>
  );

  return (
    <>
    <Show when={isModernStyle()} fallback={
    <aside
      class={`sidebar ${isMobileViewport() ? 'mobile-open' : ''}`}
      style={isMobileViewport() ? undefined : { width: `${sidebarWidth()}px`, 'min-width': `${sidebarWidth()}px` }}
    >
      {/* News — split into Global / Following feed picker for parity with
          the Modern sidebar's pill UI. We keep the visual language of this
          design style (sidebar-nav-item rows, no descriptive sub-line) but
          mirror the same routing/active rules: each button writes a
          ?feed=... URL query and NewsView's createEffect auto-saves the
          choice as the user's default. The Following row is muted +
          padlocked when the user has no wallet — clicking it still
          navigates so the user lands on the value-prop card in NewsView
          (deliberate teaching moment, not a dead-end). */}
      <div class="sidebar-section">
        <button
          class={`sidebar-nav-item ${isView('news') && currentFeedMode() === 'global' ? 'active' : ''}`}
          onClick={() => go('/news?feed=global')}
          title={t('news_feed_global_desc')}
        >
          🌐 {t('news_feed_global')}
        </button>
        <button
          class={`sidebar-nav-item ${isView('news') && currentFeedMode() === 'following' ? 'active' : ''}`}
          onClick={() => go('/news?feed=following')}
          title={
            authStatus() !== 'ready'
              ? t('news_feed_following_locked_hint')
              : t('news_feed_following_desc')
          }
          style={authStatus() !== 'ready' ? 'opacity:0.65' : ''}
        >
          👥 {t('news_feed_following')}
          <Show when={authStatus() !== 'ready'}>
            <span style="margin-left:6px; font-size:11px">🔒</span>
          </Show>
        </button>
        <NewsFeedTopics onNavigate={props.onNavigate} />
      </div>

      {/* Channels (collapsible) */}
      <div class="sidebar-section">
        <div class="sidebar-heading-row">
          <button
            class="sidebar-collapse-btn"
            onClick={() => { const next = !channelsOpen(); setChannelsOpen(next); setSetting('channelsExpanded', next); }}
          >
            <span class={`collapse-arrow ${channelsOpen() ? 'open' : ''}`}>▸</span>
            <h3 class="sidebar-heading">{t('sidebar_channels')}</h3>
            <Show when={!channelsOpen() && visibleChannelUnread() > 0}>
              <span class="unread-badge">
                {visibleChannelUnread()}
              </span>
            </Show>
          </button>
          <Show when={authStatus() === 'ready'}>
            <button
              class="sidebar-add-btn"
              onClick={handleNewGroup}
              title={t('sidebar_new_group')}
            >
              🗂
            </button>
            <button
              class="sidebar-add-btn"
              onClick={() => go('/channel/create')}
              title={t('channel_create')}
            >
              +
            </button>
          </Show>
        </div>
        <Show when={channelsOpen()}>
          <Show when={hasLoadedOnce() || !allChannels.loading} fallback={<div class="sidebar-loading">{t('loading')}</div>}>
            {renderGroupedChannels((channel) => (
              <div class="channel-group">
                <button
                  class={`sidebar-item ${currentChannelId() === channel.channel_id ? 'active' : ''}`}
                  onClick={() => go(`/chat/${channel.channel_id}`)}
                  onContextMenu={(e) => handleContextMenu(e, channel.channel_id, channel.creator)}
                >
                  <span class="channel-hash">{channel.channel_type === 2 ? '🔒' : channel.channel_type === 1 ? '📢' : '#'}</span>
                  <span class="channel-name">{channel.display_name || channel.slug}</span>
                  <Show when={(mentionCounts()[String(channel.channel_id)] ?? 0) > 0}>
                    <span class="mention-badge" title={t('sidebar_mentioned_here')}>@</span>
                  </Show>
                  <Show when={(unreadCounts()[String(channel.channel_id)] ?? 0) > 0}>
                    <span class="unread-badge">{unreadCounts()[String(channel.channel_id)]}</span>
                  </Show>
                </button>
                <Show when={channel.channel_type === 2}>
                  <button
                    class="sidebar-members-toggle"
                    onClick={() => toggleMembers(channel.channel_id)}
                  >
                    <span class={`collapse-arrow ${expandedMembers().has(channel.channel_id) ? 'open' : ''}`}>▸</span>
                    <span>{t('channel_members')}</span>
                  </button>
                  <Show when={expandedMembers().has(channel.channel_id)}>
                    <div class="sidebar-member-list">
                      <For each={channelMembers()[channel.channel_id] ?? []}>
                        {(member) => (
                          <button
                            class="sidebar-member-item"
                            onClick={() => go(`/user/${member.address}`)}
                            onContextMenu={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              setMemberMenu({ x: e.clientX, y: e.clientY, channelId: channel.channel_id, address: member.address, role: member.role, creator: channel.creator });
                            }}
                            title={member.address}
                          >
                            <span class="member-dot" classList={{ 'member-mod': member.role === 'moderator', 'member-owner': member.role === 'creator' }} />
                            <span class="member-name">{memberDisplayName(member.address)}</span>
                          </button>
                        )}
                      </For>
                    </div>
                  </Show>
                </Show>
              </div>
            ))}
            {groupMenuEl()}
          </Show>
        </Show>
      </div>

      {/* Messages */}
      <div class="sidebar-section">
        <button
          class={`sidebar-nav-item ${isView('dm') ? 'active' : ''}`}
          onClick={() => go('/dm')}
        >
          💬 {t('nav_dms')}
          <Show when={dmUnreadTotal() > 0}>
            <span class="unread-badge">{dmUnreadTotal()}</span>
          </Show>
        </button>
      </div>

      {/* Notifications */}
      <Show when={authStatus() === 'ready'}>
        <div class="sidebar-section">
          <button
            class={`sidebar-nav-item ${route().view === 'notifications' ? 'active' : ''}`}
            onClick={() => {
              // Mark notifications as seen (store current timestamp)
              scopedSet('ogmara.lastSeenNotifTs', Date.now().toString());
              setNotifUnread(0);
              go('/notifications');
            }}
          >
            🔔 {t('nav_notifications')}
            <Show when={notifUnread() > 0}>
              <span class="unread-badge">{notifUnread()}</span>
            </Show>
          </button>
        </div>
      </Show>

      {/* Divider */}
      <div class="sidebar-divider" />

      {/* Bookmarks */}
      <div class="sidebar-section">
        <button
          class={`sidebar-nav-item ${isView('bookmarks') ? 'active' : ''}`}
          onClick={() => go('/bookmarks')}
        >
          ★ {t('bookmarks_title')}
        </button>
      </div>

      {/* Search */}
      <div class="sidebar-section">
        <button
          class={`sidebar-nav-item ${isView('search') ? 'active' : ''}`}
          onClick={() => go('/search')}
        >
          🔍 {t('nav_search')}
        </button>
      </div>

      {/* Settings */}
      <div class="sidebar-section">
        <button
          class={`sidebar-nav-item ${isView('settings') ? 'active' : ''}`}
          onClick={() => go('/settings')}
        >
          ⚙ {t('nav_settings')}
        </button>
      </div>

      {/* Connect wallet prompt */}
      <Show when={authStatus() !== 'ready'}>
        <div class="sidebar-section">
          <button class="sidebar-connect-btn" onClick={() => go('/wallet')}>
            {t('wallet_connect')}
          </button>
        </div>
      </Show>

      {/* Context menus are rendered at top-level (see end of return) so they
          appear in both Modern and Classic styles. */}


      <style>{`
        .sidebar {
          position: relative;
          background: var(--color-bg-secondary);
          border-right: 1px solid var(--color-border);
          display: flex;
          flex-direction: column;
          overflow-y: auto;
        }
        .sidebar-section { padding: var(--spacing-xs) var(--spacing-sm); }
        .sidebar-divider {
          height: 1px;
          background: var(--color-border);
          margin: var(--spacing-xs) var(--spacing-md);
        }
        .sidebar-heading-row {
          display: flex;
          align-items: center;
          justify-content: space-between;
          padding: 0 var(--spacing-xs);
        }
        .sidebar-collapse-btn {
          display: flex;
          align-items: center;
          gap: var(--spacing-xs);
          padding: var(--spacing-xs);
          border-radius: var(--radius-sm);
        }
        .sidebar-collapse-btn:hover { background: var(--color-bg-tertiary); }
        .collapse-arrow {
          font-size: var(--font-size-xs);
          color: var(--color-text-secondary);
          transition: transform 0.15s;
          display: inline-block;
        }
        .collapse-arrow.open { transform: rotate(90deg); }
        .sidebar-heading {
          font-size: var(--font-size-xs);
          text-transform: uppercase;
          letter-spacing: 0.05em;
          color: var(--color-text-secondary);
          font-weight: 600;
        }
        .sidebar-add-btn {
          width: 20px;
          height: 20px;
          border-radius: var(--radius-sm);
          font-size: var(--font-size-sm);
          font-weight: 700;
          color: var(--color-text-secondary);
          display: flex;
          align-items: center;
          justify-content: center;
        }
        .sidebar-add-btn:hover { background: var(--color-bg-tertiary); color: var(--color-text-primary); }
        .sidebar-nav-item {
          display: flex;
          align-items: center;
          gap: var(--spacing-sm);
          padding: var(--spacing-sm);
          border-radius: var(--radius-md);
          width: 100%;
          text-align: left;
          font-size: var(--font-size-sm);
          font-weight: 500;
        }
        .sidebar-nav-item:hover { background: var(--color-bg-tertiary); }
        .sidebar-nav-item.active {
          background: var(--color-accent-primary);
          color: var(--color-text-inverse);
        }
        .sidebar-item {
          display: flex;
          align-items: center;
          gap: var(--spacing-xs);
          padding: var(--spacing-xs) var(--spacing-sm);
          padding-left: var(--spacing-lg);
          border-radius: var(--radius-md);
          width: 100%;
          text-align: left;
          font-size: var(--font-size-sm);
        }
        .sidebar-item:hover { background: var(--color-bg-tertiary); }
        .sidebar-item.active { background: var(--color-accent-primary); color: var(--color-text-inverse); }
        .channel-hash { opacity: 0.5; font-weight: 700; }
        .unread-badge {
          margin-left: auto;
          background: var(--color-accent-primary);
          color: var(--color-text-inverse);
          font-size: 10px;
          font-weight: 700;
          padding: 1px 6px;
          border-radius: var(--radius-full);
          min-width: 18px;
          text-align: center;
        }
        .mention-badge {
          margin-left: auto;
          background: var(--color-warning, #f59e0b);
          color: #fff;
          font-size: 10px;
          font-weight: 700;
          padding: 1px 6px;
          border-radius: var(--radius-full);
          min-width: 18px;
          text-align: center;
        }
        /* When both badges are present, the second sits next to the first. */
        .mention-badge + .unread-badge { margin-left: var(--spacing-xs); }
        .sidebar-loading {
          padding: var(--spacing-sm) var(--spacing-lg);
          font-size: var(--font-size-sm);
          color: var(--color-text-secondary);
        }
        .sidebar-connect-btn {
          color: var(--color-accent-primary);
          font-size: var(--font-size-sm);
          font-weight: 600;
          padding: var(--spacing-sm);
          border-radius: var(--radius-md);
          width: 100%;
          text-align: left;
        }
        .sidebar-connect-btn:hover { background: var(--color-bg-tertiary); }
        .channel-context-menu {
          position: fixed;
          background: var(--color-bg-secondary);
          border: 1px solid var(--color-border);
          border-radius: var(--radius-md);
          box-shadow: 0 2px 8px rgba(0,0,0,0.3);
          z-index: 100;
          padding: 4px;
          min-width: 160px;
          /* A menu taller than the window (e.g. many "move to group" targets)
             is pinned to the top by keepMenuInViewport — let it scroll rather
             than run off the bottom edge. */
          max-height: calc(100vh - 16px);
          overflow-y: auto;
        }
        .context-menu-item {
          display: block;
          width: 100%;
          text-align: left;
          padding: var(--spacing-sm) var(--spacing-md);
          font-size: var(--font-size-sm);
          border-radius: var(--radius-sm);
          cursor: pointer;
          color: var(--color-text-primary);
        }
        .context-menu-item:hover { background: var(--color-bg-tertiary); }
        .context-menu-warn { color: var(--color-text-secondary); }
        .context-menu-danger { color: #f44; }
        .context-menu-danger:hover { background: rgba(255,68,68,0.1); }
        .ctx-divider { height: 1px; background: var(--color-border); margin: 4px 0; }
        .channel-group { display: flex; flex-direction: column; }
        .sidebar-members-toggle {
          display: flex;
          align-items: center;
          gap: var(--spacing-xs);
          padding: 2px var(--spacing-sm);
          padding-left: calc(var(--spacing-lg) + var(--spacing-sm));
          font-size: var(--font-size-xs);
          color: var(--color-text-secondary);
          width: 100%;
          text-align: left;
        }
        .sidebar-members-toggle:hover { color: var(--color-text-primary); }
        .sidebar-member-list {
          display: flex;
          flex-direction: column;
        }
        .sidebar-member-item {
          display: flex;
          align-items: center;
          gap: var(--spacing-xs);
          padding: 2px var(--spacing-sm);
          padding-left: calc(var(--spacing-lg) + var(--spacing-lg));
          font-size: var(--font-size-xs);
          color: var(--color-text-secondary);
          width: 100%;
          text-align: left;
        }
        .sidebar-member-item:hover { background: var(--color-bg-tertiary); color: var(--color-text-primary); }
        .member-dot {
          width: 6px;
          height: 6px;
          border-radius: var(--radius-full);
          background: var(--color-text-secondary);
          flex-shrink: 0;
        }
        .member-dot.member-mod { background: var(--color-accent-primary); }
        .member-dot.member-owner { background: var(--color-success); }
        .member-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .sidebar-resize-handle {
          position: absolute; top: 0; right: -3px; width: 6px; height: 100%;
          cursor: col-resize; z-index: 20; background: transparent; transition: background 0.15s;
        }
        .sidebar-resize-handle:hover, .sidebar-resize-handle:active { background: var(--color-accent-primary); }
      `}</style>
      <Show when={!isMobileViewport()}>
        <div class="sidebar-resize-handle" onMouseDown={onResizeStart} />
      </Show>
    </aside>
    }>
      {modernSidebar()}
    </Show>
    {sharedContextMenus()}
    </>
  );
};
