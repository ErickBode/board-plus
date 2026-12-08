//! Importer for Obsidian's own Canvas files (JSON Canvas, `.canvas`).
//!
//! Text cards become note cards whose markdown is kept in the board itself
//! (`customData.markdown`), `.md` file cards become note cards linked to the
//! vault note, image file cards become images, groups become a rounded
//! rectangle with its label, and edges become curved arrows bound to the
//! cards. The `.canvas` file is never changed.

use std::collections::{BTreeMap, HashMap};
use std::path::Path;

use anyhow::{Context, Result};
use serde_json::{Value, json};

use super::excalidraw::ImportReport;
use crate::model::{Board, Camera, Element, ElementKind, ImageRef, LinkTarget, Roundness, SCHEMA_VERSION, Theme};
use crate::obsidian::Vault;

const IMAGE_EXT: [&str; 7] = ["png", "jpg", "jpeg", "gif", "webp", "bmp", "svg"];
/// The board background: shown as #121212 by the dark-theme filter.
const BACKGROUND: &str = "#ffffff";
const SHOWN_BACKGROUND: [f64; 3] = [0x12 as f64, 0x12 as f64, 0x12 as f64];
/// Obsidian's card background in the dark theme.
const CARD_BACKGROUND: [f64; 3] = [0x1e as f64, 0x1e as f64, 0x1e as f64];
/// Obsidian's neutral group/edge color when none is set.
const NEUTRAL: &str = "#7e7e7e";

/// Board name: the `.canvas` file name.
pub fn board_name(path: &Path) -> String {
    path.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_else(|| "canvas".into())
}

pub fn is_canvas(path: &Path) -> bool {
    path.extension().is_some_and(|x| x.eq_ignore_ascii_case("canvas"))
}

pub fn import_canvas(path: &Path, vault: &mut Vault) -> Result<(Board, ImportReport)> {
    let text = std::fs::read_to_string(path).with_context(|| format!("lendo {}", path.display()))?;
    crate::trace_vault_read(path, "canvas-import")?;
    let rel = vault.relative(path).unwrap_or_default();
    let mut board = convert(&text, &rel, |file| {
        let abs = vault.absolute(file);
        if !abs.is_file() {
            return None;
        }
        let ext = file.rsplit('.').next().unwrap_or("").to_lowercase();
        Some(if IMAGE_EXT.contains(&ext.as_str()) { image::image_dimensions(&abs).unwrap_or((0, 0)) } else { (0, 0) })
    })?;
    board.0.name = board_name(path);
    Ok(board)
}

