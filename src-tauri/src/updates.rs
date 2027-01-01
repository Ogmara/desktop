//! App updates: look for a newer release, download it, check it, install it.
//!
//! The page can only say "check", "download", "cancel" and "install". It never names an
//! address, a version or a key, so at worst a script in the page could start a genuine,
//! newer update. The plugin's own commands are not in `capabilities/`.
//!
//! What is trusted: only a package signed with one of the two built-in keys, whose
//! signature also names the version (`requireSignedVersion`). `latest.json` itself is not
//! signed, so nothing from it is shown except the version number.

use std::path::{Path, PathBuf};
use std::sync::{
    atomic::{AtomicBool, AtomicU64, Ordering},
    Arc, Mutex,
};
use std::time::Duration;

use base64::{engine::general_purpose::STANDARD, Engine};
use tauri::{ipc::Channel, utils::config::BundleType, AppHandle, Manager, State};
use tauri_plugin_updater::{Error, Update, UpdaterExt};
use tokio::sync::Notify;

const RELEASES: &str = "https://github.com/Ogmara/desktop/releases/";
/// The newest stable release. GitHub leaves pre-releases out.
const LATEST: &str = "https://github.com/Ogmara/desktop/releases/latest/download/latest.json";
/// The files have about 140 MB at most today. The plugin itself has no limit.
const MAX_PACKAGE: u64 = 400 * 1024 * 1024;

/// The key in use and the spare one, as minisign writes them. The secret half of the
/// spare key is kept offline; it signs when the first is lost or has leaked.
/// Empty until the keys exist: the app then only tells about updates.
const KEYS: [&str; 2] = [
    include_str!("../update-keys/active.pub"),
    include_str!("../update-keys/standby.pub"),
];

/// A `-beta` build, set by the release workflow.
const BETA: bool = matches!(option_env!("OGMARA_CHANNEL"), Some(c) if matches!(c.as_bytes(), b"beta"));
/// For distributions that update the app themselves.
const DISABLED: bool = option_env!("OGMARA_NO_UPDATES").is_some();

/// What this copy of the app was installed from.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Package {
    AppImage,
    Deb,
    Nsis,
    Msi,
    Dmg,
}

impl Package {
    fn current() -> Option<Self> {
        match tauri::utils::platform::bundle_type()? {
            BundleType::AppImage => Some(Self::AppImage),
            BundleType::Deb => Some(Self::Deb),
            BundleType::Nsis => Some(Self::Nsis),
            BundleType::Msi => Some(Self::Msi),
            BundleType::App | BundleType::Dmg => Some(Self::Dmg),
            _ => None,
        }
    }

    /// Its entry in `latest.json`. There is none without the package type, so that a copy
    /// is never replaced by another kind of package.
    fn target(self) -> &'static str {
        match self {
            Self::AppImage => "linux-x86_64-appimage",
            Self::Deb => "linux-x86_64-deb",
            Self::Nsis => "windows-x86_64-nsis",
            Self::Msi => "windows-x86_64-msi",
            Self::Dmg => "darwin-aarch64-dmg",
        }
    }

    /// The end of the release file's name.
    fn file_end(self) -> &'static str {
        match self {
            Self::AppImage => "linux-x86_64.AppImage",
            Self::Deb => "linux-amd64.deb",
            Self::Nsis => "windows-setup.exe",
            Self::Msi => "windows.msi",
            Self::Dmg => "macos-arm64.dmg",
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Debug, serde::Serialize)]
#[serde(rename_all = "lowercase")]
enum Mode {
    /// Downloads and installs.
    Install,
    /// Downloads and checks, the user installs.
    Download,
    /// Only tells about the new version.
    Notice,
    /// Switched off when it was built.
    Off,
}

/// `replaceable`: whether the running AppImage file can be replaced.
fn mode(package: Option<Package>, replaceable: bool, has_keys: bool, disabled: bool) -> Mode {
    match package {
        _ if disabled => Mode::Off,
        None => Mode::Notice,
        Some(_) if !has_keys => Mode::Notice,
        Some(Package::Nsis | Package::Msi) => Mode::Install,
        Some(Package::AppImage) if replaceable => Mode::Install,
        // deb: installing needs root, and the plugin would ask for the password itself.
        // macOS: not tested on a real Mac, and the app is not signed by Apple.
        Some(Package::AppImage | Package::Deb | Package::Dmg) => Mode::Download,
    }
}

