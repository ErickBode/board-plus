//! Images and files coming from outside the app: dropped file paths, copied files and images from the web.

/// WebView2 gives the host the paths of dropped files that the page posts with
/// `chrome.webview.postMessageWithAdditionalObjects("board-plus-drop:<id>", files)`;
/// they go back to the page as a `drop-paths` event (an empty string for files with no path).
#[cfg(windows)]
pub fn install(window: &tauri::WebviewWindow) {
    use tauri::{Emitter, Manager};
    use webview2_com::{take_pwstr, WebMessageReceivedEventHandler, Microsoft::Web::WebView2::Win32::{ICoreWebView2File, ICoreWebView2WebMessageReceivedEventArgs2}};
    use windows_core::{Interface, PWSTR};
    let app = window.app_handle().clone();
    let _ = window.with_webview(move |webview| unsafe {
        let Ok(core) = webview.controller().CoreWebView2() else { return };
        let handler = WebMessageReceivedEventHandler::create(Box::new(move |_, args| {
            let Some(args) = args else { return Ok(()) };
            let mut text = PWSTR::null();
            if args.TryGetWebMessageAsString(&mut text).is_err() { return Ok(()) }
            let text = take_pwstr(text);
            let Some(id) = text.strip_prefix("board-plus-drop:") else { return Ok(()) };
            let mut paths = Vec::new();
            if let Ok(objects) = args.cast::<ICoreWebView2WebMessageReceivedEventArgs2>().and_then(|a| a.AdditionalObjects()) {
                let mut count = 0;
                let _ = objects.Count(&mut count);
                for i in 0..count {
                    let path = objects.GetValueAtIndex(i).and_then(|o| o.cast::<ICoreWebView2File>()).and_then(|f| {
                        let mut p = PWSTR::null();
                        f.Path(&mut p)?;
                        Ok(take_pwstr(p))
                    });
                    paths.push(path.unwrap_or_default());
                }
            }
            let _ = app.emit("drop-paths", serde_json::json!({"id": id, "paths": paths}));
            Ok(())
        }));
        let mut token = 0i64;
        let _ = core.add_WebMessageReceived(&handler, &mut token);
    });
}

/// Paths of files copied in Explorer (Ctrl+C on a file).
pub fn clipboard_files() -> Vec<String> {
    arboard::Clipboard::new().ok().and_then(|mut c| c.get().file_list().ok()).unwrap_or_default()
        .into_iter().map(|p| p.to_string_lossy().into_owned()).collect()
}

const MAX_DOWNLOAD: u64 = 64 << 20;

/// Downloads an http(s) image (dragged from a browser) through the system's URL loader.
#[cfg(windows)]
pub fn download(url: &str) -> anyhow::Result<Vec<u8>> {
    use std::os::windows::ffi::OsStrExt;
    anyhow::ensure!(url.starts_with("https://") || url.starts_with("http://"), "Unsupported link");
    let temp = std::env::temp_dir().join(format!("board-plus-{:016x}.download", crate::util::fnv(&format!("{url}|{:?}", std::time::SystemTime::now()))));
    let wide = |s: &std::ffi::OsStr| s.encode_wide().chain(Some(0)).collect::<Vec<u16>>();
    let (u, t) = (wide(url.as_ref()), wide(temp.as_os_str()));
    let hr = unsafe { windows_sys::Win32::System::Com::Urlmon::URLDownloadToFileW(std::ptr::null_mut(), u.as_ptr(), t.as_ptr(), 0, std::ptr::null_mut()) };
    let result = (|| {
        anyhow::ensure!(hr >= 0, "Could not download the image");
        anyhow::ensure!(std::fs::metadata(&temp)?.len() <= MAX_DOWNLOAD, "The image is too large");
        Ok(std::fs::read(&temp)?)
    })();
    let _ = std::fs::remove_file(&temp);
    result
}

/// What dropped or downloaded bytes are: an SVG (rasterized by the webview) or a raster format and its extension.
pub enum Kind { Svg(String), Raster(&'static str), Other }
pub fn sniff(bytes: &[u8]) -> Kind {
    let head = String::from_utf8_lossy(&bytes[..bytes.len().min(1024)]).to_ascii_lowercase();
    if head.trim_start_matches('\u{feff}').trim_start().starts_with('<') && head.contains("<svg") {
        return Kind::Svg(String::from_utf8_lossy(bytes).into_owned());
    }
    match image::guess_format(bytes) {
        Ok(image::ImageFormat::Png) => Kind::Raster("png"),
        Ok(image::ImageFormat::Jpeg) => Kind::Raster("jpg"),
        Ok(image::ImageFormat::WebP) => Kind::Raster("webp"),
        Ok(image::ImageFormat::Gif) => Kind::Raster("gif"),
        Ok(image::ImageFormat::Bmp) => Kind::Raster("bmp"),
        _ => Kind::Other,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn sniffs_svg_and_raster_bytes() {
        assert!(matches!(sniff(b"<?xml version=\"1.0\"?>\n<svg xmlns=\"http://www.w3.org/2000/svg\"/>"), Kind::Svg(_)));
        assert!(matches!(sniff(b"\x89PNG\r\n\x1a\n0000"), Kind::Raster("png")));
        assert!(matches!(sniff(b"\xff\xd8\xff\xe0"), Kind::Raster("jpg")));
        assert!(matches!(sniff(b"<html><body>no image</body></html>"), Kind::Other));
        assert!(download("file:///C:/Windows/win.ini").is_err());
    }
}