/// Converts the canvas JSON. `probe(rel)` says whether a vault file exists and,
/// for images, its pixel size.
pub fn convert(text: &str, rel: &str, mut probe: impl FnMut(&str) -> Option<(u32, u32)>) -> Result<(Board, ImportReport)> {
    let canvas: Value = serde_json::from_str(text.trim_start_matches('\u{feff}')).context("Invalid canvas JSON")?;
    let nodes = canvas.get("nodes").and_then(Value::as_array).cloned().unwrap_or_default();
    let edges = canvas.get("edges").and_then(Value::as_array).cloned().unwrap_or_default();
    let mut report = ImportReport::default();
    let mut images = BTreeMap::new();
    let mut boxes: HashMap<String, [f64; 4]> = HashMap::new();
    let mut groups = Vec::new();
    let mut cards = Vec::new();
    let mut bounds = [f64::MAX, f64::MAX, f64::MIN, f64::MIN];

    for n in &nodes {
        let (Some(id), Some(ty)) = (n.get("id").and_then(Value::as_str), n.get("type").and_then(Value::as_str)) else { continue };
        let num = |k: &str| n.get(k).and_then(Value::as_f64).unwrap_or(0.0);
        let (x, y, w, h) = (num("x"), num("y"), num("width").max(1.0), num("height").max(1.0));
        boxes.insert(id.to_string(), [x, y, w, h]);
        bounds = [bounds[0].min(x), bounds[1].min(y), bounds[2].max(x + w), bounds[3].max(y + h)];
        let shown = n.get("color").and_then(Value::as_str).and_then(preset);
        match ty {
            "group" => {
                let mut rect = Element::new(id, ElementKind::Rectangle, x, y, w, h);
                let c = shown.clone().unwrap_or_else(|| NEUTRAL.into());
                rect.stroke_color = uncolor(&c);
                rect.background_color = uncolor(&blend(&c, SHOWN_BACKGROUND, 0.07));
                rect.roughness = 0.0;
                rect.roundness = Some(Roundness { kind: 3, value: None });
                rect.seed = seed(id);
                let label = n.get("label").and_then(Value::as_str).unwrap_or("").trim().to_string();
                let mut list = vec![rect];
                if !label.is_empty() {
                    let gid = format!("{id}-group");
                    list[0].group_ids.push(gid.clone());
                    let size = 40.0;
                    let mut t = text_element(&format!("{id}-label"), &label, x, y - size * 1.25 - 8.0, size, &c);
                    t.group_ids.push(gid);
                    list.push(t);
                }
                groups.push((w * h, list));
                report.converted += 1;
            }
            "text" => {
                let markdown = n.get("text").and_then(Value::as_str).unwrap_or("");
                let mut e = card(id, x, y, w, h, shown.as_deref());
                let data = e.custom_data.get_or_insert_with(|| json!({}));
                data["markdown"] = json!(markdown);
                data["source"] = json!(rel);
                cards.push(e);
                report.converted += 1;
            }
            "file" => {
                let file = n.get("file").and_then(Value::as_str).unwrap_or("").replace('\\', "/");
                let ext = file.rsplit('.').next().unwrap_or("").to_lowercase();
                let found = probe(&file);
                if IMAGE_EXT.contains(&ext.as_str()) {
                    let image_id = format!("{:016x}", crate::util::fnv(&format!("canvas|{file}")));
                    let (iw, ih) = found.unwrap_or((0, 0));
                    if found.is_none() {
                        report.missing_images.push(file.clone());
                    }
                    // Like Obsidian, the image is fitted inside the card and centred.
                    let (fw, fh) = if iw > 0 && ih > 0 {
                        let s = (w / iw as f64).min(h / ih as f64);
                        (iw as f64 * s, ih as f64 * s)
                    } else {
                        (w, h)
                    };
                    let mut e = Element::new(id, ElementKind::Image, x + (w - fw) / 2.0, y + (h - fh) / 2.0, fw, fh);
                    e.stroke_color = "transparent".into();
                    e.seed = seed(id);
                    e.image_id = Some(image_id.clone());
                    e.scale = Some([1.0, 1.0]);
                    images.insert(image_id.clone(), ImageRef {
                        path: if found.is_some() { file.clone() } else { String::new() },
                        hash: image_id,
                        link: format!("[[{file}]]"),
                        width: iw,
                        height: ih,
                    });
                    cards.push(e);
                    report.converted += 1;
                } else if ext == "md" {
                    let stem = file.rsplit('/').next().unwrap_or(&file).trim_end_matches(".md").to_string();
                    let anchor = n.get("subpath").and_then(Value::as_str).map(|s| s.trim_start_matches('#').to_string()).filter(|s| !s.is_empty());
                    let mut e = card(id, x, y, w, h, shown.as_deref());
                    e.link = Some(match &anchor {
                        Some(a) => format!("[[{stem}#{a}]]"),
                        None => format!("[[{stem}]]"),
                    });
                    e.link_target = Some(LinkTarget { kind: "note".into(), target: file.clone(), anchor });
                    if found.is_some() {
                        report.note_links += 1;
                    } else {
                        report.unresolved_links.push(file.clone());
                    }
                    cards.push(e);
                    report.converted += 1;
                } else {
                    *report.skipped.entry(format!("file .{ext}")).or_default() += 1;
                }
            }
            "link" => {
                let url = n.get("url").and_then(Value::as_str).unwrap_or("").to_string();
                let mut e = text_element(id, &url, x, y, 20.0, shown.as_deref().unwrap_or("#a882ff"));
                e.link = Some(url.clone());
                e.link_target = Some(LinkTarget { kind: "url".into(), target: url, anchor: None });
                report.url_links += 1;
                cards.push(e);
                report.converted += 1;
            }
            other => *report.skipped.entry(other.to_string()).or_default() += 1,
        }
    }

    let mut elements: Vec<Element> = Vec::new();
    // Bigger groups first, so nested groups and the cards stay on top.
    groups.sort_by(|a, b| b.0.total_cmp(&a.0));
    for (_, list) in groups {
        elements.extend(list);
    }
    elements.extend(cards);

    for edge in &edges {
        let id = edge.get("id").and_then(Value::as_str).unwrap_or("edge");
        let get = |k: &str| edge.get(k).and_then(Value::as_str);
        let (Some(from), Some(to)) = (get("fromNode").and_then(|n| boxes.get(n)), get("toNode").and_then(|n| boxes.get(n))) else {
            *report.skipped.entry("edge".into()).or_default() += 1;
            continue;
        };
        let (fs, ts) = (get("fromSide").unwrap_or_else(|| facing(from, to)), get("toSide").unwrap_or_else(|| facing(to, from)));
        let (a, na) = side(from, fs);
        let (b, nb) = side(to, ts);
        let k = (distance(a, b) * 0.45).max(20.0);
        let c1 = [a[0] + na[0] * k, a[1] + na[1] * k];
        let c2 = [b[0] + nb[0] * k, b[1] + nb[1] * k];
        let pts = [a, c1, c2, b];
        let min = [pts.iter().map(|p| p[0]).fold(f64::MAX, f64::min), pts.iter().map(|p| p[1]).fold(f64::MAX, f64::min)];
        let max = [pts.iter().map(|p| p[0]).fold(f64::MIN, f64::max), pts.iter().map(|p| p[1]).fold(f64::MIN, f64::max)];
        let mut e = Element::new(id, ElementKind::Arrow, a[0], a[1], max[0] - min[0], max[1] - min[1]);
        let shown = get("color").and_then(preset);
        if let Some(c) = &shown {
            e.stroke_color = uncolor(c);
        }
        e.roughness = 0.0;
        e.seed = seed(id);
        e.bezier = true;
        e.points = Some(pts.iter().map(|p| [p[0] - a[0], p[1] - a[1]]).collect());
        e.start_binding = get("fromNode").map(String::from);
        e.end_binding = get("toNode").map(String::from);
        let head = |end: Option<&str>, default: bool| match end {
            Some("arrow") => Some("arrow".to_string()),
            Some(_) => None,
            None => default.then(|| "arrow".to_string()),
        };
        e.start_arrowhead = head(get("fromEnd"), false);
        e.end_arrowhead = head(get("toEnd"), true);
        let label = get("label").unwrap_or("").trim().to_string();
        if !label.is_empty() {
            // Board+ has no bound arrow labels: the label is a text grouped with its arrow.
            let gid = format!("{id}-group");
            e.group_ids.push(gid.clone());
            let mid = [(a[0] + 3.0 * c1[0] + 3.0 * c2[0] + b[0]) / 8.0, (a[1] + 3.0 * c1[1] + 3.0 * c2[1] + b[1]) / 8.0];
            let size = 16.0;
            let mut t = text_element(&format!("{id}-label"), &label, 0.0, 0.0, size, shown.as_deref().unwrap_or("#dadada"));
            t.x = mid[0] - t.width / 2.0;
            t.y = mid[1] - t.height / 2.0;
            t.text_align = Some("center".into());
            t.group_ids.push(gid);
            elements.push(e);
            elements.push(t);
        } else {
            elements.push(e);
        }
        report.converted += 1;
    }

    let camera = if bounds[0] < bounds[2] { Camera { x: bounds[0] - 70.0, y: bounds[1] - 70.0, zoom: 1.0 } } else { Camera::default() };
    let board = Board {
        schema_version: SCHEMA_VERSION,
        name: String::new(),
        campaign: Some(crate::obsidian::campaign_for(rel)).filter(|c| !c.is_empty()),
        edited: false,
        camera,
        theme: Theme::Dark,
        background: BACKGROUND.into(),
        grid_mode_enabled: false,
        grid_size: None,
        grid_step: None,
        images,
        elements,
    };
    Ok((board, report))
}