/// Whether the running program comes out of the AppImage that the environment names. An
/// extracted copy started from a terminal inside another AppImage inherits that one's
/// `APPIMAGE`, and the update would replace the other program.
#[cfg(target_os = "linux")]
fn runs_from(appdir: &Path, exe: &Path) -> bool {
    let name = appdir.file_name().unwrap_or_default().to_string_lossy();
    (name.starts_with(".mount_") || name.starts_with("appimage_extracted_")) && exe.starts_with(appdir)
}

/// The running AppImage file, if a new file can take its place.
fn replaceable_appimage(app: &AppHandle) -> Option<PathBuf> {
    #[cfg(target_os = "linux")]
    {
        let env = app.env();
        let appdir = std::fs::canonicalize(env.appdir?).ok()?;
        if !runs_from(&appdir, &std::env::current_exe().ok()?) {
            return None;
        }
        let file = std::fs::canonicalize(env.appimage?).ok()?;
        // Write access can only be found out by trying (read-only file systems, ACLs).
        let probe = file.parent()?.join(format!(".ogmara-update-{}", std::process::id()));
        std::fs::OpenOptions::new().write(true).create_new(true).open(&probe).ok()?;
        let _ = std::fs::remove_file(&probe);
        Some(file)
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = app;
        None
    }
}

fn has_keys() -> bool {
    public_keys().iter().any(|k| key_id(k).is_some())
}

/// The built-in keys. A development build also takes one from the environment, for tests
/// against a local server.
fn public_keys() -> Vec<String> {
    #[cfg(debug_assertions)]
    if let Ok(key) = std::env::var("OGMARA_UPDATE_PUBKEY") {
        return vec![key];
    }
    KEYS.iter().map(|k| k.to_string()).collect()
}

/// The 8 bytes that name the key, from a minisign public key or signature:
/// a comment line, then base64 of the 2-byte algorithm, the id and the rest.
fn key_id(text: &str) -> Option<[u8; 8]> {
    let line = text.lines().nth(1)?;
    STANDARD.decode(line.trim()).ok()?.get(2..10)?.try_into().ok()
}

/// The file name in the signature's trusted comment. The signature covers it, so it counts
/// once the package has been verified.
fn signed_file(signature: &str) -> Option<String> {
    let text = String::from_utf8(STANDARD.decode(signature).ok()?).ok()?;
    let comment = text.lines().nth(2)?.strip_prefix("trusted comment: ")?;
    comment.split('\t').find_map(|field| field.strip_prefix("file:")).map(Into::into)
}

/// The built-in key that made this signature (base64 of the signature file).
fn key_for(signature: &str, keys: &[String]) -> Option<String> {
    let text = String::from_utf8(STANDARD.decode(signature).ok()?).ok()?;
    let id = key_id(&text)?;
    keys.iter().find(|k| key_id(k) == Some(id)).cloned()
}

/// Strictly newer. A beta has the same number as the stable release that follows it, and
/// must be offered that one.
fn is_update(current: &semver::Version, offered: &semver::Version, beta: bool, from_stable: bool) -> bool {
    offered > current || (beta && from_stable && offered == current)
}

/// Whether this is the address of exactly this package of exactly this version in our
/// releases. A beta's tag may have a number (`v1.2.3-beta.2`).
fn is_release_file(url: &str, version: &str, package: Package, beta: bool) -> bool {
    let Some((tag, file)) = url
        .strip_prefix(RELEASES)
        .and_then(|rest| rest.strip_prefix("download/"))
        .and_then(|rest| rest.split_once('/'))
    else {
        return false;
    };
    let end = package.file_end();
    if tag == format!("v{version}") {
        return file == format!("ogmara-{version}-{end}");
    }
    let number = tag.strip_prefix(&format!("v{version}-beta"));
    beta && file == format!("ogmara-{version}-beta-{end}")
        && number.is_some_and(|n| {
            n.is_empty() || n.strip_prefix('.').is_some_and(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()))
        })
}

/// Where to look. A beta can be pointed at another beta's `latest.json` to test the update
/// itself; the signature is needed all the same.
fn endpoint() -> (String, bool) {
    if let Ok(url) = std::env::var("OGMARA_UPDATE_URL") {
        if cfg!(debug_assertions) || (BETA && url.starts_with(RELEASES)) {
            return (url, false);
        }
    }
    (LATEST.into(), true)
}

