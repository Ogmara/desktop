# Changelog

All notable changes to the Ogmara desktop app will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.95.2] - 2027-01-01

### Fixed

- The update check said "GitHub could not be reached" when GitHub did answer but had no update information.

## [1.95.1] - 2027-01-01

Test build: the target for trying the in-app update from 1.95.0. No other change.

## [1.95.0] - 2027-01-01

### Added

- **The app tells you about new versions and updates itself.** It looks once a day and shows a notice. Nothing is
  downloaded or installed without your click. You can postpone or skip a version, look by hand and switch the check
  off in the settings. GitHub sees your IP address when the app checks.
  - AppImage and Windows: the app installs the update and restarts. An AppImage keeps its old file name.
  - deb and macOS: the app downloads and verifies the file, you install it.
  - Only files signed with the Ogmara update key are accepted, and only if they are newer.
  - The restart waits while a payment, an upload or a change of your wallets is running.

### Changed

- **The app runs only once.** Starting it again shows the window that is already open. Two copies could write the same
  wallet file before.
- Tauri 2.13.1 and its plugins (before: 2.10.3).
- The node details no longer show the app's version as the version of the node.

### Fixed

- **Windows: the uninstaller warns before it deletes your wallets.** Its option "Delete the application data" did not say
  that the wallets are in there.
- **Linux: a closed AppImage no longer stays mounted** while a browser or video player that it opened is still running.

### Security

- Tauri: GHSA-w28w-mhc8-qvjv, GHSA-7gmj-67g7-phm9, and GHSA-9g54-6x48-9vpw in its file plugin. This is shipped code. They need a
  foreign page inside the app's window, which the app has refused since 1.93.1.

## [1.94.0] - 2027-01-01

### Added

- **Creating a channel suggests a slug.** It is made from the display name while you type, also for Cyrillic and Japanese
  kana. For Chinese characters there is a neutral suggestion that you can change. What you type yourself is never replaced.
- **The app shows at once whether a slug is free.** It asks the smart contract. If a suggestion is taken, you get a free
  one. If the slug you typed is taken, one is offered. A slug you registered
  before is shown as yours, so you can finish a channel that was interrupted without paying again.

### Changed

- The form asks for the channel type and the name first. Once "Private" is selected, nothing is looked up.
- **Private channels have no slug field any more.** Their slug was never registered and never unique, so a public channel
  could always have the same one. The app now makes an internal slug. Existing private channels do not change.
- Search asks the node and no longer looks only at the first 50 channels (l2-node 0.169.0). It shows up to 50 matches.

### Fixed

- **Creating a channel works with a node address that starts with `http://`.** If the node redirects to https, the app paid
  for the channel, but never published it and did not join it. Messages and most other changes did not reach such a node
  either, and there were no live updates. The app now uses the https address by itself.
  If this happened to you: create the channel again with the same slug. You do not pay again, and the channel gets its name.
- The data export works with an `http://` node address that redirects to https.
- If the node does not confirm a new channel, the app says so.
- **Names and descriptions that are too long are refused before the payment.** The node counts bytes, so 33 Cyrillic or 22
  Chinese characters were already too long, and the channel was paid for but stayed without a name.
- A contract call that the Klever node refuses is no longer signed. The app shows the reason instead of a message about
  wrong fees.
- **Creating a channel whose slug you already registered** completes it if it was never published. A finished channel is no
  longer overwritten.
- A private channel with the slug `ogmara` can no longer take the place of the official channel in the list.
- Channel settings: names and descriptions that are too long for the node are refused with a clear message.
- All texts of the form are translated.
- **A node entered without `http://` or `https://` is tried with https first.** The app always used http. Nodes that only
  have http, for example at home, are still found. In the settings, such an
  address is only saved when a node answers.

### Security

- Updated `zbus` from 6.9.0 to 6.12.0 (RUSTSEC-2026-0740, RUSTSEC-2026-0752). This is shipped code, used for desktop
  notifications on Linux.

## [1.93.2] - 2026-12-30

### Fixed

- **A device that lost its encryption keys can read new direct messages again.** This happened when the keys were gone but
  the device was still registered. It then could not read anything until the sender's key changed for another reason. Now
  the sender's app makes a new key with the next message, or up to ten seconds later if it has just looked for new devices.
  This needs a node with l2-node 0.167.0. Messages sent in the meantime stay unreadable on that device.
- **Direct messages stay readable when the connection breaks while a new key is sent.** The app remembers which key
  numbers it has used and takes a new one for the next attempt, also on older nodes and after changing the node.
- Direct messages can be read with all keys in the key backup, including those that a program with the Rust SDK added.
- A new device of the other person gets the key before your next message is sent, not after it. If the node is slow,
  the app waits two seconds, or up to ten if a new key is needed and the current one still works for others.
- **Two of your own devices that write to the same person at the same moment** no longer make two different keys with the
  same number, if both use the same node. That could make messages unreadable for good. This needs a node with
  l2-node 0.167.0.
- If nobody on the other side could read a message with the current key and no new one can be made, the app now reports an
  error and keeps your text, instead of sending something unreadable.
- If you open another conversation while a message is being sent, the message no longer appears there.

## [1.93.1] - 2026-12-29

### Security

- **A website could take over the app window and read the wallet key.** On Linux, a middle click on a link in a message
  opened the page inside the app window, where it had access to the app's own functions, including the key store. The
  window now loads nothing but the app, and links always open in the system browser.
  - Affected: 1.55.0 to 1.93.0 on Linux. Windows and macOS were not tested. **Please update.**
  - With a PIN the key was encrypted, but a short PIN can be guessed. If a website ever opened inside the app window,
    move your funds to a new wallet.
- The unused shell plugin is gone, so the app's page has one way less to start other programs.

### Fixed

- **Linux: the AppImage crashed when a chat or news post contained a video.** The window kept its last picture and turned
  gray once it was redrawn, for example after it was minimised. The AppImage had no media plugins, and the page process
  ends without them. It now contains them, so videos play inside the app: H.264, H.265, VP8/VP9 and AV1. The file is larger.
- Linux: if the page process ends anyway, the app loads the page again instead of staying empty. Videos then have a
  download link until the next start, so that the same video can't cause it again.
- Linux: links and external video players opened from the AppImage no longer load the AppImage's older libraries, which
  could keep them from starting.
- Encrypted files and videos can be saved. On Linux, clicking them did nothing. A save dialog now opens.
- Links to files on nodes without https open. Clicking them did nothing.
- Pictures can be saved from the full-size view on Linux.
- Encrypted videos that can't be played no longer offer "Open externally", which never worked for them.

### Changed

- The AppImage lists the libraries it contains, with their licences and source code (FFmpeg is under the GPL).
- The `.deb` package installs the GStreamer plugins it needs, and recommends `gstreamer1.0-libav` for H.264 videos.

## [1.93.0] - 2026-12-29

### Security

- **Photos and videos lose their private data before the upload** (`@ogmara/sdk` 0.79.0): place, time and camera.
  This applies to chats, direct messages, news, avatars and channel logos, encrypted or not. The
  picture is not recompressed.
  - Subtitles, chapters, 360° photos and videos, and HDR photos keep working. A subtitle track is removed only when it
    holds camera data such as GPS coordinates. iPhone photos in Apple's own HDR format may lose
    the HDR effect.
  - Files that can't be cleaned (TIFF, camera raw, PSD, damaged photos or videos) are not sent, and the app says why.
  - WebM, AVI, MP3, PDF and SVG files are not cleaned.
  - Files uploaded earlier keep their data.

## [1.92.3] - 2026-12-29

### Security

- **A node can no longer obtain a login for another node** (`@ogmara/sdk` 0.78.0). The app signs its logins for one node
  and took that node's ID from the node itself. A hostile node could name another one and use the login there. The ID is
  now checked in the on-chain registry before anything is signed. The app does not choose a node that names another
  node's ID, leaves one in use for the fastest other node, and says why it can't be used when you pick or add it in the node list.

## [1.92.2] - 2026-12-28

### Changed

- The title and text of a news post keep their normal color when the mouse is over them. A click still opens the post.
- The "Commented on …" line above a comment in the news feed keeps its normal color as well.

### Security

- Updated `notify-rust` to 4.19.1, which moves `zbus` from 5.14.0 to 6.9.0 (RUSTSEC-2026-0724). This is shipped code:
  on Linux, a program of the same user could cut the app's desktop notifications off from D-Bus.

## [1.92.1] - 2026-12-27

### Changed

- Registering a wallet now always takes the key from the wallet's address, so a device key can never be stored as
  the wallet's public key. Same result as before for the wallets this app holds.

### Fixed

- After a change of the account while the fee was being read, the new account would have paid for registering with the
  key of the previous one. The app now stops before anything is paid.
- **Linking a device by transaction ended in "Not registered"** for a wallet that is not registered on chain. The Wallet
  page now says that it has to be registered first, instead of offering the link. Opening that form asks the
  node again, for a wallet registered a moment ago.

## [1.92.0] - 2026-12-27

Needs contract 0.13.0 for linking a device by transaction: the older contract refuses it, and the network fee is lost.

### Security

- **Linking a device by transaction needs the device's own signature** (contract 0.13.0). Before, any
  registered wallet could claim a device of somebody else that was not linked yet. The Wallet page now takes a link code
  (made with sdk-js 0.77.0, for a bot) instead of the public key. A code works for one hour and only for
  that wallet, and is checked before anything is paid.

## [1.91.1] - 2026-12-26

### Fixed

- **A valid key of a public channel could still be replaced.** A device that held only the channel's
  old key from before keys were agreed through the node started a new one when it tried to pass the
  key on to a new member, although the channel already had a newer key.

## [1.91.0] - 2026-12-26

### Fixed

- **"A member's device needs an app update" was shown without a reason.** The member list of a
  channel can hold a leftover entry of a device that joined before it was linked to its wallet.
  Such entries are now ignored.
- **A valid channel key could be replaced.** When a second
  device wanted to write in a public channel and had not received the key yet, it created a new one
  after a while, and all members had to wait for that. Public channels now keep their key. The app says
  that this device has not received it yet, and that your other device or a member who has it can
  pass it on.

### Added

- **"Create a new key"** for the case that nobody who has the key of a public channel comes back.
  It asks first, because all members then need the new key.

## [1.90.5] - 2026-12-26

### Fixed

- **A payment could be made twice after a lost answer.** When the connection broke off right
  after sending, the app said "failed" although the transaction may have gone through. It now
  looks the transaction up first, and a new try cannot be executed in addition to it, also
  after a restart. The message names the transaction with its explorer page.
- **A tip note with an emoji or letters such as Cyrillic or Japanese made the tip fail**
  before anything was sent. Such notes now go through.
- **A public channel name is checked on the chain before anything is paid.** A name taken by
  someone else is refused without costs. A channel this wallet already registered, for example when the
  answer got lost, is continued without paying a second time.
- A channel creation that failed on chain is reported as failed.

## [1.90.4] - 2026-12-26

### Fixed

- **Windows: the start waited on a console program.** To open or save the wallet store the
  app needs the machine id, and it started `reg.exe` for it, at least four times per start
  while only the spinning logo was shown. It now reads the id from the registry directly
  and only once. The value is the same, which every build checks, and a
  store sealed while `reg.exe` was blocked still opens.
- **Linux: the AppImage stayed an empty window on newer systems.** It contained an older
  `libwayland-client` that does not work with newer graphics drivers. The copy of the
  system is used now.
- The wallet store is no longer rewritten at every start just to record the account that is
  already active.

## [1.90.3] - 2026-12-26

### Fixed

- **The start could stay on a slow node although a fast one was available.** A guard against
  too many `/health` requests counted all nodes together. With a wallet, the start itself
  reached it with requests to the node used last; the guard then answered the checks of the
  other nodes with an invented answer or that of another node, and they were rejected. The
  guard now counts per node and only ever repeats a node's own answer.
- A registered account could be shown as not registered while the node was busy or did not
  answer. The app now keeps the last state and asks again.
- The app loaded the unread counts six times at every start.
- A node that is busy (429) is asked again after a short wait. Before, views showed "API error
  (429)" and the node counted as unreachable (sdk-js 0.76.0).
- The first requests of a start share one `/health` request instead of sending about 20.

## [1.90.2] - 2026-12-25

### Changed

- **The start chooses the node by latency first.** The app now remembers the nodes that
  answered before, asks all of them at once and takes the fastest, usually within a tenth
  of a second. Before, it waited for the full search (registry, node lists), which takes
  seconds and meanwhile loaded everything from the node used last. The full search now runs
  after the start.

### Fixed

- **The app could stay on a slow node.** When a fast node did not answer in the busy first
  seconds of a start, the app kept the slow one for the whole session. It now looks again
  after every start, and once more when the node is still slow.
- **A favourite node (★) that misses the start is asked again** about 5 and 35 seconds later, and
  the app goes back to it. A favourite is never left for a faster node.
- Clicking into the node address in Settings and leaving it unchanged no longer reloads
  the app on the node shown there.
- A node removed from the list is no longer asked at the next start.

## [1.90.1] - 2026-12-25

### Fixed

- **A fresh install could find no node although nodes were running.** Nodes whose last
  on-chain anchor is older than seven days were never tried. A node stops anchoring when
  its wallet runs out of KLV, but keeps working. When no recently anchored node answers,
  the app now tries the older registered nodes too, newest anchor first.
- **A first start could be slow and end up on a far-away node.** The app no longer waits
  longer than 3 s for a node that does not answer (before: 5 s), and it searches once
  instead of twice. After a first start it looks once more and moves to another node
  when that one is clearly faster.
- **A saved node that is gone no longer delays the start by 10 s or more.**
- A node that starts to answer and then stalls no longer blocks the search until the app
  is restarted.
- A first start no longer takes over the network of a node that is registered on one
  network but runs on the other.
- **The fastest node is measured more reliably.** Each node was timed once, including the
  connection setup, so one lost packet could make the nearest node look like the slowest.
  Each node that answers is now timed twice and the better time counts. The times in the
  node list are therefore often lower than before.
- **The node used last is kept at the next start** unless another one is at least 50 ms
  faster. Before, two almost equally fast nodes could take turns at every start.

## [1.90.0] - 2026-12-25

### Added

- The node list shows for each node whether it is on mainnet or testnet. Picking a node
  can switch the network, and on mainnet transactions cost real KLV. A node that cannot
  be reached is labelled by its last recorded report, or not at all.

### Security

- Releases now come with a checksum list signed with the Ogmara release key, and with
  GitHub's proof of where the files were built. The README says how to check a download.

## [1.89.4] - 2026-12-25

### Fixed

- **After moving from testnet to mainnet (or back), "Message-key backup paused"
  stayed on screen and Retry did not help.** The app remembered per wallet that a
  key backup exists, but not on which network, so it took a new network's empty
  answer for a lost backup. It now remembers this per wallet and network, for both
  backup formats, for the recovery code and for the reminder to create one.
  Existing records stay valid for testnet, and for mainnet if the app was used
  there before the update.
  **If you already moved to mainnet with an older version,** the message can stay after
  the update: the app cannot tell whether a mainnet backup once existed. If you
  never had a backup on mainnet, choose "Replace" once to end it.
- The check on other nodes before a first v2 backup is created also counted known
  nodes of the other network. They could never confirm, so the backup was not
  created automatically.
- That check now goes through the list of known nodes until it has found enough on
  the right network, instead of only looking at the first few. A node it did not
  get to counts as "may have a backup", so no new one is created over it.
- A node known under two addresses could confirm twice that no backup exists, even
  the connected node itself. Each node now counts once, and one that refuses to
  answer counts as "may have a backup". The `http` address of the connected `https` node
  is not treated as another node.
- "Restore with recovery code" said that no backup exists when other nodes
  that may have one could not be asked. It now reports a failure.
- If the first request to the node failed, the network stayed unknown for the whole
  session. It is now asked again until it answers.
- With the app open twice (two windows), choosing a node on another network in
  one no longer changes the network the other one works with.

## [1.89.3] - 2026-12-25

### Fixed

- **The installed app opened to a blank window** (1.89.0 to 1.89.2, every
  platform). The production build was split into files that import each other,
  and one ran before the other was ready, so the app stopped before drawing
  anything. The app code is no longer split by hand.
- On a fresh install the news feed could show an error right after the first
  node was found, because the first requests still went out without a node
  address.
- First session on a fresh install: the status bar stayed on "Loading", and
  live updates only started after a restart. The same applied to live direct
  messages after creating or importing a wallet.
- After a node was found by an automatic retry, the app kept re-running node
  selection in the background.

### Changed

- The build now fails if its output files import each other in a circle.

## [1.89.2] - 2026-12-24

### Fixed

- The verification cost panel showed about 4.4 KLV network fee; it is about
  11 KLV. The verification fee itself was already read live and correct.

## [1.89.1] - 2026-12-24

### Fixed

- **On-chain device linking and revoking in the wallet page never worked.** The
  device key was sent as 32 raw bytes, but the contract stores keys as their
  64-character hex text and refused the call ("Invalid key length"). Keys are
  now sent as hex text: lowercase when linking; when revoking, in the spelling
  the key is linked under on-chain.
  `updatePublicKey` (not used by any screen) had the same mistake.
- The wallet page said "Transaction confirmed" as soon as a transaction was
  sent, even if the contract then refused it. It now waits for the on-chain
  result and shows the reason if the transaction failed.

### Changed

- The Messages / Channels / Profile checkboxes are gone. Nodes never enforced
  them: a linked device always had full access. The page now says so in all
  seven languages, and always requests a full link. l2-node 0.158.0 stops
  linking devices with limited on-chain delegations.

### Security

- Pinned `parse5` to 8.1.1 through `overrides` (GHSA-wp8c-jm64-5g84, high:
  denial of service). Build tooling only; the built app is byte-identical.
  Remove the pin once `babel-plugin-jsx-dom-expressions` requires a patched
  version.

## [1.89.0] - 2026-12-16

### Added

- **Post-quantum activation rotation** (protocol §8.1.6, clients §8.4 5b; plan
  Phase 6). Only where the configured network's activation is set and has
  passed — testnet from 2027-01-08T00:00:00Z; never on mainnet (active from 0):
  - **Private channels** (private-range id or a pinned creator): a channel whose
    trusted key was established before the activation (or has no `key_ts`)
    moves to `epoch + 1` before the next send or cover. A send rotates at once
    (the user sees "re-keying…"); opening the channel or a background cover
    pass waits the spec's per-(channel, wallet) stagger (up to 10 min), then
    re-checks whether another member already rotated. A pre-activation key is
    never sent under and never covered (the post-quantum floor, re-checked on
    every send and pass). Public / ReadPublic channels are not forced.
  - **DMs**: your own sending key is not used once its `key_ts` predates the
    activation; the next send opens a fresh epoch above everything either side
    has. Several of your devices may each open one fresh epoch, all readable.
    Never staggered.

### Changed

- Requires sdk-js 0.75.0 (testnet activation value). **A testnet node must run
  l2-node 0.157.0+**: an older node does not report the value and is refused
  for key wrapping ("node/client mismatch").

### Fixed

- **A DM could be sent under a key the node supplied.** Own DM keys served by
  the node are not signature-checked yet, so a malicious node could plant one —
  via a key fetched to show your own messages, or by replacing a restored key's
  bytes — and the next send used it. Now only a key this device created, or the
  first key it picked up while it had none, is used for sending; keys fetched to
  decrypt and keys restored from the backup are used to decrypt only, and a
  fetch never replaces a sending key. A node answer for another epoch than the
  one asked for is refused. (The first pick-up, also after a restart, and the
  check right after creating a key still trust the node until own keys are
  signature-checked.)
- After an app restart, a contact's newly added device receives your current
  DM key with your next message (before, an incoming message could wrap a key
  fetched from the node to it).
- A DM epoch is never created over a key this device already holds (e.g. one a
  backup restore brought in meanwhile), and DM epochs above 2^32 are refused, so
  a hostile node can no longer make a conversation silently undecryptable.
- **A DM re-key could reuse an epoch one of your devices already holds**, which
  could make your messages unreadable for the other side, or send under an old
  key again. When your device list or any of your own devices' key slots could
  not be read, that read counted as "no key" (and this device's own slot counted
  as empty when its key did not unwrap). Now every own slot is read (with
  retries) and its epoch counts whether or not it unwraps here; a failed read
  makes the send fail instead (retry it). The new epoch is also above the
  epochs this device knows locally and, on l2-node 0.157.0+, above the highest
  epoch any of your devices ever used (also revoked or replaced ones the device
  list no longer shows). Matters more from the activation, when every
  pre-activation DM key re-keys.

### Security

- Dependencies (build/dev tooling only, nothing shipped): vite 7.3.8
  (GHSA-p4f5-76q4-ffq7, dev server RCE when exposed to the network) and semver
  6.3.2 (GHSA-rfgr-cjwv-66j6, ReDoS), via `npm audit fix` (no major bumps).

## [1.88.1] - 2026-12-09

Follow-up to 1.88.0 from the mobile 0.62.0 audits (cross-client patch).

### Fixed

- **Messages could become unreadable after a device-key rotation.** A channel
  key wrapped to this device before its key was rotated failed author
  verification with the current keys only; it is now verified again with each
  retired key (only when the unwrap itself failed, retired keys wiped after
  use), also for this device's own wraps in the epoch flow.
