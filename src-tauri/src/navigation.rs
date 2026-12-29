//! The app window shows only the app itself.
//!
//! Tauri gives every page in the window the access to this app's commands, the key
//! store included. A link could load a foreign page there without a click handler
//! noticing (a middle click), so foreign pages are refused here, whatever leads to them.

use tauri::{plugin::TauriPlugin, Runtime, Url};

/// Refuses to load anything but the app's own pages into the window.
pub fn guard<R: Runtime>() -> TauriPlugin<R> {
    tauri::plugin::Builder::new("navigation-guard")
        .on_navigation(|_, url| {
            let own = is_own_page(url, cfg!(debug_assertions));
            if !own {
                eprintln!("refused to load a foreign page ({}:)", url.scheme());
            }
            own
        })
        .build()
}

fn is_own_page(url: &Url, dev: bool) -> bool {
    match (url.scheme(), url.host_str(), url.port()) {
        // On Linux and macOS the second one is an ordinary address, on Windows the first.
        ("tauri", Some("localhost"), None) => cfg!(not(windows)),
        ("http" | "https", Some("tauri.localhost"), None) => cfg!(windows),
        // `tauri dev`, see `devUrl` in tauri.conf.json
        ("http", Some("localhost"), Some(1420)) => dev,
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_app_itself_is_loaded() {
        let own = |u: &str, dev| is_own_page(&Url::parse(u).unwrap(), dev);
        for u in ["tauri://localhost", "tauri://localhost/index.html#/chat/3"] {
            assert_eq!(own(u, false), cfg!(not(windows)), "{u}");
        }
        for u in ["http://tauri.localhost/", "https://tauri.localhost/index.html#/chat/3"] {
            assert_eq!(own(u, false), cfg!(windows), "{u}");
        }
        assert!(own("http://localhost:1420/", true));
        for u in [
            "http://localhost:1420/",
            "https://example.org/",
            "http://localhost/",
            "http://tauri.localhost:8080/",
            "https://tauri.localhost.example.org/",
            "https://tauri.localhost@example.org/",
            "tauri://example.org/",
            "blob:tauri://localhost/0b1c",
            "data:text/html,x",
            "file:///etc/passwd",
            "about:blank",
            "javascript:alert(1)",
        ] {
            assert!(!own(u, false), "{u}");
        }
    }
}