/// What the page shows a text for.
fn code(error: &Error) -> &'static str {
    match error {
        Error::Minisign(_)
        | Error::Base64(_)
        | Error::SignatureUtf8(_)
        | Error::MissingSignedVersion
        | Error::SignedVersionMismatch { .. } => "signature",
        Error::Reqwest(_) | Error::Network(_) => "network",
        // GitHub answered, but not with the file about the newest version.
        Error::ReleaseNotFound => "no_info",
        Error::Io(e) => io_code(e),
        _ => "failed",
    }
}

fn io_code(error: &std::io::Error) -> &'static str {
    match error.kind() {
        std::io::ErrorKind::StorageFull | std::io::ErrorKind::QuotaExceeded => "disk_full",
        _ => "write",
    }
}

fn failed(what: &str, error: Error) -> String {
    eprintln!("[updates] {what}: {error}");
    code(&error).into()
}

#[derive(Default)]
pub struct Updates {
    found: Mutex<Option<Update>>,
    ready: Mutex<Option<(Update, Vec<u8>)>>,
    /// Stops the running download.
    cancel: Mutex<Option<Arc<Notify>>>,
    /// A download or an installation is running.
    busy: AtomicBool,
}

/// Ends `busy`, also when a step fails.
struct Busy<'a>(&'a AtomicBool);

impl<'a> Busy<'a> {
    fn start(flag: &'a AtomicBool) -> Result<Self, String> {
        match flag.swap(true, Ordering::AcqRel) {
            true => Err("busy".into()),
            false => Ok(Self(flag)),
        }
    }
}

impl Drop for Busy<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::Release);
    }
}

fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|e| e.into_inner())
}

#[derive(serde::Serialize)]
pub struct Info {
    mode: Mode,
    /// `AppImage`, `Deb`, … or nothing for a build from source.
    package: Option<String>,
    beta: bool,
}

/// How this copy of the app can be updated.
#[tauri::command]
pub fn update_info(app: AppHandle) -> Info {
    let package = Package::current();
    Info {
        mode: current_mode(&app),
        package: package.map(|p| format!("{p:?}")),
        beta: BETA,
    }
}

fn current_mode(app: &AppHandle) -> Mode {
    mode(Package::current(), replaceable_appimage(app).is_some(), has_keys(), DISABLED)
}

async fn find(app: &AppHandle) -> Result<Option<Update>, String> {
    let (url, from_stable) = endpoint();
    let url = url.parse().map_err(|_| "failed".to_string())?;
    let build = |key: String| {
        let mut builder = app
            .updater_builder()
            .pubkey(STANDARD.encode(key))
            // Only the version is used when the package type is unknown.
            .target(Package::current().unwrap_or(Package::AppImage).target())
            .timeout(Duration::from_secs(30))
            // The default hides the window and gives up the single-instance lock before the
            // installer has been started. When Windows blocks the installer, the app would go
            // on unseen, next to a second copy that writes the same wallet store.
            .on_before_exit(|| {})
            .version_comparator(move |current, release| is_update(&current, &release.version, BETA, from_stable))
            .configure_client(|client| {
                client
                    .https_only(!cfg!(debug_assertions))
                    .connect_timeout(Duration::from_secs(20))
                    .read_timeout(Duration::from_secs(60))
            });
        if let Some(file) = replaceable_appimage(app) {
            builder = builder.executable_path(file);
        }
        builder.endpoints(vec![tauri::Url::clone(&url)])?.build()
    };
    // The key is not needed yet: it follows from the signature.
    let found = match build(String::new()).map_err(|e| failed("setup", e))?.check().await {
        Ok(Some(update)) => update,
        Ok(None) => return Ok(None),
        Err(e) => return Err(failed("check", e)),
    };
    let Some(key) = key_for(&found.signature, &public_keys()) else {
        return Ok(Some(found)); // cannot be verified, so `update_download` refuses it
    };
    build(key)
        .and_then(|updater| updater.restore_update(found.raw_json))
        .map_err(|e| failed("check", e))
}