- **Key backup v2 "Replace" minted even when the check of the other nodes
  itself failed** (it read as "no other copy"); it now fails instead and
  replaces nothing. (Peers that answer nothing or time out still count as having
  no copy, as before — Replace is the user's explicit, twice-confirmed choice.)
  The shared vault engine is identical in web, desktop, mobile and the bot.
- "N devices need an update" notices use the singular for one device.

### Security

- **A node listing thousands of device rows could freeze a DM send.** Each row's
  post-quantum key was verified in one unbounded batch; now only the newest row
  per device, at most 32 per wallet, verified one at a time with yields (nodes
  keep at most 10 active keys per wallet, so honest nodes are unaffected).

### Added

- E2E self-check lists the wrap algorithm of recently unwrapped
  channel keys (0 classic, 1 hybrid; key prefixes only).

## [1.88.0] - 2026-12-08

Post-quantum hybrid key wrapping and key vault v2 (protocol §2.4, §2.5.1,
§8.1; clients §8.2, §8.4 5b, §8.5.1; post-quantum plan Phase 5) — the same
behaviour as web 0.88.0. Requires
`@ogmara/sdk` 0.74.0 and works against l2-node 0.156.0+ (`/health` features
`pq_kem_v1`, `key_vault_v2`). On a node without `pq_kem_v1` it wraps classic
only while the post-quantum gate is off (testnet today); with the gate on
(mainnet) such a node gets no wraps ("node needs update"). A node without
`key_vault_v2` gets the v1 backup only.

### Added

- **Device KEM key.** Every account gets a random X-Wing seed in the secure
  store (`ogmara.vault.kem_seed.<address>`, next to the X25519 secret; read
  back before first use, removed with the account). On a node with
  `pq_kem_v1` the device publishes a v2 binding of its current `enc_pub`
  (signed silently by the built-in wallet, through the existing re-bind
  backoff; postponed while the node's `/health` can't be read). A different
  `kem_pub` is never published for one `enc_pub`: our own row carrying
  another wallet-signed KEM key (a lost seed) rotates the whole device key.
  The native store holds `ogmara.vault.kem_seed*` and the archived
  `*_retired.<address>.<n>` keys as exactly 64 hex, never overwrites them with a
  non-key value and never counts them as an account.
- **Hybrid wrapping.** DM and channel keys are wrapped with X-Wing to every
  device whose KEM key verifies (`verifyEncKeyKem`); this device's own wrap
  uses its local KEM key. Unwrapping dispatches on `wrap_alg`, and a failed
  unwrap also tries the archived keys of an earlier rotation. Devices that
  can't take a hybrid wrap once the gate is on are skipped and shown ("this
  person's devices / N member devices / N of your devices need an app
  update"); a node without `pq_kem_v1`, a node whose activation value differs
  ("node and app disagree"), and a node refusing a wrap as classic
  (`key_wrap_pq_required`) each get their own message.
- **Key vault v2.** The same verified wallet signature now also opens a v2
  vault (random root key in slots). It is restored before v1, published
  (then read back and opened) before v1, and published on its own while v1
  is blocked; v1 keeps being written. The first v2 vault is created only as
  decision D34 allows (a new wallet, or the 404 confirmed on other
  `key_vault_v2` nodes). Before a vault this node lacks is called "missing"
  (or replaced) the other nodes are asked for it; copies they serve under the
  same root key are merged (keys and recovery slots) and copied to the
  current node (copies under different root keys: one root key is kept, the
  keys of all are merged); a copy in a newer format blocks as "needs an app
  update" and is never overwritten, and a copy this wallet can't open blocks
  as "unreadable" — the recovery code then also opens a copy only another
  node holds. Banner states: v2 unreadable (recovery code, or Replace behind
  two confirmations), v2 missing, v2 needs an app update, and "your recovery
  code no longer works"; a one-time nudge suggests a recovery code after the
  automatic v1 → v2 migration.
- **Recovery code** (Settings → Recovery code): shown once as 9 groups,
  confirmed by retyping 2 groups, saved only after the node serves it back.
  "Use recovery code" opens a v2 backup the wallet can't open and re-seals
  this wallet's slot.
- The e2e self-check shows the local KEM key prefix, each directory row's claim
  version and KEM key prefix, the node's PQ state and each DM key's
  `wrap_alg`.

### Changed

- **The configured network is pinned** (user decision 2026-12-08). It is no
  longer overwritten from a node's stats: a network already saved is pinned
  on the first 1.88 boot as it is, a fresh install adopts its first node's,
  and only an explicit node choice (node picker) moves it.
  The API client, peer clients and the WebSocket set `expectedNetwork`, so a
  node reporting another network is refused before anything is signed for
  it; boot node selection skips such nodes.
- Every DM key wrap carries its key's constant `key_ts`. A key restored from
  the vault without one is read from this device's own wrap; a key no own
  wrap has it for (pre-1.88) is not re-wrapped — the next send starts a fresh
  epoch above the highest epoch held in ANY of my devices' slots.

### Security

- **The post-quantum gate never takes its network from a node.** Hybrid-only
  wrapping is decided from the configured network; a node whose
  `pq_kem_activation_ms` differs from this app's value gets no wraps.
- **`enc_key_revoked` is not acted on from one node's answer.** The device
  keys are rotated only when another known node on the configured network
  that lists `pq_kem_v1` also refuses the same signed binding as revoked, at
  most once per account per day. (Known nodes include ones the connected
  node advertised, so this raises the bar rather than proving the revoke;
  verifying the wallet-signed revoke itself comes later.) The old secret and
  seed are archived first into append-only numbered slots (up to 64 per
  account, one rotation per account at a time, and only while the live key
  is still the one judged; with every slot used no further automatic
  rotation runs) — never overwritten or deleted before the account is,
  and still tried on unwrap. Without a confirmation the device keeps its
  keys (trace only).
  `enc_key_revocations_full` and `key_wrap_pq_required` are never retried in
  a loop.
- **Old clients against `key_wrap_pq_required`** (derived from reading the
  1.87.0 code, not observed at runtime; the node answers
  `400 {"error":"key_wrap_pq_required"}`): a DM send
  fails with that raw error in the send bar and nothing is sent; a channel
  cover logs the target as rejected and skips it. No crash, no retry loop.
- Peer reads for the key-backup confirmation are capped at 10 MiB while
  streaming and never follow redirects; device-key creation and the binding
  flow run one at a time per account, so concurrent decrypts can't mint two
  keys.
- **`serde_json` 1.0.149 → 1.0.157** in the native shell (RUSTSEC-2026-0650,
  -0649, -0659: stack overflow / RawValue validation on untrusted JSON;
  shipped code — the shell parses node responses). `cargo audit` and
  `npm audit`: 0 vulnerabilities.

### Known limitations

- A recovery code can be created and used, not yet replaced or removed (the
  new-root-key rotation for that, with its pending-key storage, comes later).
- Signed `key_ts` of DM keys (`?proof=1`) and the activation rotation are
  Phase 6; today the node-served `key_ts` only feeds re-wraps, which the node
  bounds.
- "Needs update" is shown as counts, not per device.
- If other nodes serve key-backup copies under DIFFERENT root keys (two
  devices created the first one at once, or a Replace elsewhere), one root is
  kept — nodes don't say which copy is newest — and the keys of all are
  merged; recovery codes of the dropped root stop working (the device that
  made one is told).
- One node serving a backup record that CLAIMS a newer format version (an
  older app can't verify that claim) holds the new backup in "needs an app
  update", even when another copy opens; an unparseable record does so only
  when no other copy opens. Nothing is overwritten either way, the v1 backup
  keeps being written, and Retry or another node gets out of it.

## [1.87.0] - 2026-12-03

### Changed

- **`@noble/hashes` 1.8.0 → 2.4.0 and `@noble/ciphers` → 2.4.0**, pinned exactly
  (runtime crypto dependencies; no advisory — alignment with `@noble/post-quantum`
  for the planned hybrid key wrapping). Published tarballs verified: SLSA
  provenance, no install scripts, lockfile integrity matches the registry.
  Known-answer checks show PBKDF2, HKDF, AES-GCM, SHA-512 and Keccak-256 outputs
  byte-identical to 1.8.0; 2.x throws on string input instead of hashing it.
  Requires `@ogmara/sdk` 0.73.0.

## [1.86.1] - 2026-12-03

### Fixed

- **Wallet showed "Prices unavailable" for every token, on every network.**
  `api.bitcoin.me/tokens` now sits behind a Cloudflare rule that answers 403
  to any request carrying a foreign `Origin` header; it accepts none, or its
  own. The Tauri HTTP plugin adds the webview origin (`tauri://localhost`) to
  every request, so each price fetch failed. The price request now passes
  `Origin: ""`, which makes the plugin send no Origin header. This needs the
  plugin's `unsafe-headers` feature, now enabled in `Cargo.toml`. No other app
  or SDK request sets a header that the feature would let through, so only the
  price request changes. CoinGecko (exchange rates) accepts the default origin
  and is left alone. Mobile is not affected (React Native's fetch sends no
  Origin); web has no price feed.

### Changed

- **Release channel now comes from the tag** (`.github/workflows/build.yml`).
  `vX.Y.Z` builds a stable release: plain file names
  (`ogmara-1.86.1-windows-setup.exe`), published as a normal GitHub Release.
  A tag containing `-beta` (`vX.Y.Z-beta`, `vX.Y.Z-beta.2`) or a manual run
  keeps the `-beta` file names and the pre-release flag, for test builds. A
  tag whose version doesn't match `package.json` now fails the build instead of
  shipping mislabelled installers.

### Security

- **`url` 2.5.8 → 2.5.9** (RUSTSEC-2026-0592, stack overflow in
  `Url::origin()` on nested `blob:` URLs) and **`cookie` 0.18.1 → 0.18.3**
  (RUSTSEC-2026-0594, private-cookie nonce reuse after fork). Both are Rust
  dependencies compiled into the shipped app; lockfile-only patch bumps.
- **`i18next` 25 → 26.7.2** (GHSA-6jcc-5g8w-32mx, `deepExtend` prototype
  pollution / DoS; no fixed 25.x exists). Shipped code, but not reachable here:
  the only resources are the bundled locale files. The major bump was checked
  by rendering every key in all 7 languages (bare, `count: 1`, `count: 5` with
  interpolation values) under 25.10.10 and 26.7.2; all 13,271 outputs were
  identical, and synchronous `init()` → `t()` still works without awaiting.
  `cargo audit` and `npm audit`: 0 vulnerabilities.

## [1.86.0] - 2026-11-20

Message permalinks (spec 06 §6.5, `docs/planning/message-permalinks-plan.md`),
ported from web 0.86.0 — same behaviour, same strings. Requires `@ogmara/sdk`
0.71.0. Jumping to a message needs l2-node 0.150.0+ (`around=` cursor);
older nodes fall back to the newest page.

### Added

- **One-request jump to a shared message.** Opening `#/chat/<id>?msg=<hex>`
  issues a single `getChannelMessages(id, { around, limit: 50 })`, centres the
  target and highlights it (flash plus an accent bar that stays until the
  user scrolls or taps in the message list or presses a key there, or 10 s). The view then becomes a detached
  "jump window": scrolling up pages `before` (gated on `has_more_before`,
  else `has_more`), scrolling down pages `after` (gated on `has_more_after`)
  until it meets the live tail and merges back into the normal flow. While
  detached, a "Viewing older messages · Jump to present ↓" banner is shown,
  live messages are held back (counted on the banner, merged on return) and
  the poll, read marker, auto-scroll and message-cache write are paused. The
  rows the view held before the jump (live messages, unconfirmed sends,
  loaded history) are held back too and restored on return, never dropped;
  if the live buffer overflows its cap (1000) the newest page is refetched on
  return. The channel is marked read only once the view rejoins the live end
  (attach to the tail, jump to present, or a jump that fell back to the
  newest page). An auth change re-arms the jump — including the session
  being restored after first render or an unlock, so a permalink jumps as
  the signed-in user — and every jump response is re-checked against the
  account that requested it. An in-place switch between two accounts
  (account switcher / disconnect handover; the view stays mounted) is NOT
  re-armed: the window, held-back rows, live buffer and notice are dropped
  and the link is never re-requested as the new account, so a window never
  mixes rows fetched for two accounts (the router then moves to `/chat`). The banner's "N new" counts only messages that
  arrived live while detached.
  Sending from a jump window returns to the present first. Encrypted
  channels decrypt the replaced window through the existing decrypt path.
- **Distinct outcomes instead of one "Message not found" toast:**
  `target_found: false` shows "This message isn't on your current node." with
  the node picker inline (a switch reloads the webview at the same hash and
  retries the link on the new node); a node
  without `around` support lands on the target only if it is in the newest
  page, else says the node can't jump. A failed request is classified via
  the channel record (plan §9): "You don't have access to this channel." (with
  a Join button when the channel is Public / ReadPublic below the private
  id floor — `isInviteGatedChannel`, fail closed) vs "This channel no longer
  exists."; anything else says the link couldn't be opened.
- **News comment links** (`#/news/<post>?c=<comment>`): a Share button on
  every comment, and opening such a link scrolls to and flashes the comment.
- **Copy-link toast for private / encrypted channels:** "Link copied — only
  members can open it" (plan §8.6).
- `<meta name="referrer" content="no-referrer">` in `index.html` (plan §8.4);
  Tauri's CSP (`tauri.conf.json`) has no referrer directive, so the meta tag
  is the policy.
- `router.ts`: `routePermalink()` and `redirectNow()` (replace the route
  without a history entry; "Jump to present" drops `?msg=`).
- New i18n keys in all 7 locales: `share_link_copied_members`,
  `share_comment_link`, `permalink_jumping`, `permalink_viewing_older`,
  `permalink_jump_present`, `permalink_jump_present_new`,
  `permalink_not_on_node`, `permalink_try_other_node`,
  `permalink_node_outdated`, `permalink_load_failed`, `permalink_no_access`,
  `permalink_channel_gone`, `permalink_join_channel`.
- Tests: `lib/share.test.ts`, `lib/permalinkRoute.test.ts`,
  `lib/jumpWindow.test.ts`; `privateJoinWiring.test.ts` now asserts the join
  page reads `node` / `inv` only from the parsed permalink.

### Changed

- The poll also drops its result when the account changed while it was in
  flight, so an in-place account switch cannot land one account's page in
  the other's view or cache.
- `lib/share.ts`: `buildChatShareUrl` / `buildNewsShareUrl` (now with an
  optional comment id) / `buildChannelInviteUrl` are thin wrappers over the
  SDK's `buildPermalink`; `SHARE_BASE` stays the one constant self-hosters
  patch, and is accepted on the parse side too (`SHARE_PARSE_OPTIONS`). An
  invite host hint the shared parser would reject is now dropped instead of
  emitted; channel ids must be canonical positive integers.
- Every inbound link goes through the SDK's `parsePermalink`
  (`lib/permalinkRoute.ts`): the router exposes the parsed target as
  `Route.permalink` and the chat `?msg=`, news `?c=` and join `?node=` /
  `inv=` are read only from it, so a malformed or hostile link is ignored
  silently. Ogmara links inside messages are parsed the same way and opened
  in-app via the canonical route rebuilt from the parsed ids — on desktop
  only the canonical base (and a patched `SHARE_BASE`) is accepted, since the
  app's own origin is `tauri://` / `tauri.localhost`; every other link still
  opens externally through the xdg-open command. The join page
  keeps its `validateNodeUrl` gate (via `pickFederationHost`); the old
  second `decodeURIComponent` of `?node=` is gone, legacy double-encoded
  hints are resolved by the parser instead.
- The chat older-page loader also drops a page that resolves after a jump
  started / ended or after an in-place account switch, and the 15 s poll
  drops a result that lands after a jump started (it would otherwise append
  the newest rows to a detached window).

### Security

- `quinn-udp` 0.5.14 → 0.5.16 in `src-tauri/Cargo.lock` (RUSTSEC-2026-0538,
  receive loop can spin after a truncated datagram). Lockfile-only: the
  entry sits behind an optional feature (`cargo tree --target all -i
  quinn-udp` prints nothing), so no shipped build compiles it — fixed anyway
  so `cargo audit` is clean. `cargo check --locked` passes.

### Known limitations

- On a node that omits `has_more_after`, forward paging from a jump window
  infers the tail from a short `after` page. A short page that is not really
  the tail makes the window re-attach early, and the newest page fills in
  above a gap until the channel is reopened. Nodes 0.150.0+ send the exact
  flag, so this only affects jumps that land via older nodes' fallback.

### Removed

- The deep-link pagination loop (`MAX_DEEPLINK_PAGINATES`) and the
  `share_link_unavailable` ("Message not found") string.

### Not ported / not applicable

- Desktop registers no `ogmara://` deep-link handler (no
  `tauri-plugin-deep-link`), so there is no native inbound path to route
  through `parsePermalink`; native links are not auto-linked in message text
  either.

## [1.85.0] - 2026-10-22

Private-channel "verify before cover" (protocol §3.9.2, spec 05 §8.4 item 5)
and node-arbitrated channel key epochs (protocol §8.1.5; needs l2-node
0.143.0+ with `/health` feature `key_commitment_v1` and `@ogmara/sdk`
0.68.0). Before this client wraps a private channel's epoch key to the other
members it no longer trusts its node's member list or enc-key directory: each
member's signed membership evidence is fetched
(`POST /channels/{id}/member-proofs`) and re-verified locally, and only
verified members' wallet-BOUND device keys are covered. Every channel key
epoch is now established or adopted through the SDK's shared
`establishEpochKey` protocol — the node keeps one winner per epoch — instead
of a protocol of this client's own, which audits showed could fork an epoch
permanently. The channel key cache is now the SDK's SHARED `ChannelKeyring`
(`@ogmara/sdk` 0.68.0), the same implementation web and mobile use.

### Security

- **Shared channel keyring (`@ogmara/sdk` 0.68.0 `ChannelKeyring`)**: the
  desktop's own key store (`ChannelKeyStore`: put / conflict results,
  alternates, provisional handling, vault export / import, evidence, heal and
  trust-probe rules) is replaced by a thin adapter over the SDK class
  (`src/lib/channelKeyStore.ts`, class `ChannelKeys`). What changes for the
  user and for security:
  - Trust is PROVENANCE, not a stored pair: a key is trusted (evidence, send
    key, cover key) only when it is author-verified (our own establish /
    adopt, or a wrap `verifyChannelKeyWrap` verified, cached as `wrap`) AND
    its pair re-hashes to it AND it is not provisional. A vault key whose
    pair this device persisted earlier is no longer trusted by that alone.
  - **After a restart every key is a `vault` key and nothing is trusted**
    until our own slot's wrap of the latest epoch is fetched, verified and
    re-cached as `wrap` (done automatically before a send, a cover, a
    rotation and the heal check, at most once a minute per epoch). Until
    then the rotation base is 0 and nothing is sent under a restored key.
  - **Sends and covers use only a trusted FINAL key** (user decision:
    rotations wait for final). A trusted key that is not final yet is checked
    against the node's final winner (`getKeyCommitment(channel, epoch)`; only
    our own verified pair is compared, the node's pair is never used). The
    creator's provisional first key of a brand-new channel is still used at
    epoch 1 (SDK early-use path). An unverified key is NEVER sent under —
    see "Legacy (pre-arbitration) channels" below. `final` is set only from
    the node's commitment `final` flag for that exact pair (the SDK's
    `confirmMode: 'final'` for our own establish, our own comparison
    otherwise).
  - **Legacy (pre-arbitration) channels — trust level (decision for web,
    desktop and mobile):** their keys were never distributed with author
    verification, and the client has nothing a node cannot forge to call an
    epoch "pre-arbitration". So the SDK's `bestForSendLegacy` /
    `allowUnverified` are deliberately NOT used: a legacy key decrypts
    history only, and the channel keeps the GATED MOVE to a new arbitrated
    epoch (any member who may establish; once per channel per 10 min). Until
    that rotation lands, members of an old channel see "re-keying" /
    "waiting" instead of sending; nodes without `key_commitment_v1`
    (< l2-node 0.143.0) are not supported for sending.
  - **Every evidence / send query is bounded** by the home node's highest
    epoch + 256 (cached 30 s per node and account session): a malicious
    member's verified wrap far above it can no longer become the rotation
    base or send key. Every put of a key that is NOT ours (node-served keys,
    other members' wraps) carries the same ceiling and is refused above it;
    a decrypt that must fetch a key reads the node's highest first and waits
    when it cannot.
  - **Own vs. member wraps:** a wrap from our own enc-key slot whose verified
    author is our own wallet is put with `ownSlot` (ours: never subject to
    the SDK's malicious-member caps); other members' wraps beyond those caps
    are refused, never evicting anything of ours. After a restart the latest
    epoch is re-verified from our own slot before other wraps are fetched.
  - **Epoch binding**: a node-served commitment-less envelope is accepted
    only for the epoch that was asked for (`acceptFetchedEnvelope`); a key
    the keyring refuses (caps on node-served keys) is not used on the side.
  - The keyring stores and returns COPIES: key comparisons are by bytes (the
    reference comparison in the cover path is gone); decrypt zeroes the
    copies it tried, fetched / unwrapped buffers are zeroed once cached.
  - A split signal (heal) is a different TRUSTED key at the same epoch; a
    verified key that merely replaces a vault / legacy / provisional primary
    is re-verification, not a split.
- **Key vault: the remote is re-read and merged before EVERY backup**
  (`keyVaultCore.ts` `runPublishDetailed`): the vault is one last-write-wins
  record, so a backup sealed from this device alone could overwrite keys
  another device added after our restore. That re-read follows the same
  rules as a restore: a transient failure (or a merge that fails) sends
  nothing (`failed`, retried with backoff); a remote our own key cannot open
  blocks backups as `unreadable`; a 404 for a wallet whose vault this device
  has seen (`keyVaultSeen`) blocks them as `missing` (the node lacks a copy
  that exists elsewhere), and with the marker unreadable nothing is sent —
  only a wallet this device never saw a vault for gets a first backup on a
  404. Only the user-confirmed "Replace backup" (behind the banner, for the
  account AND switch generation it was confirmed for) skips the re-read and
  overwrites an unreadable / missing remote. Export / import
  carry the account generation captured by the run. The channel export is
  TWO-STEP (`prepareExport` → seal → publish → `commitExport` only after the
  node accepted it): a failed or stale publish marks nothing as backed up.
  The emptiness check before deriving the backup key no longer builds an
  export (`heldEpochCount` / `opaqueCount`).
- **Backups are PAUSED, never silently shrunk**: when the keyring refuses to
  export (`vault_too_large`: the keys that must be kept exceed the vault
  budget; `opaque_overflow`: more uninterpretable entries than it keeps) the
  banner shows "Message-key backup paused" with the reason; nothing is
  reported as backed up. For `vault_too_large` the user can "Free up space"
  one step per click, least risky first, each a dry run whose per-class
  count and size the confirmation shows (SDK `pruneUnverified`; each
  channel's 16 newest epochs and every own / author-verified / final /
  provisional key are always kept): (1) keys a node served that no author
  vouched for; (2) the most-flooded channel's member wraps the node never
  confirmed; (3) older alternates restored from the backup, with a warning
  that some may be the user's own outranked keys; (4) LAST RESORT, behind two
  confirmations: keys restored under their primary name (most likely the
  user's own history). The backup is then retried; the keyring remembers the
  pruned keys for the session, so merging the remote does not bring them
  back. The member-wrap step is always scoped to that one channel (never all
  channels); the buttons stay disabled while a confirmation is open, and if
  more keys became removable meanwhile the confirmation is shown again with
  the new counts before anything is removed. New i18n keys `keyvault_paused_*_body`, `keyvault_prune*`,
  `keyvault_pruned` (texts shared with web; all 7 languages).

- **Verify before cover** (new `src/lib/privateCover.ts`, wired in
  `src/lib/channelCrypto.ts`): for private channels — cover-on-join, initial
  establish and P2d rotation — every member except the user is run through
  the SDK's `filterVerifiedMembers` before anything is wrapped; the user's
  own wallet is always included. Fails CLOSED: an unverifiable member
  (unavailable/truncated evidence, failed fetch, a node older than 0.142.0
  that 404s the endpoint, spent verification budget, thrown verifier) is not
  covered and stays in the existing "waiting for key" state until a later
  pass verifies it — there is no fallback to the unverified list.
- **Channel type can't switch verification off.** A channel id at or above
  the private id floor (2^32) is always treated as private and always
  encrypted, whatever `channel_type` / `encryption_enabled` the node serves
  (`resolveIsEncrypted` and the new `resolveIsPrivateForCover` take the
  channel id). Below the floor a node "public" answer is honoured only from a
  resolved, typed record, and never for a channel this account holds a
  creator pin for (sticky private). Rotation (`rotateChannelKey`) always
  verifies and takes no type hint.
- **Only wallet-bound enc keys** are wrapped to in private channels
  (`verifyEncKeyBinding`): `unbound` rows (no wallet signature — a node can
  mint one for any wallet, including the user's own) and `invalid` rows are
  refused, for every member and for the user's own devices. Per device the
  newest SIGNED binding `ts` wins; a node-supplied `created_at` can no longer
  make another row shadow a bound one.
- **Own-device re-bind**: `ensureDeviceEncBinding` (runs on connect, restore,
  account switch and unlock) now treats this device as bound only when the
  node serves a row for this device + current enc key whose wallet binding
  VERIFIES. A row bound before l2-node 0.142.0 (served `bound: false`) is
  re-published once (same enc key, newer signed timestamp — the node replaces
  the row and keeps the signature). Signed locally by the built-in wallet, so
  no new prompt; every existing account-switch re-check still guards it.
- **Node-arbitrated epochs via the SDK** (new `src/lib/epochKeys.ts`, wired
  in `src/lib/channelCrypto.ts`; the client's own establish protocol —
  `establishEpochKey` / `establishRank` / `orderForPublish` / the rank
  stagger in `privateCover.ts` — and its tests are removed). Every new epoch,
  rotation, initial seed and resume runs the SDK's `establishEpochKey` with
  all deps wired: an account guard after every await (`StaleAccountError` —
  a switch mid-establish signs, publishes, caches and persists nothing
  further), one `PendingEpochKeyStore` / `EscalationGate` / `TokenBucket` per
  account and switch generation (pending keys zeroed on switch / sign-out),
  `highestEpochSeen` from AUTHENTICATED evidence only (see the evidence rule
  below), `epochKnownToExist` from the plan or a key we already hold at that
  epoch, `fetchOwnWrap` through
  `makeOwnWrapFetcher` (author-verified, membership-verified in private
  channels), the local `Date.now`, and `confirmMode: 'final'`. Outcomes:
  `legacy` / `epochTooLow` / `escalate` / `split` / `node_lagging` move to
  the next / recovery epoch (at most 3 moves per drive; every move is gated
  once per channel per 10 min — the SDK's gate covers the last three, the same
  per-account gate is taken here for `legacy` / `epochTooLow`; a gated move
  keeps the epoch persisted and retries); `epochTooHigh`, `node_lagging` with
  `unrecoverableHere` and `unconfirmed_exhausted` are surfaced ("this node
  cannot set up the channel key"); `needs_binding` triggers the own-device
  re-bind; `waiting` / retryable failures — and a final key that the home
  node has not yet taken for every target — retry once a minute, at most 10
  times per channel per account session (one shared budget: only a FULLY
  covered final key or an account switch starts it over; a retry that ends
  the same way never re-opens it). When the budget is spent the chat shows
  the "node cannot set up the channel key" state instead of "re-keying"
  forever, and a send reports the same state as the banner. User actions
  (sending, opening the channel, a new kick event) still start drives.
- **Unified client epoch guard (web / desktop / mobile)**: any establish /
  rotate / resume plan whose epoch is more than 256 above the home node's
  highest known epoch (the SDK's `NODE_EPOCH_MAX_AHEAD`) is refused locally
  before anything is published or persisted (`blocked`, "node cannot set up
  the channel key"), whatever the node would accept — so neither a
  node-served `key_epoch_floor` of any size nor a hostile wrap's epoch can be
  laundered into an established, verified epoch that honest nodes then refuse
  (`key_epoch_too_far`). A legacy move goes to
  `max(highest verified evidence, node highest) + 1`, never to a raw cached
  epoch + 1. Residual: a hostile HOME node can still report a high "highest
  epoch" of its own; the guard bounds what it can make us create to that
  value + 256. The same reported highest also sets the keyring ceiling
  (highest + 256) for node-served keys, other members' wraps and evidence,
  so such a node widens those bounds by the same amount.
- **Evidence rule (shared with web / mobile)**: the global `highestEpochSeen`
  counts ONLY TRUSTED keys (see "Shared channel keyring" above: verified
  wraps and our own confirmed establish; a vault key only once our own
  slot's verified wrap re-confirms it), within the node's highest + 256. Never a
  commitment-less (legacy) key and never a vault key without a verified pair:
  a hostile node serving a commitment-less wrap at epoch 100000 would
  otherwise have bricked every later establish on every node, even after a
  restart (the vault travels with the account). Holding ANY key at epoch E
  only makes E itself "known to exist" (a fresh / lagging node cannot make us
  create a conflicting key at E). The heal trigger fires only for a trusted
  FINAL key at the latest final epoch, and a rotation counts as done only
  against a trusted final key (web `rotationBase(confirmedOnly)`); the
  establish base (`highestEpochSeen`, legacy move) counts every trusted key. The key to send / cover under
  is the highest trusted FINAL key (or the provisional first key at epoch 1);
  an unverified higher key never outranks it and is never sent under (a
  legacy epoch is moved to an arbitrated one instead). Whenever a held key is HIGHER than the highest trusted
  one, a proof fetch (at most once a minute per channel and epoch) tries to
  verify that epoch first. A pair the node merely REPORTS is never used (it
  can compute one for any key it served); pairs are persisted only by
  verified paths (kept for reference; no longer a trust source on restart).
- **Never lose a key (union, never shrink)**: a key slot is never overwritten
  with a DIFFERENT key — the held key stays primary and the other is kept as
  an alternate (tried when decrypting; a conflict is logged and fires the
  gated heal). A held key is only replaced by a better-ranked one under the keyring's rank rule (trusted/final beats provisional, vault and node-served keys).
  A vault import into an occupied slot keeps the vault key as an alternate
  (or replaces a provisional primary); the next backup therefore never
  erases a key another device put in the vault (previously a provisional key
  could shadow a vault key out of the backup, and a verified write could
  overwrite a different held key). **Vault content change (format version
  unchanged), CANONICAL across web / desktop / mobile, now written by the
  SDK's `ChannelKeyring`:** per slot `S:E` (primary), `S:E#pri` (a copy of
  the primary for older clients), alternates `S:E#alt5`..`#alt64` then
  `S:E#ovf<n>` (and, per the SDK, node-served never-verified keys under their
  own sheddable names); read: `#alt1..#alt999`, `#ovf`, `#pri`, the older
  mobile `~<n>`. Every entry this client cannot parse is kept and
  re-exported byte-identical
  (union, never shrink).
- **Split detection** (`peerCommitments`, new `src/lib/epochPeers.ts`): the
  same epoch's commitment is read from up to 3 other nodes with
  `Promise.allSettled` under the UNIFIED PEER RULE shared by all clients: a
  commitment answer counts; 403 / 404 (the node does not carry the channel /
  we are not a member there) is skipped; 401, network errors, timeouts and 5xx
  are failures. `[]` when there are no peers or every peer skipped; the
  answers when at least one answered; a throw (key stays unconfirmed) only
  when nothing answered and at least one peer failed. Peers come ONLY from
  the user's own known nodes and the on-chain registry (`getActiveNodes`, as
  the node picker), never from the home node's node list; registry entries
  must be public `https` hosts (loopback, private, link-local, CGNAT,
  multicast, `::/96`, IPv4-mapped, NAT64 `64:ff9b::/96`, ULA and site-local
  literals — trailing dots ignored — only when the user configured that URL);
  at most 8 are health-probed and kept only when they answer on the same
  network with `key_commitment_v1`; peer requests time out after 8 s and,
  through the Tauri HTTP plugin, never follow redirects (`maxRedirections:
  0`); a peer whose origin cannot be registered for that (registry full) is
  not used (fail closed). **Heal trigger**: a message at the user's confirmed
  epoch that the key cannot decrypt rotates past it, through the per-account
  gate (once per channel per 10 min; the gate token is taken only when the
  rotation really starts — not when it is already done or another drive is
  running) and only where rotation is allowed.
- **Restart-resume**: the EPOCH NUMBER being established (never the key) is
  persisted per (wallet, network, channel) — bounded to 64 channels — until a
  terminal outcome, and resumed before any higher epoch (on account ready for
  joined channels, and before every drive of that channel) — except that a
  persisted epoch below a new plan's floor (a newer kick) is dropped, so a
  stuck older epoch never holds back a rotation.
- **Testable wiring**: the cache, drive and peer rules moved out of
  `channelCrypto.ts` into pure, behaviour-tested modules
  (`channelKeyStore.ts`, `epochDriver.ts`, `epochPeers.ts`, plus
  `epochKeys.ts`); `channelCrypto.ts` is wiring only.
- **Strict policy publish path**: all channel key envelopes are built with
  `buildChannelEpochKeyEnvelope` and sent with `publishChannelKeyEnvelope`
  (typed 409 / 429 / 400 outcomes); the commitment-less
  `buildChannelKeyEnvelope` call (`channelCrypto.ts` ~226) is gone. Covering a
  new member at an EXISTING epoch publishes that epoch's own
  `(keyTs, keyCommitment)` pair, kept with the key in memory and persisted per
  (wallet, network) by verified paths only (max 512 entries; re-verified as
  `H(scope, epoch, keyTs, key) == C` before use). A key without a stored pair
  (vault-restored) gets one only from our own slot's VERIFIED wrap holding
  that very key; a cover that the node answers with a conflict /
  `key_ts_stale` (our key is not the winner there) stops and fires the gated
  heal trigger.
- **Inbound key verification**: channel keys are fetched with `proof=1`; a
  wrap carrying a commitment is accepted only when `verifyChannelKeyWrap`
  verifies author, membership, binding and commitment. Commitment-less
  (pre-arbitration) wraps are still unwrapped for DECRYPTION (cached as
  `legacy`, never counted as evidence).
- **Id-floor rule for rotation**: `rotateChannelKey` (kick / ban / leave
  floor from the WS event or the channel record) and the heal trigger are
  no-ops unless the channel id is in the private range (`>= 2^32`) or this
  account holds a creator pin for it; public-range channels use an effective
  floor of 0, so a hostile node cannot make every member rotate a public
  encrypted channel. Public encrypted channels otherwise keep their behaviour
  (any member seeds the first epoch and covers joiners from the node list).
- **Own-device re-bind bounded**: an `unbound` own row is never re-bound
  against a node older than 0.142.0 (`/health` version / features — it keeps
  no binding signatures, a re-bind could never stick), and otherwise at most
  once per backoff window per (wallet, device, enc_pub): 1 h → 4 h → 24 h,
  1 h after a 429 (DeviceEnc limit 10/h per wallet). **Stale enc-key
  revocation** now revokes only rows whose wallet binding VERIFIES for this
  device id, so a hostile node can never make this device revoke another
  device's key (or a row the node minted).
- **Creator pin + seen removals, namespaced per account** (never applied
  under another account): the first verification's `creator` is pinned per
  (wallet, network, channel) and passed as `pinnedCreator` afterwards (never
  overwritten; a differing result is ignored and logged). A newly created
  private channel pins the creating account immediately, only for an id in
  the private range. `allowUnderivedCreator` is never set. `seenRemovals` is
  persisted per (wallet, network, channel), merged INTO the stored map, and
  bounded: 256 newest per channel, 24 KiB per channel, 200 channels per
  (wallet, network) with least-recently-updated eviction. Written only under
  the captured wallet while it is still active (new `scopedSetFor` /
  `scopedRemoveFor`), removed by `wipeWalletScope` on disconnect.
- **Account-switch invariants**: the captured `DeviceCtx` (wallet + switch
  generation + signer) is re-checked after every await — network binding,
  member list, enc keys, member-proofs (also when a queued request starts),
  binding checks, each envelope signature, immediately before each
  `publishKeyEnvelope` (also inside the 429 retry closure), after each
  publish and after every read-back. A switch throws `StaleAccountError`:
  nothing further is signed or published, no pin/removal state is written,
  a send maps it to the existing "waiting for key" state, and a stale pass
  never resets the new account's cover throttle. The SDK `MemberProofCache`
  is per account and per switch generation; covers, throttles and retry
  timers are dropped on every switch.
- **Bounded verification load**: member-proofs requests run through one
  serial queue; only wallets with a device not yet covered at the current
  epoch are re-verified; private-channel cover passes are throttled to 60 s
  (public 10 s), member-change events run one immediate pass (at most every
  5 s per channel); an `incomplete` verification schedules exactly one
  delayed retry (30 s), never a loop.
- The exportable e2e trace records counts and reasons only — no member,
  creator or device addresses from verification.

### Changed

- `coverChannelMembers(channelId, hint, opts?)`, `ensureChannelKeyForSend`
  and `buildEncryptedChannelMsg` take a channel-type hint (`true` private /
  `false` positively public / `undefined` unknown → cover deferred below the
  private id floor, so a still-loading public channel is never sent through
  member-proofs); `rotateChannelKey(channelId, floor)` takes none (the rank
  stagger is gone). Public channels with a resolved public type are covered
  exactly as before (node member list, no proofs).
- **Re-keying UX** (user decision): after a kick / rotation members wait until
  the new epoch is FINAL (up to ~2 min, SDK `confirmMode: 'final'`); the chat
  shows a "Re-keying the channel…" banner and a send in that window reports
  it instead of blocking (the old send path could block 12 s+ on the
  escalation stagger; it now never waits for a rotation). Only the creator's
  FIRST key of a brand-new channel (every target is one of the creator's own
  devices) is used immediately via the SDK's early-use path (`onUnconfirmed`,
  the send waits at most 20 s for it); it is not backed up to the key vault
  until final. `buildEncryptedChannelMsg` / `ensureChannelKeyForSend` return
  `'waiting' | 'rekeying' | 'node_problem'`; new i18n keys
  `channel_rekeying`, `channel_key_node_problem` (all 7 languages).
- `decryptChannelMessage(payload, channelId, hint?)` takes the cover hint (for
  wrap verification).
- Desktop does not call `POST /devices/register` (verified: no
  `registerDevice` call anywhere in `src/` or `src-tauri/`); its built-in
  wallets sign the wallet-direct pchansync claim through the SDK.

### Known limitations

- **Pre-l2-node-0.139 private channels (regression):** this client keeps no
  copy of its own `ChannelCreate`, so it never sets `allowUnderivedCreator`.
  A private channel created before 0.139 (no id derivation) for which this
  account holds no creator pin cannot establish a creator: its other members
  are no longer covered and stay "waiting for key".
- **Devices that never re-bind:** a member device whose enc key was bound
  before l2-node 0.142.0 receives no new private-channel keys until that
  device reconnects with a client that re-binds (this release does so
  automatically on connect/unlock; older clients and other apps may not).
- Withholding is narrowed, not closed (protocol §3.9.2 W3): a node can still
  withhold removals, and the channel type below the private id floor is
  node-served until a pin exists.
- **~2 min re-keying wait** after a kick / rotation (epochs are used only once
  final), plus up to a minute per retry while a rotation is not final yet.
- **OPEN RESIDUAL — a partition during a rotation can split an epoch for
  good** (no node-to-node sync carries key envelopes). Mitigated, not
  closed: the peer check catches a split before a key is confirmed, the heal
  trigger rotates past one seen later (gated, once per channel per 10 min;
  anyone can send undecryptable ciphertext, so a malicious member can force
  one gated rotation per 10 min). With no reachable peer nodes only the heal
  trigger remains. A hostile peer can force a gated rotation (never a key);
  a hostile home node can withhold keys from its own users.
- **Legacy (pre-0.143) epochs cannot cover new members** (strict policy: no
  commitment exists). A cover pass that needs to wrap a legacy-epoch key moves
  the channel to a new arbitrated epoch (gated, once per channel per 10 min —
  for public encrypted channels too, at most once per legacy epoch). Legacy
  wraps remain unverifiable when decrypting, and a node that omits the proof
  is treated as legacy (pre-existing trust, decrypt only).
- **Public-range private channels without a pin** (pre-0.139 legacy rows)
  never rotate on a kick (id-floor rule).
- Peer nodes that pass the health probe but keep failing the commitment read
  (5xx / timeout) keep a key unconfirmed until the SDK's
  `unconfirmed_exhausted` (5 calls).
- **Peer privacy trade-off**: split detection sends signed requests (wallet,
  channel id, our IP) to up to 3 of the user's known / on-chain-registered
  nodes, and `/health` probes to up to 8. A user-configured `http://localhost`
  peer is fetched through the webview (not the Tauri plugin), where the
  no-redirect option does not apply.
- **Public encrypted channels on a legacy epoch (agreed deviation)**: the
  first sender with no key, or a cover pass that needs a new member covered,
  moves the channel to a new arbitrated epoch (gated, at most once per channel
  per 10 min) even though public channels never rotate on a kick.
- **Older clients may drop alias entries:** a web / mobile / desktop build
  from before this alignment rebuilds its keyring from exact
  `${scope}:${epoch}` slots and drops `#alt` / `~` alias entries (and other
  unknown entries) on its next backup. Alternates are only safe once every
  device of the account runs an aligned build. (Since the shared keyring the
  names are the SDK's: see the next items.)
- **After a vault restore / restart** no channel key is trusted until our
  own slot's wrap of the latest epoch is re-verified (one network round trip,
  done before the first send / cover / rotation). If that fails (node down,
  wrap missing) the channel reports "re-keying" / "waiting" instead of
  sending under an unverified key. A non-mod member of a channel whose own
  wrap is missing on the current node cannot send until a mod covers it.
- **Legacy (pre-arbitration) channels:** never sent under a legacy key
  (see Security). Members wait for one gated rotation to an arbitrated
  epoch, which only a member who may establish can start; on nodes without
  `key_commitment_v1` (< l2-node 0.143.0) sending is unsupported (decrypting
  held keys still works).
- **Prune after `vault_too_large`** removes the keys from the next backup
  for good (all devices); history only they decrypt becomes unreadable. The
  keyring forgets pruned keys only on account switch / restart; another
  device of the account that still holds them may back them up again (then
  the backup pauses again).
- **Restore ceiling:** the vault record spans every channel, so restored
  keys get no per-channel epoch ceiling (SDK `importFromVault` takes one
  ceiling per record); a restored member flood above a channel's reach is
  therefore classed by provenance only.
- **Older clients and the new vault names:** a desktop / web / mobile build
  from before 0.68.0 keeps at most 4 alternates and rewrites `S:E` and
  `#alt1..#alt4`; the SDK writes alternates from `#alt5` and a `#pri` copy so
  their re-export keeps every value (SDK CHANGELOG 0.68.0 for the exact
  limits).
- Brand-new-channel early use happens only when the target list is known to
  be complete and every target is one of the creator's own devices: an
  incomplete member verification, a dropped (unusable) target or an empty
  list never uses the key early.
- Brand-new-channel early use: if a better-ranked key still superseded the
  creator's first key within ~2 min, messages sent under it would be
  orphaned (only the creator's own devices are targets, so only another
  device of the creator could race it). If that first drive then ends
  `blocked` (e.g. `unconfirmed_exhausted`), the provisional key stays cached
  and usable for sending on this device (never backed up, never evidence)
  until a later drive confirms or replaces it — creator-only residual.
- Nodes without `key_commitment_v1` (< 0.143.0): this client cannot
  establish, rotate or cover channel keys there ("node cannot set up the
  channel key"). Such a node answers 404 for the highest epoch, so it is
  never "known": a key this device does not already hold (from this session
  or the vault) is NEVER fetched there — not even legacy history; held keys
  still decrypt.
- A decrypt miss fetches a given (channel, epoch) at most 3 times a minute
  (every rendered message of that epoch would otherwise fetch on its own);
  beyond that it shows "waiting" and asks the vault restore.
- Pin-on-create uses the `channel_id` the node returns (the SDK cannot hand
  back the locally derived id yet); it is only applied to an id in the private
  range.

### Dependencies

- `@ogmara/sdk` 0.66.0 → 0.68.0 (`file:../sdk-js`, lockfile link version):
  `establishEpochKey`, `buildChannelEpochKeyEnvelope`,
  `publishChannelKeyEnvelope`, `verifyChannelKeyWrap`, `getKeyCommitment`;
  0.68.0: `ChannelKeyring` (`prepareExport` / `commitExport`,
  `pruneUnverified` classes, `ownSlot`, `maxEpoch`, `heldEpochCount` /
  `opaqueCount`), `ChannelKeyringError`, `acceptFetchedEnvelope`.
- **Security (runtime, Rust):** `openssl` 0.10.76 → 0.10.82 and
  `openssl-sys` 0.9.112 → 0.9.118 (`cargo update -p openssl`, lockfile
  only; via `ureq` → `native-tls`): RUSTSEC-2026-0463 (out-of-bounds write
  in `aes::unwrap_key`, fixed in 0.10.78). `cargo check --locked` passes;
  `cargo audit`: 0 vulnerabilities.
- **Security (runtime):** `seroval` / `seroval-plugins` 1.6.8 → 1.6.12 (the
  existing `overrides` entry, now `~1.6.12` instead of `>=1.6.3`):
  GHSA-f86p-h4j2-7qgj, GHSA-9wx9-5pv9-3349 (fixed in 1.6.11). Pulled in by
  `solid-js` (which declares `~1.5.0`); stays on the 1.6 line already in use
  rather than jumping to 1.7. Remove the override once `solid-js` requires a
  patched `seroval` itself. Verified with `npm run build`, `npm test` and
  `vite optimize --force`.
- **Security (runtime, Rust):** `ctutils` 0.4.2 → 0.4.4 (`cargo update -p
  ctutils --precise 0.4.4`, lockfile only; via `aes-gcm` / `digest` /
  `universal-hash`): RUSTSEC-2026-0385 (non-constant-time mask generation and
  `u128` comparisons). `cargo check --locked` passes.
- After both: `npm audit` 0 vulnerabilities, `cargo audit` 0 vulnerabilities
  (existing unmaintained-crate warnings only).
- `vite` 7.3.5 → 7.3.7 via `npm audit fix` (no `--force`, lockfile only):
  GHSA-9jrq-w75r-8gcw, GHSA-rq7h-c2jc-7f22 and the bundled `launch-editor`
  advisories (GHSA-698v-4r3x-3vcv, GHSA-r825-w8mm-5pxw,
  GHSA-587h-7wmj-h5pm). Dev/build tooling only, not shipped. `npm audit`:
  0 vulnerabilities; `cargo audit`: 0 vulnerabilities (existing
  unmaintained-crate warnings only).

## [1.84.1] - 2026-10-21

### Security

- **Dependency (runtime, Rust):** `rustls-webpki` 0.103.15 → 0.103.16
  (RUSTSEC-2026-0382), `webpki-root-certs` 1.0.6 → 1.0.10
  (RUSTSEC-2026-0383) and `webpki-roots` 1.0.6 → 1.0.10 (RUSTSEC-2026-0381)
  via `cargo update` (lockfile only). Shipped code: TLS certificate
  verification in the Tauri HTTP stack. `cargo audit` reports 0
  vulnerabilities (only the existing unmaintained-crate warnings remain);
  `cargo check --locked` passes. No frontend change.

## [1.84.0] - 2026-10-20

Key-vault data-loss fixes (spec 01 §2.5, spec 05 §8.5), same design as web
0.84.0. The E2E key vault is one last-write-wins record per wallet, so any
publish replaces it on every node. New rule: the vault is never overwritten
unless this session, for this wallet and switch generation, opened it with
this wallet's own backup key, confirmed it verifiably empty, or the user
explicitly chose "Replace backup". All fixes are in shipped (runtime) code;
no dependency changes.

### Security

- **An unreadable vault is no longer overwritten.** A vault this wallet's
  own key can't open (another key's blob, corruption, an unsupported
  `format_version` from a newer client) used to end restore as done, and the
  next backup replaced it with this session's partial keyring. It now pauses
  backups (`blocked: unreadable`, no GET loop, the backup intent is kept)
  until the user presses Retry or confirms "Replace backup", which warns that
  keys only in the old backup are lost.
- **A 404 no longer means "no vault anywhere".** Vaults replicate by live
  gossip only, so a node that joined after the last publish answers 404 for
  a vault that exists elsewhere, and the next backup overwrote it everywhere.
  A 404 now counts as empty only when this device has never opened or
  published the wallet's vault (new per-account setting `keyVaultSeen`, set
  after a successful open or publish, read and written only while
  per-account storage points at that wallet). With the marker set, backups
  pause (`blocked: missing`). Remaining gap: a fresh device on a node without
  a copy still can't be told apart from a new user until nodes backfill
  vaults.
- Publishing is gated on restore `done` for the current account both in the
  controller and again inside the publish run after the key derivation; a
  restore state reached for another wallet or switch generation reads as
  not done. "Replace backup" only acts while blocked, and only for the
  account the confirmation was shown for.
- A backup key zeroed by a session clear while a run still held it is never
  used to open or seal (`usable()` check, as on mobile); an all-zero key
  would have reported a readable vault as unreadable, or sealed a blob no
  device can open. The key cache also refuses an empty / all-zero
  derivation.
- The device enc-key binding and stale-key revocation now sign with
  `signMessageAs(wallet, …)` (refuses to sign as any account other than the
  one captured at the start), defence in depth next to the existing
  switch-generation re-checks.

### Fixed

- **Key changes during an in-flight backup were dropped.** A key cached while
  a publish was running was not backed up until the next key change (keys
  live in memory only). One follow-up publish is now scheduled after the
  flight, for the account that asked, only while it is still active.
- **A failed backup was never retried.** Failed publishes now retry after
  60 s, 5 min and 15 min (at most 3 automatic retries); success or a session
  clear resets the count.
- Concurrent restore triggers share one fetch. The controller state machine
  moved to a pure, injectable `createVaultController` in
  `lib/keyVaultCore.ts`; `lib/keyVault.ts` is thin wiring and keeps its
  exported API. Tests: `keyVaultCore.test.ts` (updated: an unreadable vault
  is now `unreadable`, not `done`) and new `keyVaultController.test.ts`, with
  negative controls against the pre-fix flow.

### Added

- `KeyVaultBanner` (Retry; "Replace backup" behind the app's confirm dialog)
  with translations in all 7 languages.
  After a confirmed Replace it says "Backup replaced" only when a vault was
  actually published; with no keys on this device yet it says the backup was
  unblocked and will be replaced with the next new key
  (`keyvault_replace_nothing`), since nothing was sent and the old vault
  stays on the node until then.

### Known limitations

- **Signing out forgets that this device has seen the vault.** The
  `keyVaultSeen` marker is a per-account setting, so `wipeWalletScope` removes
  it on disconnect / sign-out. After the account is added again the device is
  back in the "fresh device" gap: a 404 from a node without a copy counts as
  empty and the next backup can overwrite the vault held elsewhere.
- **A node that missed the latest gossip update can serve an older vault.**
  An older but readable version opens fine, and the next publish then
  overwrites the newer version on every node, losing keys only the newer one
  had. Same root cause as the 404 gap above: vaults have no node backfill and
  the vault response carries no `updated_at` to compare against.
- **"It will be retried automatically" stops after 3 failed attempts.** The
  failed-Replace message and background backups retry after 60 s, 5 min and
  15 min only; after that the next key change (or Retry / a new session)
  triggers the next attempt.

## [1.83.0] - 2026-10-20

Client side of the private-channel invite gate (l2-node 0.140.0, sdk-js
0.64.0, spec 05 §8.4, spec 06 §6.5). Requires the local `@ogmara/sdk` 0.64.0.

### Security

- **A Private channel can no longer be joined without the joiner's own signed
  invite.** The join page used to offer a Join button for every private
  channel (the node accepted it because its invite check had no writer). It
  now takes the invite from the personal link's `inv=` parameter or from the
  wallet's newest `channel_invite` notification (`findPendingInvite`) and
  sends the SAME bytes to `federateChannel` and `joinChannel`. Without a
  usable invite there is no Join button at all. Gating fails closed and is
  floor-aware (`isInviteGatedChannel`): only an explicit Public (0) /
  ReadPublic (1) type for an id BELOW the private namespace (2^32) takes the
  permissionless path. A Private, missing or garbled type, a bad id, and a
  "public" type reported for a private-namespace id — e.g. by a hostile
  `?node=` host serving the cross-node preview — all get the invite gate, so
  such a host cannot surface the public cross-node Join for a private channel.
- **Membership evidence comes from the local node only.** The "already a
  member — open channel" shortcut accepts the creator / member list of the
  record served by the user's OWN node, never a cross-node preview from an
  attacker-choosable `?node=` host; anything else keeps the invite gate.
- **Channel settings fail closed too:** the bare copy-link is shown only for
  an explicit Public / ReadPublic type below the private id floor, and only
  when the loaded record's own `channel_id` is the route's (the record of the
  previously viewed channel can no longer decide it while the new one loads);
  every other type gets the invite flow (validity picker + personal link).
- **The bare "copy invite link" is gone for Private channels.** It never
  granted access and embedded the host node; the only private link is now a
  personal invite link bound to one invitee wallet. Public / ReadPublic keep
  the bare link (shown only once the channel type is known).
- Account-switch guards (spec 06 §6.10) cover the new flows: join-page data
  (channel record, member list, pending invite, cross-node preview) is tagged
  with channel + wallet + link and ignored for any other key; the private join
  and the invite action capture wallet, switch generation and channel before
  any await and re-check after every one; the personal link shown after an
  invite is tagged with wallet + generation + channel and hidden on mismatch.
- The hash router no longer throws on a malformed percent-escape in a pasted
  link (it broke every route), and splits on the first `?` / `=` only, so an
  `inv=` / `node=` value reaches the join page intact.
- Dependency scan for this release: `npm audit` 0 vulnerabilities;
  `cargo audit` 0 vulnerabilities (14 pre-existing allowed warnings —
  unmaintained/unsound/yanked transitive crates of the Tauri/GTK stack,
  unchanged by this release). No dependency changes.

### Added

- Join page states for Private channels: invite-only notice with the user's
  own address and a **Copy my address** button; **invite expired on {date}**;
  **invite is for a different account**; an informational line when the
  inviter cannot be shown as creator/moderator (the node verifies — never
  blocks); **Valid until {date}** next to the Join button. A 30-second clock
  re-evaluates expiry while the page is open, and the click re-checks against
  the exact time. A node rejection ("invite proof required") falls back to the
  invite-only notice; so does any HTTP 403 from federate/join on a private
  channel, so a differently-worded node rejection never shows as a raw API
  string.
- An existing member or the creator who opens a private join link gets
  **You are already a member — open channel** instead of a dead end — on
  positive evidence only (creator field of the record for this channel, or
  this node's member list fetched for the active wallet + channel); unknown
  membership keeps the invite gate. Opening signs nothing.
- **Creator hosting their own private channel on a fresh home node.** When
  the channel lives on another node, isn't on the user's node yet, and the
  cross-node preview names the active wallet as creator (`isPreviewCreator`),
  the join page offers **You created this channel — host it on this node**:
  `federateChannel` WITHOUT an invite (the node accepts that only for the
  verified creator), then the channel opens. Account-switch guards as for
  every other join. The preview's creator claim only decides whether the
  action is offered — a false claim earns a node rejection — and is never
  membership evidence: a node refusal (403 / "invite proof required") falls
  back to the invite-required state (spec 05 §8.4 item 4) rather than the raw
  API string, and the action is not offered again. Previously such a creator
  hit the invite-only notice with no way forward.
- Rate limits / unavailable nodes (HTTP 429 / 503) on federate or join show a
  localized "node is busy, try again shortly" (`isTransientFederateError`)
  instead of the raw API string.
- Private channel settings: **validity picker** (1 hour / 24 hours / 7 days /
  14 days, default 7 days, nothing else accepted) for invite-by-address, and
  after a successful invite a **Copy personal invite link** button (this node
  as the federation host) with the invite's expiry date.
- Cross-node private join: the federation host falls back from the `node=`
  link parameter to the invite's own `anchor_node`; a private channel stays
  joinable (with an invite) when its host hides the preview from non-members.
- A tapped `channel_invite` notification opens `#/join/{channel_id}` (plus
  `?node=<anchor_node>` when the notification names an http(s) anchor node);
  the join page then finds the invite with `findPendingInvite`. The invite
  envelope is never put in a route or URL from there. The notification row
  gets an icon and a label (`notifications_channel_invite`, previously the raw
  key was shown).
- `lib/privateInvite.ts` (same API as web 0.83.0: `evaluateInvite`,
  `resolveJoinInvite`, `isJoinableInvite`, `isInviteProofRejection`,
  `isPrivateJoinRejection`, `membershipEvidence`, `isMemberState`,
  `joinRouteForInviteNotification`, `INVITE_TTL_OPTIONS`,
  `DEFAULT_INVITE_TTL_OPTION_MS`, `inviteTtlFromPicker`,
  `PRIVATE_CHANNEL_ID_FLOOR`, `isInviteGatedChannel`, `isPreviewCreator`,
  `isTransientFederateError`; desktop addition
  `pickFederationHost`), `lib/hashQuery.ts`, with tests (negative controls)
  and source probes for the component wiring.
- i18n (all 7 locales): `channel_invite_required`,
  `channel_invite_required_desc`, `channel_invite_expired`,
  `channel_invite_wrong_account`, `channel_invite_copy_my_address`,
  `channel_invite_address_copied`, `channel_invite_copy_personal_link`,
  `channel_invite_validity`, `channel_invite_valid_until`,
  `channel_invite_ttl_1h|24h|7d|14d`, `channel_invite_inviter_unverifiable`,
  `channel_invite_already_member`, `channel_invite_creator_host`,
  `channel_invite_busy_retry`, `notifications_channel_invite`.

### Changed

- `channel_private_invite_link` reworded in all locales — there is no
  request-access flow; joining requires a personal invite from a member.
- Invite errors: an account switch mid-invite is silent; other failures
  (out-of-range TTL, "creator unknown on this node", node rejection) show the
  SDK/node message.

## [1.82.0] - 2026-10-12

### Security

- **Opening a channel no longer joins it unless it is verifiably an encrypted
  PUBLIC channel.** The auto-join in the chat view was gated on the
  fail-closed `isEncrypted()`, which reports "encrypted" while the channel
  record is still loading or after its fetch failed. Any channel opened in
  that window — including another account's private channel reached through
  a stale route after an account switch — got a real `joinChannel` call, which
  the node accepted, producing server-side membership and a key cover. The
  decision now goes through `shouldAutoJoinEncryptedChannel` (a resolved,
  non-`restricted`, non-private record with `encryption_enabled === true`),
  and joins at most once per account per channel per session
  (`lib/autoJoin.ts`, reset on every account switch, re-armed on failure).
  `resolveIsEncrypted` itself is unchanged: encrypt-before-upload stays
  fail-closed.
- **Account switch no longer carries the previous account's channel / DM
  route.** The sidebar's per-tab route memory lived in closure variables that
  survived the switch, so the Channels / DMs tabs reopened the other account's
  last channel or DM peer. The Channels tab now uses the account-scoped
  `lastChannel` only when that channel is in the account's visible list; DM
  and feed memory are owned per wallet and reset on switch (and re-checked at
  click time). The same reset drops fetched member lists and any open context
  menu. On an in-place switch between two accounts (including the
  disconnect hand-over to another held account), a per-account detail route
  — `/chat/:id`, `/chat/:id/settings`, `/dm/:peer` — is replaced by its
  neutral list route (`/chat` resolves to the new account's own
  `lastChannel`, `/dm`); the first login of a session does not navigate, so
  deep links keep working (`lib/routeCarryover.ts`).
- **Button presses are gated like Send and Edit.** `pressButton` (interactive
  message buttons) now refuses until the channel record is known for the
  active account; before, while the record was loading or after a failed
  fetch, it read default key-policy values and could seed a new channel
  epoch key or post below the key-epoch floor.
- **Joining from an invite link can no longer be signed by a different
  account.** `ChannelJoinView` re-fetches the channel record per account and
  aborts the join if the account changed while the federate call was in
  flight. A superseded record fetch (previous account or previous channel)
  can no longer overwrite the current view's "not found" / cross-node
  preview state. The encrypted-channel auto-join now checks the active account and
  invokes the join in the same turn, and refuses if the API client is not
  signing as that account.
- **Creating a public channel can no longer be completed as a different
  account.** If the active account changes while the on-chain registration
  confirms (up to ~40 s), the L2 `ChannelCreate` is no longer signed by the
  new account and the channel is not filed into its sidebar; the user is told
  the registration completed under the previous account (new i18n key
  `channel_create_interrupted`, all 7 languages). The notice is rendered
  outside the registration-gated form (an account switch resets the
  registration state, which used to hide it exactly when it mattered). A
  switch before anything is signed (private channels) now says nothing was
  created (`channel_create_interrupted_private`); a switch after the channel
  was published says it was created under the previous account
  (`channel_create_interrupted_published`) and files it into that account's
  joined list (if that list was ever initialised; otherwise its first sync
  seeds the defaults as usual) — only if that account is still held, since writing a
  per-account key for a removed account would resurrect it in the vault
  index (`lib/accountGuard.ts`, `addJoinedChannelFor`).
- **Settings sync re-checks the account after every await before writing.**
  `downloadChannelOrg` claimed to re-check after the decrypt but checked
  before it, so a switch during `crypto.subtle.decrypt` wrote the previous
  account's channel organisation, hidden DMs and topic follows into the new
  account's storage and re-uploaded them sealed under the previous account's
  key. The pull now runs through `lib/orgPull.ts`, which checks after the
  fetch and after the decrypt; `decryptAndApplySettings`, `downloadSettings`
  and `uploadSettings` re-check too. All checks compare both `walletAddress()`
  and the storage scope, AND the account-switch generation.
- **Settings sync can no longer seal one account's data under another
  account's key.** Callers (channel organisation, hidden DMs, topic follows,
  the sidebar's automatic pull, Settings → Sync) exported the wallet key
  first and settings-sync captured "which account" second. A switch
  re-points the vault at the next account (`vaultActivate`) several awaits
  before `walletAddress()` and the storage scope move, so an upload already
  in flight could hold account B's key while every check still said A — and
  upload A's data encrypted under B's key as A (including the empty-node
  seeding upload), leaving A's synced copy undecryptable on every device.
  `uploadSettings`, `downloadSettings` and `downloadChannelOrg` now capture
  the account and switch generation first, export the key themselves, and
  require that the key derives to the captured wallet and no switch has
  started (`lib/accountKey.ts`); no caller passes a key any more.
- **Key-recovery backup key is bound to the account it was derived for.**
  A backup-key derivation in flight for one account was handed to any later
  caller (`if (bkInflight) return bkInflight`) and survived a session clear,
  and the derivation signed with whatever signer the vault held at that
  moment. On a switch, the new account's restore could receive the previous
  account's key, fail to decrypt, mark restore terminal and let the pending
  backup overwrite its remote vault with a partial keyring. Backup keys are
  now tagged with their wallet and derived with `signMessageAs` (refuses if
  the active signer is any other account), in-flight derivations are only
  shared with the same wallet and are abandoned on session clear, restore
  refuses a key for another wallet, a decrypt failure after a switch or with
  such a key is no longer terminal, a restore from before a session clear
  can't overwrite the next account's restore state, and publish only seals
  and sends while wallet, generation and key all still match
  (`lib/keyVaultCore.ts`).
- **Edits are never sent into an encrypted channel.** Edits are plaintext and
  only offered on non-encrypted channels; `handleEdit` now re-checks that at
  send time and leaves edit mode (keeping the typed text) if the channel
  turned out to be encrypted.
- **Disconnecting / removing an account now also deletes its cached
  channel list and DM peer list.** The Sidebar's `channelsCache:<node>:<addr>`
  and `dmConvsCache:<node>:<addr>` keys use a single `:` and were missed by
  the per-account wipe, leaving the private channel list and DM peers on disk.
- **The chat view refetches the channel record on account switch.** Its
  resource was keyed on `authStatus()`, which stays `ready` across a switch,
  so the previous account's member-level record of a private channel was
  trusted as the new account's.
- **`lastChannel` and mark-read are only written once the channel record is
  known for the active account**, so a carried-over or inaccessible channel is
  no longer persisted as the new account's last channel nor marked read under
  its signer.
- **Joined-channel sync only runs on a list fetched live for the active
  wallet** (not on a cached fallback or a value still displayed from the
  previous account), as defence in depth for the 2026-09-04 cross-account
  private-channel leak.
- **Dependency (runtime, Rust):** `rustls` 0.23.37 → 0.23.46 (RUSTSEC-2026-0285 and RUSTSEC-2026-0346/0347/0348/0349) (and
  `rustls-webpki` 0.103.13 → 0.103.15) via `cargo update`, fixing
  RUSTSEC-2026-0285 (TLS 1.3 handshake messages accepted across encryption
  level boundaries). Shipped code (TLS in the Tauri HTTP stack).
- **Dependency (lockfile only, Rust):** `quinn-proto` 0.11.15 → 0.11.19 via
  `cargo update -p quinn-proto`, clearing RUSTSEC-2026-0338/0339/0340/0341/0342
  (remote-triggerable panics and memory-exhaustion guards in QUIC). The crate
  is present in `Cargo.lock` but not compiled for any target
  (`cargo tree -i quinn-proto --target all` is empty), so it was not reachable
  in shipped code; bumped to keep `cargo audit` at 0 vulnerabilities.
  `cargo check --locked` passes.

### Fixed

- **Tray badge and collapsed Channels badge counted unread messages from
  every readable public channel** (the node reports up to ~99 for each one
  never opened), not just the channels in the sidebar. Both now sum only the
  visible channels (`lib/unreadTotals.ts`); the raw per-channel map is left
  untouched. The tray badge has a single reactive writer, so it updates
  immediately on mark-read, join/leave, account switch and sign-out instead
  of on the next 12 s poll.
- **A brand-new wallet opened with ~99 unread** for the default channel it had
  never read. Wallets created via onboarding or Add Account → Create (not
  imports) now mark the default channel read once their first live channel
  list arrives (`lib/unreadBaseline.ts`).
- **Sending, editing or pressing a message button is blocked until the
  channel record has resolved** for
  the active account (send button disabled, Enter shows "Channel info is still
  loading — try again in a moment."; new i18n key `chat_channel_info_loading`
  in all 7 languages). A failed record fetch is retried a few times, bounded,
  so a transient error does not leave the composer stuck.
- **Deleting (hiding) a DM conversation also marks it read**, so a hidden
  conversation no longer keeps counting toward the DM and tray badges. This
  is a server-side read marker: the conversation also shows as read on the
  account's other devices.
- Settings → Sync shows a translated message (new key
  `settings_sync_unavailable`, all 7 languages) instead of a hard-coded
  English "No key available" when an upload can't run for the account.
- **A failed tray-icon repaint is retried** on the next update instead of
  suppressing that count until it changes.
- Version numbers re-synced: `package.json`, `package-lock.json`,
  `src-tauri/tauri.conf.json` and `src-tauri/Cargo.toml` / `Cargo.lock` had
  drifted (1.81.1 / 1.81.0 / 1.80.0 / 1.76.2); all are now 1.82.0.

### Removed

- Temporary cross-account-join diagnostics (member-list and cover-target
  address logging in `channelCrypto.ts`, sync-pull tracing in the sidebar).
  The long-standing E2E trace remains, and is now cleared on every account
  switch so one account's trace is never visible from another's session.

## [1.81.1] - 2026-10-06

### Fixed

- **Sidebar (Modern style) silently clipped channels/DMs/conversations
  past the visible height, with no scrollbar** — the `<aside class="sidebar">`
  only set `display:flex; flex-direction:column; height:100%` inline for
  the mobile-viewport branch. At desktop widths it set only
  `width`/`min-width`/`position`, so the aside rendered as a plain block
  element with no height of its own; the inner tab-content div's
  `flex:1; overflow-y:auto` had no effect without a flex parent, and
  overflow was silently clipped by the ancestor `.app-body`'s
  `overflow:hidden` instead of scrolling. Added the same
  `display:flex; flex-direction:column; height:100%` to the desktop-width
  branch so the tab-content area actually scrolls once joined channels
  exceed the sidebar's height. (Classic design style was unaffected — it
  has its own separate `.sidebar` CSS with `overflow-y: auto` already.)

## [1.81.0] - 2026-10-06

### Security

- **Private channel creation no longer computes `channel_id` locally** —
  `ChannelCreateView` now lets `OgmaraClient.createChannel` (sdk-js
  0.63.0+) derive it, using the signer's resolved wallet identity.
  Closes l2-node 0.139.0's `federate_channel` first-sight-trust residual
  from the client side: the node now verifies this derivation, which
  only works if the client actually sends the `id_derivation_ts` it was
  computed with — see that release's CHANGELOG for the full rationale.
  No user-visible behavior change (private channel creation looks and
  works identically).
- **Dependency audit**: fixed 1 high (`source-map-js`, event-loop DoS,
  build-tooling only) and 3 critical (`seroval`, two advisories — Promise-
  thenable assimilation bypass + unchecked TypedArray-length memory
  exhaustion — a runtime dependency of `solid-js` itself). No stable
  `solid-js` 1.x release pulls a patched `seroval` (every one pins
  `~1.5.x`; the fix landed in `seroval` 1.6.3, adopted only by the
  `solid-js` 2.0.0 release-candidate line). Pinned via `overrides`
  (`seroval`/`seroval-plugins` `>= 1.6.3`) rather than adopting an RC —
  same approach already used here for `postcss`/`esbuild`. Verified:
  typecheck, build (identical bundle size), and the full `node --test`
  suite (160/160) all still pass.

## [1.80.0] - 2026-09-24

### Added

- **Local message-history cache for channel and DM chat** (Phase 2 of the
  cross-client caching plan; Phase 1 shipped as web 0.80.0). Reopening a
  channel or DM now paints instantly from the last-seen snapshot instead of
  blanking on every open, reconciled against the very next full fetch
  (never refreshed via an `after` cursor — an edit/delete/reaction on a
  message older than the cursor can't be resurfaced that way; see
  `lib/messageCache.ts`'s doc comment). New `lib/messageCache.ts`
  (`readCachedMessages`/`writeCachedMessages`/`clearCachedMessages`/
  `mergeMessages`/`isAccessRevokedError`), ported verbatim from web's
  already 5-round-audited module (zero modifications needed — it has no
  web-specific dependencies). `ChatView.tsx`/`DmConversationView.tsx`
  hand-integrated with the same wiring shape: a `cachedMessages` signal,
  a `messages.loading`-guarded merge effect, and a debounced,
  schedule-time-capture persist effect. `Sidebar.tsx`'s "Delete
  conversation" (DM), "Leave channel", and "Delete channel" (owner) all
  now also clear the affected conversation's cache.

### Fixed

- **Cross-wallet cache leak on account handover (desktop-only — web has no
  in-app account switching).** `disconnectWallet()` can hand over to
  another held account without unmounting the open chat view (unlike a
  route navigation, which does unmount). The message cache's view-level
  `cachedMessages` signal — and, found in a follow-up audit round, the
  per-message DECRYPTED PLAINTEXT caches (`chanDisplays`/`dmDisplays` +
  their edit-stamp dedup maps) — were reseeded on a conversation change
  but not a wallet change, so a still-mounted view could merge/persist a
  departing account's rows into an arriving account's cache namespace, and
  briefly render the departing account's already-decrypted private-channel
  plaintext to the arriving account (sticky, not a one-frame flash — the
  resolved-decrypt cache skips re-decryption). A first-pass fix that read
  `walletAddress()` only inside the resource's fetcher body looked correct
  and passed manual testing but was found (via tracing SolidJS's actual
  `createResource` internals) to work only by coincidence, since Solid runs
  the fetcher body under `untrack()` — the real fix tracks the wallet in
  the resource's SOURCE function instead, making the reseed structural
  rather than dependent on an unrelated signal's timing.
- **Cross-conversation display leak during a channel/peer switch** (shared
  with web, not new to this port — `allMessages`'s reads of the
  `createResource` value had no `.loading` guard, so the previous
  conversation's rows, including already-decrypted DM plaintext, rendered
  under the new conversation's header for the duration of the switch's
  fetch). Guarded, and DM's message list now sorts by timestamp (a cached
  row absent from the freshly-fetched page was landing at the bottom
  regardless of its actual time).
- A stale, already-superseded channel fetch's `catch` block could act on
  its own late 403/404 rejection and wipe the wrong account's cache if the
  rejection resolved after an account handover completed; added the same
  abort-signal check the success path already had.
- `localMessages` (WS-delivered rows) is now cleared alongside the cache on
  access revocation (403/404) — it also feeds the persist effect, so a
  pre-revocation row could otherwise be re-persisted to disk right after
  the clear.

Went through 3 rounds of Code + Security audit (Agent tool, `model: opus`,
in parallel each round) before coming back clean — see
`project_message_history_cache` memory for the full trail. `npm audit`:
0 vulnerabilities. 160/160 tests pass (`node --conditions=browser --test`;
required since Node's default module resolution otherwise picks solid-js's
non-reactive SSR build, under which `createEffect` never fires — this test
script change was verified harmless against all 118 pre-existing tests).

## [1.79.3] - 2026-09-24

### Changed

- Chat and DM message bubbles now use up to 90% of the available width
  (was 72% for channel messages, 70% for DMs) — noticeably cramped for
  wide content like bot cards/embeds. `chat-view.css`'s `.message-row` and
  `DmConversationView.tsx`'s `.dm-msg`.

## [1.79.2] - 2026-09-23

### Fixed

- **DM conversation list showed the raw wallet address instead of the
  resolved display name**, while the opened chat window (`DmConversationView.tsx`)
  showed it correctly — both `Sidebar.tsx`'s DM tab and the classic-layout
  `DmListView.tsx` never retried a profile lookup once attempted: a `.has()`
  guard on the `memberProfiles` cache became permanently true even when the
  cached result was an empty/failed lookup (e.g. right after app startup,
  before the node connection was ready), so a transient failure looked
  identical to "already resolved" forever. Fixed by guarding on "has a
  `display_name` yet" instead, so a failed lookup retries the next time the
  conversation list refreshes.
- **Regression introduced by the fix above, caught before release**: the
  first version of this fix read `memberProfiles()` directly inside the
  `createEffect` that also writes it, which made the effect subscribe to
  its own write. Since `setMemberProfiles` always produces a new `Map`
  reference (needed so other consumers of the signal see the update),
  any peer that resolves to "still no `display_name`" — any never-
  registered wallet, or simply a transient fetch failure, neither
  attacker-specific — created a synchronous, self-retriggering loop:
  effect runs → cached `resolveProfile` result → `.then` microtask →
  `setMemberProfiles` → Solid re-runs the effect synchronously inside
  that write → repeat, forever, never yielding to a macrotask (not even
  `setTimeout`). Measured at ~2.3M calls/sec with the app completely
  frozen — reachable by simply having one unregistered-wallet DM peer in
  the conversation list, on the sidebar that's mounted on every route.
  Fixed by reading the map via `untrack()`, so the effect only re-runs
  when the conversation list itself changes (matching how
  `DmConversationView.tsx`'s own header effect already avoided this by
  never reading its own target signal). Empirically verified against the
  actual `solid-js` reactive runtime (not just reasoned about): the
  pre-fix version hangs indefinitely with zero event-loop progress; the
  post-fix version produces exactly one resolution attempt per lookup and
  the event loop proceeds normally.
- **Same sticky-`.has()` bug, found one `memberProfiles` map away**: the
  private-channel member list (`toggleMembers`/`refreshMembers` in
  `Sidebar.tsx`) shares the same `memberProfiles` cache the DM fix above
  writes into, and guarded resolution the identical wrong way — `.has()`
  instead of checking for an actual `display_name`. A DM peer who is also
  a channel member could get an empty `{}` written under their key by the
  DM resolution path, then permanently block their own resolution (and the
  member-list re-sort that depends on it) in the channel member list too.
  These call sites are plain async event handlers, not a `createEffect`,
  so fixing the guard here carries none of the loop risk above — it only
  needed to actually retry.

### Note

- Not changed: with the `untrack` fix, the sidebar's DM-list effect now
  re-runs on the existing 12s conversation poll and re-attempts
  `resolveProfile` for every still-nameless peer each time (that cache's
  empty-result TTL is 30s). For a DM list with many never-registered-wallet
  peers this is real, new, sustained request load — worst case, roughly
  one request every 30s per such peer, e.g. ~1.7 req/s for 50 peers — where
  the old (buggy) `.has()` guard generated none after the first attempt.
  Reviewed and left as-is: bounded, local-network load on today's testnet
  scale, and the alternative (a per-address attempt counter with backoff)
  adds real complexity for a self-healing property that's the whole point
  of this fix. Revisit if this becomes a measurable cost at a larger peer
  count.

## [1.79.1] - 2026-09-23

### Fixed

- **Channel content stopped loading entirely** (`ChatView.tsx`, since
  1.79.0): `setStrandedRecoverAttempts` was called inside the `messages`
  resource's fetcher, but the signal itself was declared later in the file.
  Solid's `createResource` runs its fetcher SYNCHRONOUSLY up to the first
  `await` as part of setting up the resource — inline during the
  component's initial body execution, not deferred to a later microtask —
  so this threw `ReferenceError: Cannot access 'setStrandedRecoverAttempts'
  before initialization` on every channel open, and the uncaught rejection
  left the message list permanently empty. Fixed by moving the signal's
  declaration above the resource. Caught only by actually running the app —
  neither `tsc` nor the test suite renders real Solid components, so this
  shipped despite both passing clean.

## [1.79.0] - 2026-09-22

### Added

- **Interactive message buttons** (protocol §3.3, `sdk-js` 0.61.0+): any
  wallet's chat message can attach up to 10 rows × 8 buttons (40 total) that,
  when tapped, sign and send an ordinary message whose content is the
  button's literal command — no confirmation dialog, matching the "immediate
  send" design. A press is flagged `via_button` and hidden from this
  client's default feed, new-message scroll counter, and in-page quick-search
  (a convenience filter over the visible feed, not the spec's dedicated
  "search results" surface — see Fixed for what MUST stay unconditional:
  permalinks), so only the bot's reply becomes visible, letting a bot author
  build Telegram-style quick-reply menus (price/chart timeframe pickers,
  poll options, sub-menus)
  without any new wire construct. Works unchanged in encrypted and private
  channels — only `content` is ever sealed, so a press there is built and
  sent through the same epoch-key path as a typed message.
- Disclosure of the literal command a button will send (frontend spec
  §6.1.3, mandatory): a hover tooltip before pressing (mouse/desktop), and an
  input-agnostic, persistent "Sent: `<command>`" confirmation after —
  covering touch devices, where no hover affordance exists, without a
  hand-rolled long-press gesture.

### Fixed

- A permalink (`?msg=`) to a button-press message is no longer unreachable —
  it's exempted from the default-feed suppression, case-insensitively, once
  a visit to it resolves, per spec's "search results, permalinks, and any
  moderation view MUST render every message unconditionally."
- The new-message scroll badge no longer counts a button press from another
  user — it was suppressed from the feed but still incremented the "N new"
  counter, so scrolling down showed nothing new.
- A channel page consisting entirely of button-press messages (e.g. many
  users tapping one bot menu) no longer renders permanently blank with no
  way to reach the real history above it — `via_button` carries no
  server-side authority, so this was reachable by any wallet, not just a
  legitimate high-traffic bot. Older pages now auto-load (capped) until real
  content surfaces or history runs out; a channel whose entire loaded
  history is suppressed presses correctly falls back to the normal empty
  state once there's nothing older left to fetch. The in-page search "no
  matches" empty state is unaffected.
- Buttons no longer render (and no longer risk seeding an encrypted
  channel's epoch key as a side effect of one tap) for a user who isn't
  allowed to post in the current channel — they're now gated behind the
  same `canPostHere()` check as the composer.
- A button row that decodes to zero buttons (a malformed/truncated wire
  payload) no longer renders as blank vertical space under the message.

## [1.78.0] - 2026-09-13

### Added

- **Invite-by-address now works for public channels too**, not just
  private ones. It previously granted no access on a public channel (anyone
  can already self-join freely) so the UI only showed it for private
  channels — but `ChannelInvite` now also generates a `channel_invite`
  notification (l2-node 0.128.0+) addressed to the invitee regardless of
  channel type, which is how a service/bot discovers "a channel owner wants
  me here" and joins on its own. A moderator or owner can now invite a bot
  (or anyone) to a public channel the same way they could already invite to
  a private one.

### Fixed

- `src-tauri/tauri.conf.json`'s version had drifted behind `package.json`
  since 1.76.2 — the 1.77.0 bump missed it. Synced back up.

## [1.77.0] - 2026-09-12

### Added

- **`/`-command autocomplete for bots in channels** (frontend spec §6.1.2,
  protocol §3.11). Typing `/` at the start of a channel composer opens a
  keyboard-navigable picker of the commands offered by bots in that channel.
  - Triggers at **position 0 only** — not after whitespace, unlike `@`. A
    mid-message `/` is a date, a path, a fraction or an "and/or"; a leading one
    is unambiguous. A space closes the picker, since the user has moved on to
    arguments.
  - Matching is **case-insensitive** — mobile keyboards autocapitalise an empty
    composer, so `/C` finds `c`.
  - Picking a command inserts an ordinary chat message (`/name …`). When two
    bots in the channel expose the same command name it inserts `/name@handle`
    **and** puts the bot's wallet in `mentions[]`, so the address routes and a
    self-declared, non-unique handle cannot misdirect the command.
  - The bot list is fetched on channel open and cached for 60s — not per
    keystroke — and refreshed on the `bot_commands_changed` WebSocket event.
    Rows are capped at 20, matching the mention popover.
  - Every row shows the bot's **truncated `klv1…` address**, the same
    anti-impersonation rule §6.1.1 imposes on the mention popover, and for the
    same reason: handles are self-declared and non-unique.
  - Descriptor text renders as **plain text only** — never through
    `FormattedText` or any markdown/mention/link pass — and goes through
    `stripBidi()` at render even though the node rejects those codepoints,
    because the node serving you may be older than 0.127.0.
- **Bot badge** on message bubbles, mention-popover rows and command-picker
  rows. Neutral chrome — not a checkmark, not a shield, no green. It sits
  **beside** the on-chain verified badge and is never merged with it: `verified`
  means the wallet paid to register on-chain, `bot` means the account says it is
  automated. Shown for **every** self-declared bot, verified or not — an
  unverified bot is precisely the one a user most needs labelled.
- `is_bot` on the profile cache, so the badge works anywhere a profile is
  already resolved. Arrives via `GET /users/{address}`, a JSON passthrough, so
  it needs no node-side handler change; absent on pre-0.127.0 nodes, which reads
  as false.
- New i18n keys (`bot_badge`, `bot_badge_tooltip`, `bot_commands_label`) in all
  7 locales.

### Notes

- Requires l2-node 0.127.0 for `GET /channels/{id}/bots`. Against an older node
  the fetch fails, the picker never opens, and `/` stays ordinary text — which
  is the correct fallback rather than an error.
- The picker is **not** disabled in private channels. Doing so would be theatre:
  a bot invited into a private channel holds the symmetric epoch key and
  decrypts every message whether or not the composer autocompletes. The access
  comes from the invite, not the picker.

## [1.76.2] - 2026-09-04

### Fixed

- **Tray badge / unread counts stayed on the PREVIOUS account's numbers
  after a multi-account switch**, sometimes indefinitely. The poll timer
  that drives them was only re-armed on `authStatus()`, which stays
  `'ready'` across a switch (same value in, same value out) — so switching
  never re-triggered it immediately; the old interval just kept ticking on
  its old 12s schedule, and a full disconnect cleared the timer without
  ever zeroing the display. Now also tracks `walletAddress()` and resets
  every counter + the tray badge to zero the instant the wallet changes,
  before conditionally re-arming — closes the window entirely rather than
  waiting up to 12s for it to self-correct.
- **The sidebar briefly showed the PREVIOUS account's real channel/DM list
  for one network round trip after a switch** ("blink"), reported by a user
  during verification of 1.76.0's fix. `Sidebar` never unmounts on a
  switch, and while the channel-list/DM-list resources were already
  correctly re-fetching under the new wallet (1.76.0), SolidJS's
  `createResource` keeps rendering its last-resolved value until the new
  fetch resolves — so that resolved value was genuinely the other
  account's private-channel/DM data, not an inert placeholder. Fixed by
  immediately `mutate()`-ing both resources to the newly-active wallet's
  own local cache the instant the wallet changes, so the display flips
  before the fetch even starts rather than after it finishes.
- `news_following_empty` translation key was missing from every locale, so
  the empty "Following" feed showed the raw i18n key instead of translated
  text. Added across all 7 languages. Same fix mirrored on web.

## [1.76.1] - 2026-09-04

### Changed

- Clarified `deviceEnc.ts`'s `getOrCreateDeviceId()` doc comment, which
  called the value a *"stable per-install device identifier"* — misleading,
  since it's actually per-ACCOUNT by construction (`deviceId` is a
  `PER_ACCOUNT` key in `settings.ts`, transparently resolved to
  `ogmara.deviceId::<address>`). Raised by the security audit that produced
  1.76.0, as a possible cross-account privacy leak (a shared `device_id`
  would publicly link two wallet addresses as the same physical device,
  docs/specs/05-clients.md §5.5.1a) — investigated and confirmed the
  underlying behavior was already correct (existing `PER_ACCOUNT`
  classification + a legacy-adoption migration + a classification-guarding
  test); only the comment was stale, most likely what produced the original
  false alarm. Added `deviceIdScope.test.ts`, a behavioral regression test
  (two accounts on one install resolve to two different `device_id` values,
  stored under distinct address-suffixed keys) exercising the real modules
  end to end, since the only existing coverage checked classification, not
  runtime behavior. Same fix mirrored on web (0.76.2).

## [1.76.0] - 2026-09-04

### Security

- **Multi-account: a private channel from one account could leak into a
  freshly switched-to account's sidebar — and, more seriously, that account
  could actually decrypt and send messages into it despite never being a
  member.** Reported after creating a brand-new wallet: its channel list
  showed a private channel belonging to a prior account, and the channel's
  history was fully readable and writable from the new account. This was two
  layered bugs, found and fixed in sequence:

  **UI/list-level leak (`Sidebar.tsx`):** the component mounts once for the
  whole app session and never remounts on an account switch, but its
  channel-list and DM-list `createResource`s had reactive sources that
  didn't change value across a switch (a plain counter; a boolean that stays
  `true`). SolidJS only discards a stale in-flight fetch's result when a
  *newer* fetch has actually started, so a request begun under the old
  account's signer — if it resolved after the switch (e.g. the 12s
  background poll firing at the wrong moment) — got applied as the new
  account's data, and a brand-new account's empty "joined channels" storage
  auto-seeded any private channel found in it. Fixed by keying both
  resources' fetch on the active wallet address (so a switch immediately
  starts a fresh load Solid can supersede the old one with), and by having
  each fetcher re-check the active wallet after its network await before
  writing to the local cache — a stale fetch that runs to completion could
  otherwise still poison the new account's cache directly. The same guard
  was applied to the unread/mention/notification poll (wrong counters/tray
  badge, not private content — lower severity, same race). Also fixed in the
  same pass: channel-group sync from the node only ran for the first account
  switched to per session (a latch keyed on "has this run yet" rather than
  "for which account").

  **E2E key-material leak (the actual cause of real decrypt/send access,**
  **found on re-investigation after the UI fix alone didn't resolve the**
  **report):** `channelKeys`/`convKeys` — the in-memory caches holding
  actual decrypted DM/channel content keys — are shared, wallet-unscoped
  module state. Several async chains fetch or establish a key over the
  network and then write it into these shared caches, including
  `keyVault.ts`'s background key-recovery-vault restore. Every one of them
  guarded against a mid-flight account switch by re-checking *some*
  "who's active" signal after their awaits — but the app has multiple such
  signals that flip at different points of a switch (`vaultActiveAddress()`/
  `getSigner()` flip the instant `vaultActivate()` returns; `walletAddress()`
  and the API client's attached signer don't flip until teardown finishes,
  several awaits later), and a guard tied to the wrong signal could compare
  the new account against itself and never catch that a fetch was still
  running as the OLD account. Net effect: a still-active account's real,
  valid channel/DM key could land in the shared cache while a different
  account was switching in, and from then on that account's own UI would
  find and use it like any legitimately-held key — full decrypt, and a
  genuine encrypted send using someone else's key.
  Fixed with a new monotonic `switchGeneration` counter (`walletScope.ts`),
  bumped synchronously as the literal first statement of every account
  switch/disconnect — strictly before any of the older signals can move —
  and threaded through as a single value stamped onto `DeviceCtx` at the
  moment it's verified consistent, so every write into the shared key caches
  (direct fetch, key establishment, and its internal first-write-wins
  read-back, and the key-vault restore/backup path) is checked against the
  SAME reference point rather than each call re-deriving its own generation
  after its own awaits — which a dedicated re-audit pass found could still
  be fooled by a switch landing between an outer call and its own nested
  read-back.

  A full project-standard audit pipeline (code audit + security audit, run
  independently and in parallel, against the complete fix) then found two
  more real gaps in the same family, both fixed in the same pass:
  - The functions that resolve a key to actually SEND a message
    (`ensureChannelKeyForSend`/`ensureConvKeyForSend`) were themselves
    generation-safe, but their callers then fetched the signer to sign the
    outgoing message with a SEPARATE, independent `getSigner()` call — not
    tied to the same consistency check. A switch completing during the
    (possibly slow, network-bound) key resolution could pair a real key that
    correctly resolved to the OLD account with the signer of the NEW
    account already active by the time send actually happened: a genuine
    cross-account send, arrived at from the opposite direction of the fetch
    fixed above. Fixed by returning the resolved `ctx.signer` — verified
    consistent with the key at the same checkpoint — instead of an
    independent later lookup, and rechecking freshness at every return path.
  - `ensureDeviceEncBinding()` (device-encryption-key-to-wallet binding
    publish/revoke), never touched by the fixes above, had the identical
    early-flip-signal problem on its own separate identity check
    (`vaultGetAddress()`, unguarded by the new generation counter) with no
    recheck at all between resolving which wallet it was binding for and
    the actual signed network publish/revoke — closed the same way.

  Verified closed by four successive rounds of security audit + fix +
  re-audit against the fixed tree, plus a fifth, independent full-pipeline
  pass (code audit + security audit run separately, from scratch) that
  found the two items above and nothing further.

### Fixed

- Two `establishing`-map dedup guards (channel key rotation/seed,
  DM key establishment) cleared their in-flight entry unconditionally in a
  `.finally()`, keyed only by channel/conversation id — a switch mid-flight
  could let one account's settling promise delete a DIFFERENT (later)
  caller's freshly-registered entry for the same id, forcing a redundant
  duplicate establish/publish. Not a security issue (the generation guard
  above already blocks the actual cross-account cache write) — found by the
  same code-audit pass, fixed by only clearing an entry that still matches
  the promise that registered it.

## [1.75.2] - 2026-09-04

### Fixed

- **"Ungrouped" was the only channel section in the sidebar that couldn't
  collapse**, while user-created groups could. Its header was a plain,
  non-interactive `<div>` with no toggle at all. Now uses the same
  `org-group-header`/`org-group-toggle` markup as a real group (chevron +
  click-to-collapse), keyed on the `UNGROUPED_BUCKET` sentinel already used for
  its drag-and-drop drop target — with no rename/delete menu, since it isn't a
  real group. When there are no groups yet there is no header at all, matching
  the existing plain-list behavior, and in that case the list is never hidden
  (there would be no way to expand it again). Same bug, found and fixed
  identically on mobile and web.

## [1.75.1] - 2026-09-04

### Fixed

- The classic sidebar's "Settings" row didn't highlight while on
  `/settings/topics`, `/accounts`, or `/accounts/add` — `isView('settings')`
  only matched the bare `settings` route. Found while auditing the same fix
  on web.

## [1.75.0] - 2026-09-04

### Fixed

- **The sidebar's active tab did not follow "Default Landing View."** Setting
  it to News opened the News pane correctly (`router.ts` already resolved the
  boot route from that setting), but the modern sidebar's Chat/News
  Feed/Messages tab strip always initialized to Chat — the two were never
  connected, so the sidebar showed a different section than the one actually
  on screen. `activeTab` is now seeded from the real initial route instead of
  a hardcoded default, and a `createEffect` keeps it in sync with any
  navigation that doesn't go through the sidebar's own tab buttons — a deep
  link, a mention inside a post, the back button — so the two can no longer
  drift apart. (Classic sidebar style is unaffected: it doesn't use tabs.)

## [1.74.1] - 2026-09-04

Audit pass over 1.74.0.

### Fixed

- **Deleting a topic group was completely broken.** `TopicsSettingsView`'s
  delete confirmation used `window.confirm`, which Tauri's dialog plugin
  unconditionally overrides to call an IPC command the Rust side never
  registers — it throws (`dialog.confirm not allowed`) instead of showing
  anything, so the click did nothing and the group was never deleted. This is
  a known, previously-fixed footgun (see `Dialogs.tsx`'s header comment, and
  the 2026-08 pass that found it blocking kick/ban/delete/leave/report) that
  the new page walked straight back into by not reusing `confirmDialog`. Fixed
  by importing it, same as every other destructive confirmation in the app.
- **"Manage topics" — and every row above it — could silently do nothing on a
  narrow window.** `NewsFeedTopics` called `navigate()` directly instead of
  `Sidebar`'s `go()` wrapper, which also closes the mobile sidebar overlay.
  Below ~768px width the sidebar sits over the content pane, so a click
  changed the URL behind a sidebar that never closed — the destination
  rendered, invisibly. Harmless before this feature, since topic management
  used to live inline with nothing to navigate to; became a real gap once
  "Manage topics" became the only way to reach the new settings page.
  `NewsFeedTopics` now takes an `onNavigate` prop and calls it after every
  navigation, matching `Sidebar`'s own rows.

## [1.74.0] - 2026-09-04

### Changed

- **Followed Topics moved out of the News sidebar and into its own settings
  page.** The sidebar section used to be an always-expanded management panel —
  an add-topic input, per-tag ✕ buttons, inline rename fields, a floating
  ⋯ menu — sitting in a list of feeds that otherwise looks like Global and
  Following: an icon, a label, a description, click to switch. It read as a
  settings panel bolted onto the sidebar rather than a set of feeds you pick
  from.

  The sidebar now shows exactly two entries — "Followed Topics" and one row
  per topic group — styled identically to Global/Following in both the modern
  (icon-circle + label + description) and classic sidebar styles, with the
  description line listing the hashtags each one covers. All the editing lives
  on a new page at `/settings/topics` (`TopicsSettingsView`), reached via a
  "Manage topics" link at the bottom of the section.

### Fixed

- `.settings-hint`, used by the Accounts entry point added in 1.72.1, had no
  CSS rule and rendered unstyled — the same class of bug fixed in 1.72.2 for
  the Accounts page itself, caught this time by checking every class against
  the stylesheet before shipping rather than after a screenshot.

## [1.73.0] - 2026-09-04

### Added

- **Accounts shows each wallet's display name and avatar ahead of its
  address.** A bare `klv1…` string is hard to tell apart from another at a
  glance — the name and picture are what a user actually recognises their own
  accounts by. Resolved through the same `resolveProfile` cache
  `BookmarksView`/`NewsView` use, so it costs no second lookup path, and falls
  back to two-letter initials when there is no avatar or no profile at all.

## [1.72.2] - 2026-09-04

### Fixed

- **The Accounts and Add Account pages rendered with no styling at all.**
  `AccountsView.tsx`/`AddAccountView.tsx` used a class vocabulary
  (`account-row`, `account-badge`, `modal-backdrop`, `export-key`, …) that was
  never checked against the app's actual stylesheet — none of it existed, so
  everything rendered as bare, unspaced text and buttons with no chrome. Added
  real CSS using the app's existing design tokens (`--spacing-*`,
  `--color-*`, `--radius-*`) and its existing patterns: the account list
  follows `.settings-section`'s card style, and the removal confirmation
  reuses the `.pin-setup-overlay` modal pattern rather than inventing a new
  one. Every class the two components reference now resolves to a rule.

## [1.72.1] - 2026-09-04

### Fixed

- **Multi-account had no discoverable entry point.** Switching and adding
  accounts was reachable only via Settings → Accounts (the first section, a
  plain "Manage accounts" button) — a place a user reaches to change
  preferences, not to manage which wallet is active. Added
  `menu_account_security`'s neighbour in the profile menu (click the avatar,
  top of the sidebar), which is where every other account-adjacent action
  already lives (My profile, Wallet, Account security).

## [1.72.0] - 2026-09-03

Third audit pass. Rather than patch the four keys and three orderings it found,
this changes the SHAPE of three things that kept producing the same class of
miss — because each of the last three rounds fixed a specific instance and the
next round found another.

### Changed — structural

- **The native write guard is now deny-by-default, by classification.** Every
  key under `ogmara.vault.` / `ogmara.app_lock.` declares the value shape it
  accepts, and anything unrecognised is treated as a secret. Enumerating "keys
  worth protecting" missed one every round: `ogmara.vault.dek`, then
  `ogmara.app_lock.salt` — overwriting which makes every PIN-encrypted account
  unrecoverable, exactly like losing the DEK — then
  `ogmara.vault.enc_identity_claimed`. A secret added later is covered before
  anyone remembers this file.
- **`vaultWipe` enumerates natively, by prefix.** The hand-built target list
  was incomplete three audits running (the DEK, the app-lock record, then the
  pre-v2 device-global X25519 secret and its claim marker), each time leaving
  key material on disk after a wipe the UI called total. One native call
  removes everything under both prefixes.
- **Destructive guards no longer read a failed listing as an empty one.**
  `listVaultAccounts` swallows its error by design — correct for the boot path
  and the account index, wrong wherever an empty answer AUTHORISES destruction.
  The "a failed listing is not an empty one" fix added in 1.71.0 was dead code
  for exactly that reason. `listVaultAccountsStrict` now backs the three guards
  that gate deletion, and `pinCredentialsDiscardable` fails closed on every
  read.

### Fixed — regressions from 1.71.0

- **The `encrypted || lockOn` gate could present a lock screen nobody can
  pass.** `removePin` deleted the salt before disarming the lock, so an
  interruption left the lock armed with no credentials — and the lock screen
  has no reset, over a wallet sitting in plaintext. Under the old `&&` gate
  that state booted normally. `removePin` now disarms FIRST (its commit point,
  mirroring setup, which arms last), and the gate additionally requires
  credentials that can actually be used.
- **The startup temp sweep never matched a file.** It built its prefix from
  `file_name()` (`.secure-store.json.tmp`) while `save()` writes
  `.secure-store.tmp.<pid>.<nanos>` — `with_extension` REPLACES the extension.
  The fix was a no-op and nothing tested it. Now uses `file_stem()`, skips
  files younger than five minutes (there is no single-instance guard, so a
  second copy may be mid-save), and has a test asserting the sweep prefix
  matches what `save()` actually produces.
- **Moving the `legacyMode` write after the anchor conversion traded a
  non-window for a real one.** The window it was meant to close does not exist
  — the legacy anchor is plaintext on disk regardless of that flag — while a
  crash between sealing the slots and writing it left BOTH flags unset over
  encrypted key material, which is the state the gate change exists to catch.
  Written early again, where the failure mode is a passable lock screen.
- **`vaultRemoveAccount` left an anchor behind.** `legacyAnchorBelongsTo`
  returned on the first match, so when both anchors hold the same account's key
  — reachable because both cleanup deletes swallow their errors — the second
  survived and the unlock fallback reopened the "removed" account.
- `wipeDeviceEncKey` is removed. It resolved its slot from the ACTIVE account,
  so after 1.71.0 it was both unreferenced and, if called, destructive to the
  shared legacy identity.

### Fixed — other

- Desktop's device-key mint re-reads before writing, closing the concurrent
  double-mint race web fixed in 0.75.2. The `.machine-key` sidecar's mode is
  enforced on rewrite, not only on creation (`.mode()` applies to creation
  alone).

### Known limits, stated rather than implied

The native last-key guard blocks MALFORMED destruction only. Webview code can
still mint a countable decoy, or overwrite a slot with valid-shaped wrong key
material — both destructive, neither prompted. It already has read access to
every key through `secure_store_get`, so exfiltration is the larger exposure
and no delete guard addresses it. What the guard reliably prevents is an
accidental last-key deletion by the app itself.

`pinSetupOrder.test.ts` constrains `encryptAllWithPin` but reimplements the
`PinSetup.tsx` sequence rather than importing it, so it would not catch a
reordering in that file. Recorded because two tests in this feature have
already been found proving nothing.

## [1.71.0] - 2026-09-03

Second audit pass, run against the tree 1.70.0 fixed. **Three of those fixes
introduced new blocking bugs and two did not close what they claimed** — which
is the entire reason the re-run is a standing rule.

### Fixed — regressions introduced by 1.70.0

- **Disconnect deleted the SHARED device encryption key.** Moving
  `wipeDeviceEncKey()` after `vaultRemoveAccount` — correct in itself, since the
  removal can be refused — meant it ran once `activeAddress` had been nulled, so
  it resolved the legacy device-global slot and deleted that: the pre-v2 device
  identity for every OTHER account on the machine, which its own doc comment
  forbids. The call is gone entirely; `keyArtefactsFor` already covers the
  departing account's slot, so it was redundant as well as harmful.
- **Removing an account disarmed the lock screen for the accounts that
  remained.** The new anchor deletion also removed `ogmara.vault.mode`, which is
  VAULT-level — so `vaultIsEncrypted()` went false while the lock stayed
  enabled, and the next launch walked straight past the lock screen. One fix in
  1.70.0 set that flag unconditionally to close exactly this hole; another
  deleted it.
- **PIN removal's safe refusal produced the unsafe state.** The mode flag was
  flipped to `raw` before the "is anything still sealed?" check, so the refusal
  path left `lock_enabled` true over a vault reporting itself unencrypted.
- web: **the enc-key guard turned key sharing into key destruction.** It checked
  that a scope existed, not that it was unchanged, while `encVaultStore`
  re-resolved the slot after the IndexedDB round-trip — so a wallet switch
  mid-call overwrote the OTHER wallet's live X25519 secret. The slot is now
  captured once and written explicitly, and a store into a non-empty slot is
  refused.

### Fixed — first-pass fixes that did not close the hole

- **The native last-key guard was still bypassable.** Guarding only overwrites
  left slot CREATION open, so an address-shaped decoy could still be minted and
  counted. The value rule now applies on creation too. The limit is documented
  rather than papered over: this is a shape check, webview code can produce a
  conforming address, and it already has read access to every key — so the
  guard reliably protects against an accidental last-key deletion by the app,
  not against a hostile webview.
- **`ogmara.vault.dek` was completely unguarded on the write path.** It is not a
  "wallet key slot", so the new overwrite rule missed it by one constant — two
  lines of webview code could brick every account with no prompt. The DEK, its
  mirror, and the per-account X25519 secrets are now covered.
- `list_vault_accounts` used a looser slot rule than `is_wallet_key_slot`, so a
  suffix could surface as a ghost account while not counting for the guard.

### Fixed — other

- The lock-screen gate is `encrypted || lockOn`, not `&&`. Arming the lock is a
  separate write after encryption returns, so a failure between them left an
  encrypted vault that booted past the lock screen.
- A PIN setup that aborted before encrypting left credentials the UI never
  surfaces, refusing every PIN but the forgotten one with no removal path — the
  only escape was wiping the vault. Uncommitted credentials are now discarded
  when nothing is sealed under them, proven against the store.
- `vaultRemoveAccount` deletes only the anchor it actually proved, not both.
- `encryptAllWithPin` gained the keystore completeness check its mirror already
  had, and writes the mode flag AFTER converting the legacy anchor — before, a
  crash between them left a vault marked encrypted whose anchor was still
  plaintext, openable with no PIN.
- `reconcilePinJournal` no longer treats a FAILED account listing as an empty
  one and retires a journal that may still describe outstanding work.
- Stale `.secure-store.tmp*` files are swept at startup. With per-save unique
  names nothing overwrote them any more, so each crash left a permanent sealed
  copy of the whole store — and a pre-1.70 leftover is 0644.
- The `.machine-key` sidecar is created 0600 atomically (it was write-then-chmod,
  and on a system with no OS identifier that file IS the wrapping key), and the
  data directory is narrowed on the load path, not only on a successful save.
- The revealed key's `onCopy` handler is removed: `stopPropagation` does not
  prevent a copy, so it read as a clipboard defence while being none.

### Added

- `src/lib/pinSetupOrder.test.ts`. The audit found that `vaultPinOps.test.ts`
  **cannot catch the bug it was written for**: it derives the PIN key from a
  harness constant and hands that same object to the recovery check, so the
  invariant is supplied rather than proven — the same failure the first pass
  found in `vaultIndex.test.ts`. Reverting `PinSetup.tsx` to the broken 1.68.0
  order still passed all 95 tests. The new tests re-derive the key from what the
  store actually holds, and one of them asserts the BROKEN order is observably
  unrecoverable — a guard against the test quietly ceasing to observe anything.
- Rust tests for the address-shaped decoy, the DEK write path, and the
  predicate agreement, replacing a test that certified a bar the attack stepped
  over.

## [1.70.0] - 2026-09-03

Fixes from the full audit pipeline (Code Audit + Security Audit) over the whole
multi-account body of work. Nine of these lose or expose key material.

### Fixed — key loss

- **A failed PIN setup destroyed every account it had already encrypted.**
  1.68.0 moved the PIN record after the encryption to stop the app demanding a
  PIN for an unencrypted vault — but it moved the SALT too. The salt is not a
  secret and is not the commit point; it is what lets the PIN key be
  re-derived, and the encryption loop deletes each account's plaintext as it
  goes. A failure part-way therefore left accounts sealed under a key whose
  salt was never stored: unrecoverable with the correct PIN in hand. The salt
  and verify token are now persisted BEFORE encryption, and only
  `lock_enabled` — what actually makes the app demand a PIN — is written last.
  A retry now reuses the stored credentials instead of minting a new salt,
  which would have derived a different key and orphaned the DEK.
- **PIN setup could latch off permanently.** After the above, `hasDek()` alone
  skipped minting and the following `loadDek` threw, so every retry failed
  identically — including after a cancelled PIN-removal dialog. A stale DEK is
  now discarded once the read step has proven no account depends on it.
- **PIN removal destroyed the DEK without checking every slot was decrypted.**
  An account missing from a degraded index (poisoned store, cleared
  localStorage) was skipped silently and then sealed forever under a key whose
  salt was about to be deleted. Removal now verifies against the authoritative
  keystore listing and refuses rather than proceeding.
- **Two concurrent store writes could destroy every wallet.** `save()`
  deliberately releases the data lock before I/O and used a fixed temp path,
  while async delete commands run on the Tokio runtime and sync writes on the
  main thread. One writer truncating the other's file and then renaming a
  half-written buffer means GCM authentication fails on the next launch, the
  store poisons, and nothing is recoverable. Now serialized by a dedicated
  write lock with a unique temp filename.
- **Removing an account did not remove its key, and the account came back.**
  The v1 anchors are retained by the migration as a recovery backstop, and
  nothing reconciled that with removal: the key stayed on disk, `readKeyFor`
  re-opened it, and the recovery scan re-listed the address — so the account
  returned, fully usable, after a confirmation that said its data was gone.
  Removal now also deletes the anchors when they provably belong to that
  account, wipes its namespace, and clears a stale `active` pointer. Ghost
  entries had also accumulated toward `MAX_ACCOUNTS`, eventually making "Add
  account" fail permanently.
- **`vaultStore` would delete the encrypted anchor while a PIN was set** —
  which, for a user whose deferred migration has not completed, is their only
  key copy. It now refuses under a PIN. Not reachable from the current UI; the
  function simply had no guard of its own.

### Fixed — key exposure and cross-account leaks

- **The native last-key guard was bypassable two ways.** A decoy slot
  (`ogmara.vault.private_key.z`) satisfied "one slot remains" while being
  invisible in the UI, so deleting every real slot proceeded with no dialog;
  and `secure_store_set` had no guard at all, so overwriting a slot with junk
  destroyed the key silently. Slots must now be address-shaped to count, and
  overwriting one with a value that is not key material is refused.
- **Every save wrote the whole store to a world-readable temp file.**
  `File::create` uses the umask default; permissions were narrowed only after
  the write completed. Since the wrapping key derives from the world-readable
  machine id, any local user reading that window could decrypt it. The file is
  now created 0600 atomically and the directory is 0700.
- **A PIN-protected vault could write new private keys in plaintext.**
  `writeKeyFor` chose raw vs encrypted on the DEK alone, and unlock
  deliberately tolerates a missing DEK, so "Add account" in that state wrote a
  plaintext slot while the UI reported the vault protected — and the next
  launch opened that account with no PIN prompt.
- **A PIN'd vault with no legacy anchor booted straight past the lock screen.**
  The vault-level mode flag was set only when a legacy anchor existed, and the
  lock screen is gated on it.
- The private key is no longer copied to the system clipboard on removal —
  it is shown, and cleared after two minutes and on unmount. `WalletView`
  copies only the address for the same reason.
- `switchAccount` is serialized. Two overlapping switches paired one account's
  address and scope with another's signer, and every `walletAddress()` guard
  then compared a value against itself and passed.
- `decryptAndApplySettings` re-checks the account after its decrypt, matching
  its sibling; the enc-key wipe on disconnect no longer runs before the
  refusable removal step; the plaintext read branch is address-checked like
  every other branch.
- web: `getOrCreateEncKeypair` refuses to mint into the shared device-global
  slot, which the next wallet's adoption path would have claimed as its own
  identity; the E2E cache teardown on disconnect is awaited rather than
  fire-and-forget.

### Fixed — other

- `vaultWipe` now clears the PIN record and the operation journal. A wipe
  followed by a fresh wallet left `isLockEnabled()` true over a plaintext
  vault, so the app armed auto-lock and demanded the OLD PIN.
- The `pin_migration` journal has a reader: it marked the vault permanently
  unhealthy after one failed attempt with no way to clear it.
- The lock screen no longer reports "wrong PIN" when the PIN was correct but no
  account could be opened — users retried a correct PIN into a lockout.
- `is_machine_bound` no longer CREATES the machine-key sidecar as a side
  effect of a health probe; keys are zeroized on the error paths; Windows uses
  an absolute path for `reg.exe`.

### Added

- `src/lib/vaultPinOps.ts` — the PIN setup and removal sequences, extracted so
  they can be crash-tested, with `vault.ts` delegating to them so the tested
  code IS the shipped code. 28 crash-injection points assert the same property
  after every interruption: every account is still recoverable with the correct
  PIN. The audit found the key-loss bug above in exactly this gap — `vault.ts`
  had no tests, and every existing crash test targeted the migration.
- Rust tests for both guard bypasses.

## [1.69.0] - 2026-09-03

Multi-account Phase 6 of 6 — diagnostics, and the audit pass over the whole
feature. Multi-account is now complete.

### Fixed

- **Cancelling the native "remove last wallet key" dialog left a gutted
  session.** `disconnectWallet` tore the session down — closed the socket,
  cleared every E2E cache — and only then attempted the removal, which raises a
  confirmation the webview cannot dismiss. Refusing it left the app signed in
  to nothing with the account still present. The destructive step now runs
  FIRST, since it is the one that can fail or be refused, and the teardown
  follows only once it succeeded. `WalletView` also surfaces the failure
  instead of leaving the dialog open on an unhandled rejection.
- `verifyVaultIntegrity` inspected only the three legacy keys, so a fully
  migrated vault reported `hasWallet: false` — and the caller acts on that by
  offering to create a new wallet over one that exists. It now counts
  per-account slots, reports the account count, and treats an unfinished PIN
  journal as unhealthy.
- The revealed private key in the removal dialog is cleared after two minutes
  and on unmount, matching `WalletView`. It previously stayed in memory for as
  long as the screen was left open.

### Added

- `getVaultDiagnostics` reports the multi-account state — counts and flags
  only, never values: how many accounts each of the three index sources knows
  about and **whether they agree** (disagreement means one is stale and the
  union is carrying the difference), whether the DEK and its mirror exist,
  whether a deferred migration or PIN journal is outstanding, and the store's
  poisoned / machine-bound state.
- A persistent banner when the secure store has gone read-only. Such a store
  fails every write invisibly: settings appear to save, an added account
  appears in the list, and none of it is on disk. With several accounts that is
  how one gets lost.
- A settings-classification test that fails when a new `Settings` key has no
  scope decision. An unclassified key defaults to install-scope, which silently
  leaks a per-account value between accounts — this whole bug class,
  reintroduced one key at a time.

### Removed

- `vaultHasSlot`, which had no callers.

## [1.68.0] - 2026-09-03

Multi-account Phase 5 of 6 — the UI. Multiple accounts are now reachable.

### Added

- **Accounts view** (`/accounts`, linked from Settings) — every wallet held on
  this device, which one is active, and one-click switching. Switching is not a
  sign-out: each account keeps its own channels, groups, hidden DMs and
  settings, and they come back when it is selected again.
- **Add account** (`/accounts/add`) — create a new wallet or import a private
  key. Both paths are ADDITIVE, going through `vaultAddAccount` +
  `switchAccount` rather than `generateWallet`. `generateWallet` is the
  single-wallet onboarding path: it overwrites the legacy anchor — which, for a
  user whose PIN migration deferred, is their only key copy — and skips the
  session teardown, so the previous account's DM and channel keys would be
  sealed under the new account's backup key and uploaded.
- Removal shows the account's private key **before** it removes anything. An
  "are you sure?" that does not put the key in front of the user is not an
  export gate, and after removal is too late. If the key cannot be read, the
  dialog says so plainly rather than proceeding quietly.
- 18 new strings across all 7 languages.

### Fixed

- **Removing a PIN could lock the user out permanently.** `removePin` — which
  deletes the PIN record, and is the commit point — ran BEFORE the vault was
  decrypted. A failure in between left no PIN record and a still-encrypted
  vault, which nothing could ever unlock. Decryption now happens first and the
  PIN record is removed last, mirroring setup, which writes it last.
- The disconnect confirmation still said it would "permanently delete your
  wallet". It now removes one account and hands over to another held wallet, so
  the wording said something the button no longer does. Reworded in all 7
  languages, and the hardcoded English fallbacks were replaced with real
  translations.
- Three keys (`channel_not_found`, `channel_not_found_desc`,
  `channel_private_invite_link`) existed only in `en.json`, so six languages
  silently fell back to English. Pre-existing; fixed while adding the new
  strings. All 7 locales now hold the same 563 keys.

### Removed

- The single-account `vaultEncryptWithPin` / `vaultDecryptToRaw`. They only
  ever touched the legacy anchor, so under v2 wiring either back would encrypt
  the anchor while leaving every per-account slot in plaintext (or the reverse
  on removal) — while the UI reported the vault as protected. Dead code that
  reproduces a known bug the moment someone calls it is worse than no code.

## [1.67.0] - 2026-09-03

Multi-account Phase 4 of 6 — session teardown, the switch path, and the async
guards. Still no switching UI (Phase 5), so nothing new is reachable yet.

### Added

- `tearDownAccountSession()` — everything bound to the current account, in an
  order that is load-bearing. The WebSocket closes FIRST, because a switch
  re-renders the tree and a socket left open delivers the previous account's
  frames into the new account's mounted views. Pending tx-confirm prompts are
  cancelled next: one armed under account A that resolves after the switch
  would sign with B's key. The E2E and media caches are then cleared and
  AWAITED — a cache that clears after the new session starts is the same bug
  with a shorter window.

- `switchAccount(addr)`, whose ordering is the fix for the worst bug class
  here: the store resets run BEFORE `vaultActivate`, because activation moves
  the vault's active account and a debounced upload firing in between resolves
  `vaultExportKey()` — the NEW account's key — while still holding the OLD
  account's data, writing a blob nothing can open. `vaultActivate` runs before
  the teardown, so a failed activation throws having changed nothing rather
  than leaving the session gutted with no signer.

### Changed

- **`disconnectWallet` removes only the ACTIVE account and hands over to
  another held wallet.** It called the total `vaultWipe()`; under
  multi-account that is a two-click path — whose confirmation still says "your
  wallet", singular — that would erase every wallet on the device with no
  per-account export gate. A total wipe becomes a separate, differently-worded
  action in Phase 5.

### Fixed

- Four more async paths could cross accounts. Each captures the account up
  front and re-checks after every await, before any write:
  - `tryRestoreKeyVault` writes the SHARED DM/channel key caches, so applying
    after a switch loads one account's conversation keys into another's
    session.
  - `uploadSettings` receives its key from a debounced timer while
    `encryptSettings` reads the CURRENT account's settings — sealing one
    account's data under another's key and uploading it under that account's
    auth is how two accounts' data get merged server-side.
  - `checkRegistrationStatus` would show one account's verified state for
    another and cache one account's avatar under the other's key.
  - `ensureOwnAvatarCached` has two awaits before it writes the now
    per-account cache.

- **The disconnect cleanup ran after the handover.** The trailing
  fire-and-forget block that cleared the DM/channel/media caches sat at the end
  of `disconnectWallet`, so once a handover was added it would have wiped the
  INCOMING account's freshly-populated caches. Replaced by
  `tearDownAccountSession()` before the handover.

## [1.66.0] - 2026-09-03

Multi-account Phase 3d of 6 — the vault is wired up. **This is the first
release that changes on-disk state**: `VAULT_VERSION` is now 2 and the
migration runs on launch. There is still no account-switching UI (Phase 5), so
the app behaves as before; the storage underneath it does not.

### Changed

- The vault now reads and writes per-account slots, keeps an account index, and
  exposes `vaultActivate` / `vaultListAccounts` / `vaultAddAccount` /
  `vaultRemoveAccount` / `vaultExportKeyFor`. The v1 anchors are RETAINED, so
  an older build still finds its wallet and the recovery backstop stays intact.
- `vaultInit` prefers the recorded active account and falls back to the first
  indexed one, so a lost `active` pointer no longer looks like a lost wallet.
  It never falls back to a DIFFERENT account's key.
- `vaultExportKey` has no cross-account fallback once an account is active. A
  transient failure returning another account's key would have `settings-sync`
  encrypt one account's settings under another's — permanently undecryptable
  on every device — and upload the wrong account's key vault.
- `vaultLock` clears the session PIN key and DEK, not just the signer.
  Otherwise a locked app could still decrypt every account's slot.
- `vaultWipe` enumerates the union PLUS the recorded active account, uncapped,
  and deletes in ONE batch so the native last-key guard evaluates once and
  raises at most one dialog rather than one per account.
- `vaultHasWallet` counts per-account slots, not just the legacy anchors —
  otherwise a migrated vault would report "no wallet" and offer to create one
  over a device that already holds several.
- The device E2E identity is per account (`ogmara.vault.enc_private_key.<addr>`,
  protocol §2.4). `claimDeviceIdentityOnce` hands the pre-v2 identity to the
  migrating account by COPY. Without it, `ensureDeviceEncBinding` would find
  the new slot empty, mint a fresh keypair, publish it, and revoke the old
  `enc_pub` — permanently orphaning every channel-key envelope wrapped to it.
  `wipeDeviceEncKey` is scoped to the active account, so removing one account
  no longer breaks E2E for the others.

### Fixed

- **Setting a PIN would have left every per-account slot in plaintext.**
  `vaultEncryptWithPin` only ever touched the legacy anchor; under v2 that
  means the UI would report a PIN-protected vault while the actual key slots
  sat unencrypted. `vaultEncryptAllWithPin` reads every account first and
  aborts before writing anything if any one cannot be read — encrypting a
  subset is the mobile 0.47.0 finding — then persists a verified DEK, seals
  each slot, verifies by decrypting, and only then destroys plaintext.
  `vaultDecryptAllToRaw` is its mirror with the opposite commit point.
- **The PIN record was committed before the vault was encrypted.**
  `setupPin` is split into `derivePinForSetup` (stores nothing) and
  `commitPinSetup` (the commit point), and `PinSetup` now encrypts first. The
  PIN record is what makes the app demand a PIN, so it must be written last.
- **A pre-versioning install migrated one launch late.** The version-0 branch
  tagged existing data as v1 and returned instead of falling through to the
  migration loop; for a PIN'd vault it did not even record the deferred marker
  until the second start.
- Migrations are memoized (`vaultMigrationsReady`) and awaited by both `App.tsx`
  and `initAuth`, which start independently. Running the migration twice
  concurrently against the same key material is not something to leave to
  timing.

## [1.65.0] - 2026-09-03

Multi-account Phase 3c of 6 — the account index and the v1 → v2 migration.
**No behaviour change**: `runVaultMigrations` does not call this yet, so the
vault still stores a single account.

### Added

- `src/lib/vaultIndex.ts` — the account index where the merge rules meet
  storage. A read is the UNION of all four sources and survives any one of them
  failing (a poisoned secure store, blocked localStorage, an older shell with
  no keystore command). A write merges INTO what is persisted rather than over
  it, and removal is the only path that may shrink the index — so a missing
  account can never be the result of a failed read. 17 tests, each driving a
  source that FAILS, because a source that always works cannot demonstrate
  either invariant.

- `src/lib/vaultMigrateV2.ts` — v1 → v2, single-wallet anchors to per-account
  slots. The legacy anchors are **never deleted**: the v2 slots are additional
  copies, so even if both indexes, the DEK and every per-account slot were
  destroyed, the original account is still recoverable and an older build still
  finds its wallet. Nothing is written before it is read back and its address
  re-derived, and the version tag is written LAST as the only commit point, so
  a crash anywhere before it leaves a pristine v1 that retries next launch.

  A PIN'd vault cannot migrate before unlock — its address is not derivable
  without the PIN — so it records a marker, stays at v1, and completes on the
  first successful unlock. Unlike mobile's, that marker is actually READ;
  shipping it without a reader is what stranded every mobile PIN user at the
  old version with an empty account list.

  18 crash-injection points (failing the Nth store write), each asserting the
  same property afterwards: the key is still retrievable and a retry completes.

### Fixed

- **The documented recovery backstop did not work.** `readKeyFor` returned
  `needs-pin` as soon as a per-account ciphertext slot existed, so it never
  reached the legacy-anchor branch. That made the DEK a hard dependency the
  moment a v2 slot was written — a destroyed or unloadable DEK would have
  reported "needs PIN" forever even though the legacy anchor still opens under
  the PIN key alone, silently voiding the guarantee its own doc comment makes.
  It now falls through to the legacy branches and only reports `needs-pin` at
  the end, so "key material exists but nothing we hold opens it" stays
  distinct from "absent". Found by a migration crash test, not by review.

- **The deferred-migration marker was cleared before the commit point.** A
  crash on the version write left the vault at v1 with nothing recording that a
  migration was outstanding; it recovered only because `migrateV1toV2` happens
  to re-set the marker on the next launch. Depending on caller ordering is not
  a safety property, so the marker is now cleared after the commit, and a stale
  one left by a crash between the two is swept on the next call.

## [1.64.0] - 2026-09-03

Multi-account Phase 3b of 6 — the per-account key path. **No behaviour
change**: nothing calls this yet.

### Added

- `src/lib/vaultAccess.ts` — reading and writing one account's key, in
  whichever mode the vault is in. It is a separate module so the rule that
  matters most is reviewable on its own: **`readKeyFor` inverts every write
  path**, in every partially-completed state a crash can leave behind. An
  encrypt path without a matching decrypt path does not lock data away, it
  destroys it — which is why mobile deleted its PIN support rather than ship
  it.

  The read order is four branches, each the inverse of a specific write: the
  plaintext slot (no-PIN writes, and a PIN encrypt that crashed before
  destroying the plaintext); the ciphertext slot under the DEK; the legacy raw
  anchor (a half-finished migration, or a downgrade to an older build); and the
  legacy encrypted anchor decrypted DIRECTLY under the PIN key rather than the
  DEK, since it predates it. **That last branch is never removed** — it is what
  keeps the original account recoverable even if the DEK and both indexes are
  destroyed.

  Two guarantees are enforced rather than assumed:
  - A locked slot reports `needs-pin`, **never** `absent`. Collapsing them
    would make a locked account look removed to the account list, and a caller
    could then overwrite it.
  - A key that decrypts but whose re-derived address does not match the one
    asked for is REJECTED. Returning it would hand one account another's key,
    and `settings-sync` would then seal one account's data under the other's
    key — unrecoverable on every device.

  `writeKeyFor` verifies by read-back and address re-derivation before
  returning, so a caller may safely destroy a previous copy on success; a store
  that silently dropped the write (a poisoned file store fails every save) is
  caught there rather than discovered when the key is next needed.

- 15 tests covering the round trips, the locked/absent distinction, the
  address-mismatch guard, a silently-dropped write, and three crash states —
  including that a pre-migration PIN'd vault still opens through the legacy
  anchor with no DEK, no per-account slot and no index present.

## [1.63.0] - 2026-09-03

Multi-account Phase 3a of 6 — the PIN-at-rest key layer. **No behaviour
change**: nothing calls this yet, and the vault still stores a single account.

### Added

- `src/lib/vaultDek.ts` — a data-encryption key for PIN mode. Account slots are
  encrypted under a random 32-byte DEK, and the DEK is encrypted under the
  PIN-derived key. This is the design decision that makes multi-account PIN
  handling tractable: changing the PIN rewrites ONE blob and touches no account
  slot at all, an account can be added while a PIN is set with no re-prompt and
  without a plaintext slot ever existing, and PBKDF2 runs once per unlock
  rather than once per account. Encrypting each slot directly under the PIN key
  would make a PIN change an N-slot re-encryption needing staging slots, a
  staging fallback in the read path, and a resume for a crash mid-way.

  The cost is stated in the module: the DEK is a single point of failure for
  every account. Hence it is written to two keys, each verified by a real
  unwrap rather than a string compare; the load path tries both; and the legacy
  anchor stays encrypted directly under the PIN key — never under the DEK — as
  the backstop for the pre-migration account.

- `src/lib/aesGcm.ts` — the AES-GCM and PBKDF2 primitives, extracted verbatim
  from `appLock.ts`, which now re-exports them so no caller changes. The point
  is that there remains exactly ONE implementation of the `ivHex:ctHex` format:
  a second copy that drifted would make stored keys unreadable. It also has no
  imports, which is what makes it and `vaultDek` testable under `node --test`.

- 13 DEK tests, covering the ways every account could be bricked at once: a
  write that silently vanishes on a poisoned store is caught rather than
  assumed to have worked; the load path recovers when either copy is destroyed
  or corrupt; "no PIN set" and "wrong PIN" are distinguished rather than both
  reported as absent; and a PIN change leaves existing slots openable.

### Changed

- `allowImportingTsExtensions` is enabled so modules that must run under
  `node --test` can use explicit `.ts` specifiers. Node's ESM resolver cannot
  resolve the extensionless imports the app uses; esbuild and Vite resolve
  both. Before this, only dependency-free modules were testable at all.

## [1.62.0] - 2026-09-03

### Security

- **The secure store is now encrypted at rest, always — with or without a
  PIN.** Until now `.secure-store.json` held private keys in the clear unless
  the user had set a PIN, protected only by filesystem permissions. It is now
  AES-256-GCM encrypted under a machine-bound key, so a copy of the file is
  useless elsewhere: a backup, a synced folder, a stolen disk image, or another
  user's hands no longer yield wallet keys.

  **What this is not.** The app opens this file unattended at startup, so the
  unwrapping key is necessarily reachable on the same machine — code running as
  the same user can do what the app does. This layer defeats the file leaving
  the machine; it does not defeat a local attacker. **Only the PIN does that**,
  and with a PIN set the private key is encrypted a second time under a
  PIN-derived key. The code says this plainly in both `store_crypto.rs` and
  `secureStore.ts` so it cannot be mistaken for full at-rest protection.

  The OS keyring was considered and rejected as the key holder: on Linux
  gnome-keyring/kwallet is frequently session-scoped, and an entry that
  silently vanishes would make every wallet on the device permanently
  unopenable — a worse failure than the one being fixed. Where no stable
  machine identifier exists, the key falls back to a 0600 sidecar; that is
  weaker (it travels with the store), so `secure_store_health` now reports
  `machine_bound` and it can never be a silent downgrade.

  Existing plaintext stores are migrated on first launch. The rewrite is
  verified to decrypt BEFORE it replaces anything, and a store that fails to
  decrypt poisons the app read-only rather than starting empty — starting empty
  would look exactly like "no wallet yet" and invite the user to create a new
  one on top of a recoverable file.

### Fixed

- **An interrupted save could destroy a working vault.** `save()` truncated the
  store in place, so a crash or power loss mid-write left a partial file. Writes
  are now atomic: a temp file in the same directory, fsynced, permissions set
  before the rename, then renamed over the target. An interrupted save now
  leaves the PREVIOUS store intact.
- `lib.rs` and `secureStore.ts` both claimed the store used the OS credential
  store. It never has; the headers now describe the real mechanism and its
  limits.

### Added

- `aes-gcm` 0.11, `sha2` 0.11, `hkdf` 0.13, `getrandom` 0.4, `zeroize` 1.9.
  `cargo audit`: 0 vulnerabilities. (The 23 warnings are pre-existing
  unmaintained-GTK3 advisories from Tauri's tree; none of the new crates pull
  in `rand`.)
- 10 more Rust tests, covering the plaintext migration, that key material never
  appears in the file, that a tampered ciphertext is rejected rather than
  silently decrypting to something that parses as an empty store, that each
  save uses a fresh nonce and salt, and that an undecryptable store poisons
  instead of starting empty.

## [1.61.0] - 2026-09-03

Multi-account Phase 2 of 6 — per-account preference namespacing. Still one
account, but its data is now stored where a second account cannot see it.

### Fixed

- **Disconnecting a wallet left the previous account's data on disk.** Topic
  groups, channel organisation, collapsed groups, joined channels, hidden DMs,
  the cached own-avatar, pinned/muted channels and users, news read positions
  and the notification read marker all lived under GLOBAL localStorage keys.
  Connecting a different wallet showed the previous account's lists. Reported
  against mobile, fixed there in 0.47.0 and on web in 0.75.0; desktop had it
  from the same pattern.

  Per-account data is namespaced `<key>::<address>` and wiped on disconnect.
  Namespacing alone keeps it addressable forever; wiping alone loses it on
  every switch — doing both means an account's data survives a SWITCH (which
  Phase 5 introduces) but not a deliberate disconnect. Install-level
  preferences (language, theme, node URL, font size, currency, layout, push)
  stay global, so switching accounts will not reset the app.

  `walletAddress` and `walletSource` deliberately stay global: they are the
  pointer that bootstraps the scope, so namespacing them to the account they
  identify is unbootstrappable. Stated in the code, because it reads as an
  omission.

  The one-time adoption migration claims the pre-namespacing keys for the
  wallet that owned them and runs before any wallet is loaded. Doing it later,
  with a different account active, would irreversibly adopt the previous
  account's channels and topic groups into the new namespace — the same bug,
  made worse. With no recorded owner the data is discarded rather than handed
  to whichever account appears next.

