# Ogmara Desktop

Desktop application for [Ogmara](https://ogmara.org) built with [Tauri v2](https://tauri.app) — native performance, small binary (~10MB), cross-platform.

## Features

- Full feature parity with the Ogmara web app
- Standalone built-in wallet (Ed25519 signing, on-chain operations — no browser extension needed)
- System tray with close-to-tray and click-to-show
- Native OS notifications (mentions, DMs, replies)
- PIN-protected vault with OS keyring storage
- Custom theme colors (accent, background, text)
- 7 languages (EN, DE, ES, PT, JA, ZH, RU)
- Dark/Light/System theme with compact layout option

## System Requirements

### Linux

Tauri requires several system libraries. Install them before building:

**Debian/Ubuntu:**
```bash
sudo apt-get install -y \
  libwebkit2gtk-4.1-dev \
  libayatana-appindicator3-dev \
  librsvg2-dev \
  libssl-dev \
  libgtk-3-dev \
  libsoup-3.0-dev \
  javascriptcoregtk-4.1
```

**Gentoo:**
```bash
emerge dev-libs/libayatana-appindicator \
  net-libs/webkit-gtk:4.1 \
  gnome-base/librsvg \
  dev-libs/openssl \
  x11-libs/gtk+:3 \
  net-libs/libsoup:3.0
```

**Fedora/RHEL:**
```bash
sudo dnf install -y \
  webkit2gtk4.1-devel \
  libayatana-appindicator-gtk3-devel \
  librsvg2-devel \
  openssl-devel \
  gtk3-devel \
  libsoup3-devel
```

**Arch Linux:**
```bash
sudo pacman -S webkit2gtk-4.1 libayatana-appindicator librsvg openssl gtk3 libsoup3
```

### macOS

Xcode Command Line Tools:
```bash
xcode-select --install
```

### Windows

- [Microsoft C++ Build Tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/)
- [WebView2](https://developer.microsoft.com/en-us/microsoft-edge/webview2/) (pre-installed on Windows 10/11)

## Updates

The app looks for a new version once a day and shows a notice. Nothing is downloaded or installed
without your click, and you can switch the check off in the settings. GitHub sees your IP address when
the app checks. The app only installs files that are signed with the Ogmara update key.

- **AppImage, Windows:** the app updates itself. An AppImage keeps its old file name.
- **deb, macOS:** the app downloads and verifies the file, you install it.

Versions before 1.95.0 have to be updated by hand once. On Windows choose "Do not uninstall" in the
installer, and never "Delete the application data": that folder holds your wallets.

## Check a Download

From version 1.90.0 on, every release has a file `SHA256SUMS` with the checksum of each
download, signed with the Ogmara release key (`SHA256SUMS.sig`). To check a download, put
it in one folder with both files.

Linux and macOS (`ssh-keygen` is already installed):

```bash
echo 'ogmara namespaces="ogmara-release" ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIPwC0UGuH11LREP1Xgvje0D0SeFdtifHBtyjV6RigzwT' > release-signers
ssh-keygen -Y verify -f release-signers -I ogmara -n ogmara-release -s SHA256SUMS.sig < SHA256SUMS
sha256sum -c --ignore-missing SHA256SUMS     # macOS: shasum -a 256 -c --ignore-missing SHA256SUMS
```

The first check must say `Good "ogmara-release" signature for ogmara`, the second `OK`
for your file.

Windows (Command Prompt, with the [`release-signers`](release-signers) file from this
repository in the same folder):

```bat
ssh-keygen -Y verify -f release-signers -I ogmara -n ogmara-release -s SHA256SUMS.sig < SHA256SUMS
certutil -hashfile ogmara-1.90.0-windows-setup.exe SHA256
```

The last line must show the same checksum as `SHA256SUMS`.

With the GitHub CLI you can also check that a file was built from this repository:
`gh attestation verify <file> --repo Ogmara/desktop`.

The installers do not carry a Windows or Apple certificate yet, so both systems still
warn about an unknown publisher.

## Development

```bash
# Install frontend dependencies
npm install

# Run in development mode (frontend + Tauri backend)
npm run tauri dev

# Build for production
npm run tauri build
```

## Project Structure

```
src/                      — SolidJS frontend
  App.tsx                 — root component (router + lock screen + full layout)
  LockScreen.tsx          — PIN unlock screen
  PinSetup.tsx            — PIN setup modal
  index.tsx               — entry point (i18n, theme, auth init)
  components/             — 10 UI components (Sidebar, Toolbar, etc.)
  pages/                  — 16 page views (Chat, News, DMs, etc.)
  lib/                    — shared modules
    api.ts                — OgmaraClient SDK wrapper
    auth.ts               — wallet auth state (built-in only)
    klever.ts             — standalone Klever TX build/sign/broadcast
    vault.ts              — OS keyring key storage + PIN encryption
    ws.ts                 — WebSocket real-time connection
    router.ts             — hash-based URL router
    settings.ts           — localStorage preferences
    theme.ts              — dark/light/system + custom colors
    push.ts               — native notification wrapper
    ...
  i18n/                   — i18next with 7 locale JSON files
  styles/                 — global CSS with design tokens
src-tauri/                — Tauri Rust backend
  src/lib.rs              — system tray, notifications, OS keyring
  src/main.rs             — entry point
  tauri.conf.json         — app config, CSP, bundle targets
  icons/                  — app icons (PNG)
```

## Platform Support

| Platform | Status | Packages |
|----------|--------|----------|
| Linux    | Supported | AppImage, .deb |
| macOS    | Supported | .dmg |
| Windows  | Supported | .msi, .nsis |

## License

MIT. The Linux AppImage also contains libraries of Ubuntu under their own licenses, among them FFmpeg under the GPL.
`usr/share/doc/ogmara/THIRD-PARTY.txt` inside the AppImage (`--appimage-extract` unpacks it) lists them with links to
their source code.