/// Looks for a newer release; returns its version.
#[tauri::command]
pub async fn update_check(app: AppHandle, updates: State<'_, Updates>) -> Result<Option<String>, String> {
    if DISABLED {
        return Err("off".into());
    }
    let found = find(&app).await?;
    let version = found.as_ref().map(|u| u.version.clone());
    *lock(&updates.found) = found;
    Ok(version)
}

#[derive(Clone, serde::Serialize)]
pub struct Progress {
    received: u64,
    /// 0 when unknown.
    total: u64,
}

#[derive(serde::Serialize)]
pub struct Downloaded {
    version: String,
    /// The saved file, when the user installs it.
    path: Option<PathBuf>,
}

/// Downloads and verifies the update.
#[tauri::command]
pub async fn update_download(
    app: AppHandle,
    updates: State<'_, Updates>,
    progress: Channel<Progress>,
) -> Result<Downloaded, String> {
    let mode = current_mode(&app);
    let package = match (mode, Package::current()) {
        (Mode::Install | Mode::Download, Some(package)) => package,
        _ => return Err("off".into()),
    };
    let _busy = Busy::start(&updates.busy)?;
    *lock(&updates.ready) = None;
    let cancel = Arc::new(Notify::new());
    *lock(&updates.cancel) = Some(cancel.clone());
    let found = lock(&updates.found).clone();
    let update = match found {
        Some(update) => update,
        // The app was started again since the check.
        None => tokio::select! {
            biased;
            () = cancel.notified() => return Err("cancelled".into()),
            found = find(&app) => found?.ok_or("current")?,
        },
    };
    if !cfg!(debug_assertions) && !is_release_file(update.download_url.as_str(), &update.version, package, BETA) {
        eprintln!("[updates] refused the address {}", update.download_url);
        return Err("signature".into());
    }
    if key_for(&update.signature, &public_keys()).is_none() {
        eprintln!("[updates] signed with an unknown key");
        return Err("signature".into());
    }
    // Otherwise a beta's file could be given out as the stable one of the same version.
    if signed_file(&update.signature).as_deref() != update.download_url.path().rsplit('/').next() {
        eprintln!("[updates] signed for another file");
        return Err("signature".into());
    }

    let too_big = AtomicBool::new(false);
    let received = AtomicU64::new(0);
    let mut shown = 0;
    let download = update.download(
        |chunk, total| {
            let sum = received.fetch_add(chunk as u64, Ordering::Relaxed) + chunk as u64;
            let total = total.unwrap_or(0);
            if sum > MAX_PACKAGE || total > MAX_PACKAGE {
                too_big.store(true, Ordering::Relaxed);
                cancel.notify_one();
            }
            if sum - shown >= 512 * 1024 || sum == total {
                shown = sum;
                let _ = progress.send(Progress { received: sum, total });
            }
        },
        || (),
    );
    let result = tokio::select! {
        biased;
        () = cancel.notified() => None,
        result = download => Some(result),
    };
    *lock(&updates.cancel) = None;
    let bytes = match result {
        None if too_big.load(Ordering::Relaxed) => return Err("failed".into()),
        None => return Err("cancelled".into()),
        Some(result) => result.map_err(|e| failed("download", e))?,
    };

    let version = update.version.clone();
    if mode == Mode::Install {
        *lock(&updates.ready) = Some((update, bytes));
        return Ok(Downloaded { version, path: None });
    }
    let folder = app.path().download_dir().or_else(|_| app.path().home_dir()).map_err(|_| "write")?;
    let name = format!("ogmara-{version}-{}", package.file_end());
    let path = tokio::task::spawn_blocking(move || save_new(&folder, &name, &bytes))
        .await
        .map_err(|_| "failed")?
        .map_err(|e| {
            eprintln!("[updates] save: {e}");
            io_code(&e)
        })?;
    Ok(Downloaded { version, path: Some(path) })
}

/// Saves under a name that is not taken, so that no file of the user is replaced and a
/// file somebody else put there is not taken for ours.
fn save_new(folder: &Path, name: &str, bytes: &[u8]) -> std::io::Result<PathBuf> {
    use std::io::Write;
    for n in 0..100 {
        let path = folder.join(if n == 0 { name.to_string() } else { format!("{n}-{name}") });
        let mut options = std::fs::OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(if name.ends_with(".AppImage") { 0o755 } else { 0o644 });
        }
        let mut file = match options.open(&path) {
            Ok(file) => file,
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(e),
        };
        if let Err(e) = file.write_all(bytes).and_then(|()| file.sync_all()) {
            let _ = std::fs::remove_file(&path);
            return Err(e);
        }
        return Ok(path);
    }
    Err(std::io::ErrorKind::AlreadyExists.into())
}