### Security

- **Settings sync could write one account's data into another's namespace.**
  `downloadChannelOrg` and `downloadSettings` had no account guard despite
  several awaits between fetching the blob and applying it. A switch landing in
  that window wrote the first account's channel organisation and hidden DMs
  into the second's storage, then uploaded them under that account's key —
  linking the two accounts' interest graphs on the server. Both now capture the
  account up front and re-check after every await, before any write. (Found on
  mobile in a second audit round; present here and on web too.)
- **The enc-key binding could revoke the wrong account's key.**
  `ensureDeviceEncBinding` runs un-awaited on connect and resolves its keypair
  from the current account. A switch mid-flight bound the new account's
  `enc_pub` to the old account's wallet, and the follow-up revoke retired the
  old account's real key — making every envelope already wrapped to it
  permanently undecryptable. Guarded after the keypair resolves and again
  immediately before the irreversible revoke.
- Armed settings-sync upload timers are cancelled before teardown, rather than
  being left to fire against whatever key is current by then.

## [1.60.0] - 2026-09-03

Multi-account Phase 1 of 6. **No behaviour change** — nothing imports this yet.

### Added

- `src/lib/vaultAccounts.ts` — the pure, storage-agnostic core of the account
  index, ported from mobile with 18 unit tests. Every rule in it encodes a
  finding from that implementation's audit rounds, in particular: a read is the
  UNION of every source and never drops an entry for being absent from one, and
  entries with a real timestamp sort ahead of ones recovered without
  provenance, so a display cap sheds unconfirmed candidates rather than real
  accounts (on mobile, an ascending sort meant a cap added to bound work
  evicted every genuine account instead).

  Desktop diverges from mobile in three ways, all deliberate:
  - **A fourth index source: the keystore listing.** Mobile's premise — no
    enumeration API, so the index is the only way to find a key and therefore a
    single point of wallet loss — does not hold here. `list_vault_accounts`
    proves a slot exists rather than merely recording that one did, so it is
    never capped. The other three sources are kept because the Rust call can
    fail on a poisoned store.
  - **`source` is `'builtin'` only.** There is no Klever extension and no K5
    delegation on desktop, so mobile's `'k5-delegation'` variant and the
    exclusion filters it requires are not ported — they would be dead code that
    reads as meaningful. Anything else found in a stored index is coerced.
  - **Keys live under `ogmara.vault.`**, including the per-account E2E secret.
    Mobile's `ogmara.e2e.*` naming would be rejected outright by the Rust
    `validate_key` allowlist. A test asserts every generated key is storable.

  `MAX_ACCOUNTS` stays 10, but as a UI bound rather than a storage one: values
  may be 64 KB here, where mobile's cap existed to fit a 2048-byte limit.

