//! Linux only: recovery when the page process dies, and a clean environment for
//! programs the app starts.

use std::collections::VecDeque;
use std::ffi::{OsStr, OsString};
use std::os::unix::ffi::{OsStrExt, OsStringExt};
use std::os::unix::process::CommandExt;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use webkit2gtk::WebViewExt;

/// Reloads allowed within `RELOAD_WINDOW`. A page that dies again and again must not
/// be reloaded for ever.
const MAX_RELOADS: usize = 3;
const RELOAD_WINDOW: Duration = Duration::from_secs(60);

/// Set after the page process died. The media system is the usual cause, so the
/// reloaded page shows a download link instead of a player until the app restarts.
static PAGE_DIED: AtomicBool = AtomicBool::new(false);

pub fn inline_video_allowed() -> bool {
    !PAGE_DIED.load(Ordering::Relaxed)
}

/// Whether one more reload is allowed at `now`; remembers it if so.
fn may_reload(reloads: &mut VecDeque<Instant>, now: Instant) -> bool {
    while reloads.front().is_some_and(|t| now.duration_since(*t) > RELOAD_WINDOW) {
        reloads.pop_front();
    }
    if reloads.len() >= MAX_RELOADS {
        return false;
    }
    reloads.push_back(now);
    true
}

/// Load the page again when its process dies. Without this the window keeps the last
/// picture and turns empty as soon as it is redrawn, e.g. after it was minimised.
pub fn recover_page(window: &tauri::WebviewWindow) -> tauri::Result<()> {
    window.with_webview(|webview| {
        let reloads = std::cell::RefCell::new(VecDeque::new());
        webview.inner().connect_web_process_terminated(move |view, reason| {
            eprintln!("the page process ended ({reason:?})");
            PAGE_DIED.store(true, Ordering::Relaxed);
            if may_reload(&mut reloads.borrow_mut(), Instant::now()) {
                view.reload();
            }
        });
    })
}

/// The part of a `:`-separated list that doesn't point into the AppImage, or `None`
/// if nothing is left.
fn without_appdir(value: &OsStr, appdir: &Path) -> Option<OsString> {
    let kept: Vec<&[u8]> = value
        .as_bytes()
        .split(|b| *b == b':')
        .filter(|part| !part.is_empty() && !Path::new(OsStr::from_bytes(part)).starts_with(appdir))
        .collect();
    (!kept.is_empty()).then(|| OsString::from_vec(kept.join(&b':')))
}

/// A command for a program of the user's system. The AppImage points the library and
/// plugin paths at its own, older files, which other programs must not load.
///
/// The program inherits no open files except stdin, stdout and stderr. The AppImage's
/// start program hands the app a pipe without the close-on-exec flag and keeps the old
/// file mounted until every copy of it is closed, so after an update the old version
/// would stay in memory and on disk.
pub fn system_command(program: &str) -> std::process::Command {
    let mut command = std::process::Command::new(program);
    if let Some(appdir) = std::env::var_os("APPDIR").filter(|dir| dir.len() > 1) {
        for (key, value) in std::env::vars_os() {
            let inside = value
                .as_bytes()
                .split(|b| *b == b':')
                .any(|part| Path::new(OsStr::from_bytes(part)).starts_with(&appdir));
            if !inside {
                continue;
            }
            match without_appdir(&value, Path::new(&appdir)) {
                Some(rest) => command.env(&key, rest),
                None => command.env_remove(&key),
            };
        }
        command.env_remove("GST_REGISTRY");
    }
    // SAFETY: runs between fork and exec, and is a single system call. Before Linux
    // 5.11 it fails and the files stay open, which does no harm to the program.
    unsafe {
        command.pre_exec(|| {
            libc::syscall(libc::SYS_close_range, 3u32, u32::MAX, libc::CLOSE_RANGE_CLOEXEC);
            Ok(())
        });
    }
    command
}

/// Keep the plugin list of the AppImage's media system apart from the user's own.
/// Both would otherwise rewrite the same file at every start.
///
/// Call before any other thread starts.
pub fn separate_media_registry(app_data_dir: &Path) {
    if std::env::var_os("APPDIR").is_some() && std::env::var_os("GST_REGISTRY").is_none() {
        std::env::set_var("GST_REGISTRY", app_data_dir.join("gst-registry.bin"));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paths_into_the_appimage_are_dropped() {
        let dir = Path::new("/tmp/.mount_ogmaraX");
        let clean = |v: &str| without_appdir(OsStr::new(v), dir).map(|s| s.into_string().unwrap());
        assert_eq!(
            clean("/tmp/.mount_ogmaraX/usr/bin/:/usr/bin:/tmp/.mount_ogmaraX//usr/lib:/bin:"),
            Some("/usr/bin:/bin".into())
        );
        assert_eq!(clean("/tmp/.mount_ogmaraX/usr/lib/:"), None);
        assert_eq!(clean("/tmp/.mount_ogmaraXY/lib"), Some("/tmp/.mount_ogmaraXY/lib".into()));
    }

    #[test]
    fn programs_inherit_no_open_files() {
        // A copy made with dup has no close-on-exec flag, like the AppImage's pipe.
        let fd = unsafe { libc::dup(0) };
        assert!(fd > 2);
        let test = format!("[ ! -e /proc/self/fd/{fd} ]");
        let open = |mut c: std::process::Command| !c.args(["-c", &test]).status().unwrap().success();
        assert!(open(std::process::Command::new("sh")));
        assert!(!open(system_command("sh")));
        unsafe { libc::close(fd) };
    }

    #[test]
    fn a_page_that_keeps_dying_is_not_reloaded_for_ever() {
        let start = Instant::now();
        let mut reloads = VecDeque::new();
        for _ in 0..MAX_RELOADS {
            assert!(may_reload(&mut reloads, start));
        }
        assert!(!may_reload(&mut reloads, start + RELOAD_WINDOW));
        assert!(may_reload(&mut reloads, start + RELOAD_WINDOW + Duration::from_secs(1)));
    }
}