#[tauri::command]
pub fn update_cancel(updates: State<'_, Updates>) {
    if let Some(cancel) = lock(&updates.cancel).as_ref() {
        cancel.notify_one();
    }
}

/// Installs the downloaded update and starts the app again. Returns only on failure.
#[tauri::command]
pub async fn update_install(app: AppHandle, updates: State<'_, Updates>) -> Result<(), String> {
    let _busy = Busy::start(&updates.busy)?;
    let (update, bytes) = lock(&updates.ready).take().ok_or("failed")?;
    let store = app.state::<crate::SecureFileStore>();
    // The app ends below. Every save up to here is complete, and none begins any more.
    store.freeze(true);
    crate::save_window_state(&app);
    let handle = app.clone();
    let result = tokio::task::spawn_blocking(move || {
        // On Windows this ends the app; the installer starts it again.
        update.install(&bytes).map_err(|e| failed("install", e))?;
        restart(&handle)
    })
    .await
    .unwrap_or_else(|_| Err("failed".into()));
    store.freeze(false);
    result
}

#[cfg(target_os = "linux")]
fn restart(app: &AppHandle) -> Result<(), String> {
    let file = replaceable_appimage(app).ok_or("restart")?;
    // The plugin does not wait until the new file is on the disk.
    if let Err(e) = std::fs::File::open(&file).and_then(|f| f.sync_all()) {
        eprintln!("[updates] sync: {e}");
    }
    // Waits until this copy has ended: a second one would only bring it to the front.
    const START: &str = r#"i=0; while kill -0 "$1" 2>/dev/null && [ $i -lt 100 ]; do sleep 0.1; i=$((i+1)); done; exec "$2""#;
    crate::linux::system_command("sh")
        .args(["-c", START, "sh", &std::process::id().to_string()])
        .arg(&file)
        .current_dir(file.parent().unwrap_or(Path::new("/")))
        .spawn()
        .map_err(|e| {
            eprintln!("[updates] restart: {e}");
            "restart"
        })?;
    app.exit(0);
    // The store stays closed until the process is gone.
    std::thread::sleep(Duration::from_secs(10));
    Err("restart".into())
}

