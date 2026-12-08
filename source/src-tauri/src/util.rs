//! Utilidades do Windows: data local, abrir links e mandar para a lixeira.

use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

/// Segundos desde 1970 (UTC).
pub fn unix_now() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0)
}

pub fn unix_of(t: SystemTime) -> i64 {
    t.duration_since(UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0)
}

/// Diferença do fuso local para UTC, em segundos.
pub fn local_offset() -> i64 {
    #[cfg(windows)]
    {
        use windows_sys::Win32::Foundation::SYSTEMTIME;
        use windows_sys::Win32::System::SystemInformation::{GetLocalTime, GetSystemTime};
        let mut l: SYSTEMTIME = unsafe { std::mem::zeroed() };
        let mut u: SYSTEMTIME = unsafe { std::mem::zeroed() };
        unsafe {
            GetLocalTime(&mut l);
            GetSystemTime(&mut u);
        }
        let secs = |s: &SYSTEMTIME| {
            days_from_civil(s.wYear as i64, s.wMonth as i64, s.wDay as i64) * 86400
                + s.wHour as i64 * 3600
                + s.wMinute as i64 * 60
                + s.wSecond as i64
        };
        // Arredonda para 15 min (as duas leituras não são no mesmo instante).
        ((secs(&l) - secs(&u)) as f64 / 900.0).round() as i64 * 900
    }
    #[cfg(not(windows))]
    {
        0
    }
}

fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146097 + doe - 719468
}

fn civil_from_days(z: i64) -> (i64, i64, i64) {
    let z = z + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (if m <= 2 { y + 1 } else { y }, m, d)
}

/// Data curta e amigável: "hoje 14:32", "ontem 09:10" ou "12/11/2026".
pub fn format_relative(unix: i64) -> String {
    let off = local_offset();
    let day = (unix + off).div_euclid(86400);
    let today = (unix_now() + off).div_euclid(86400);
    let s = (unix + off).rem_euclid(86400);
    let hm = format!("{:02}:{:02}", s / 3600, (s % 3600) / 60);
    match today - day {
        0 => format!("hoje {hm}"),
        1 => format!("ontem {hm}"),
        _ => {
            let (y, m, d) = civil_from_days(day);
            format!("{d:02}/{m:02}/{y}")
        }
    }
}

/// Agora, no formato AAAA-MM-DD HH:MM local.
pub fn now_local() -> String {
    let t = unix_now() + local_offset();
    let (y, m, d) = civil_from_days(t.div_euclid(86400));
    let s = t.rem_euclid(86400);
    format!("{y}-{m:02}-{d:02} {:02}:{:02}", s / 3600, (s % 3600) / 60)
}

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

/// Abre um link (http, obsidian://) com o programa padrão do Windows.
pub fn open_url(url: &str) -> bool {
    crate::log(format!("Abrindo link: {url}"));
    #[cfg(windows)]
    {
        use windows_sys::Win32::UI::Shell::ShellExecuteW;
        use windows_sys::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
        let op = wide("open");
        let target = wide(url);
        let r = unsafe {
            ShellExecuteW(std::ptr::null_mut(), op.as_ptr(), target.as_ptr(), std::ptr::null(), std::ptr::null(), SW_SHOWNORMAL)
        };
        r as isize > 32
    }
    #[cfg(not(windows))]
    {
        false
    }
}

/// Manda um arquivo para a lixeira do Windows.
pub fn move_to_trash(path: &Path) -> bool {
    #[cfg(windows)]
    {
        use windows_sys::Win32::UI::Shell::{
            FO_DELETE, FOF_ALLOWUNDO, FOF_NOCONFIRMATION, FOF_NOERRORUI, FOF_SILENT, SHFILEOPSTRUCTW, SHFileOperationW,
        };
        // Lista terminada em dois zeros.
        let mut from: Vec<u16> = path.as_os_str().to_string_lossy().encode_utf16().collect();
        from.push(0);
        from.push(0);
        let mut op: SHFILEOPSTRUCTW = unsafe { std::mem::zeroed() };
        op.wFunc = FO_DELETE;
        op.pFrom = from.as_ptr();
        op.fFlags = (FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_NOERRORUI | FOF_SILENT) as u16;
        let r = unsafe { SHFileOperationW(&mut op) };
        r == 0 && op.fAnyOperationsAborted == 0
    }
    #[cfg(not(windows))]
    {
        let _ = path;
        false
    }
}

/// Codifica um texto para usar numa URL (como o `encodeURIComponent`).
pub fn url_encode(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

/// Link `obsidian://` de uma nota (caminho relativo ao vault), com a âncora.
/// O caminho vai completo e com a extensão, para o Obsidian abrir exatamente a
/// nota resolvida pelo Board+ (e não outra com o mesmo nome).
pub fn obsidian_url(vault_name: &str, rel: &str, anchor: Option<&str>) -> String {
    let file = rel;
    let file = match anchor {
        Some(a) if !a.is_empty() => format!("{file}#{a}"),
        _ => file.to_string(),
    };
    format!("obsidian://open?vault={}&file={}", url_encode(vault_name), url_encode(&file))
}

/// Hash FNV-1a de 64 bits.
pub fn fnv(s: &str) -> u64 {
    let mut h: u64 = 0xcbf29ce484222325;
    for b in s.as_bytes() {
        h ^= *b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    h
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn civil_roundtrip() {
        for d in [-1000, 0, 1, 19000, 20789, 30000] {
            let (y, m, dd) = civil_from_days(d);
            assert_eq!(days_from_civil(y, m, dd), d);
        }
        assert_eq!(civil_from_days(days_from_civil(2026, 12, 2)), (2026, 12, 2));
    }

    #[test]
    fn obsidian_link_keeps_anchor() {
        let u = obsidian_url("My Vault", "Pasta/N2. Pousada Água Clara.md", Some("Seção 1"));
        assert_eq!(
            u,
            "obsidian://open?vault=My%20Vault&file=Pasta%2FN2.%20Pousada%20%C3%81gua%20Clara.md%23Se%C3%A7%C3%A3o%201"
        );
    }
}

/// "Mostrar animações no Windows" desligado (Acessibilidade > Efeitos visuais).
pub fn reduced_motion() -> bool {
    #[cfg(windows)]
    {
        use windows_sys::Win32::UI::WindowsAndMessaging::{SPI_GETCLIENTAREAANIMATION, SystemParametersInfoW};
        let mut on: i32 = 1;
        let ok = unsafe { SystemParametersInfoW(SPI_GETCLIENTAREAANIMATION, 0, (&mut on as *mut i32).cast(), 0) };
        ok != 0 && on == 0
    }
    #[cfg(not(windows))]
    {
        false
    }
}
