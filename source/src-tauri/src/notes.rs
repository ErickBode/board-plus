use std::collections::HashSet;
use std::path::{Path, PathBuf};
use notify::Watcher;
pub fn excerpt(md: &str, anchor: Option<&str>) -> Option<String> {
    let md = md.trim_start_matches('\u{feff}').replace("\r\n", "\n");
    let body = if md.starts_with("---\n") {
        let end = md[4..].find("\n---").map(|i| i + 8).unwrap_or(0);
        md.get(end..).unwrap_or("").trim_start_matches('\n')
    } else {
        &md
    };
    let Some(anchor) = anchor.filter(|a| !a.is_empty()) else {
        return Some(body.to_owned());
    };
    let lines: Vec<&str> = body.lines().collect();
    if let Some(id) = anchor.strip_prefix('^') {
        let marker = format!("^{id}");
        let end = lines.iter().position(|l| l.trim_end().ends_with(&marker))?;
        let mut start = end;
        if lines[end].trim() == marker {
            start = start.saturating_sub(1);
        }
        while start > 0 && !lines[start - 1].trim().is_empty() {
            start -= 1;
        }
        return Some(lines[start..=end].join("\n").replace(&marker, ""));
    }
    let wanted = anchor
        .rsplit('#')
        .next()
        .unwrap_or(anchor)
        .trim()
        .to_lowercase();
    let mut found = None;
    let mut fenced = false;
    for (i, line) in lines.iter().enumerate() {
        if line.trim_start().starts_with("```") || line.trim_start().starts_with("~~~") {
            fenced = !fenced;
        }
        if fenced {
            continue;
        }
        let trimmed = line.trim_start();
        let level = trimmed.bytes().take_while(|b| *b == b'#').count();
        if level == 0 || level > 6 || !trimmed[level..].starts_with(' ') {
            continue;
        }
        if let Some((start, depth)) = found {
            if level <= depth {
                return Some(lines[start..i].join("\n"));
            }
        } else if trimmed[level..]
            .trim()
            .trim_end_matches('#')
            .trim()
            .to_lowercase()
            == wanted
        {
            found = Some((i, level));
        }
    }
    found.map(|(i, _)| lines[i..].join("\n"))
}


pub fn css_classes(md: &str) -> Vec<String> {
    let md = md.trim_start_matches('\u{feff}').replace("\r\n", "\n");
    let Some(rest) = md.strip_prefix("---\n") else { return vec![] };
    let front = &rest[..rest.find("\n---").unwrap_or(0)];
    let mut out = vec![];
    let mut in_list = false;
    for line in front.lines() {
        let clean = |s: &str| s.trim().trim_matches(|c| c == '"' || c == '\'').to_string();
        if in_list {
            match line.trim_start().strip_prefix("- ") {
                Some(v) if line.starts_with([' ', '-']) => {
                    out.push(clean(v));
                    continue;
                }
                _ => in_list = false,
            }
        }
        let Some((key, value)) = line.split_once(':') else { continue };
        if !["cssclasses", "cssclass"].contains(&key.trim()) {
            continue;
        }
        let value = value.trim();
        if value.is_empty() {
            in_list = true;
        } else {
            out.extend(
                value
                    .trim_matches(|c| c == '[' || c == ']')
                    .split([',', ' '])
                    .map(clean)
                    .filter(|s| !s.is_empty()),
            );
        }
    }
    out
}


pub fn watch(
    paths: &[PathBuf],
    changed: impl Fn() + Send + Sync + 'static,
) -> notify::Result<notify::RecommendedWatcher> {
    let watched: HashSet<PathBuf> = paths.iter().cloned().collect();
    let dirs: HashSet<PathBuf> = paths
        .iter()
        .filter_map(|p| p.parent().map(Path::to_path_buf))
        .collect();
    let mut watcher = notify::recommended_watcher(move |event: notify::Result<notify::Event>| {
        if let Ok(e) = event {
            if !matches!(e.kind, notify::EventKind::Access(_))
                && e.paths.iter().any(|p| watched.contains(p))
            {
                changed();
            }
        }
    })?;
    for dir in dirs {
        watcher.watch(&dir, notify::RecursiveMode::NonRecursive)?;
    }
    Ok(watcher)
}