#[cfg(not(target_os = "linux"))]
fn restart(_: &AppHandle) -> Result<(), String> {
    Err("restart".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn v(s: &str) -> semver::Version {
        s.parse().unwrap()
    }

    #[test]
    fn each_kind_of_installation_gets_what_it_can_do() {
        let m = |p, replaceable| mode(p, replaceable, true, false);
        assert_eq!(m(Some(Package::AppImage), true), Mode::Install);
        assert_eq!(m(Some(Package::AppImage), false), Mode::Download);
        assert_eq!(m(Some(Package::Nsis), false), Mode::Install);
        assert_eq!(m(Some(Package::Msi), false), Mode::Install);
        assert_eq!(m(Some(Package::Deb), true), Mode::Download);
        assert_eq!(m(Some(Package::Dmg), true), Mode::Download);
        assert_eq!(m(None, true), Mode::Notice);
        assert_eq!(mode(Some(Package::Nsis), true, false, false), Mode::Notice);
        assert_eq!(mode(Some(Package::Nsis), true, true, true), Mode::Off);
    }

    #[test]
    fn only_newer_versions_are_updates() {
        assert!(is_update(&v("1.95.0"), &v("1.95.1"), false, true));
        assert!(!is_update(&v("1.95.0"), &v("1.95.0"), false, true));
        assert!(!is_update(&v("1.95.0"), &v("1.94.9"), true, true));
        // From a beta to the stable release with the same number, but not to itself.
        assert!(is_update(&v("1.95.0"), &v("1.95.0"), true, true));
        assert!(!is_update(&v("1.95.0"), &v("1.95.0"), true, false));
    }

    #[test]
    fn only_our_own_release_files_are_downloaded() {
        let ok = |url: &str, beta| is_release_file(url, "1.95.1", Package::Nsis, beta);
        let base = "https://github.com/Ogmara/desktop/releases/download/";
        assert!(ok(&format!("{base}v1.95.1/ogmara-1.95.1-windows-setup.exe"), false));
        for tag in ["v1.95.1-beta", "v1.95.1-beta.2"] {
            let url = format!("{base}{tag}/ogmara-1.95.1-beta-windows-setup.exe");
            assert!(ok(&url, true));
            assert!(!ok(&url, false));
        }
        for bad in [
            format!("{base}v1.90.0/ogmara-1.95.1-windows-setup.exe"),
            format!("{base}v1.95.1/ogmara-1.95.1-windows.msi"),
            format!("{base}v1.95.1/ogmara-1.95.1-windows-setup.exe?x"),
            format!("{base}v1.95.1-beta../ogmara-1.95.1-beta-windows-setup.exe"),
            format!("{base}v1.95.1/../v1.95.1/ogmara-1.95.1-windows-setup.exe"),
            "https://github.com/Other/desktop/releases/download/v1.95.1/ogmara-1.95.1-windows-setup.exe".into(),
            "http://github.com/Ogmara/desktop/releases/download/v1.95.1/ogmara-1.95.1-windows-setup.exe".into(),
        ] {
            assert!(!ok(&bad, true), "{bad}");
        }
    }

    #[test]
    fn the_key_follows_from_the_signature() {
        let key = |id: u8| {
            let mut raw = b"Ed".to_vec();
            raw.extend([id; 40]);
            format!("untrusted comment: key\n{}\n", STANDARD.encode(raw))
        };
        let signature = |id: u8| {
            let mut raw = b"ED".to_vec();
            raw.extend([id; 72]);
            STANDARD.encode(format!("untrusted comment: s\n{}\ntrusted comment: t\n", STANDARD.encode(raw)))
        };
        let keys = [key(1), key(2)];
        assert_eq!(key_for(&signature(1), &keys), Some(key(1)));
        assert_eq!(key_for(&signature(2), &keys), Some(key(2)));
        assert_eq!(key_for(&signature(3), &keys), None);
        assert_eq!(key_for("", &keys), None);
        assert_eq!(key_for(&signature(0), &[String::new()]), None);
    }

    #[test]
    fn the_signed_file_name_is_read_from_the_trusted_comment() {
        let s = |comment: &str| STANDARD.encode(format!("untrusted comment: file:no\nAAAA\ntrusted comment: {comment}\n"));
        assert_eq!(signed_file(&s("timestamp:1\tfile:a.exe\tversion:1.2.3")).as_deref(), Some("a.exe"));
        assert_eq!(signed_file(&s("version:1.2.3")), None);
        assert_eq!(signed_file(""), None);
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn another_programs_appimage_is_not_replaced() {
        let runs = |appdir: &str, exe: &str| runs_from(Path::new(appdir), Path::new(exe));
        assert!(runs("/tmp/.mount_ogmaraX", "/tmp/.mount_ogmaraX/usr/bin/ogmara-desktop"));
        assert!(runs("/tmp/appimage_extracted_1f", "/tmp/appimage_extracted_1f/usr/bin/ogmara-desktop"));
        assert!(!runs("/tmp/.mount_editorX", "/home/u/squashfs-root/usr/bin/ogmara-desktop"));
        assert!(!runs("/home/u/squashfs-root", "/home/u/squashfs-root/usr/bin/ogmara-desktop"));
        assert!(!runs("/", "/usr/bin/ogmara-desktop"));
    }

    #[test]
    fn the_built_in_keys_are_two_different_ones_or_not_there_yet() {
        let ids: Vec<_> = KEYS.iter().map(|k| key_id(k)).collect();
        assert!(ids == [None, None] || (ids[0].is_some() && ids[1].is_some() && ids[0] != ids[1]));
    }

    #[test]
    fn a_saved_package_replaces_no_file() {
        let dir = std::env::temp_dir().join(format!("ogmara-updates-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let first = save_new(&dir, "a.AppImage", b"one").unwrap();
        let second = save_new(&dir, "a.AppImage", b"two").unwrap();
        assert_ne!(first, second);
        assert_eq!(std::fs::read(&first).unwrap(), b"one");
        assert_eq!(std::fs::read(&second).unwrap(), b"two");
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