/// A note card. Without a color it keeps Board+'s note look; with one it gets
/// Obsidian's colored border and tinted background.
fn card(id: &str, x: f64, y: f64, w: f64, h: f64, shown: Option<&str>) -> Element {
    let mut e = Element::new(id, ElementKind::Embeddable, x, y, w, h);
    e.stroke_width = 1.0;
    e.roundness = Some(Roundness { kind: 3, value: None });
    e.seed = seed(id);
    e.custom_data = Some(match shown {
        None => json!({"mdProps":{"useObsidianDefaults":true}}),
        Some(c) => {
            e.stroke_color = uncolor(c);
            e.background_color = uncolor(&blend(c, CARD_BACKGROUND, 0.1));
            json!({"mdProps":{"useObsidianDefaults":false,"backgroundMatchElement":true,"borderMatchElement":true,"backgroundOpacity":100,"borderOpacity":100}})
        }
    });
    e
}

fn text_element(id: &str, text: &str, x: f64, y: f64, size: f64, shown: &str) -> Element {
    let lines: Vec<&str> = text.split('\n').collect();
    let longest = lines.iter().map(|l| l.chars().count()).max().unwrap_or(0) as f64;
    let mut e = Element::new(id, ElementKind::Text, x, y, (longest * size * 0.56).max(size), lines.len() as f64 * size * 1.25);
    e.stroke_color = uncolor(shown);
    e.stroke_width = 1.0;
    e.roughness = 0.0;
    e.seed = seed(id);
    e.text = Some(text.to_string());
    e.font_size = Some(size);
    e.font_family = Some(6);
    e.text_align = Some("left".into());
    e.vertical_align = Some("top".into());
    e.line_height = Some(1.25);
    e
}