## [1.59.0] - 2026-09-03

Groundwork for multi-account support (Phase 0 of 6). No user-visible change
yet — this hardens the native layer BEFORE per-account key slots exist,
because landing them in the other order would open a window where the last
wallet key could be deleted with no confirmation.

### Security

- **The native last-wallet-key guard was bypassable by per-account slots.**
  `secure_store_delete` compared the key against exactly two constants
  (`ogmara.vault.private_key`, `ogmara.vault.encrypted_key`), so a per-account
  slot named `ogmara.vault.private_key.<address>` matched NEITHER — deleting
  the last one would have destroyed the only copy of a wallet key with no
  native prompt. The rule is now structural ("would any wallet-key slot
  remain?"), so it holds however many accounts exist and whatever they are
  named. Legitimate migrations and PIN mode-switches always write the new slot
  before deleting the old, so they still never prompt.
- **The PIN-wrapped data-encryption key is guarded too.** It is not a key copy,
  but destroying it while encrypted slots remain makes all of them permanently
  unreadable — the same outcome, so the same confirmation. Its `.mirror` copy
  is deliberately unguarded, since it exists to be redundant.

### Added

- `secure_store_delete_many` — deletes a set of keys as ONE guarded operation.
  Removing an account touches four keys and a total wipe touches four per
  account; deleting them individually would evaluate the guard N times and
  raise up to N native dialogs, which users learn to click through.
- `secure_store_list_vault_accounts` — the addresses that have a wallet-key
  slot. Deliberately narrow: suffixes only, no key names, no values, nothing
  outside the vault namespace. Because this store is enumerable (unlike
  mobile's), the account index becomes a metadata cache rather than the only
  way to find a key, so a lost or corrupt index cannot strand an account.
- `secure_store_health` — reports the store's poisoned (read-only) state. A
  poisoned store fails every write invisibly from the webview; with several
  accounts that means index writes vanish while the UI looks healthy.
- 11 Rust tests covering the guard, including that a PIN mode-switch never
  prompts and that a total wipe prompts exactly once.

### Fixed

- `secureStore.ts` claimed to wrap "macOS Keychain, Windows Credential Manager,
  Linux Secret Service". It never did — keys live in a 0600 JSON file in the
  app data directory, deliberately, because the Linux keyring is often
  session-scoped and would lose the user's wallet. Behaviour unchanged; the
  header now describes where private keys actually live.
- `Cargo.toml` was at 1.57.0 while `package.json` was at 1.58.0. Both, and
  `tauri.conf.json`, now agree.

## [1.58.0] - 2026-09-02

Verification now pays the on-chain registration fee and credits the node the
user verified through (smart-contract 0.10.0, l2-node 0.126.0+).

### Fixed

- **`callValue` was sent as a STRING, which the Klever node rejects outright**
  ("cannot unmarshal string into Go struct field
  SmartContractRequest.callValue of type int64"). Every payable contract call
  from this client was therefore broken. It went unnoticed because no payable
  call had ever shipped — `sendTip` builds a type-0 transfer, not a contract
  invoke, so `value` was never set. Verified against live testnet on both the
  extension and direct-RPC signing paths: the number form is accepted, the
  string form is not. **This fix is a prerequisite for verifying at all once a
  fee is set.**

### Added

- `registerUser` accepts the live fee and the node operator to credit. The fee
  is read from `GET /api/v1/registration/info` at CONFIRM time, never
  hard-coded — it is set by node governance and changes with no client
  release. `via_node` is an `OptionalValue` tail argument encoded by presence,
  so omitting it routes the whole fee to the protocol treasury.
- Cost disclosure before the user commits: the fee, the operator's share, the
  network fee, and what verification unlocks. Rendered as a themed panel using existing CSS tokens.
- New `verification_fee_*` strings in all 7 locales.

### Changed

- Stale cost text corrected. "~4.4 KLV" is the NETWORK fee only; the protocol
  verification fee is separate, governance-set, and read live.


### Security

- **CRITICAL — the smart contract address was taken on the connected node's
  word.** `setContractAddress` accepted whatever `GET /api/v1/network/stats`
  reported, overwriting any configured value. Harmless while `register` was a
  zero-value call; the moment it carries a 100 KLV payment, a hostile node
  operator — anyone may run one — could name their own contract and receive
  the fee outright, with no refund and no recourse. The canonical addresses
  are now PINNED in the client per network, the node's value is advisory only
  and a mismatch is refused, and `invokeContract` additionally refuses to
  attach any value to an unpinned address.
- **Malformed operator addresses reached calldata.** `operator_address` came
  straight from the node into the `via_node` argument. The bech32 decoder
  verified only the charset — not the checksum or the 32-byte length — so a
  corrupt value produced a wrong-length argument that reverted the invoke,
  burning the network fee on every attempt with nothing pointing at the cause.
  The address is now validated centrally in `loadRegistrationCost` (checksum
  and payload length) and dropped to `null` when malformed, which the contract
  already handles by routing the whole fee to the treasury. The decoder itself
  was also hardened, and verified to produce byte-identical output to the
  SDK's across 2000 generated addresses.
- **A node could display one amount and charge another.** The displayed fee
  came from the node's own `registration_fee_klv` string while the signed
  amount came from a separate field, so the two could disagree. The display is
  now derived from the amount actually signed, and the panel's value is the
  one submitted rather than a second, later fetch.
- Fees above the contract's own 10,000 KLV ceiling are rejected as UNKNOWN
  rather than signed. Negative and non-decimal values are rejected too.
- The PIN confirmation now states the KLV amount. It previously read only
  "Smart contract call: register" — with no figure — on the first
  value-bearing contract call the app has ever shipped.

### Notes

- A failed fee lookup NEVER blocks verification. It degrades to "amount
  unknown — your wallet will show the exact cost", because the wallet's own
  confirmation still reveals it. Refusing to let someone verify because a
  lookup failed would be the worse failure.
- `contract_configured: false` and a null fee both mean UNKNOWN, not free.
  Treating either as 0 would build a zero-value transaction the chain rejects.

## [1.57.0] - 2026-09-01

### Fixed

- **Followed topics, channel groups and hidden DMs now sync across nodes, not
  just across devices on the same node.** Needs l2-node 0.125.0+ and
  `@ogmara/sdk` 0.54.0. The settings upload carries a cleartext `updated_at`
  (the max `updatedAt` across the synced objects) as the node's
  last-writer-wins key, and on connecting to a node the client re-uploads its
  copy once when it is newer than the node's (or the node has none). Switching
  home node — including the silent best-ping switch — now surfaces the same
  settings on every node. Port of web 0.73.0.

## [1.56.2] - 2026-09-01

### Changed

- News Feed sidebar: the follow / unfollow controls are now always visible under
  **Followed Topics** instead of hidden behind a "Manage topics" toggle — an
  add-a-hashtag field plus every followed tag as a chip with a ✕ to unfollow.
  Each group's hashtags are likewise shown as ✕-removable chips under the group
  row. Removes the last remaining discoverability gap (there was no visible way
  to unfollow a topic). Port of web 0.72.2.

## [1.56.1] - 2026-09-01

### Fixed

- News Feed topic groups: creating a group, renaming it, and adding a hashtag to
  it used raw `window.prompt` / `window.confirm` dialogs — unstyled OS popups
  that render unreliably inside the Tauri webview. Replaced with inline
  `<input>` editing and a styled floating menu (Add topic / Rename / Delete),
  matching the channel-group sidebar. New groups are created with a default name
  and drop straight into inline rename. (Delete still uses the same `confirm()`
  the channel-group sidebar uses.)

## [1.56.0] - 2026-09-01

### Added

- **Follow news topics by hashtag, with subgroups**, and a **Hot Topics
  ("Trending")** list — parity with web 0.72.0. In the News Feed sidebar,
  below Global / Following: a Followed Topics entry (union of every followed
  hashtag), user-named groups (create / rename / delete, add hashtags), a
  manage panel to follow/unfollow, then a separator and the network's
  most-used news hashtags over a rolling 24h window with usage counts.
  Selecting an entry filters the feed to those tags; the header shows a
  `Filtered by #tag ✕` chip; in-post tag chips filter in place. The
  `topicGroups` object syncs across devices via the encrypted settings blob
  and re-pulls on the `settings_changed` WebSocket nudge (needs l2-node
  0.124.0+ for the server-side tag filter).
- 19 new i18n keys across all 7 locales.

## [1.55.1] - 2026-09-01

### Fixed

- **Sidebar right-click menus no longer run off the window.** With enough
  channels or DM conversations to fill the sidebar, right-clicking one near the
  bottom opened the context menu partly (or entirely) outside the app window,
  where the OS clipped it and its lower items were unreachable. Every sidebar
  floating menu (channel, DM, member, and channel-group) is now measured after
  it opens and pulled back inside the window — flipped above / left of the
  pointer when there is no room below / right, and clamped to an 8px margin
  from each edge. A menu taller than the window (many "move to group" targets)
  pins to the top and scrolls. Right-clicking a different row while a menu is
  open re-runs the repositioning.

## [1.55.0] - 2026-09-01

### Added

- **News Feed history + resume position.** The feed is now an accumulator, not
  a fixed 20-post page. Scrolling to the oldest loaded post autoloads the
  next-older page; scrolling back to the top autoloads posts that arrived since,
  with the viewport anchored so nothing jumps. Reopening the feed within 24h
  restores the post you were last looking at as the scroll anchor (a page is
  fetched each side of it) so you scroll **up** for what's new; idle over 24h —
  or a first visit — opens at the newest post. Applies to both the global and
  Following feeds. Tray-restore re-evaluates the 24h window (first consumer of
  the `ogmara:app-restored` event). Needs l2-node 0.123.0+.
- "Show new posts" pill when a live post arrives while you're scrolled away from
  the top.

### Fixed

- **The feed jumped to the newest post whenever any reaction, comment, edit or
  delete arrived over the WebSocket — including the echo of your own reaction.**
  Every news WS frame triggered a full refetch that rebuilt every card and reset
  scroll. Live news envelopes are now applied in place to the one affected card,
  the echo of the user's own action is skipped, and a genuinely new post
  prepends (when at the top) or increments the pill instead of reloading.
- **External `http(s)://` links in a news post / comment body did nothing when
  clicked.** They rendered as `<a target="_blank">`, which is inert on
  Linux/webkit2gtk. They now route through the `open_url` command (xdg-open /
  open / explorer), as do the "Tip sent" explorer links. `open_url` was also
  widened to accept plain `http://` (it was `https://`-only), with a length +
  control-char guard on the spawned argument.
- `src-tauri/Cargo.toml` version was stale at 1.45.3 while `package.json` /
  `tauri.conf.json` were 1.54.1 — all three are now in sync at 1.55.0, so
  `get_version` / the About dialog report the real build.

### Security

- `cargo update -p h2` (0.4.13 → 0.4.19) clears **RUSTSEC-2026-0258** (h2, a
  transitive dep via `tauri-plugin-http` → `reqwest` → `hyper`). `cargo audit`
  is back to 0 vulnerabilities; the remaining entries are `warning`-level
  unmaintained GTK3 bindings inherent to Tauri v2 on Linux.

## [1.54.1] - 2026-08-30

### Fixed

- **Profile "Posts" count stuck at 50** for any user with more than 50
  posts. `UserProfileView.tsx` displayed `posts()?.length` — the length of
  the `limit: 50`-capped fetch — instead of the server's real count. Now
  reads the API response's `total` field (fixed server-side in l2-node
  0.122.2, which had the same bug: it echoed back the page length instead
  of computing a real total).

## [1.54.0] - 2026-08-30

### Added

- **Invite a wallet address to a Private channel directly**, without a
  deeplink. `ChannelSettingsView.tsx` gained an "Invite" section (creator/mod
  only, Private channels only) that calls the SDK's `inviteUser(channelId,
  address)` — already fully specced end-to-end (`ChannelInvite` message,
  `POST /api/v1/channels/:id/invite/:address`, node-side pending-invite gate
  on `ChannelJoin`) but never wired into any client UI. This is what makes
  inviting a bot/service wallet (which has no UI to click a deeplink)
  practical: the operator invites its address, then the bot calls
  `client.joinChannel()` itself.

### Fixed

- **No way back from a "details" view to wherever you actually opened it
  from.** `UserProfileView.tsx` had no back affordance at all — reachable
  from a chat message, a channel member list, a news post, a DM, search
  results, and more, but once there, there was zero way out short of a
  browser-style back gesture the Tauri webview doesn't expose.
  `ChannelSettingsView.tsx`, `NewsDetailView.tsx`, and
  `DmConversationView.tsx` had a back button, but it always returned to one
  hardcoded parent regardless of where the view was actually opened from
  (e.g. opening a news post from Bookmarks or Search still sent you back to
  the main feed). `router.ts`'s `goBack()` (a working wrapper around
  `history.back()`) existed but was used in exactly one place. Added a
  navigation-count guard to `goBack(fallback?)` so it safely falls back to a
  sensible default only when there's no real in-app history to return to
  (e.g. a fresh deep link), and wired it into all four views plus the
  mobile-viewport global back button (previously just toggled the list/detail
  pane, dumping you into the chat list regardless of origin).
- Fixed a latent bug the above change would have triggered:
  `ChannelCreateView.tsx`'s back button passed the `goBack` function
  reference directly as an `onClick` handler, so the click event itself would
  have been passed as the new optional `fallback` argument.
- Synced `src-tauri/tauri.conf.json`'s `version` field, which had drifted
  many releases behind `package.json` (1.45.3 vs. 1.53.2) — the installer's
  reported version now matches the app version again.

## [1.53.2] - 2026-08-29

### Fixed

- **Editing an existing news post never restored its tags or attachments.**
  `ComposeView.tsx` decoded `post.payload` via `tryDecodeBase64Payload()`, on
  the assumption it was a base64 string — that assumption was always wrong;
  the L2 node sends `payload` as a raw byte array (`number[]`), which this
  file's own `getPayloadTitle`/`getPayloadContent` calls one line above
  already handled correctly. Surfaced by the `@ogmara/sdk` 0.51.0 type fix
  (`Envelope.payload` is now correctly typed as `number[]`, not `string`) —
  this file no longer compiled once the lie was corrected. Now decodes
  `payload` directly via `decodePayload()`, same as the rest of the file.
- Removed a dead `typeof props.post.payload === 'string'` branch in
  `NewsView.tsx`'s post-decode memo, left over from the same wrong mental
  model — `post` always comes from a real API fetch, never a locally
  constructed string-payload placeholder, so the branch never ran.

## [1.53.1] - 2026-08-28

### Fixed

- **Reposts rendered as empty cards** in the feed, a repost's own permalink,
  bookmarks, and a user's profile posts — header and action row, no title,
  no body, no link back to what was reposted. A `NewsRepost` payload only
  carries `{original_id, original_author, comment}`; the code decoded it the
  same way as a `NewsPost` (`title`/`content`), which is always empty for
  this type. Requires l2-node 0.122.1, which now enriches repost items with
  `original_*` preview fields — `NewsCard`, `NewsDetailView`, `BookmarkCard`,
  and the profile posts list all gained a quote-card branch that renders the
  reposted post's author/title/content (or "Original post unavailable" /
  "Message deleted" when it can't be shown), plus the repost's own optional
  quote-comment text.

## [1.53.0] - 2026-08-25

### Fixed

- **Clicking an image in a news post opened a new tab instead of the zoom
  viewer.** `ImageLightbox` — wheel/pinch/double-click zoom, pan, download — is
  mounted at the app root and already used by chat through `FormattedText`, but
  the news views never called it. They passed `MediaImage` an `href` and no
  `onOpen`, and that exact combination is what makes `MediaImage` fall back to
  rendering a plain `<a target="_blank">`. So the lightbox was present the whole
  time and news simply never opened it.

  Worse here than on the web build: a new tab is at least functional in a
  browser, whereas in the Tauri shell it is not the app's own viewer at all.

  Fixed at all three news sites: the feed card, the post in the detail view, and
  comment attachments. The inline thumbnail still uses `thumbnail_cid` while the
  lightbox opens the full-size `cid`.

## [1.52.1] - 2026-08-25

### Fixed

- **Ships the live-news-update code that 1.52.0 claimed.** The 1.52.0 commit
  staged only `CHANGELOG.md` and `package.json` — the `NewsView.tsx` change was
  written to the working tree but never added, so the release carried the
  changelog entry without the implementation. Desktop consequently still only
  refreshed the news feed on navigation while web and mobile updated live.
  The entry under 1.52.0 describes this change and is accurate as of 1.52.1.

## [1.52.0] - 2026-08-25

### Fixed

- **The news feed never updated live.** l2-node 0.119.0 fixes the node half of
  this (it previously broadcast no news envelope over the WebSocket at all);
  this is the client half. The feed now refetches when a news envelope arrives
  over the WS, instead of only when something forced a REST refetch.

  It refetches rather than splicing the envelope into the list: a WS frame is a
  raw envelope with a MessagePack payload, while the list holds node-decoded
  posts, so the two are not the same shape. Refetching also covers edits,
  deletes, reactions and reposts through one code path, and news volume is far
  too low for the extra request to matter.

  Requires l2-node 0.119.0+ to have any effect; against an older node the
  behaviour is unchanged rather than broken.

### Changed

- Bumped `@ogmara/sdk` to 0.48.0 for `isNewsEnvelope`.

## [1.51.0] - 2026-08-17

### Security

- **Cross-network envelope replay (l2-node final pre-mainnet audit C1) —
  coordinated wire-format cutover.** Bumped `@ogmara/sdk` to 0.42.0, which
  binds every signed envelope's msg_id/signature to the target Klever
  network — matches l2-node 0.83.0's `PROTOCOL_VERSION` 1 → 2 hard cutover.
  No app-level call-site changes needed for the normal `OgmaraClient` path;
  `src/lib/deviceEnc.ts`'s two direct `buildDeviceEncBinding`/
  `buildDeviceEncRevoke` calls (these build wallet-authored envelopes
  outside `OgmaraClient`) now pass the new required `network` parameter via
  the SDK's new `OgmaraClient.getNetwork()`.
- **Breaking:** hard wire-format cutover — this build only works against
  l2-node 0.83.0+; a pre-0.83.0 node rejects every envelope it sends. Ships
  together with matching bumps in `web` and `mobile`.

### Fixed

- `npm audit`: bumped a transitive `nanoid` (via `vite` → `postcss`,
  build-tooling only, not shipped) past a high-severity infinite-loop
  advisory (GHSA-2v37-7h3g-55p8) via `npm audit fix`.

## [1.50.4] - 2026-08-16

### Fixed

- **Private channels and DMs could go blank in the sidebar after the connected l2-node restarted (e.g. a version upgrade), while the app stayed open.** The desktop app routes all non-local `fetch()` calls through `@tauri-apps/plugin-http` (`src/index.tsx`, bypasses webview CORS) — a pooled Rust/reqwest HTTP client, separate from the WebSocket connection. When the underlying node process restarts, the WebSocket correctly detects the drop and reconnects with a fresh auth handshake, but the pooled HTTP connection can keep failing REST calls for a while after the node is back up and healthy. The channel-list and DM-conversation-list `createResource` fetchers in `Sidebar.tsx` treated any REST failure as "empty" (`catch { return []; }`), so a transient fetch error blanked the sidebar to "no channels / no DMs" — including channels the user owns or is a member of — even though nothing was actually lost server-side. Restarting the app (which tears down and recreates the connection pool) always fixed it immediately, which was the tell.
  Fixed by caching the last-known-good channel/DM lists per (node, wallet) in `localStorage` and falling back to the cache instead of an empty list on fetch failure, mirroring a pattern the web app already used for its channel list. The cache is scoped by wallet address as well as node — private channel membership and DM peers are wallet-specific, so a cache keyed on node alone could otherwise show a previously-connected wallet's channels/DMs to a newly-connected different wallet on the same node+browser profile until the next successful refetch.

## [1.50.3] - 2026-08-04

### Fixed

- **`window.confirm` is unconditionally broken in `tauri-plugin-dialog` 2.7.0 — silently blocking kick, ban, report, delete (message/DM/channel/group), and leave-channel everywhere they're used.** Reported live: kicking a channel member did nothing, with console error `dialog.confirm not allowed. Command not found`. Root cause verified by reading the actual plugin source: the dialog plugin's injected script overrides `window.confirm` to invoke an IPC command literally named `confirm`, but the plugin's Rust side only ever registers `open`/`save`/`message` (`generate_handler![...]`) — there is no `confirm` command, so the call fails regardless of granted capabilities. This was never the cross-node registration-lag issue from 0.82.5/1.50.x — the confirmation dialog throws client-side before the kick/ban request is ever sent, and the surrounding `catch { /* ignore */ }` swallows it, producing exactly "nothing happened."
  Separately, `window.prompt` (used by ban's/report's reason prompt, and PIN removal) isn't touched by that override at all and falls through to the raw webview engine — WebKitGTK (Linux) has long-standing gaps in `window.prompt` support, typically returning `null` immediately with no dialog shown, which explains why a Ban attempt could silently no-op too, without even a console error.
  Fixed by replacing every `window.confirm`/`window.prompt` call site (14 total, across `ChatView.tsx`, `Sidebar.tsx`, `NewsDetailView.tsx`, `DmConversationView.tsx`, `SettingsView.tsx`) with a new self-hosted, themed modal (`components/Dialogs.tsx`, `confirmDialog()`/`promptDialog()`), mounted once at the app root alongside the existing `ImageLightbox`/`TxConfirmModal` singletons. Also granted `dialog:allow-message` in `capabilities/default.json` (previously only `dialog:allow-save` was granted) so `window.alert` — which DOES map to a real, registered command — works for the 3 error-message call sites in `Sidebar.tsx`'s leave/delete-channel error handling.

### Security

- **PIN-removal prompt now masks input.** The PIN-removal flow in `SettingsView.tsx` used `window.prompt(...)`, which shows typed text in PLAINTEXT with no way to mask it. The new `promptDialog(message, { password: true })` renders `<input type="password">` instead. The shared prompt-input signal is also cleared immediately after any dialog closes (`settle()`), so a previously-entered PIN never lingers in memory or risks pre-filling into an unrelated later prompt (e.g. a ban/report reason).

## [1.50.2] - 2026-08-02

### Fixed

- **Encrypted channels (private and public) could freeze the whole app** —
  reported live: opening a channel with several encrypted images made the
  message list and channel switching stop responding entirely (any channel
  selected kept showing the same stuck view), with repeated `media fetch
  failed: 429` errors. Two compounding causes:
  - **The real trigger**: `fetchCipherWithRetry` (`lib/mediaCrypto.ts`) fired
    one ciphertext GET per attachment/thumbnail with no concurrency limit.
    Tauri's HTTP stack has no implicit per-origin concurrency cap the way a
    browser tab does, so a channel with more than a handful of images bursts
    past the node's per-IP media-concurrency cap (4 concurrent requests by
    default, `l2-node api/media_limiter.rs`) and gets `429` back — this is
    why web (browser-throttled) and DMs (fewer attachments in the test
    conversation) didn't show it. Added a `MAX_CONCURRENT_MEDIA_FETCHES = 3`
    slot queue so bursts of attachments queue instead of flooding the node,
    and 429 is now retried (honoring the node's `Retry-After` header,
    clamped to the remaining retry budget) instead of failing immediately.
  - **The actual freeze**: `components/EncryptedMedia.tsx` read the
    `createResource`-backed `fullUrl`/`thumbUrl` accessors directly inside
    boolean helpers and render sites without checking `.error` first. Solid
    resources RE-THROW when called while in the `errored` state (by design,
    for `<ErrorBoundary>` to catch) — with no local error boundary, ANY
    single attachment failing (a 429, a wrong key, an unreachable node) threw
    during render and poisoned the surrounding computation, which is what
    made channel switching itself stop working. Added `safeFull()`/
    `safeThumb()` guards and routed every read through them. The same latent
    pattern was found and fixed in two more places found during audit:
    `pages/TokenPortfolioView.tsx` (`totalKlvValue`/`totalFiat`/
    `sortedBalances` memos and the table's `<Show>` gate all read the
    `balances` resource unguarded — a real, easily-triggered risk since a
    Klever API hiccup throws there today, unlike the media path) and
    `components/NodeSelector.tsx` (`<For each={nodes()}>`, lower risk since
    its fetcher already catches internally, hardened for consistency).

### Security

- The `Retry-After` value the node returns is untrusted input; the retry
  wait is now clamped to the remaining `MEDIA_FETCH_MAX_WAIT_MS` budget so a
  large or malformed value can't stall a single attachment past the
  documented wait window (audit finding).

## [1.50.1] - 2026-08-02

### Fixed

- **Cross-node media retry budget (45s) was sometimes shorter than the
  node's own worst-case fallback.** l2-node's cross-node media fallback
  (spec 03-l2-node §3.3.1) dials up to 3 candidate peers at 5s connect / 30s
  total each — up to ~90s server-side before it even reports a miss. A 45s
  client retry budget could give up before the node's own fallback had a
  realistic chance to land, permanently failing an attachment until the
  user navigated away and back (confirmed live: an image 404'd through the
  full retry window as an unhandled-rejection console error, then decoded
  fine after switching channels and returning — same CID, same key, it just
  needed more time). Raised the budget to 3 minutes and the poll interval
  to 5s (fewer redundant requests over the longer window) in
  `src/lib/mediaCrypto.ts`.

## [1.50.0] - 2026-08-02

### Security

- **Media encryption gate failed OPEN: private/encrypted-channel images could
  upload to IPFS as plaintext.** `isEncrypted()` read
  `channelInfo()?.channel?.encryption_enabled`/`channel_type` directly off a
  `createResource` that returns `undefined` while loading (initial channel
  open, or mid-refetch) — both clauses default to `false` when the record
  isn't in yet, so an image attached during that window uploaded UNENCRYPTED
  even in a private channel, readable by any non-member, the node, or
  anyone on IPFS. Confirmed live: `GET /media/:cid` returned a valid PNG,
  not ciphertext.
  Fixed by extracting the decision into `src/lib/channelEncryption.ts`'s
  `resolveIsEncrypted()`, which **fails closed**: unless the channel record
  has definitively resolved (`state === 'ready'`) to a record that is
  neither private nor `encryption_enabled`, it now returns `true`. Also
  disabled both attach entry points (`MediaUpload`, the modern-style attach
  button) until the channel record resolves, so a user can't even try to
  attach mid-load — belt-and-suspenders alongside the fail-closed check.
  DMs were verified independently: `attachEncryptedFile` calls the encrypted
  upload path unconditionally with no resource dependency, so no equivalent
  race exists there.
- **`canEdit()` used the wrong check and allowed plaintext edits on
  public-encrypted (P4) channels.** Found while auditing the fix above: the
  edit gate checked `!isPrivate()` (channel TYPE) instead of `!isEncrypted()`
  (whether content is actually encrypted) — a public channel with
  `encryption_enabled: true` isn't "private" by type, so editing was never
  blocked there, and an edit would have sent the new text as plaintext.
  Fixed to check `!isEncrypted()`, which also inherits the fail-closed fix
  above.
- Added the first regression tests in this repo:
  `src/lib/channelEncryption.test.ts` (8 cases, `node --test`, no new
  dependency — Node 24 strips simple TS syntax natively). New `npm test`
  script; `tsconfig.json` excludes `*.test.ts` from the app's own
  bundler-mode typecheck.
- **Known gap, not yet fixed (flagged by the same audit):** `isPrivate()`
  itself still fails open the same way while `channelInfo` is unresolved,
  and separately still drives `encFloor()` (the P2d member-removal
  rotation-floor check) — a fast channel-switch-then-send could in theory
  reuse a pre-removal epoch key during that window. This does **not** leak
  plaintext (`isEncrypted()` still forces encryption), it's a narrower
  key-freshness issue; tracked as a follow-up.
- The specific test image that was confirmed to leak in the clear during
  triage cannot be un-published from IPFS/its pinning peers — noted for the
  record, no user data was involved.

## [1.49.1] - 2026-08-01

### Fixed

- **DM attachment picker intermittently did nothing — no error, just silence.**
  The modern-style DM composer's attach button built a file input via
  `document.createElement('input')`, called `.click()` on it, and never
  appended it to the DOM. Nothing kept that detached element referenced once
  the click handler returned, so between the synchronous `.click()` and the
  async native file dialog resolving (particularly flaky on Tauri's
  WebKitGTK on Linux), the element could get garbage-collected before
  `onchange` ever fired — the attach handler was simply never called, with
  nothing to catch or report. The channel composer never had this bug
  because it already used a persistent, DOM-mounted input. Replaced with the
  same pattern: a real `<input type="file" style="display:none">` in the
  JSX tree, clicked via a ref.

## [1.49.0] - 2026-07-29

### Added

- **Image lightbox with zoom, pan, and download.** The existing fullscreen
  `ImageLightbox` only fit the image to the screen with no way to zoom in on
  small text/detail and no save option. Extracted into its own component
  (`src/components/ImageLightbox.tsx`) with: mouse wheel / pinch (2-pointer)
  zoom anchored to the cursor/pinch midpoint, drag-to-pan once zoomed,
  double-click to toggle zoom, Escape/click-outside to close, and a download
  button that re-fetches the image as a blob so the saved file gets its real
  filename instead of the CID. Same wiring as before (`FormattedText` for
  plaintext + P5 encrypted media), just richer interaction.

## [1.48.1] - 2026-07-29

### Fixed

- **Cross-node encrypted media 404s permanently.** A freshly-uploaded CID can
  404 for a few seconds on a receiving client talking to a different node,
  while it propagates over IPFS bitswap. `decryptMediaToUrl` (`src/lib/mediaCrypto.ts`)
  now retries a 404 or network error on a flat 3s poll for up to 45s before
  falling back to the "🔒 encrypted attachment" state — previously it failed
  permanently on the first attempt (and, since nothing awaited the rejected
  promise, surfaced as an unhandled rejection). Non-transient error statuses
  still fail immediately.

### Security

- `cargo audit` on `src-tauri/` found 7 advisories (all transitive, none in
  our own code), fixed via `Cargo.lock`-only bumps (no `Cargo.toml` changes):
  - `quinn-proto` 0.11.14 → 0.11.15 (RUSTSEC-2026-0185, remote memory
    exhaustion via unbounded out-of-order stream reassembly) — **runtime**,
    pulled in through `reqwest`'s QUIC support.
  - `quick-xml` fixed on all 3 co-installed vulnerable versions
    (RUSTSEC-2026-0194/0195, quadratic parsing / unbounded allocation DoS),
    each via bumping the immediate parent to a release that itself moved to
    patched quick-xml `>=0.41.0`, since the vulnerable versions' direct
    requirements didn't allow it: `tauri-winrt-notification` 0.7.2 → 0.7.3
    (Windows-only notification path — **runtime** on Windows; the new release
    drops quick-xml entirely in favor of the `windows` crate's XML DOM),
    `plist` 1.8.0 → 1.10.0 (macOS bundle/Info.plist metadata — **build-time**
    on macOS packaging), `wayland-scanner` 0.31.10 → 0.31.11 (Linux Wayland
    protocol codegen — **build-time** only, not exercised against
    attacker-controlled input at runtime).
  - Verified with a full `cargo build --release` after the bumps; `cargo
    audit` now reports 0 vulnerabilities (22 pre-existing unmaintained/unsound
    warnings remain, unchanged, all in optional GTK3/X11 backends).

## [1.48.0] - 2026-07-27

### Added

- **Delete a DM conversation.** Right-click a conversation in the DM list for
  a new "Delete conversation" option, alongside the existing "mark as read".
  This is a per-user "hide from my list" action, not a destructive delete —
  DMs are two-wallet, so the other party's copy is untouched. A hidden
  conversation reappears automatically if the peer sends a new message
  afterward. New `src/lib/dm-hide.ts`: a synced `{peerAddress: hiddenAtMs}`
  map, riding the existing encrypted `SettingsSync` blob (same mechanism
  already syncing theme/language/channel groups) — no new server endpoint or
  SDK method, and no protocol-level message type. Cross-device merge is a
  simple per-peer `max()` (mirrors web's identical implementation).

## [1.47.0] - 2026-07-27

### Added

- **React to channel deletion live.** Same as web 0.62.0: new `channel_deleted` WS handler in
  `Sidebar.tsx` (bundled SDK 0.41.0) drops a deleted channel from the local joined-channels list
  and bounces out of its view if currently open, mirroring the existing kick/ban handling.

## [1.46.2] - 2026-07-26

### Fixed

- **Private-channel "waiting for the channel key" could stick forever after a cross-node
  join.** Same fix as web 0.61.2: the late-key-arrival poll gave up after ~60s with no way
  to resume short of reopening the channel, but live testnet diagnosis showed the real
  cross-node key-delivery round trip can legitimately run longer. Extended the give-up
  budget to ~5 minutes and renewed it on the existing `channel_members_changed` WS event.

## [1.46.1] - 2026-07-26

### Fixed

- **P3 key-recovery vault backup (via sdk-js 0.40.1).** Bundled SDK fix: `buildKeyVaultSync`
  no longer throws `Unknown message type: 56`, so the encrypted key-vault now actually
  publishes (`GET /api/v1/key-vault` returns the blob instead of 404) and cross-device key
  recovery works. No desktop source change — the fix rides in via the linked `@ogmara/sdk`;
  this bump tracks the rebuild that ships it. Verified: DM decrypt on web + desktop, vault
  publish confirmed (200).

## [1.46.0] - 2026-07-26

### Added

- **QR code in the Receive dialog.** The wallet "Receive" popup (`TokenPortfolioView.tsx`)
  now renders a scannable QR code of the wallet address above the existing copy-address box,
  so a mobile wallet can scan-to-send instead of retyping/copy-pasting the address. Generated
  client-side via the `qrcode` package (`QRCode.toDataURL`) only while the dialog is open — no
  address data leaves the device to a third-party QR API. New i18n key
  `portfolio_receive_qr_alt` (alt text) across all 7 locales.
- New dependency: `qrcode` (+ `@types/qrcode` dev dep).

### Security

- `npm audit fix`: bumped transitive `@babel/core`/`postcss`/`seroval` (pulled in via
  `vite`/`vite-plugin-solid`/`solid-js`/`sdk-js`'s `tsup`/`vitest`) to patched versions,
  resolving 1 critical + 1 high + 1 low advisory. Dev/build-tooling only — none of the
  three affected packages ship in the built app; unrelated to the new `qrcode` dependency,
  which introduced no vulnerabilities of its own.

## [1.45.0] - 2026-06-15

### Added

- **Encrypted media attachments (P5 / protocol §8 / spec 04 §9).** File attachments now
  work in encrypted DMs and encrypted channels (private + public-by-design). File bytes are
  sealed with a fresh per-file key BEFORE upload (`encryptFile` → `uploadMedia(Blob([cipher]),
  undefined, { encrypted: true })`); the per-file key/nonce/real-MIME/filename ride INSIDE the
  message ciphertext as a `MediaDescriptor` (`media[]` send param), and only a stripped
  `{ cid, size }` reaches the wire (the node sees opaque ciphertext, never the bytes, MIME, or
  name). An encrypted thumbnail is generated for images. On render the ciphertext blob is
  fetched, `decryptMedia`-d, and shown via a cached `blob:` object URL with a "🔒 Decrypting…"
  placeholder and a "🔒 Encrypted attachment" fallback. Requires sdk-js 0.40.0+.
- New `src/lib/mediaCrypto.ts` (encrypt-and-upload + fetch-decrypt-to-object-URL with a
  cid-keyed object-URL cache, revoked on logout/wallet-switch) and
  `src/components/EncryptedMedia.tsx` (decrypted image/video/file renderer).
- i18n: `media_decrypting` + `media_encrypted_attachment` across all 7 locales (replacing the
  retired `dm_attachments_not_encrypted_yet`).

### Changed

- Removed the "encrypted attachments coming soon" send-blocks in `ChatView` (private channels)
  and `DmConversationView` (DMs) — attachments now encrypt and send instead of being rejected.
- All composer attach paths (MediaUpload picker, inline file picker, web + Tauri-clipboard
  paste, in both classic and modern layouts) route through a single encryption-aware helper;
  composer previews use a local `URL.createObjectURL(file)` (the CID is ciphertext) and are
  revoked on cleanup.
- Tauri multipart builder (`src/index.tsx`): documented that non-file form fields carry the
  P5 `encrypted=1` flag the node requires to accept an opaque ciphertext blob (no behavioural
  change — the existing field-emitting branch already forwarded it).

### Fixed

- `vite.config.ts`: alias `@noble/ciphers` to the app's local copy (same fix already in place
  for `@noble/ed25519`/`@noble/hashes`). The `file:`-linked SDK resolves its XChaCha20 import
  from its own real path, outside the app's `node_modules`, which broke the production build
  once the encrypted-media code path pulled `@noble/ciphers` into the bundle.

## [1.44.0] - 2026-06-14

### Added

- **Encrypted public/ReadPublic channels (P4 / protocol §8.1).** Mirrors web 0.60.0. New
  channels are created E2E-encrypted (forced on, `encryptionEnabled: true`); the encrypt/
  decrypt decision is driven by the channel's `encryption_enabled` flag (`isEncrypted()`),
  not `channel_type`, so legacy plaintext channels stay v1 (dual-read). Permissionless key
  establishment (any member may seed/cover a public channel's epoch key); auto-join on opening
  an encrypted public channel (membership required to receive the key); attachments ride as
  plaintext metadata in public encrypted channels (still blocked in private — IPFS media would
  leak to non-members; media-file encryption is P5). Requires l2-node 0.79.0+ / sdk 0.38.0+.
- **Honest-claims encryption indicator** in the channel header (🔒) — "Encrypted" for private,
  "Encrypted · public by design" for public (per spec §13). New `channel_encrypted_private` /
  `channel_encrypted_public` strings in all 7 locales.

## [1.43.0] - 2026-06-14

### Added

- **E2E key-recovery vault (P3 / protocol §2.5).** DM `conv_key`s and private-channel
  epoch keys now persist to the node sealed under a wallet-derived backup key, so a
  fresh install / new device can restore full encrypted history. New `keyVault.ts`
  (mirrors web):
  - **Backup:** any newly-cached content key debounces (4 s) a `sealKeyVault` →
    `syncKeyVault` publish (one last-write-wins record per wallet); `dmCrypto` /
    `channelCrypto` notify via a callback registry — no import cycle.
  - **Restore:** a decrypt-miss (key wrapped only to a prior device, or a forward-only
    channel joiner) triggers a **session-once background** vault pull → `openKeyVault`
    → merge into the in-memory caches; the next decrypt retry succeeds.
  - The backup key derives once per session from `signMessage("ogmara-keyvault-v1")`,
    cached in memory with concurrent-call dedup so restore + backup share one popup.
  - `disconnectWallet()` now also clears the DM/channel key caches and the cached vault
    backup key, so a different account on the same device can't read the prior keys.
  - Requires l2-node 0.78.0+ / `@ogmara/sdk` 0.37.0+.

## [1.42.0] - 2026-06-14

### Added

- **P2d private-channel key rotation** (parity with web 0.58.0): on member removal the
  channel key rotates so the removed member can't read future messages. Clients re-key to
  the node-published `key_epoch_floor` (wrapping to remaining members only) and refuse to
  send under a below-floor epoch; rotation triggers on the membership-change event and on
  channel open (catch-up). Requires l2-node 0.77.0 + sdk-js 0.36.0.

## [1.41.0] - 2026-06-14

### Fixed

- **Deleting a channel now propagates across nodes** (via sdk-js 0.35.0):
  `deleteChannel` sends a signed `ChannelDelete` message that the node gossips +
  reconcile-indexes, so a deleted channel no longer resurrects on other nodes or
  shows in their channel list / search. Requires l2-node 0.76.0.

## [1.40.0] - 2026-06-14

### Fixed

- **Private-channel messages no longer stay stuck on "waiting for the channel key"**
  (desktop parity with web 0.56.0). ChatView polls every 3s while any message is waiting
  and re-decrypts as soon as the channel key arrives (bounded ~60s, cleared on channel
  switch), instead of requiring you to leave and re-open the channel.

### Changed

- **A brand-new account no longer auto-fills its sidebar with the entire public channel
  catalogue** (parity with web 0.56.0). First-time init seeds only the default `ogmara`
  channel plus any private channels the node returned; other public channels are joined
  explicitly.

## [1.39.0] - 2026-06-14

### Added

- **Live private-channel key delivery + removal handling** (desktop parity with web
  0.55.0). The sidebar handles the `channel_members_changed` WebSocket event (l2-node
  0.75.0, sdk-js 0.34.0): a join to a private channel I'm in triggers
  `coverChannelMembers` to wrap the channel epoch key to the new member (reliable key
  delivery without actively viewing the channel); a kick/ban targeting me drops the
  channel locally and navigates out. The wrap targets come from the node's authoritative
  member list, not the (untrusted) event payload. Requires l2-node 0.75.0.

## [1.38.1] - 2026-06-14

### Fixed

- **Re-opening a private-channel invite link refreshes the federated channel's metadata**
  (logo/display name) — `handleJoin` re-federates on a `?node=` hint (desktop parity with
  web 0.54.1). Requires l2-node 0.74.3.

## [1.38.0] - 2026-06-14

### Changed

- **Cross-node private-channel join now FEDERATES instead of switching nodes**
  (desktop parity, ports web 0.54.0). Opening a private-channel invite link previews
  the channel from the host and, on join, calls `federateChannel` so this (the
  member's home) node replicates it — encrypted messages/keys flow here live and the
  member stays on their node (requires l2-node 0.74.x). New `channel_federate_failed`
  + reworded `channel_on_other_node` (7 locales).

## [1.37.0] - 2026-06-14

P2c — desktop parity for encrypted private channels + cross-node invite links
(ports web 0.52.0 / 0.53.0).

### Added

- **End-to-end-encrypted private channels** (`channelCrypto.ts`): a single
  `channel_key` per epoch, wrapped per member device and fetched author-agnostically;
  creator/mods establish (read-back-adopt), regular members fetch + `'waiting'`;
  `coverChannelMembers` covers new joiners. ChatView encrypts text on send, decrypts
  on render with 🔒 waiting / can't-decrypt placeholders. Attachments blocked +
  editing disabled on private channels (later phases). Public channels unchanged.
- **Cross-node private-channel invite links**: private-channel invite links embed
  the host node; the join page previews the channel from the host node and offers
  **"Switch & join"** (switches the app to the host node + auto-joins after reload)
  instead of a dead-end "Channel not found". New i18n strings, all 7 locales.


### Changed

- **Editing/deleting a DM with an unverified wallet now shows a "verify your
  wallet" prompt** instead of silently doing nothing (or failing with a server
  400). The node gates edits/deletes behind on-chain registration
  (`requires_verified_identity`); the actions stay visible on your own messages
  so unverified users discover the feature and are nudged to verify (modal links
  to the wallet page). This corrects 1.36.2, which dropped the client gate and let
  the action hit a raw 400. Reuses the existing `verification_required` copy.

## [1.36.2] - 2026-06-14
## [1.36.2] - 2026-06-14

### Fixed

- **DM edits now reach the recipient and decrypt correctly.** Three fixes behind
  "the edit never arrived / shows can't-decrypt":
  - An edited DM's payload is re-encoded server-side by rmp_serde as msgpack
    arrays (not `bin`), so the client decoded `content`/`nonce`/`conversation_id`
    as `number[]` and the `instanceof Uint8Array` check rejected it → "can't
    decrypt". The decrypt path now coerces these to bytes, so an edited DM
    decrypts exactly like a fresh one.
  - The client refetches the authoritative conversation on a DM `target_msg_id`
    (edit/delete) WS event instead of appending a phantom message — paired with
    l2-node 0.71.0 which actually delivers DM edits/deletes cross-node.
  - An edited bubble re-decrypts when its `last_edited_at` advances (peer edits
    too).
- **Edit/Delete now appear in the DM context menu reliably.** They were gated on
  `isRegistered()`, which the node does NOT require for DM edits (only NewsEdit) —
  so a stale registration-detection (boot race) wrongly showed an empty menu.
- **DM context menu no longer opens partly off-screen** — it re-measures its real
  size on mount and nudges fully into the viewport (the emoji row is wider than
  the pre-clamp estimate).

## [1.36.1] - 2026-06-14
## [1.36.1] - 2026-06-14

### Fixed

- **DM messages now have a right-click / long-press context menu** (parity with
  channel chat), exposing Edit / Delete / quick-react. The 1.36.0 DM-edit feature
  shipped with only hover-reveal buttons, which weren't discoverable — there was
  no way to edit a DM via right-click as in channels. Hover buttons are retained.

## [1.36.0] - 2026-06-14

### Added

- **DM edits are now end-to-end encrypted.** Editing a direct message re-encrypts
  the new text under the conversation's `conv_key` (`buildEncryptedDmEditEnvelope`)
  and sends it via the DM POST path — the node never sees the edited plaintext
  (requires l2-node 0.70.0+). Replaces the old plaintext `editDm` call.
- **"Recipient hasn't enabled encryption" feedback.** When the recipient has no
  registered device encryption keys, the DM send is blocked with a clear message
  (new `dm_recipient_no_encryption` string, all 7 locales) instead of silently
  appearing to send. A transient key-fetch failure is no longer mistaken for a
  keyless recipient (`getConvTargets` lets genuine fetch errors propagate).

### Fixed

- **Edited DMs now re-render in place.** The per-message decrypt effect re-decrypts
  a bubble when its `last_edited_at` advances, so an edit (mine or the peer's)
  shows the new text without a reload; the sender also sees it optimistically.

## [1.35.3] - 2026-06-13

### Fixed

- **Late-joining device gets the key without an app reload.** `coverDevices` is now
  re-runnable (throttled ~10 s) and triggered on each incoming DM (`coverPeerDevices`):
  an active peer's newly-registered device gets the sender's conv_key automatically,
  instead of staying "🔒 waiting for key" until a restart.

## [1.35.2] - 2026-06-13

### Fixed

- **New incoming DM conversations now appear in the list immediately** (instead of
  only after a tab-switch). The conversation list refetches on the live `dm` WS
  event and on each unread poll while the DMs tab is open.

## [1.35.1] - 2026-06-13

### Fixed

- **Send-path fell back to a corrupted epoch.** When a sender couldn't find its own
  conv_key, it established at hardcoded epoch 1 (re-colliding with a polluted epoch 1
  → stale key → "can't decrypt"). Now establishes at a fresh
  `max(myLatest, peerLatest) + 1` epoch.

## [1.35.0] - 2026-06-13

### Fixed

- **DM "can't decrypt" / "invalid tag" — conv_key divergence.** The node keys
  `channel_keys` by `(author, target-device, epoch)` first-write-wins and returns 200
  even when a write is silently dropped, so a re-established key was used locally but
  never stored → AEAD `invalid tag`. `establishMyKey` now **reads back** its own key
  after publishing and adopts the node's stored key, so it encrypts with the key
  recipients fetch.

### Added

- **`reKeyConversation` / `window.__ogmaraE2EReKey('<peer>')`** — clean epoch bump
  (`max(myLatest,peerLatest)+1`) to escape a corrupted epoch; one establish on a fresh
  epoch wins FWW on every device → one consistent key. Both participants re-key once.

## [1.34.1] - 2026-06-13

### Added

- **Persistent E2E trace recorder** (`lib/e2eDebug.ts`) — always-on ring buffer of
  every DM-encryption step, immune to console flooding. Console helpers:
  `__ogmaraE2ETraceSave()` (download JSON), `__ogmaraE2ETrace()` (table),
  `__ogmaraE2ETraceClear()`. `ogmara.e2eDebug` now only toggles live console mirror.
- **`__ogmaraE2E(peer)` probes stored messages** — payload shape + decoded
  `contentType`/`hasNonce`/`hasConvId`/`keyEpoch` + real `decryptResult` per message.
- **Traced the decode/shape path** in `decryptDmMessage` so a "can't decrypt" that
  bails before any key fetch is now recorded (was silent).

## [1.34.0] - 2026-06-13

### Added

- **E2E self-check console diagnostic** — `await window.__ogmaraE2E('klv1…peer')`
  (devtools) prints a per-client verdict: my device_id, local enc_pub, registry
  match, peer devices, and whether my/peer conv-key fetch is OK / MISSING→"waiting"
  / CORRUPT→"can't decrypt". Opt-in `[e2e]` lifecycle logging via
  `localStorage['ogmara.e2eDebug']='1'`.

### Fixed / Changed

- **Registry-verified enc-key binding** — re-publishes if the node's enc_pub for
  my device_id ≠ my local one (fixes "can't decrypt" divergence the marker missed).
- **429-resilient E2E publishes/fetches** (retry w/ backoff).
- **Rewrap-on-send for late devices** (closes the "device joined mid-conversation →
  waits forever" gap).
- No hardcoded node URL (via sdk-js 0.30.0) — discovery is SC + gossip driven.

## [1.33.2] - 2026-06-13

### Fixed

- **`tauri dev` / `vite dev` broken by the 1.33.1 esbuild pin.** Forcing
  `esbuild 0.28.1` under Vite 6 made the dev dependency pre-bundle fail
  ("Transforming destructuring to the configured target environment is not
  supported yet") — esbuild 0.28 changed syntax-lowering and Vite 6's dev target
  tripped it. Bumped Vite to `^7.3.2` (natively uses the patched esbuild 0.28.1 and
  handles it correctly); the esbuild override is retained so the whole tree stays
  patched. `build.target` unchanged (`esnext`). `npm audit` stays at 0; dev
  pre-bundle + production build both verified.

## [1.33.1] - 2026-06-13

### Security

- Cleared all `npm audit` findings (build toolchain only — esbuild/vite are
  build-time, not in the shipped bundle): pinned `esbuild >=0.28.1` via `overrides`
  (GHSA-gv7w-rqvm-qjhr, affected range ends at 0.28.0). `npm audit` now reports 0
  vulnerabilities; frontend build verified on the patched esbuild.

## [1.33.0] - 2026-06-13

### Fixed

- **"Can't decrypt" from a stale device key.** The node keys the enc-key directory
  by `enc_pub` but wraps DM keys by `device_id` (first-write-wins), so a regenerated
  enc key left a stale `enc_pub` active → two keys for one device → colliding key
  envelopes where the wrong wrapping could win. `ensureDeviceEncBinding` now revokes
  (0x37) superseded `enc_pub`s for the device when the key changes, and
  `establishMyKey` wraps to only the newest `enc_pub` per `(target, device_id)`. The
  binding marker is bumped to `v2:` so existing installs self-heal once on next login.
- **Fresh wallet couldn't receive DMs until app restart.** `connectWithKey` and
  `generateWallet` now publish the device enc-key binding immediately (it previously
  only ran on `initAuth`), so a just-created/imported wallet is reachable in its first
  session.
- **DMs appearing empty on reload.** The conversation message fetch re-keys on auth
  readiness — previously it fired before the signer attached on a cold start, 401'd,
  and didn't refetch until the 8 s poll.
- **DM view opening scrolled to the oldest message.** Auto-scroll trackers reset per
  conversation, so opening/switching a DM lands on the newest message.
- Undecrypted DM bubbles show `…` while decryption resolves instead of rendering blank.

## [1.32.2] - 2026-06-12

### Fixed

- **Cross-node DMs "can't decrypt"** — per-sender keys (mirrors web 0.47.4):
  decrypt a message by fetching its author's key; cache by (conversation, epoch,
  author). Needs l2-node 0.65.0 + sdk-js 0.29.0.

## [1.32.1] - 2026-06-11

### Changed

- DM conversation list shows **"🔒 Encrypted message"** for encrypted conversations
  instead of a blank/`...` preview. Mirrors web 0.47.2. (The garbled-ciphertext preview itself is
  fixed node-side in l2-node 0.64.1 — `last_message_preview` is a node field rendered
  identically by both clients; this is the client-side label for the now-empty
  encrypted preview.)

## [1.32.0] - 2026-06-11

E2E encryption P1 — encrypted Direct Messages (text). Mirrors web 0.47.0.

### Added

- **`lib/dmCrypto.ts`** — DM conv_key lifecycle (establish/fetch/unwrap/cache,
  encrypt/decrypt) over `ChannelKeyEnvelope` (0x61). Uses the built-in wallet to sign
  and the random stable per-install `device_id`.
- DM send **encrypts text** (`buildEncryptedDm`); decrypt-on-render with
  "🔒 waiting for key…" / "🔒 can't decrypt" states (i18n in all 7 locales).
  Multi-device: keys wrapped to every bound device.

### Changed

- DM attachments are **blocked** (with a clear message) until encrypted media ships
  (P5/D6) — sending one would have downgraded the whole message to plaintext (audit
  2026-06-11 Sec-W1). Legacy plaintext DMs (`key_epoch 0`) still render.

### Notes

- conv_keys cached in-memory (per session); cross-device/restart recovery is P3.
  DM edit/delete content E2E is a P1 follow-up.

## [1.31.0] - 2026-06-11

### Changed

- **Block-explorer links now point to the Ogmara explorer (kleverchain.org)**
  instead of Kleverscan. The tip-sent links (NewsView, NewsDetailView) and the
  token portfolio's asset (`↗`) and transaction links now resolve through the
  new explorer. Links are built with a small `klever-explorer-links` helper
  (`ex.tx()` / `ex.wallet()` / `ex.asset()`) so URL shapes live in one place.
  The Ogmara explorer auto-detects mainnet vs. testnet (falling back to testnet
  when a hash isn't found on mainnet), so the per-network
  `testnet.kleverscan.org` switch — and the `getExplorerUrl()` helper — are
  gone; a single base URL covers all networks.

## [1.30.2] - 2026-06-09

### Fixed

- **Restored `http://` node access** (HTTP capability + CSP `connect-src`). The
  B4.6/W2 hardening narrowed the desktop to https-only, which blocked connecting
  to self-hosted / LAN nodes over `http://` (`url not allowed on the configured
  scope`) and triggered a discovery/WebSocket **retry storm** that froze the node
  and crashed the webview. The plaintext-http restriction was a web-browser SSRF
  concern that doesn't apply to a native app where users connect to their own
  nodes — `validateNodeUrl` still runs and the signer only attaches to a
  user-selected node. Adopts sdk-js ≥0.26.1 (WS reconnect-storm fix).

### Added

- Quiet client-side `/api/v1/health` rate guard (defense-in-depth): a runaway
  request loop is short-circuited (cached replay, one throttled warning) instead
  of DoS-ing the node.

## [1.30.1] - 2026-06-08

### Removed

- Cleanup (audit 2026-06-07 fix-plan Batch 5): dead app-internal exports (3)
  removed; documented the accepted random-`device_id` deviation (protocol §2.4)
  for the built-in-wallet client.

## [1.30.0] - 2026-06-08

Correctness + CSP/capability hardening (audit 2026-06-07 fix-plan Batch 4).
Adopts sdk-js ≥0.26.0.

### Security

- **Tightened CSP (B4.6/W1).** Dropped `'unsafe-inline'` from `script-src` and
  removed plaintext `http:`/`ws:` from the policy; split into per-directive
  (`script-src 'self'`; `connect-src` https/wss + Tauri ipc + loopback; keeps
  Tauri `asset:`/`ipc:` protocols).
- **Narrowed the HTTP capability (B4.6/W2).** `capabilities/default.json` no
  longer allows arbitrary plaintext `http://*` — only `https://*[:*]` (user-
  configurable nodes) plus loopback `http://localhost|127.0.0.1:*` (local dev).
- Inherits the sdk-js `validateNodeUrl`/WS-TLS hardening.

### Fixed

- **TypeScript clean + enforced (B4.1).** All tsc errors resolved (SDK type
  alignment, ChatView WS-envelope handling, BufferSource casts in appLock/
  settings-sync, base64-payload decode) and a real dead-code bug removed
  (`WalletButton` compared `WalletSource` to `'klever-extension'`, impossible on
  desktop — built-in-wallet only). `build` now runs `tsc --noEmit` before vite.

## [1.29.0] - 2026-06-08

### Security

- **Host-bound auth (audit 2026-06-07, fix-plan B1.3).** Adopted sdk-js
  ≥0.25.0. Account export now obtains auth headers via the new public
  `OgmaraClient.authHeaders()` (host-bound + nonced) instead of reaching into
  the signer with the old format; `vaultSignRequest` takes a `NodeBinding`.
  **Requires l2-node ≥0.61.0.**
- **SSRF guard on the native `fetch_and_save` command (audit C1).** The Rust
  fetch used for large responses (account export) now resolves through a custom
  ureq resolver that drops every non-publicly-routable address (RFC1918,
  loopback, link-local incl. 169.254.169.254, CGNAT, ULA, IPv4-mapped). Because
  ureq dials exactly the returned addresses, this both blocks SSRF to internal
  targets and pins the connection against DNS-rebinding.
- **rustls-webpki 0.103.10 → 0.103.13 (RUSTSEC-2026-0098/0099/0104,
  cross-cutting B1.5)** — fixes weakened cert-chain validation + a reachable CRL
  panic on outbound TLS.
- **Wallet-loss guard on `secure_store_delete` (audit W6, fix-plan B2.2).** The
  webview can call this command, so XSS could wipe the vault. Deleting the SOLE
  remaining wallet-key slot now requires native OS confirmation (which webview
  code cannot dismiss); legitimate mode-switch migrations write the other slot
  first and are unaffected.
- **Corrupt secure-store no longer self-destructs (audit N1, fix-plan B2.2).** On
  a corrupt/unreadable store the loader preserves the original bytes in a
  `.corrupt.bak` sidecar (never overwrites recoverable wallet data) and, if it
  can't, poisons the store so `save()` refuses to write. Honors CLAUDE.md Wallet
  Safety ("never delete old-format until verified").

## [1.28.0] - 2026-06-07

### Added

- **"No node connected" landing page.** On a clean install (mainnet currently has
  no registered nodes, and there's no bundled default), the app previously rendered
  an empty News feed with a raw `Unexpected token '<' … not valid JSON` error. It
  now shows a clean, branded screen — a "connecting…" state while discovery runs,
  then an informative page with a manual node-connect field, a retry button, and an
  automatic exponential-backoff retry that self-heals once a node comes online
  (spec 05-clients §1.1). The app body is gated on a connected node, so no data
  view mounts (and no misleading fetch error fires) until one is reachable.
  Localized in all 7 languages. Manual-connect persists the validator's canonical
  origin (strips credentials/path/query). A selected-but-unreachable node now also
  shows a friendly News error instead of the raw parse noise.

## [1.27.5] - 2026-06-07

### Added

- **Right-click "mark as read" on DM conversations** in the sidebar — mirrors the
  channel context menu, with an optimistic unread-badge clear.

### Fixed

- **Auto-mark-read when you reach the latest message**, for both channel chats and
  DMs. Previously a conversation was only marked read on open / on every WS message
  with no scroll awareness, so scrolling down to catch up never cleared it. Now
  reaching the bottom marks it read (once per scroll-to-bottom). The active DM
  conversation also no longer shows its own unread badge while you're viewing it.

## [1.27.4] - 2026-06-07

### Fixed

- **DMs appear without reopening the conversation.** The open conversation now polls
  the recipient's own authenticated endpoint every 8s (the node can't push DM bodies
  over the shared WS broadcast without leaking them to all clients). Dedup now drops
  a sent message's optimistic `local-` copy when the real one arrives, so polling no
  longer duplicates sends. The DM conversation list polls every 12s (new
  conversations appear) and the unread-badge poll sped up 30s -> 12s.

## [1.27.3] - 2026-06-07

### Fixed

- **Reverted the 1.27.2 DM poll** — it duplicated sent messages (optimistic `local-`
  copy + polled real copy weren't deduped). See screenshot-reported duplication.
- **DM conversation isolation.** Clear per-conversation local message state when the
  peer changes (the view is reused across DM routes), and the real-time WS handler
  now only adds messages from the current peer (was also matching your own sends to
  *other* peers) — fixes sent messages leaking into every other conversation.

## [1.27.2] - 2026-06-07

### Fixed

- **Cross-node DMs now appear in the open conversation.** The DM view had no polling
  fallback (unlike channels), and the node deliberately broadcasts only a DM
  *notification* (the unread badge) over WS — never the message content. So a
  received DM updated the sidebar count but the open conversation didn't fetch it.
  The DM view now polls the recipient's own authenticated DM endpoint every 10s.

## [1.27.1] - 2026-06-07

### Fixed

- **Edit/delete/react blocked on unconfirmed messages (data loss).** A message
  still showing its optimistic `local-<ts>` placeholder id (real `msg_id` not yet
  echoed back) could be edited — which hex-decoded `"local-…"` → "Invalid hex
  string", and the failed edit could then drop the message from the view entirely.
  These actions are now disabled until a message confirms.

## [1.27.0] - 2026-06-07

### Added

- **Device encryption key (E2E P0, protocol §2.4).** On login the app now mints a
  per-install X25519 encryption keypair (stored in the secure vault) and publishes a
  wallet-authored `DeviceEncBinding` to the node, so other users can encrypt to this
  device. Idempotent (cached `encKeyBound` marker), best-effort (retries next login),
  and wiped on disconnect. Uses `@ogmara/sdk` 0.24.0
  (`generateDeviceEncKeypair` / `buildDeviceEncBinding`).

### Notes

- The enc private key is stored raw in the 0600 secure store for now; it is not yet
  used to decrypt anything (message encryption is P1). Before P1, it must be
  encrypted at rest under the app-lock key and folded into the wallet key vault (P3).

## [1.26.0] - 2026-06-07

Sidebar channel organization — group, reorder, and tidy the channel list.
Channels were previously shown in raw API order with no way to organize them.

### Added

- **User-created channel groups** in the sidebar (Classic and Modern styles):
  create (🗂 button), rename inline, collapse/expand, and delete (channels fall
  back to the ungrouped list — never lost). Collapsed groups show an aggregate
  unread badge.
- **Alphabetical-by-default ordering** for unplaced channels (`display_name`
  then `slug`); the default `ogmara` channel stays pinned first. "Sort A→Z"
  resets manual ordering while keeping groups.
- **Drag-and-drop reordering** of channels within and across groups
  (`@thisbeyond/solid-dnd`, pointer + touch). Right-click "Move to group" and
  group "Move up/down" provide a non-drag, keyboard-accessible alternative.
- **Cross-device sync of the organization** via the existing encrypted
  `SettingsSync` blob (E2E-encrypted; node never sees plaintext). Edits
  auto-upload (debounced); the org auto-downloads on login, resolved
  last-writer-wins by `updatedAt`. A channel grouped on one device auto-joins
  on the others.
- New `sidebar_*` i18n strings across all 7 locales (en, de, es, pt, ja, zh, ru).

### Changed

- Per-device view-state (collapsed groups, last-open channel) stays local and is
  **not** synced, by design.
- Joined-channel tracking extracted from `Sidebar.tsx` into `lib/joined-channels.ts`.

### Fixed

- **Chat no longer jumps/scrolls when a reaction, edit, or delete arrives over
  the WebSocket.** These are now applied **in place** to the target message
  (copied out of the channel resource into `localMessages` if needed) instead of
  triggering a full list refetch that rebuilt every row and lost scroll
  position. Own reactions are skipped on the WS echo (already counted
  optimistically) to avoid double-counting. (Desktop port of the web 0.40.2 fix.)
- **Duplicate message after sending no longer lingers until reload.** Optimistic
  messages are now de-duplicated against the real message whether it arrives via
  the REST resource, the WS echo, or the poll (into `localMessages`), not just
  the resource.

## [1.25.0] - 2026-06-04

On-chain node discovery — the picker and cold-boot bootstrap now source
nodes from the Klever KApp registry instead of a hardcoded seed.
Requires @ogmara/sdk 0.21.0+.

### Added

- Node discovery via the on-chain SC (`discoverNodeUrlsViaSc`):
  `getAvailableNodes` and `bootstrapNodeSelection` now seed from
  `getActiveNodes`/`getNodeMetadata` (current network) ∪ the user's
  `knownNodes`. New `kleverNetwork` setting persists the last-known
  network (from `networkStats`) so cold-boot discovery targets the right
  registry (mainnet/testnet) before any node is reached; defaults to
  mainnet. `getKleverNetwork()` getter added.
- **Own-avatar local cache** (`lib/ownAvatar.ts`): the user's own avatar is
  cached as a data URL in localStorage (populated on profile-load and on
  upload, cleared on disconnect) so it renders on ANY node — including ones
  with no IPFS backend. The burger menu now shows the avatar (was
  initials-only); toolbar, profile, news posts, and chat messages resolve
  through a cache-aware `avatarUrl()`.
- **News image placeholders**: news post + comment attachment images use the
  shared `MediaImage` component, so an unfetchable image (e.g. hosted on a
  node without IPFS) shows the "hosted on another node" placeholder instead
  of a broken icon. Chat + news now share one component.

### Changed

- **Dropped the hardcoded `DEFAULT_NODE_URL` seed (`node.ogmara.org`).**
  It was dead, yet always injected into the picker as a permanently-∞
  row and used as the cold-boot fallback for all clients — a single
  point of failure. `getClient`/`getCurrentNodeUrl` now return `''`
  (no node) until SC discovery / a saved node lands one. The deprecated
  seed is also purged from the user's persisted `knownNodes` at boot
  (it lingered as an unremovable ∞ row), and the picker's ✕ remove
  control no longer exempts it — any stale/dead known node is removable.
- SC discovery applies a 7-day anchor-staleness filter (matching the
  node's own media-fallback window): a registered node that stopped
  anchoring long ago doesn't auto-deregister on-chain, so the client
  drops it from candidates rather than surfacing a dead ∞ row.
- The active node URL is now a reactive signal (`activeNodeUrl`) updated
  by `switchNodeSilent`, so the picker's current-node label appears the
  moment bootstrap silently lands a node on a fresh install (the `''`
  fallback above otherwise left it blank until a manual select).
- Build: split third-party code into `solid` / `sdk` / `vendor` chunks
  via Rollup `manualChunks` for cache locality; raised
  `chunkSizeWarningLimit` (this is a local-asset Tauri app, so the
  default 500 kB advisory isn't actionable).

### Fixed

- Node-picker ping label overlapped the ✕ remove button (regressed in
  v1.23.0). The v1.23.1 flex-shrink fix wasn't reliable (and an inline
  component `<style>` is an HMR blind spot, so it often needed a full
  reload). The row is now **CSS Grid** with explicit `[pin][url][ping][✕]`
  tracks — overlap is structurally impossible regardless of URL length
  or active-row bold weight.
- Missing i18n keys rendered as raw key names (e.g. the pinned-default
  strip showed `node_default_pinned` instead of "Pinned default"). The
  `t('x') || 'fallback'` pattern doesn't work because `i18next` returns
  the key itself for a miss. Added the 5 missing `node_*` keys to all 7
  locales.
- Profile-page avatar was broken even on the node that hosts it — it built
  a **relative** `/api/v1/media/<cid>` URL (resolves against the page
  origin, not the node) while every other avatar used
  `getClient().getMediaUrl()`. Now uses the node-based URL like the rest.

## [1.24.0] - 2026-06-04

Media-capability awareness: gracefully handle nodes that can't host
files (no IPFS backend, or the Kubo daemon is offline — e.g. a text-only
deployment). Previously, switching to such a node made image uploads
fail with a bare `API error (500): upload failed` and showed broken-image
placeholders for media uploaded elsewhere, with no explanation. Requires
l2-node 0.48.7+ (reports `media_uploads` on `/api/v1/health`) and
@ogmara/sdk 0.20.0+.

### Added

- New [media.ts](src/lib/media.ts) reads the current node's `media_uploads`
  health flag at boot and exposes a `mediaUploadsAvailable()` signal.
  Treats an absent flag (older nodes) as "available" so behavior is
  unchanged against nodes that don't report it.
- The attach/upload button ([MediaUpload](src/components/MediaUpload.tsx))
  is disabled with an explanatory label + tooltip ("This node doesn't
  host files. Switch to a node with media support…") when the node can't
  host media — across all composers (chat, news, comments, DMs).
- Inline message images that fail to load now render a readable
  "Image hosted on another node — switch nodes to view" placeholder
  ([FormattedText](src/components/FormattedText.tsx)) instead of the
  browser's broken-image icon.
- i18n keys `media_node_no_upload`, `media_node_no_upload_hint`,
  `media_image_other_node` added to all 7 locales.

## [1.23.1] - 2026-06-04

Regression fixes for the v1.23.0 node-picker bootstrap. All three were
introduced by, or surfaced through, the pinned-default + best-ping
change.

### Fixed

- **"Signer required for authenticated endpoints" after switching
  nodes.** The SDK signer was bound to a single client instance, so
  any `resetClient()` (every node switch) silently dropped it; the next
  authenticated call (e.g. sending a chat message) threw. At boot this
  raced badly: `bootstrapNodeSelection()` runs concurrently with
  `initAuth()` and can `resetClient()` *after* the signer was attached.
  `getClient()` now re-attaches the vault signer on every (re)creation,
  decoupling signer lifetime from client lifetime. NOTE: the L2 node
  verifies auth headers statelessly (Ed25519 signature against the
  address), so this was never a cross-node "unknown user" problem — it
  was purely a client-side signer-lifetime bug.
- **A manual node switch didn't stick; switching back to the original
  node left the app stuck on the loading spinner.** `switchNode()`
  reloads the webview, which re-entered `bootstrapNodeSelection()` —
  and that unconditionally re-ran best-ping (or pinned-default)
  selection, bouncing the user onto a different node than the one they
  picked. A user switch is now recorded as an explicit one-shot choice
  (sessionStorage) that bootstrap honors verbatim, so you land exactly
  on the node you selected.
- **Real-time updates died after a silent node switch.**
  `switchNodeSilent()` only *closed* the WebSocket; it now *reconnects*
  to the new node (with the current vault signer, anon if locked), so
  push events follow the active node instead of stopping until the next
  full reload.
- **Node-picker ping label overlapped the ✕ remove button, making nodes
  unremovable.** Adding the ★ pin button in v1.23.0 tightened each row;
  the `.node-option` flex item had no `min-width: 0` and the ping/remove
  controls no `flex-shrink: 0`, so a long URL (e.g. the tailscale host)
  plus the bold active-row state overflowed and slid the ping on top of
  the ✕. The URL now truncates with an ellipsis and the ping + buttons
  hold their width.

## [1.23.0] - 2026-06-01

Default-node pinning + best-ping bootstrap (spec 5 §1.1 / spec 13
§10.8). Lands alongside l2-node v0.48.0 + sdk-rust/js + website
v0.9.0 — completes Phase 4 of the presence-gossip rollout for the
desktop client.

### Added

- **`defaultNodeUrl` setting** — user-pinned "always connect here
  first" node URL. Set via the ★ toggle in the node picker. When
  set, the boot sequence tries this URL first; otherwise it picks
  the lowest-ping candidate. Useful for private channels hosted
  natively at a specific node — pinning guarantees the desktop
  app always lands there (including LAN nodes via the
  `allowPrivateHosts` opt-in that the desktop already uses).
- **`bootstrapNodeSelection()`** runs once at app boot before any
  authenticated fetch:
  1. If a default is pinned and reachable within 3 s → land on it.
  2. Otherwise (or if the pinned default is unreachable) → ping
     `knownNodes ∪ DEFAULT_NODE_URL ∪ peers-of-current-node` and
     land on the lowest finite ping.
  3. If no candidate is reachable → leave `nodeUrl` as-is; the
     existing "Network unavailable" error path takes over.
- **`switchNodeSilent(url)`** — public helper used by bootstrap.
  Same as `switchNode` minus the `window.location.reload()`, so
  the boot-time switch doesn't restart the webview mid-init.
- **★ / ☆ pin toggle** in the node picker. Per-row star button
  flips the pinned-default state without switching nodes. A new
  "Default: foo.example.org" summary row at the top of the
  dropdown surfaces the pin when set.
- **"Default unreachable" boot notice** appears once in the
  picker when the pinned default failed the 3 s probe at boot
  and we silently fell back to best-ping. Dismissable.
- **CSS** for the new picker affordances: gold inset bar on the
  pinned row, gold star for active pins, amber notice strip.

### Changed

- **`switchNode(url)`** is now a thin wrapper around
  `switchNodeSilent(url)` + `window.location.reload()`. No
  behaviour change for user-driven switches.

## [1.22.1] - 2026-05-18

Fix uncovered during cross-node bake-in: switching to a different
L2 node only refreshed the cached HTTP client + WebSocket; every
`createResource` in the app kept serving the previous node's
cached payload. Channels, news feed, profile, DMs, follow lists,
and images all showed stale data until the user manually closed
and reopened the desktop app.

### Fixed
- **`switchNode` now triggers a full webview reload** after
  persisting the new URL and tearing down the cached client/WS.
  [src/lib/api.ts](src/lib/api.ts) calls `window.location.reload()`
  at the end — every component refetches against the new node on
  next mount. Cost: ~1s flicker on switch. Pattern mirrors what
  Discord / Slack do when changing server. The synchronous
  localStorage writes (`setSetting`, `addKnownNode`) complete
  before the reload kicks in, so persistence is intact.

## [1.22.0] - 2026-05-17

Cross-node node-picker bake-in on testnet (Odroid via Tailscale +
production via DNS) surfaced a stack of bugs that all blocked or
degraded "add a custom L2 node" flow. Bundled together because they
were diagnosed and tested as one workflow.

### Added
- **`http://*:*` and `https://*:*` patterns in Tauri capabilities.**
  [src-tauri/capabilities/default.json](src-tauri/capabilities/default.json)
  previously listed `{ "url": "https://*" }` + `{ "url": "http://localhost:*" }`,
  which is `URLPattern` shorthand for "HTTPS on port 443" and "HTTP on
  literal `localhost`, any port". Every other host:port combination
  failed `tauri-plugin-http`'s scope check with the error string
  `"url not allowed on the configured scope"` — no network packet
  sent, no fingerprint in DevTools beyond the fetch rejection. The
  wider patterns admit user-typed node URLs (LAN, Tailscale, custom
  ports). Requires a full `npm run tauri dev` restart because
  capabilities are compiled into the Rust shell.
- **Persisted `knownNodes` list** in localStorage. Every successful
  `switchNode` (picker dropdown, manual-add field, Settings text
  input) appends the URL. Solves the "switched to my Odroid and
  `node.ogmara.org` disappeared from the dropdown" symptom — the new
  node's `/api/v1/network/nodes` won't necessarily advertise the old
  one, so we keep our own breadcrumb.
- **Per-row ✕ remove button** in the picker for entries the user
  manually added. Default and currently-selected nodes don't get the
  control — they can't usefully be removed.
- **Hostname-level dedup** in `getAvailableNodes`. When a node's
  `public_url` is misconfigured (e.g. Odroid advertising
  `https://m1cld03.tail7500b2.ts.net` while the user is actually
  connected via `http://m1cld03.tail7500b2.ts.net:41721`), the
  duplicate row is suppressed. Current URL wins; otherwise lowest
  ping wins.
- **Global / Following feed pills in the Classic / Glassmorphism
  sidebar.** The v1.21.0 feed-mode picker only updated the Modern
  sidebar's tabbed content. Users on Classic / Glassmorphism design
  styles still saw the single `📰 News` button and couldn't reach
  the Following feed. [src/components/Sidebar.tsx](src/components/Sidebar.tsx)
  now replaces the single nav-item with two adjacent
  `sidebar-nav-item` rows wired to the same `?feed=...` query +
  auto-saved `defaultFeed` setting. `currentFeedMode()` is hoisted to
  component scope so both rendering paths (Modern, Classic /
  Glassmorphism) read the active feed mode through the same helper.
- **`tryAddManual` surfaces the actual fetch error** with class-
  specific hints. Previously every failure class (TLS, CORS, DNS,
  Tauri scope, invalid URL, schema mismatch) collapsed into a silent
  "nothing happened" drop. The picker now reports the specific
  reason inline.
- **`node_remove_known` localization key** across all 7 supported
  locales.

### Fixed
- **`NodeSelector` refreshes on OPEN, not on close.** Previous code
  was `if (!open()) handleRefresh()` after `setOpen(!open())`,
  which reads the already-flipped signal — so refresh actually ran
  on CLOSE. Manually-added nodes only appeared on the second open
  attempt. Now refresh fires on the open transition.
- **`switchNode` adds the new URL to `knownNodes` AND resets the
  WebSocket** alongside the cached HTTP client. Without WS reset
  the cached subscription kept feeding events from the previous
  node after the switch — "I switched to my Odroid but I still see
  the same news posts" was the report.
- **SettingsView text input uses `switchNode`** with `http://`
  auto-prefix. Previously it was a plain `setSetting('nodeUrl', …)`
  on blur with no transport reset — saved the new URL but the
  in-memory HTTP client kept using the OLD URL until app restart.
- **Desktop opts into `allowPrivateHosts: true`** (sdk-js v0.18.0+)
  in `getAvailableNodes` and `tryAddManual`. The SDK's SSRF block
  is a useful guard for the hosted web client but counterproductive
  on Tauri where the user IS local. Pairs with sdk-js v0.18.0.

### Pairs with
- sdk-js v0.18.0 — adds the `allowPrivateHosts` opt-in flag.

## [1.21.1] - 2026-05-17

Extends the v1.21.0 feed picker to the Classic and Glassmorphism
design styles. The previous release only updated the Modern sidebar's
tabbed feed-tab content, leaving the legacy sidebar (used by both
Classic and Glassmorphism) with the old single "📰 News" button —
so users on those design styles couldn't reach the Following feed at
all.

### Added
- **Feed-mode pills in the Classic / Glassmorphism sidebar.**
  [src/components/Sidebar.tsx](src/components/Sidebar.tsx) replaces
  the single `📰 News` nav-item with two adjacent `sidebar-nav-item`
  rows — `🌐 Global` and `👥 Following` — rendered in the legacy
  design style's compact visual language. Wires to the same
  `?feed=...` URL query + auto-saved `defaultFeed` setting as the
  Modern pills, and shows the muted-with-padlock state for the
  Following row when the user has no wallet connected.
- **`currentFeedMode()` hoisted to component scope.** Both
  rendering paths (Modern tabbed sidebar, Classic/Glassmorphism
  nav-item sidebar) now read the active feed mode through the same
  helper — guarantees the two designs can never drift on "which
  pill should be lit" logic.

## [1.21.0] - 2026-05-17

Sidebar gains a feed-mode picker so the News tab can show either the
global timeline or only posts from followed users. The empty space
under the **Feed** tab is now two pills — **🌐 Global** and
**👥 Following** — with descriptions. Auto-saves the user's last
choice as the default on next launch (no settings UI to dig through).
Wires up the long-existing `client.getFeed()` SDK method to a UI for
the first time on desktop.

### Added
- **Global / Following pills in the sidebar's Feed tab.**
  [src/components/Sidebar.tsx](src/components/Sidebar.tsx#L678) replaces
  the placeholder card with two click-targets. The active pill follows
  the live URL query (`#/news?feed=global` vs `#/news?feed=following`)
  so opening a post detail and coming back keeps the right pill lit.
  The News tab also remembers the active feed mode across tab
  switches via `lastFeedRoute`.
- **`defaultFeed: 'global' | 'following'` setting.**
  [src/lib/settings.ts](src/lib/settings.ts#L42) persists the user's
  last chosen mode in localStorage. NewsView writes it via a
  `createEffect` whenever the resolved mode changes, so a power user
  who always wants Following on launch gets that automatically — no
  preference UI required.
- **NewsView reads the feed mode reactively.**
  [src/pages/NewsView.tsx](src/pages/NewsView.tsx) computes
  `feedMode` from `queryParam('feed')` falling back to
  `getSetting('defaultFeed')`, then keys a `createResource` off it so
  switching pills triggers an immediate refetch. The header title
  swaps between **News Feed** and **Following** accordingly.
- **Anon value-prop card when an unauthenticated user clicks
  Following.** Instead of hiding the option (which removes a teaching
  moment for new visitors) or silently returning an empty list, we
  show a centered card with three bullets explaining why a wallet
  matters on Ogmara (own your identity, curate your feed, portable
  across web/desktop/mobile) plus a single **Connect wallet** CTA
  routing to `/wallet`. The Following pill itself is rendered with
  reduced opacity + a 🔒 affix so the gating is obvious before the
  click.
- **12 new i18n keys × 7 languages.** `news_feed_global`,
  `news_feed_global_desc`, `news_feed_following`,
  `news_feed_following_desc`, `news_feed_following_locked_hint`,
  `news_feed_following_empty`, plus the five
  `news_following_anon_*` strings for the value-prop card. All seven
  supported locales (en, de, es, pt, ja, zh, ru) carry localized
  copy — no machine-translated strings.

## [1.20.2] - 2026-05-17

Hotfix surfaced right after l2-node v0.46.2 took effect on testnet.
With the edit-projection fix landed, edited news posts started
correctly rendering their video attachments inline — which in turn
exposed a long-standing WebKitGTK behaviour on Linux/Tauri:
`<video preload="metadata">` against a stream the platform can't
decode floods the page with `WebLoaderStrategy::internallyFailedLoadTimerFired`
retries, stalling the renderer. Symptom: news feed appeared frozen,
channels containing video messages rendered as empty. Web/Chrome/
Firefox builds were unaffected because they ship their own codecs.

### Fixed
- **`VideoAttachment` no longer auto-fetches video metadata.**
  [src/components/VideoAttachment.tsx](src/components/VideoAttachment.tsx#L156)
  swaps `preload="metadata"` → `preload="none"`. The inline `<video>`
  still renders with the standard play-button placeholder; the
  network fetch is deferred until the user clicks play, at which
  point either decoding succeeds or the existing `onError` →
  "Open externally / Download" fallback panel takes over. No more
  cascade of `internallyFailedLoadTimerFired` errors and no more
  render-stall on Linux WebKitGTK without `gstreamer1.0-libav`.

## [1.20.1] - 2026-05-17

UX fix uncovered while testing news edit on testnet. Two bugs:
the news feed had no entry point for opening a post that didn't
declare a title — the `<h3>` heading was the only click-target,
so a topic-less post was unreachable and its Edit button on the
detail view was effectively hidden. Pairs with l2-node v0.46.2,
which fixes the server-side edit projection so edits stop
appearing to wipe title/content/tags/attachments.

### Fixed
- **Topic-less posts are reachable from the feed.** Clicking the
  body of a news card in [src/pages/NewsView.tsx](src/pages/NewsView.tsx#L470)
  now opens the post's detail view. The 30-min edit window +
  author-only + registered-user rules in
  [NewsDetailView.canEditPost](src/pages/NewsDetailView.tsx#L213)
  are unchanged — the body click is purely a navigation entry,
  not a privilege escalation. Clicks on interactive descendants
  (links, mention buttons, anything matching
  `a, button, [data-no-detail]`) short-circuit out of the
  navigation so FormattedText's own click handlers keep working.

### Added
- **`news_view_post` localization key** across all 7 supported
  languages (en, de, es, pt, ja, zh, ru), used as the tooltip on
  the clickable body so screen readers and hover help describe
  the navigation action.
- **`.news-card-body-clickable` styling.** Pointer cursor + accent
  colour on hover to telegraph the new click affordance without
  underlining the prose text.

## [1.20.0] - 2026-05-15

### Added
- **"Open externally" + Download buttons on the video codec fallback.**
  Previously when WebKitGTK couldn't decode a video (typical on Linux
  without `gstreamer1.0-libav`, or on Gentoo with missing USE flags),
  `VideoAttachment` collapsed to a single download link. The fallback
  panel now offers two clear actions: ▶ **Open externally** and
  ⬇ **Download**. Mirrors what Telegram desktop does on Linux when its
  bundled decoder bails — route to a player that works rather than
  leave the user staring at a black box.
- **`open_media_external` Tauri command.** Accepts http(s) URLs (the
  existing `open_url` only allows https, which doesn't work for local
  L2 node media URLs at `http://localhost:<port>/...`). Defense-in-depth
  validation: 8 KB URL length cap, rejection of control/whitespace
  characters, http(s)-only prefix check.
- **Linux: direct video-player spawn instead of xdg-open.**
  `xdg-open` routes HTTP URLs by SCHEME (always → browser), which
  defeats the purpose of an "open externally" button — the browser
  either previews inline or offers a download dialog, never opens
  mpv/vlc. The xdg-mime registry that DOES know `video/mp4` → mpv
  only kicks in for `file://` URLs, and on many systems the default
  `video/mp4` handler is a transcoder (HandBrake) rather than a
  player anyway. On Linux the command now spawns the first available
  binary from a priority list: mpv → vlc → celluloid → mplayer →
  ffplay. macOS and Windows still use their native open mechanism
  (their browsers play H.264 inline).
- **BUILDING.md: Linux video codec section.** Documents the
  GStreamer + libav plugin chain per distro (Debian, Fedora, Arch,
  Gentoo, AppImage). The Gentoo block calls out the three USE-flag
  dependencies that line up to make WebKitGTK media work
  (`net-libs/webkit-gtk USE="gstreamer"`,
  `media-plugins/gst-plugins-libav`, ffmpeg codec flags) — the
  "GStreamer is installed but video still doesn't play" trap.

### Fixed
- **i18n: 4 new keys in 7 locales for the video fallback panel**
  (`video_codec_missing`, `video_open_external`,
  `video_open_external_hint`, `video_download`). German, Spanish,
  Portuguese, Japanese, Chinese, Russian, English.

### Changed
- **L2 SDK requirement: this release is paired with L2 node v0.37+
  and sdk-js v0.17+.** v0.37 introduces server-side preservation of
  title/tags/attachments through edits — without it the desktop's
  existing news-edit fix only papers over a broken read path. See
  L2 node CHANGELOG for the projection-fix details.

## [1.19.0] - 2026-05-14

### Added
- **Sortable token table columns.** Click any column header (Token /
  Balance / Value) to sort ascending or descending — repeated clicks
  toggle direction. KLV is always pinned to the first row regardless
  of sort state. Default sort is Value descending so the most valuable
  holdings appear first.
- **True wallet experience: Receive flow + fiat values.** The token
  portfolio view now has a "Receive" button that opens a modal with the
  user's full bech32 address and a one-click copy button, alongside a
  warning that only Klever-network assets should be sent to this address.
  Per-token fiat value and 24h change pill (red/green) display alongside
  each balance, and a portfolio total in the user-selected fiat currency
  appears in the summary card. Prices come from
  [bitcoin.me](https://api.bitcoin.me/tokens) (the rebrand of Klever
  DEX) — per-KDA USD prices, keyless and rate-friendly. USD→EUR/BRL/GBP/
  JPY/CNY conversion uses CoinGecko's `tether` cross-rate, also keyless.
  Both sources cache to localStorage (5 min for prices, 60 min for forex)
  and degrade gracefully to stale cache when the network is down.
  Mainnet only — testnet hides fiat entirely since testnet KLV has no
  market value.
- **PIN re-prompt on every outgoing transaction.** When app-lock is
  enabled (Settings → Security), the desktop now requires the user to
  re-enter their PIN before broadcasting any transaction: transfers,
  tips, smart-contract calls (registration, channel creation, delegation,
  governance votes). The gate lives at the broadcast layer in
  `klever.ts` so every current and future tx-broadcasting path is
  covered uniformly. The CryptoKey derived from PIN verification is
  intentionally discarded — this is a confirmation layer, not a vault
  decryption step. Wrong-PIN handling reuses the existing cooldown
  machinery from `appLock.ts`. When app-lock is *not* set, no extra
  prompt is shown (the vault is unencrypted on disk anyway; Settings
  already warns the user about this).
- **Display currency setting.** Choice of USD / EUR / BRL / GBP / JPY /
  CNY in Settings → Theme, formatted with locale-aware `Intl.NumberFormat`.
- **Wallet menu split into two entries.** The modern sidebar's burger
  menu now offers "Wallet" (→ `/wallet/tokens`, balances + send +
  receive) and "Account & Security" (→ `/wallet`, key management,
  registration, device delegation). Cross-links between the two views.
- **Bundled KLV and KFI logos.** The Klever asset-details API's logo
  URL for KLV no longer serves the image, and KFI has no logo entry in
  the API at all. Ship both PNGs (~17KB total) inside the desktop
  bundle so the wallet always renders a recognizable token icon for
  the network's two native tokens, with no external image dependency.

### Changed
- **Outgoing-transaction cancellations are surfaced calmly.** When a
  user dismisses the PIN re-prompt, the send dialog shows a localized
  "Transaction cancelled." message instead of treating it as an error.
- **`parseDecimalToAtomic` now uses BigInt for the intermediate
  concatenation.** Previous `Number(intPart + fracPart)` silently
  overflowed `Number.MAX_SAFE_INTEGER` for high-precision assets at
  very large amounts. The function still returns `number` (the Klever
  node API accepts JS numbers), but the parse step no longer drops
  precision before that boundary.

### Fixed
- **Video playback in chat + news uses a fallback when the codec is
  missing.** On WebKitGTK without `gstreamer1.0-libav`, an inline
  `<video>` element loads the file but can't decode the bitstream —
  resulting in a black rectangle with no controls. New
  `<VideoAttachment>` component listens for the underlying `error`
  event and swaps to a "🎬 *filename*" download link so users get a
  useful action instead of a silent failure. The real fix is still
  installing the GStreamer plugin set
  (`sudo apt install gstreamer1.0-libav gstreamer1.0-plugins-{good,bad,ugly}`),
  but the fallback ensures the app degrades gracefully on systems
  without it.
- **Inline-video CSS** for `.news-attachment-video`,
  `.detail-attachment-video`, and `.comment-attachment-video` matches
  the sibling image classes — videos no longer render at unconstrained
  browser-default width and blow out their cards.
- **Attachment filenames are now sanitized at every display site.**
  Routed `att.filename` through a centralized `safeAttachmentName()`
  helper that strips Unicode bidi / control codepoints (using the
  existing `stripBidi()` from `sanitize.ts`). Applied to the file-link
  text in news / news-detail, the modern attachment-preview chips in
  chat + DM, the file-list label in `FormattedText`, the MediaUpload
  preview names, and the `download=` attribute + visible name in
  `VideoAttachment`. Prevents a hostile uploader from visually
  reversing a filename or confusing the browser's download hint.
- **Optimistic reply_to hex is now strictly validated.** The
  `buildOptimisticChatPayload` helper used to silently parse
  malformed hex (odd length, non-hex chars) into a corrupt
  `target_id`; now requires `/^[0-9a-fA-F]+$/` and even length, and
  drops `reply_to` cleanly otherwise. Optimistic-only, but a small
  hardening against client-side state corruption.
- **`<VideoAttachment>` resets its failure state when `src` changes.**
  Previously, a reused component slot would stay in the
  download-link fallback after the parent swapped to a new video.
- **News-post edit pre-load now keeps the Save button disabled until
  the existing post is loaded.** If the load fetch fails, `loaded()`
  stays false and an error is shown — preventing a user from
  accidentally clobbering the post with an empty form (which the SDK
  would otherwise serialize as "no attachments / no title / no tags"
  and the L2 node would write into storage).
- **News-post edit now preserves the title and attachments.** Editing a
  post that included images/videos would silently drop them — the
  Compose view hid the MediaUpload control in edit mode and the
  `editNews` envelope didn't carry attachments, so when the L2 node
  rewrote the stored payload with the edit envelope's contents, every
  attachment disappeared. Fixes: (a) preload attachments from the
  existing post in `onMount`, (b) show MediaUpload in edit mode with
  the pre-filled list, (c) pass `attachments` through `client.editNews`
  to the SDK envelope (requires @ogmara/sdk ≥ 0.17.0), (d) block the
  submit button until the pre-load finishes so the user can't
  accidentally clobber the post by saving a half-loaded form.
- **Chat message edit now preserves attachments in the optimistic
  bubble** (already fixed earlier in this release via
  `rewriteContentInPayload`; the news fix is the matching pattern for
  the news edit flow).
- **Chat header search now actually works.** The magnifying-glass icon
  in a channel's top bar was a no-op — clicking it did nothing. It now
  toggles an inline search input that replaces the channel title, and
  the message list filters by case-insensitive substring against the
  decoded payload content. Esc or the ✕ button closes search.
- **Slim global title bar on Modern style (Telegram-style).** Previously
  the min/max/close icons floated over the top-right corner, which
  forced every page header to reserve 132px of right-padding to avoid
  collision and ended up at different y-offsets across views. A new
  full-width `.title-bar` strip (36px) now sits at the very top of
  `.app-layout` on Modern, owning the drag region and the window
  controls. Every view's own header sits below it at the same
  y-offset, so the search icon in chat, the Receive button in
  Portfolio, and equivalent action buttons in other views all align
  horizontally. Chat channel-bar and Portfolio header also got a 56px
  min-height so they read as substantial bars regardless of content.
- **Per-row "Send" button shape under the Modern design style.** The
  modern stylesheet applies `border-radius: var(--radius-full)` to
  every `.send-btn` (intended for the chat composer's circular send
  icon). The portfolio's per-row Send button was inheriting that and
  collapsing to a tiny circle. Renamed it to `.token-send-btn` so the
  global rule no longer applies, and gave it a proper pill shape with
  hover lift to match the rest of the modern design.
- **Fiat prices now display on every network, not only mainnet.** The
  previous testnet gate hid the entire fiat column on testnet, which
  made it hard to verify the feature on a dev wallet. Prices now show
  for any asset bitcoin.me knows about regardless of network; testnet
  tokens that have no match simply show "—" in the Value column.
- **Idle-lock no longer leaves a stale PIN-confirm modal on screen.**
  `vaultLock()` now rejects every pending tx-confirmation request, so a
  modal that was open when the inactivity timer fired is cleanly
  disposed before the lock screen takes over.
- **Removed unused `vaultWipe` import in WalletView** — dead since
  disconnect flow was unified into `auth.ts`.

## [1.18.2] - 2026-05-13

### Fixed
- **Empty sidebar after fresh install / cleared app data.** The
  joined-channel filter is stored as `ogmara_joined_channels` and gates
  which channels appear in the sidebar list. The first-time migration
  only seeded the default `ogmara` channel — networks without that
  channel ended up with a permanently empty sidebar even though the API
  returned a full catalog. Direct navigation to `/chat/<id>` still
  worked because routing isn't gated by the filter. Fix: on the first
  migration after install / storage clear, seed the joined set with
  every channel the API returns. Subsequent syncs continue to
  auto-add private channels only.

## [1.18.1] - 2026-05-12

### Fixed
- **Channel-type dropdown unreadable in Linux Tauri build.** The native
  `<select>` element in the "Create Channel" form was being rendered by
  WebKitGTK with system colors (white background + grey text) instead
  of the form's `--color-bg-tertiary` + primary-text tokens, making the
  selected option illegible in dark mode. Strip native chrome with
  `appearance: none` and paint our own SVG chevron so the field matches
  the rest of the form. Style `<option>` for the dropdown popup too —
  honoured by most webviews (the popup panel is OS-controlled but
  background/color usually apply).

## [1.18.0] - 2026-05-12

### Added
- **Highlighted message bubbles for @-mentions.** Chat messages whose
  payload `mentions[]` contains the viewer's wallet address now render
  with a strongly tinted accent background, a thicker accent border, a
  3-px accent stripe on the left (via `::before`), and a soft outer
  glow shadow — unmistakable even when the bubble sits flush with the
  avatar column. Classic mode also gets a left-border accent stripe. A
  hover tooltip (`You were mentioned`) labels the highlight. Skips own
  messages, deleted/muted messages, and unauthenticated views.
  Light/dark-theme aware via `color-mix()` over existing CSS tokens.
- **Inline `@username` mentions colorized.** `FormattedText` now
  matches `@klv1<bech32>` and `@<DisplayName>` tokens in message
  content alongside hashtags, rendering each as an accent-tinted pill.
  `@klv1…` pills are clickable (navigate to user profile);
  display-name pills are visual-only because the resolved address
  isn't recoverable from the text alone — the canonical address lives
  in `payload.mentions[]`. Picks up automatically inside chat
  messages, news posts, and comments.
- **Sidebar `@` indicator on channels with unread mentions.** The
  channel list (Classic and Modern) shows a small amber `@` badge
  next to the unread count for any channel that contains at least
  one unread message in which the viewer was @-mentioned. Counts
  come from `getUnreadCounts().mentions` (l2-node ≥ v0.33.0); older
  nodes simply show no indicator.
- **Share links for news posts and chat messages.**
  - News post **Share button** in the detail-view action bar and a
    small 🔗 share icon on each news feed card. Copies
    `https://ogmara.org/app/#/news/<msg_id>` to clipboard.
  - Chat message **"Copy link to message"** entry in the right-click
    context menu. Copies
    `https://ogmara.org/app/#/chat/<channel_id>?msg=<msg_id>`.
  - **Deep-link consumer in `ChatView`.** When the URL carries
    `?msg=<hex>`, scrolls to and momentarily highlights the target
    message. Auto-paginates older history up to 3 times if the
    message isn't on the initial page before falling back to a
    "Message not found" toast.
  - Share base is hardcoded to `https://ogmara.org/app` so recipients
    get a working URL — Tauri's own `tauri://` origin is unshareable.
  - Uses the webview's `navigator.clipboard.writeText` with a
    `document.execCommand('copy')` fallback.

### Changed
- `lib/payload.ts` exposes a new `getPayloadMentions(payload)` helper
  shared by ChatView's mention-highlight check.
- `i18n` keys added to all 7 locales (EN / DE / ES / PT / JA / ZH / RU):
  `share`, `share_news_link`, `share_message_link`, `share_link_copied`,
  `share_link_failed`, `share_link_unavailable`, `chat_mention_you`,
  `sidebar_mentioned_here`.

## [1.17.3] - 2026-05-11

### Fixed
- **Regression from v1.17.2: opening a sidebar context menu in Modern
  broke the main window layout.** When v1.17.2 moved the menus out of
  the classic-fallback `<aside>` into a shared helper, it didn't move
  the `.channel-context-menu` / `.context-menu-item` CSS rules — those
  still lived inside the classic aside's `<style>` block, which never
  renders in Modern. With no `position: fixed` and no `display: block`
  on items, the menu became a flex child of `.app-body`, consumed
  layout space, and pushed the main content into a narrow column on
  the right with the menu items strung horizontally across the top.
  Co-located the needed CSS rules inside `sharedContextMenus()` via
  an inline `<style>` so they always apply, regardless of which style
  is active.

## [1.17.2] - 2026-05-11

### Fixed
- **Modern sidebar: right-click context menu missing.** The two `<Show>`
  blocks rendering the channel menu (mark-read / settings / leave /
  delete) and the member menu (profile / kick / ban / promote / demote)
  lived inside the *classic* fallback `<aside>` in `Sidebar.tsx`, so the
  Modern style wired up the `onContextMenu` handler but no menu UI ever
  mounted — leaving Modern users with no way to leave or delete a
  channel, or to moderate members. Extracted both `<Show>` blocks into a
  `sharedContextMenus()` helper rendered at the top level of the
  component, so both styles get them.
- **Optimistic messages render as empty bubbles in public channels.**
  `tryDecodeBase64Payload` in `payload.ts` ran `atob()` on plain text;
  any string using only base64-valid characters (e.g. `"Hello"`)
  succeeds with garbage bytes, the subsequent msgpack decode then fails
  into `{ content: '' }`, and the caller's `?.content ?? payload`
  returned the empty string (because `??` only triggers on
  null/undefined). Users saw a bubble with only a timestamp until they
  left and re-entered the channel. **Fixed** by returning `null` from
  `tryDecodeBase64Payload` when the decode yields no recognizable
  payload fields, so callers fall back to treating the string as the
  literal content.
- **Edit message via right-click silently failed.** A side effect of
  the empty-bubble bug above: `startEdit` prefilled the composer with
  `getPayloadContent(payload)` which returned `''`; clicking Send hit
  `handleEdit`'s `if (!newContent) return` and bailed without any
  user-facing signal. The payload fix resolves the root cause.
  `handleEdit` now also surfaces errors to the existing `sendError`
  banner (and `console.error`) instead of just `console.warn`,
  matching the `handleSend` error pattern.
- **"Copy channel invite link" produced a localhost URL.**
  `ChannelSettingsView` built the join URL from
  `${window.location.origin}/app/#/join/<id>`. In the Tauri shell that
  origin is `http://localhost:1420` (dev) or `tauri://localhost`
  (production), neither of which is shareable. Hardcoded the canonical
  public host `https://ogmara.org` for the desktop build so the same
  URL works for any recipient.

## [1.17.1] - 2026-05-07

### Fixed
- **CI builds for macOS / Windows / Linux installers were failing on
  every tag since v1.16.0** with `npm ci` rejecting the lockfile:
  `lock file's postcss@8.5.8 does not satisfy postcss@8.5.14`. The
  `package.json` `overrides` block correctly pinned `postcss >=8.5.10`,
  but `package-lock.json` was never regenerated, so the strict `npm ci`
  in the GitHub Actions workflow rejected the mismatch and aborted
  before any build started. Lockfile regenerated; v1.17.0's features
  ship as v1.17.1 since v1.17.0 produced no installers.

## [1.17.0] - 2026-05-07

### Changed
- **Dynamic, unread-aware message loading** — channels no longer fetch
  a fixed 200 messages on every switch. Initial fetch is `clamp(50,
  unreadCount + 20, 200)`, so a channel with 120 unread messages
  loads 140 (all unread plus 20 lines of context above the divider),
  while a quiet channel loads only 50. Older history is fetched on
  scroll-to-top in 50-message pages, with viewport position
  preserved across the prepend so the user stays anchored. Eliminates
  the multi-second freeze on rapid channel switching, especially in
  high-traffic channels.

### Performance
- **Cancel in-flight fetches on channel switch** — the messages
  resource now wires an `AbortController` so requests for a previous
  channel are aborted when the user clicks a new one. Prevents
  out-of-order state updates and reduces wasted network/CPU.
- **Cache per-channel role lookup** — `getChannelMembers({limit:200})`
  was firing on every channel open just to determine the viewer's
  role for permission gating. Now cached in-memory for 30 s keyed by
  `channelId+walletAddress`. Removes one full-fan-out request per
  switch on cache hit.
- **Break the profile-resolver feedback loop** — the effect that
  resolves author profiles read `profiles().has(addr)` and also
  called `setProfiles()` from inside its own `.then()` handler,
  causing the effect to re-run on every individual resolution
  — O(N²) on author count per channel switch. The read is now
  wrapped in `untrack()` so the effect only re-runs when
  `allMessages()` changes.
- **Defer `markChannelRead` to a microtask** — the read marker no
  longer shares a frame with the channel-switch click handler.
- Incremental poll fetch trimmed from 200 → 50 messages.

## [1.16.1] - 2026-05-07

### Fixed
- **News Feed "New Post" button hidden under window controls** —
  v1.16.0 added the floating window-controls strip in Modern, but only
  the chat / DM / news-detail headers got the 132px right-padding to
  avoid the overlap. The News Feed (`.news-header`) and other
  page-level `<h2>` titles (search, bookmarks, notifications,
  settings, wallet, compose) didn't, so any right-aligned button or
  element on those pages sat under the strip. Extended the CSS rule
  in `App.tsx` to cover all of them.
- **Search results omitted users** — desktop `SearchView` only queried
  `listNews()` and `listChannels()`. Now also calls
  `client.searchUsers(query, 20)` (from `@ogmara/sdk` v0.15.0+) and
  renders a "Users" results section above channels with avatar,
  display name, verified checkmark, and truncated address. Click
  navigates to the user profile page. Skipped for `#hashtag` queries.

## [1.16.0] - 2026-05-06

Modern design refresh + read-only / broadcast channels + `@`-mention
autocomplete + sidebar minimum-width fix. Pairs with `l2-node` v0.32.0,
`@ogmara/sdk` v0.15.0, `@ogmara/sdk-rust` v0.5.0. Brings desktop to
feature parity with web v0.30.0.

### Added (Phase 2 — `@`-mention autocomplete)
- **`MentionPopover` component** (`src/components/MentionPopover.tsx`,
  copied verbatim from web). Telegram-style picker that opens when the
  cursor enters a fresh `@<prefix>` token. 150ms debounced server
  search, 30s in-memory cache, ↑/↓/Enter/Tab/Esc keyboard nav, ARIA
  listbox. On select, replaces `@<prefix>` with `@<DisplayName>` and
  pushes the resolved `klv1...` into `pendingMentions`.
- **Wired into `ChatView` chat composer** — same pattern as web.
  Modern + Legacy textareas share the `inputRef` so a single popover
  serves both. `pendingMentions` merged with raw `@klv1...` regex on
  send.
- **Wired into `NewsDetailView` comment composer** — passes merged
  mentions to `client.postComment(..., { mentions })`.
- **3 new i18n keys** in all 7 locales (en, de, es, pt, ja, zh, ru):
  `mention_no_results`, `mention_popover_label`, `user_verified`.

### Fixed (Bug 1 — sidebar minimum width)
- **`SIDEBAR_MIN_W` bumped 200 → 280** in `components/Sidebar.tsx`. At
  200px the Modern header (`burger + search input + bell`) was so
  cramped that the right pane appeared to overlap the sidebar's
  search bar. 280px matches Telegram desktop's minimum and keeps every
  header control fully visible. Existing users with `ogmara.sidebarWidth=200`
  saved auto-bump to 280 on next load via the existing
  `Math.max(SIDEBAR_MIN_W, …)` guard — no migration needed.

### Fixed (Bug 3 — Modern hides the close-to-tray X)
- **Floating window-controls strip** added in `App.tsx` for Modern
  style. Modern hides the entire Toolbar (which carried the
  minimize/maximize/close buttons in Classic + Glassmorphism), so the
  Tauri window had no way to be minimized to the tray, maximized, or
  closed unless the user invoked the system menu. The new strip
  renders fixed in the top-right corner with the same icons as the
  Toolbar's window-controls block. Hidden below 768px viewport because
  Tauri WebView on mobile doesn't expose a desktop window anyway.
- **Channel-bar right-padding 132px** added in Modern non-mobile so
  the right-pane header's action icons (channel search, dot-menu)
  don't get covered by the floating window-controls strip. Same
  treatment applied to `.dm-header` and `.news-detail-header` for
  consistency. Padding scales with the strip's width (3 buttons × 36px
  + 24px gap).

### Fixed (smoke-test bugs from 2026-05-07 round)
- **`@`-mention popover never opened** — same SolidJS ref-timing bug
  fixed in web v0.30.1. `MentionPopover.textareaRef` is now an
  accessor; `ChatView` and `NewsDetailView` use signal-backed refs
  (`createSignal<HTMLTextAreaElement>()` + `ref={(el) => setRef(el)}`)
  so the popover's effect re-runs once the textarea mounts.
- **Sidebar minimum width** bumped 280 → 360. 320 was an interim value
  that still left the bell button flush against the right divider —
  and because the 1px border between sidebar and right pane is barely
  visible against the similar dark-blue backgrounds, users perceived
  the bell as overlapping into the main pane even when it structurally
  wasn't. 360px gives the bell ~28px of clear space from the divider
  and reads as proper visual separation. Also added 4px extra
  right-padding on `.sidebar-header` so the bell sits inset rather
  than flush.

### Notes
- DM and `ComposeView` (news posts) composers are NOT wired —
  `DirectMessage` payloads are end-to-end encrypted (no plaintext
  mentions field) and `NewsPostPayload` doesn't have a `mentions` field
  per protocol spec §3.5. Those would require a wire-format extension.

### Stage B + C (this commit)

#### Components
- **`src/App.tsx`** — Modern toolbar wrap (`<Show when={!isModernStyle()}>`),
  `.net-bar` slot wired with `isLoading`/`slowLoading` from
  `lib/network-activity`, `bodyClass()` derived signal handling
  `mobile-list-open` / `mobile-detail-open` for the one-pane mobile flow,
  Modern global mobile back button. All vault/lock/PIN/tray flows
  preserved verbatim. `DeviceMappingBanner` deliberately omitted per scope.
- **`src/components/Sidebar.tsx`** — full port of web's Sidebar (1166 lines
  vs prior 828). Tabbed sidebar (Chat/News/Messages), DM preview rows,
  channel avatars, modern member list, theme toggle, disconnect button.
  Tray-badge integration preserved: `pollData` still calls
  `updateTrayBadge(channelTotal + dmTotal + notifCount)` after web's poll
  block. Existing context menus (channel + member) still work via Solid
  signals; Portal wrapping deferred to a follow-up.
- **`src/pages/ChatView.tsx`** — full port (1322 → 1526 lines). Modern
  bubble layout, scroll-to-bottom FAB, channel header strip, floating
  date label, read-only / broadcast banner, posting-mode-aware composer
  hide. The `wsConnected` polling guard from v1.15.1 is preserved. The
  Tauri clipboard plugin paste fallback (webkit2gtk on Linux) is kept on
  both the Legacy and Modern paste handlers.
- **`src/pages/DmConversationView.tsx`** — verbatim port from web (520 →
  540 lines). Modern bubble layout, mobile back button, profile cache.
- **`src/pages/ChannelSettingsView.tsx`** — verbatim port from web (393 →
  817 lines). Channel avatar upload, member list with profiles,
  posting-mode toggle (Public ⇄ ReadPublic, gated on `can_edit_info`,
  hidden for Private channels and until channel_type is loaded). Pairs
  with `l2-node` v0.31.0 and `@ogmara/sdk` v0.14.0.
- **`src/pages/SettingsView.tsx`** — surgical merge: web's color-scheme
  picker + default-landing-view radio + Modern preview added to the
  Appearance section, while desktop's `CustomTheme` overrides, app lock,
  PIN setup, vault export, and Tauri-invoke `fetch_and_save` /
  `save_export_file` flows are all preserved. Fixed a pre-existing
  `client` undefined ref in the export error handler.
- **`src/pages/NewsDetailView.tsx`** — `goBack()` → `navigate('/news')`
  to match web's explicit return behavior; `goBack` import dropped.

#### Library
- **`src/lib/router.ts`** — bare `/chat` URL now restores the user's
  `lastChannel` setting (matches web's "remember where I left off"
  behavior). Bare hash (`#/`) honors the new `defaultLandingView`
  setting — `news` (default) or `chat`. The desktop-only `token-portfolio`
  route block is preserved.
- **`src/lib/settings.ts`** — added `defaultLandingView: 'chat' | 'news'`
  to the `Settings` type, default `'news'`. Survives settings sync.
- **`src/lib/settings-sync.ts`** — split sync keys into `SYNC_KEYS`
  (JSON-encoded via `getSetting`/`setSetting`) and `RAW_SYNC_KEYS`
  (string-encoded directly in localStorage for `theme`, `designStyle`,
  `colorScheme`). `theme` moved to RAW path; `defaultLandingView` rides
  in SYNC because it goes through `setSetting` already.

#### i18n
- **All 7 locales** (en, de, es, pt, ja, zh, ru) — 57 missing keys per
  locale brought across from web verbatim: channel-avatar UX,
  posting-mode strings, color-scheme labels, sidebar broadcast/private/
  public channel labels, settings_color_scheme, settings_default_landing,
  settings_style_modern, today/yesterday, status_connecting, menu_*
  burger-menu strings, channel_verified. The 5 `device_link_*` keys are
  also included for safety (unused since `DeviceMappingBanner` was not
  ported, but harmless if added later).

### Decisions implemented (per planner Q&A)
- 1: Drop Minimal + Elevated, Modern is default → done in `theme.ts` (B0)
- 2: Default-landing-view setting → done in `SettingsView.tsx` + `router.ts`
- 3: Skip `DeviceMappingBanner` → not ported; `verifyDeviceMapping` /
  `relinkDevice` not added to `auth.ts`
- 4: Stale-nodeUrl migration skipped (desktop already on `node.ogmara.org`)
- 5: `__ogmaraRepair` DevTools helper skipped (tied to skipped repair flow)
- 6: `ogmara.sidebarWidth` key shared with web (no namespace prefix)

### Known follow-ups
- Pre-existing TypeScript errors carried over from web (Channel.logo_cid
  not in SDK type, `addModerator` 3-arg / 2-arg call mismatch, etc.) —
  same set web ships with. To be fixed at the SDK level in a separate PR.
- Smoke test on Linux + Windows tray badge behavior under Modern style
- Audit pipeline (code + security + spec compliance) before tagging
- Pre-commit lint baseline: 45 errors (was 43 before port; net +2 are all
  pre-existing in web).

### Added (foundation only)
- **Modern design style** — added as the new default in `theme.ts`. Existing
  users with `elevated` / `minimal` saved styles silently migrate to `modern`
  on next read. The Modern CSS block (~875 lines) lands in
  `src/styles/design-styles.css` under `[data-style="modern"]`.
- **Color schemes** — six accent palettes (`default`, `amber`, `teal`,
  `violet`, `coral`, `neutral-gray`) configurable in Settings (UI not yet
  wired in this checkpoint). Stored as `ogmara.colorScheme` in localStorage.
- **`src/lib/mobile-nav.ts`** — mobile sidebar↔detail pane state for the
  one-pane mobile layout (768px breakpoint). Verbatim copy from web.
- **`src/lib/network-activity.ts`** — `.net-bar` indicator showing in-flight
  API calls. Patches `window.fetch` and is installed AFTER the Tauri-fetch
  wrapper so it tracks Tauri-routed traffic correctly.
- **`src/styles/chat-view.css`** — Modern chat-view rules (~880 lines), all
  scoped under `[data-style="modern"]`. Imported in `index.tsx`.
- **Color scheme + `.net-bar` rules in `global.css`** — also adds the mobile
  one-pane navigation rules (`.app-body.mobile-list-open`, `.mobile-detail-open`,
  `.content-back-btn`).

### Changed (foundation only)
- **Theme storage:** `DesignStyle` is now `'classic' | 'glassmorphism' |
  'modern'`. The four-style enum (`['glassmorphism', 'elevated', 'minimal',
  'classic']`) is replaced by `['modern', 'glassmorphism', 'classic']`.
  Modern is the default for new users. Existing users who picked `elevated`
  or `minimal` get migrated to `modern` automatically. The `CustomTheme`
  per-token overrides feature is preserved (desktop-specific).
- **Reactive design-style signal:** `currentDesignStyle()` and
  `isModernStyle()` exported for components that need to render Modern
  variants conditionally — these are the building blocks the upcoming
  component merges depend on.

### Fixed
- **WebSocket payload base64 decode (`src/lib/payload.ts`)** — same bug
  that web fixed in v0.27.x. WebSocket messages deliver `payload` as a
  base64 string while API responses deliver bytes; the existing helpers
  short-circuited on strings, so images sent in chat only appeared after
  manually re-clicking the channel. New `tryDecodeBase64Payload()` helper
  base64-decodes and MessagePack-decodes string payloads transparently.
- **Anchor timestamp display (`src/components/StatusBar.tsx`)** — the L2
  node returns `anchoring_since` and `last_anchor_age_seconds` as Unix
  timestamps in seconds (despite the field name), not durations or
  millisecond timestamps. The status bar now multiplies `anchoring_since`
  by 1000 before passing to `new Date()` and computes
  `Date.now()/1000 - lastTs` for `formatAge()`. Also added a `connecting`
  state with a pulsing dot that appears while `networkStats()` is loading.

### Security
- **postcss override** — pinned to `>=8.5.10` in `package.json` `overrides`
  block to address CVE-2026-41305 (transitive dev dep via Vite/tsup; not
  shipped in the desktop bundle, fixed for completeness).

### Known follow-ups (this release is incomplete)
- App.tsx — Modern toolbar wrap, mobile back button, `.app-body` class,
  `.net-bar` slot
- Sidebar.tsx — Modern markup blocks (`<Show when={isModernStyle()}>`),
  tabbed sidebar (Chat/News/Messages), DM preview rows, channel avatars
- ChatView.tsx — Modern bubble layout, scroll-to-bottom FAB, channel header
  strip, floating date label
- ChannelSettingsView.tsx — avatar upload, member list with profiles,
  posting-mode toggle (read-only / broadcast feature)
- DmConversationView.tsx — Modern bubble layout
- SettingsView.tsx — color-scheme picker, default-landing-view setting,
  Modern preview thumbnail
- NewsDetailView.tsx, ChannelJoinView.tsx, NewsView.tsx — minor cleanups
- router.ts — `defaultLandingView` honoring on bare `/chat` route
- settings-sync.ts — `RAW_SYNC_KEYS` covering `theme` / `designStyle` /
  `colorScheme`
- i18n locales — ~50–60 new keys × 7 locales for Modern UI strings and the
  read-only / broadcast feature
- Read-only / broadcast channel UI port (composer hide + banner + sidebar
  📢 icon, paired with `l2-node` v0.31.0 and `@ogmara/sdk` v0.14.0)

### Notes for next session
- Wallet-connect race fix from web v0.27.x is **not applicable** to desktop
  — there's no Klever Extension or K5 flow on desktop, only the built-in
  vault. The `networkReady` Promise is web-only.
- DeviceMappingBanner is **deliberately skipped** on desktop — vault auth
  doesn't need device-to-wallet mapping, and the user confirmed desktop's
  current auth path "is already working pretty fine."
- Stale-nodeUrl migration is **deliberately skipped** — desktop already
  uses `node.ogmara.org`; the web migration was for users with the older
  `ogmara.org` value.

## [1.15.3] - 2026-04-11

### Fixed
- **Klever mainnet provider URLs wrong** — `api.klever.org` and `node.klever.org`
  don't exist. Fixed to `api.mainnet.klever.org` and `node.mainnet.klever.org`,
  matching the testnet URL pattern. This broke wallet registration and on-chain
  transactions on mainnet.

## [1.15.2] - 2026-04-11

### Security
- **Update Vite to 6.4.2** — fixes CVE-2026-39363 (high: arbitrary file read
  via dev server WebSocket) and CVE-2026-39365 (medium: path traversal in
  optimized deps `.map` handling).

## [1.15.1] - 2026-04-11

### Fixed
- **Duplicate messages in chat** — the 15-second poll fallback was fetching
  messages already delivered by WebSocket, causing duplicates due to msg_id
  format differences (byte array vs hex string). Poll now only runs when
  WebSocket is disconnected. Also normalized all msg_id comparisons to
  lowercase hex and added belt-and-suspenders dedup in the allMessages memo.

## [1.15.0] - 2026-04-10

### Added
- **Tray badge with unread count** — system tray icon now shows a numbered
  badge (dark circle with white text) when there are unread messages, DMs,
  or notifications. Badge is rendered via canvas onto the icon image since
  Linux/Windows tray icons have no native badge API.
- **App restore from tray** — when the app is restored from the system tray
  after being minimized, WebSocket reconnects automatically and unread counts
  refresh immediately. No more frozen UI after long minimize periods.
- **Image lightbox** — clicking any image in chat opens it fullscreen at
  original size. Close with Escape, clicking the overlay, or the X button.
- **Wallet reset** — new "Reset Wallet" button on the wallet page when PIN
  unlock fails (e.g., corrupted PIN data). Wipes the encrypted vault so the
  user can re-import their private key. Requires confirmation.
- i18n translations for wallet reset in all 7 languages.

### Fixed
- **Duplicate messages in chat** — messages from WebSocket and poll were added
  to localMessages without checking if they already existed in the API resource.
  Now both handlers check against API messages before adding.
- **Context menu clipped by sidebar** — right-click menus on channels/members
  were hidden behind the sidebar's `overflow-y: auto`. Now rendered via SolidJS
  `<Portal>` directly on document.body.
- **PIN removal error** — "must be an instance of CryptoKey" caused by webkit2gtk
  rejecting `Uint8Array.buffer` (ArrayBufferLike). Fixed with `.buffer.slice()`
  to create clean ArrayBuffer instances for SubtleCrypto operations.
- **Tray label on Linux** — removed tray `title` that some DEs displayed as
  text below the icon. Tooltip set to "Ogmara Desktop".

## [1.14.0] - 2026-04-06

### Added
- **Design style system** — four selectable visual themes: Glassmorphism (default),
  Elevated Cards, Clean Minimal, and Classic (original). Each style changes the
  visual language (border-radius, shadows, effects, depth) independently from
  the light/dark color theme.
- **Glassmorphism style** — frosted glass panels with `backdrop-filter: blur()`,
  animated gradient background blobs, glow accents on buttons and badges.
- **Elevated Cards style** — layered drop shadows for depth hierarchy, bold
  gradient buttons, cards lift on hover, accent left-border on active sidebar items.
- **Clean Minimal style** — pill-shaped navigation and badges, asymmetric message
  bubble corners (Signal/Telegram-inspired), date separators as centered pills,
  round send button, thinner scrollbars.
- **Classic style** — preserves the original flat design for users who prefer it.
- Design style picker in Settings with visual preview thumbnails for each style.
- Light theme adjustments for all design styles (glass tints, shadow weights,
  bubble colors adapt to light mode).
- i18n translations for design style names in all 7 languages.

## [1.13.1] - 2026-04-06

### Fixed
- New users no longer see all public channels on first load — only the default
  "ogmara" channel is shown. Other channels appear after joining via Search.
- Anonymous users can now join and view public channels without connecting a
  wallet. Only private channels require authentication.

## [1.13.0] - 2026-04-05

### Added
- **Clipboard paste for images** — screenshots pasted into chat are now uploaded
  via Tauri clipboard plugin (`tauri-plugin-clipboard-manager`). Webkit2gtk
  doesn't support web clipboard API, so RGBA pixels are read via plugin,
  converted to PNG via canvas, then uploaded to IPFS.
- **Native file export** — account data export uses Rust-side HTTP fetch (`ureq`)
  and native save dialog (`tauri-plugin-dialog`). Bypasses Tauri HTTP plugin
  limitations with large response bodies and webkit2gtk blob URL restrictions.
- **SVG inline rendering** — SVG images now display inline in chat messages
  (rendered via safe `<img>` tag, no script execution).
- **Cross-platform URL opening** — `open_url` Rust command supports Linux
  (`xdg-open`), macOS (`open`), and Windows (`cmd /C start`).

### Fixed
- **Transaction nonce errors** — Klever API returns lowercase `nonce` field,
  code was reading PascalCase `Nonce` (silently defaulting to 0). Now checks
  both casings. Added local nonce cache for consecutive TXs within the 4-second
  API indexing window.
- **File uploads failing** — Tauri HTTP plugin can't serialize `Blob`/`File` in
  `FormData`. Global fetch override now manually builds multipart body as raw
  `Uint8Array` for FormData requests.
- **Images not showing inline after send** — optimistic messages now carry
  `_attachments` so uploaded images render immediately without re-entering
  the channel.
- **Chat FOUC on channel open** — messages container hidden (`opacity: 0`)
  until initial layout and scroll position are set, preventing flash of
  left-aligned messages before own-message styling applies.
- **Scroll to latest on channel open** — improved scroll timing with double
  rAF + dual timeouts for reliable positioning in webkit2gtk.
- **Data export error** — "The string did not match the expected pattern" from
  webkit2gtk rejecting blob URLs and Tauri HTTP plugin failing on large
  response bodies. Replaced with Rust-native HTTP fetch + file write.
- **Explorer links not opening** — replaced `<a target="_blank">` (dead on
  webkit2gtk) with Rust `open_url` command using system browser.
- **TX confirmation colors** — success/error messages in send dialog now use
  theme-aware colors instead of hard-coded backgrounds.

## [1.12.0] - 2026-04-05

### Added
- **Token Portfolio page** — new "Wallet" sidebar menu showing all token balances
  (KLV + all KDA tokens) with token logos, names, and precision-aware formatting.
  Fetches balances from Klever API, displays frozen amounts, and links to
  Kleverscan explorer for each asset.
- **Send tokens** — modal dialog to transfer any token (KLV or KDA) to another
  klv1... address. Includes MAX button, input validation (invalid address,
  self-send, insufficient balance, zero amount), and explorer link for
  the broadcast transaction.
- **Token metadata resolution** — automatically fetches token name and logo from
  Klever API for non-KLV assets. Displays placeholder icon with first letter
  when logo is unavailable.
- **Open URLs in system browser** — custom Rust command using `xdg-open` for
  reliable external link opening on Linux (Tauri shell plugin doesn't work
  reliably on webkit2gtk).
- **i18n** — 21 new translation keys across all 7 languages (EN, DE, ES, PT,
  JA, ZH, RU) for wallet portfolio, send dialog, and validation messages.

### Fixed
- **Transaction nonce error** — Klever API returns lowercase `nonce` field but
  code read PascalCase `Nonce`, silently falling back to 0. Now checks both
  casings. Also tracks locally used nonces to handle consecutive TXs within
  the 4-second API indexing window.
- **Explorer links not opening** — `target="_blank"` and Tauri shell plugin
  silently fail on Linux/webkit2gtk. Replaced with custom `open_url` Rust
  command that calls `xdg-open` directly.
- **TX confirmation unreadable colors** — success/error messages in send dialog
  now use theme-aware colors (`--color-bg-tertiary` background with colored
  border) instead of hard-coded green/red backgrounds.

### Security
- **Amount precision** — token amounts parsed via string math (no float
  multiplication) to prevent precision loss on large balances
- **Address validation** — full bech32 regex `/^klv1[a-z0-9]{58}$/`
- **Logo URL sanitization** — only `https://` URLs rendered, prevents tracking
- **Unicode spoofing prevention** — control chars and RTL overrides stripped
  from token names
- **URL path injection** — `encodeURIComponent` on all API-sourced URL segments

## [1.11.0] - 2026-04-05

### Fixed
- **On-chain TX signing working** — discovered the correct Klever signing flow:
  1. Build TX via `/transaction/send` (flat contract format with `contractType`)
  2. Get hash via `/transaction/decode`
  3. Sign hex-decoded raw hash bytes (32 bytes) with raw Ed25519 (NOT UTF-8 string, NOT Klever message prefix)
  4. Broadcast with base64-encoded signature in PascalCase `Signature` field
- **Verified badge updates immediately** — profile cache is invalidated after
  on-chain registration so the checkmark appears without restart
- Removed debug output from TX error messages
- User-friendly TX error messages with i18n in all 7 languages (insufficient
  balance, no account, nonce error, signature error, SC error)

## [1.10.0] - 2026-04-05

### Fixed
- **Wallet not connecting after PIN unlock** — `vaultInit()` returned null for
  encrypted vaults even when the signer was already loaded by
  `vaultUnlockWithPin()`. Now checks for cached signer first.
- **Reconnect button on Wallet page** — shows inline PIN input for encrypted
  vaults. Falls back to raw `initAuth()` first, then PIN prompt if encrypted.
- **Missing translations** — added `wallet_existing`, `wallet_existing_desc`,
  `wallet_reconnect` to all 7 languages. Updated `pin_setup_desc` to clarify
  6 is the minimum, not max.
- **Select dropdown white on Linux** — added `appearance: none` with custom
  SVG chevron to override webkit2gtk native select styling.

## [1.9.0] - 2026-04-05

### Changed
- **Replaced OS keyring with file-based secure store** — the `keyring` crate
  (gnome-keyring/kwallet) on Linux is often session-scoped and doesn't persist
  across reboots or when the secret service daemon isn't running. Vault data is
  now stored in `~/.local/share/org.ogmara.desktop/.secure-store.json`. When
  PIN is enabled, the private key is still encrypted with AES-256-GCM — the
  file just stores the encrypted ciphertext, not raw keys.
- Replaced `keyring` crate dependency with `dirs` crate for app data paths

### Fixed
- **Wallet page shows "Reconnect" option** — added loading state so the vault
  check completes before showing create/import. Previously the async check
  started as `false` and the create section rendered immediately.
- **PIN setup auto-focus** — cursor now moves to the confirm input automatically
- **PIN encryption verification** — retries read-back with delays, falls back
  to in-memory verification if keyring/file store reads are delayed
- Missing `settings_wallet_warning` translation in all 7 languages

## [1.8.0] - 2026-04-05

### Added
- **PIN setup prompt after wallet creation** — when a wallet is created or
  imported, a modal recommends setting up a PIN for security. User can set up
  PIN immediately or decline with "Maybe Later".
- **Security section in Settings** — users who declined the initial PIN prompt
  can set up a PIN anytime from Settings > Security. Shows:
  - PIN enable/disable toggle with current status
  - Auto-lock timeout selector (1 min to 1 hour)
  - Remove PIN option (requires current PIN)
  - Warning when PIN is not set

### Security
- Unprotected wallet warning displayed in Settings when no PIN is set
- PIN removal requires entering the current PIN (prevents unauthorized changes)

## [1.7.0] - 2026-04-05

### Fixed
- **Wallet not reconnecting after restart** — if localStorage was cleared
  (Tauri dev restart, cache clear) but the OS keyring still had the private
  key, the app showed "Create Wallet" instead of connecting. Now treats the
  OS keyring as source of truth: if a key exists, it's automatically
  recognized as a built-in wallet and localStorage settings are restored.

## [1.6.0] - 2026-04-05

### Fixed
- **Duplicate messages in chat** — `localMessages` was not cleared when
  navigating away and back to the same channel. Now always cleared when the
  channel resource fetcher runs, preventing stale WS/poll messages from
  duplicating with fresh API results.
- **Horizontal overflow on long messages** — added `overflow-wrap: break-word`
  and `word-break: break-word` to message bubbles. Long addresses and URLs
  now wrap instead of expanding the chat area horizontally. Also added
  `overflow-x: hidden` to the messages container.
- **Scroll to last-read position** — improved initial scroll timing for
  Tauri/webkit2gtk using double `requestAnimationFrame` + `setTimeout` to
  ensure DOM is fully rendered before scrolling to the unread divider.
- **@noble/ed25519 async API not found** — stale system-level `~/node_modules`
  had v1.x without `getPublicKeyAsync`/`signAsync`. Fixed with Vite
  `resolve.alias` to pin the correct v2.3.0 from local `node_modules`.

## [1.5.0] - 2026-04-05

### Fixed
- **Window dragging** — `data-tauri-drag-region` CSS attribute doesn't work on
  Linux/webkit2gtk. Replaced with explicit `getCurrentWindow().startDragging()`
  API call on a dedicated drag handle div.
- **Window controls (minimize/maximize/close) not working** — missing Tauri
  capability permissions (`core:window:allow-close`, `allow-minimize`,
  `allow-toggle-maximize`, `allow-start-dragging`, etc.). All window API calls
  were silently denied without these.
- **Dynamic imports replaced with static** — `await import('@tauri-apps/api/window')`
  was unreliable in Tauri's webview. Now uses static `import { getCurrentWindow }`
  called once at module load.
- **Window state plugin no longer overrides decorations** — excluded `DECORATIONS`
  and `FULLSCREEN` from save/restore flags so the custom title bar is always used.

## [1.4.0] - 2026-04-05

### Added
- **Custom frameless window** — removed OS window decorations (`decorations: false`),
  replaced with custom title bar matching the app's dark theme. Window controls
  (minimize, maximize, close) integrated into the toolbar with hover effects.
  Close button highlights red on hover (Windows-style convention).
- **Ogmara logo in title bar** — SVG monogram icon next to the brand name
- **Double-click title bar to maximize** — standard desktop behavior via
  `data-tauri-drag-region`

### Changed
- Toolbar height reduced from 48px to 40px for a tighter, more native feel
- Window control buttons use the app's color scheme instead of OS chrome

## [1.3.0] - 2026-04-05

### Fixed
- **Window position restored on tray restore** — saves position in a Mutex
  before hiding to tray, restores it explicitly on show. Linux window managers
  don't always preserve position for hidden windows.
- **Tray icon visible on Linux** — set icon explicitly via `TrayIconBuilder`
  using the app's default window icon. Previous config relied on `tauri.conf.json`
  path which Linux doesn't always pick up.
- **Fetch override scoped to external URLs only** — the v1.2.0 global fetch
  override broke internal resource loading (blank white page). Now only routes
  `https://` URLs through Tauri's HTTP plugin; local requests use native fetch.

## [1.2.0] - 2026-04-05

### Fixed
- **News feed loading** — root cause was CORS: Tauri's webview origin is not
  allowed by the L2 node's CORS policy. Fixed by adding `tauri-plugin-http`
  which overrides global `fetch` with a system-level HTTP client that bypasses
  webview CORS restrictions. All API calls now go through the Tauri backend.
- **Window state persistence** — the close-to-tray handler prevented the window
  from actually closing, so the window-state plugin never saved. Now explicitly
  calls `save_window_state()` before hiding to tray.

### Added
- `tauri-plugin-http` dependency (Rust + JS) for CORS-free HTTP requests
- HTTP permissions in Tauri capabilities for `https://*` and `http://localhost:*`

## [1.1.0] - 2026-04-05

### Changed
- Removed duplicate Chat/News/Messages navigation from toolbar header (already
  in sidebar — cleaner standalone desktop look)
- Renamed "News" to "News Feed" in sidebar navigation
- Fixed form controls (select, input) to match dark/light theme — native
  dropdowns no longer render with white background
- Permissive CSP for initial release — tighten after confirming all connections
  work across environments
- System tray icon: disabled `iconAsTemplate` (macOS-only), use 32x32 icon
  for Linux visibility
- Window state plugin: persist position, size, and maximized state with
  `StateFlags::all()`
- Added window-state permissions to Tauri capabilities

### Fixed
- News feed: added visible error state and loading indicator for debugging
- WebSocket now starts even without a wallet (was skipped in no-wallet path)
- Added error logging to news feed API calls

## [1.0.0] - 2026-04-05

### Added
- **Full feature parity with web app** — all 16 views, 10 components, complete
  chat, news, DMs, channels, profiles, search, bookmarks, notifications
- **Standalone Klever wallet** — built-in transaction building, signing, and
  broadcasting. No browser extension or K5 wallet needed. Supports: user
  registration, channel creation, tipping, device delegation, governance voting
- **Hash-based router** — full navigation with 16+ routes matching the web app
- **Theme customization** — dark/light/system + custom accent, background, and
  text colors via color pickers in Settings
- **Native desktop notifications** — triggered from WebSocket events (mentions,
  DMs, replies) via Tauri notification plugin
- **7 languages** — EN, DE, ES, PT, JA, ZH, RU (274 translation keys each)
- **Complete SDK integration** — OgmaraClient API, WebSocket real-time messaging,
  MessagePack payload decoding, profile caching, settings sync
- **Channel features** — create (on-chain + private), join, settings, admin,
  moderator management, member lists, pinned messages
- **News features** — feed, compose, reactions, reposts, bookmarks, tipping,
  comments, hashtag search
- **DM features** — conversation list, threaded messages, media attachments
- **User profiles** — display name, bio, avatar upload, follow/unfollow,
  on-chain verification badge
- **Media upload** — IPFS-based file attachments with thumbnails
- **Node management** — node selector with ping measurements, anchor badges,
  custom node URL, failover support
- **Settings sync** — encrypted upload/download of settings via L2 node (HKDF +
  AES-256-GCM)
- **Account data export** — JSON download of all user data

### Changed
- Upgraded from placeholder views to full functional UI
- Auth module expanded with `AuthStatus`, `isRegistered`, `checkRegistrationStatus`
- i18n upgraded from 50 inline keys (3 languages) to 274 keys (7 languages) with
  separate locale JSON files
- CSS redesigned with full design token system (spacing, fonts, radii, colors)

### Security
- Standalone wallet never exposes private keys — all signing happens through
  vault's WalletSigner
- On-chain operations use the same Ed25519 + Keccak-256 signing as the Klever
  ecosystem
- CSP expanded to allow connections to Klever APIs and IPFS gateways while
  maintaining security boundaries

## [0.6.0] - 2026-04-01

### Added
- **Auth module with device-to-wallet identity mapping** (Phase 8) — new
  `lib/auth.ts` with Solid.js signals for wallet state. Supports built-in wallet
  and Klever Extension connection with L2 device registration. Claim signed via
  extension, submitted to node, cached in localStorage. `deviceMappingFailed`
  signal for UI error feedback. `walletAddress` restored from localStorage on
  app startup.

## [0.5.0] - 2026-03-31

### Added

- **i18n** — Russian language (Русский) with all 50 translation keys (navigation, lock screen, PIN setup, settings, wallet, engagement, channel admin, node selection)

## [0.4.0] - 2026-03-30

### Added
- **Message Formatting** — i18n keys for node selection and custom node input
- **Default Node** — changed from localhost to node.ogmara.org
- **Node Selection** — i18n keys for node selector UI (en + de)

## [0.3.0] - 2026-03-30

### Added
- **Bookmarks View** — new navigation tab for saved posts
- **News Engagement** — reaction emoji hints, repost and bookmark labels in news placeholder
- **i18n** — 15+ new keys for engagement/admin features in both English and German
- **Channel Admin** — i18n keys for members, pins, moderators, kick, ban, invite

## [0.2.0] - 2026-03-29

### Added
- Vault isolation layer — private keys never leave the vault module;
  all signing happens through `vaultGetSigner()` / `vaultSignRequest()`.
  Matches mobile implementation per spec 05-clients.md section 5.5.1.
- OS credential store integration — private keys stored in macOS Keychain,
  Windows Credential Manager, or Linux Secret Service via `keyring` crate.
- PIN code app lock — 6+ digit PIN with PBKDF2-SHA256 (600,000 iterations)
  key derivation and AES-256-GCM encryption of the private key at rest.
- Lock screen UI with PIN entry, error feedback, and escalating cooldown
  after 5+ failed attempts (30s to 600s).
- PIN setup flow — two-step enter/confirm modal, encrypts vault on completion.
- Auto-lock on idle — configurable timeout (default 5 minutes), clears signer
  from memory and shows lock screen.
- Vault migration system — versioned storage format (v1) with integrity checks
  on every app launch. Per spec section 5.5.2.
- Secure store abstraction (`secureStore.ts`) wrapping Tauri keyring commands,
  API-compatible with the mobile expo-secure-store interface.
- Settings security section — wallet address display, app lock toggle, and
  unprotected wallet warning per spec section 5.6.3.
- i18n strings for all vault/lock UI in English and German.

### Security
- Private keys encrypted at rest with PIN-derived AES-256-GCM key
- Keys stored in OS credential store (not filesystem)
- Escalating cooldown on failed PIN attempts prevents brute force
- Vault wipes signer from memory on lock/timeout
- Key format validation (64-char hex) before storage

## [0.1.0] - 2026-03-29

### Added
- Tauri v2 desktop application wrapping the SolidJS frontend
- System tray with Show/Quit menu and click-to-show
- Native OS notifications via tauri-plugin-notification
- Tauri commands: get_version, get_platform, send_notification
- Window draggable toolbar region
- Dark theme default with light/system support
- i18n support (EN, DE — expandable to all 6 languages)
- Concept-3 monogram logo in toolbar and window icon
- Version and platform display in settings view
- Status bar with connection indicator
- Bundle configuration for Linux (deb), macOS (dmg), Windows (msi)