/// Point and outward normal at the middle of a card side.
fn side(b: &[f64; 4], s: &str) -> ([f64; 2], [f64; 2]) {
    let [x, y, w, h] = *b;
    match s {
        "top" => ([x + w / 2.0, y], [0.0, -1.0]),
        "bottom" => ([x + w / 2.0, y + h], [0.0, 1.0]),
        "left" => ([x, y + h / 2.0], [-1.0, 0.0]),
        _ => ([x + w, y + h / 2.0], [1.0, 0.0]),
    }
}

/// The side of `a` that faces `b`, for edges without a side.
fn facing(a: &[f64; 4], b: &[f64; 4]) -> &'static str {
    let dx = (b[0] + b[2] / 2.0) - (a[0] + a[2] / 2.0);
    let dy = (b[1] + b[3] / 2.0) - (a[1] + a[3] / 2.0);
    if dx.abs() >= dy.abs() {
        if dx >= 0.0 { "right" } else { "left" }
    } else if dy >= 0.0 {
        "bottom"
    } else {
        "top"
    }
}

fn distance(a: [f64; 2], b: [f64; 2]) -> f64 {
    (a[0] - b[0]).hypot(a[1] - b[1])
}

fn seed(id: &str) -> u64 {
    crate::util::fnv(id) & 0x7fff_ffff
}

/// Canvas color as shown on screen: presets "1".."6" use Obsidian's dark-theme colors.
fn preset(c: &str) -> Option<String> {
    let shown = match c.trim() {
        "1" => "#fb464c",
        "2" => "#e9973f",
        "3" => "#e0de71",
        "4" => "#44cf6e",
        "5" => "#53dfdd",
        "6" => "#a882ff",
        other => other,
    };
    rgb(shown).map(|_| shown.to_lowercase())
}

fn rgb(css: &str) -> Option<[f64; 3]> {
    let h = css.trim().strip_prefix('#')?;
    let h: String = if h.len() == 3 { h.chars().flat_map(|c| [c, c]).collect() } else { h.to_string() };
    if h.len() != 6 {
        return None;
    }
    let n = u32::from_str_radix(&h, 16).ok()?;
    Some([(n >> 16 & 255) as f64, (n >> 8 & 255) as f64, (n & 255) as f64])
}

fn hex(c: [f64; 3]) -> String {
    format!("#{:02x}{:02x}{:02x}", c[0].round().clamp(0.0, 255.0) as u8, c[1].round().clamp(0.0, 255.0) as u8, c[2].round().clamp(0.0, 255.0) as u8)
}

/// `shown` at `alpha` over `base`, as shown on screen.
fn blend(shown: &str, base: [f64; 3], alpha: f64) -> String {
    let c = rgb(shown).unwrap_or(base);
    hex([0, 1, 2].map(|i| base[i] + (c[i] - base[i]) * alpha))
}

/// Inverse of the dark-theme filter (`color()` in `shapes.ts`): the stored
/// color that shows as `shown`.
pub fn uncolor(shown: &str) -> String {
    let Some(out) = rgb(shown) else { return shown.to_string() };
    let m = [[-0.574, 1.430, 0.144], [0.426, 0.430, 0.144], [0.426, 1.430, -0.856]];
    let det = m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
    let inv = [
        [m[1][1] * m[2][2] - m[1][2] * m[2][1], m[0][2] * m[2][1] - m[0][1] * m[2][2], m[0][1] * m[1][2] - m[0][2] * m[1][1]],
        [m[1][2] * m[2][0] - m[1][0] * m[2][2], m[0][0] * m[2][2] - m[0][2] * m[2][0], m[0][2] * m[1][0] - m[0][0] * m[1][2]],
        [m[1][0] * m[2][1] - m[1][1] * m[2][0], m[0][1] * m[2][0] - m[0][0] * m[2][1], m[0][0] * m[1][1] - m[0][1] * m[1][0]],
    ];
    let o = out.map(|v| v / 255.0);
    hex([0, 1, 2].map(|r| {
        let mid = (inv[r][0] * o[0] + inv[r][1] * o[1] + inv[r][2] * o[2]) / det;
        ((0.93 - mid) / 0.86).clamp(0.0, 1.0) * 255.0
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE: &str = r##"{"nodes":[
      {"id":"g","type":"group","x":0,"y":0,"width":1000,"height":800,"label":"Rules","color":"4"},
      {"id":"t","type":"text","x":20,"y":20,"width":300,"height":200,"text":"# Title\n- **bold**","color":"1"},
      {"id":"n","type":"file","x":400,"y":20,"width":400,"height":300,"file":"Notes/Some Note.md","subpath":"#Part"},
      {"id":"i","type":"file","x":20,"y":400,"width":200,"height":200,"file":"img/a.png"},
      {"id":"x","type":"file","x":0,"y":0,"width":10,"height":10,"file":"a.pdf"}],
     "edges":[{"id":"e","fromNode":"t","fromSide":"right","toNode":"n","toSide":"left","label":"goes to"}]}"##;

    fn board() -> (Board, ImportReport) {
        convert(SAMPLE, "RPG/Campaigns/Keep/Screen.canvas", |f| match f {
            "Notes/Some Note.md" => Some((0, 0)),
            "img/a.png" => Some((400, 100)),
            _ => None,
        })
        .unwrap()
    }

    #[test]
    fn converts_cards_groups_and_edges() {
        let (b, r) = board();
        let ids: Vec<&str> = b.elements.iter().map(|e| e.id.as_str()).collect();
        assert_eq!(ids, ["g", "g-label", "t", "n", "i", "e", "e-label"]);
        assert_eq!(r.converted, 5);
        assert_eq!(r.skipped.get("file .pdf"), Some(&1));
        let t = &b.elements[2];
        assert_eq!(t.kind, ElementKind::Embeddable);
        assert_eq!(t.custom_data.as_ref().unwrap()["markdown"], "# Title\n- **bold**");
        assert!(t.link.is_none());
        let n = &b.elements[3];
        assert_eq!(n.link.as_deref(), Some("[[Some Note#Part]]"));
        assert_eq!(n.link_target.as_ref().unwrap().target, "Notes/Some Note.md");
        assert_eq!(n.link_target.as_ref().unwrap().anchor.as_deref(), Some("Part"));
        // 400x100 fitted into 200x200: 200x50, centred.
        let i = &b.elements[4];
        assert_eq!((i.x, i.y, i.width, i.height), (20.0, 475.0, 200.0, 50.0));
        assert_eq!(b.images[i.image_id.as_ref().unwrap()].path, "img/a.png");
        let e = &b.elements[5];
        assert!(e.bezier);
        assert_eq!((e.x, e.y), (320.0, 120.0));
        assert_eq!(e.points.as_ref().unwrap().last(), Some(&[80.0, 50.0]));
        assert_eq!((e.start_binding.as_deref(), e.end_binding.as_deref()), (Some("t"), Some("n")));
        assert_eq!((e.start_arrowhead.as_deref(), e.end_arrowhead.as_deref()), (None, Some("arrow")));
        assert_eq!(b.elements[6].group_ids, e.group_ids);
        assert_eq!(b.elements[1].text.as_deref(), Some("Rules"));
    }

    /// Converts every `.canvas` of `CANVAS_VAULT` into `.board` files in `CANVAS_OUT` (manual check).
    #[test]
    #[ignore]
    fn export_vault_canvases() {
        let (Ok(root), Ok(out)) = (std::env::var("CANVAS_VAULT"), std::env::var("CANVAS_OUT")) else { return };
        let mut vault = Vault::new(&root);
        let mut stack = vec![std::path::PathBuf::from(&root)];
        while let Some(dir) = stack.pop() {
            for e in std::fs::read_dir(&dir).unwrap().flatten() {
                let p = e.path();
                if p.is_dir() && !e.file_name().to_string_lossy().starts_with('.') {
                    stack.push(p);
                } else if is_canvas(&p) {
                    let (b, r) = import_canvas(&p, &mut vault).unwrap();
                    println!("{}: {}", b.name, r.summary());
                    std::fs::write(Path::new(&out).join(format!("{}.board", b.name)), crate::io::board::to_string(&b).unwrap()).unwrap();
                }
            }
        }
    }

    #[test]
    fn uncolor_inverts_the_dark_filter() {
        // color('#ffffff') in shapes.ts shows as #121212.
        assert_eq!(uncolor("#121212"), "#ffffff");
        assert_eq!(preset("1").as_deref(), Some("#fb464c"));
        assert_eq!(preset("#ABC").as_deref(), Some("#abc"));
        assert_eq!(preset("bad"), None);
    }
}
