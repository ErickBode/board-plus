//! Importador de boards do plugin Excalidraw do Obsidian (`excalidraw-plugin`).
//!
//! Lê o `.md`, descomprime o bloco `compressed-json` (lz-string em base64) ou
//! lê o bloco `json`, e usa as seções `Embedded Files` e `Element Links`. O
//! arquivo original nunca é alterado.

use std::collections::{BTreeMap, HashMap};
use std::path::Path;

use anyhow::{Context, Result, bail};
use serde_json::Value;

use crate::model::{
    Board, Camera, Crop, Element, ElementKind, ImageRef, LinkTarget, Roundness,
    SCHEMA_VERSION, Theme,
};
use crate::obsidian::{Vault, parse_wikilink};

#[derive(Default, Debug)]
pub struct ImportReport {
    pub converted: usize,
    pub deleted: usize,
    /// Tipos de elemento que não foram convertidos e quantos de cada.
    pub skipped: BTreeMap<String, usize>,
    /// Links de imagem que não foram encontrados no vault.
    pub missing_images: Vec<String>,
    /// Links de elementos cujo destino não foi achado no vault.
    pub unresolved_links: Vec<String>,
    pub board_links: usize,
    pub note_links: usize,
    pub url_links: usize,
}

impl ImportReport {
    pub fn summary(&self) -> String {
        let mut s = format!("{} elementos convertidos", self.converted);
        if !self.skipped.is_empty() {
            let list: Vec<String> = self.skipped.iter().map(|(k, v)| format!("{k} ×{v}")).collect();
            s.push_str(&format!("; ignorados: {}", list.join(", ")));
        }
        if !self.missing_images.is_empty() {
            s.push_str(&format!("; {} images not found", self.missing_images.len()));
        }
        if !self.unresolved_links.is_empty() {
            s.push_str(&format!("; {} links sem destino", self.unresolved_links.len()));
        }
        s
    }
}

/// Importa um `.md` do vault. `md_path` é absoluto.
pub fn import_md(md_path:&Path,vault:&mut Vault)->Result<(Board,ImportReport)> {
    let entries=super::library::catalog(&crate::settings::AppPaths::detect().boards);
    import_md_with_targets(md_path,vault,&entries,&HashMap::new())
}
pub fn import_md_with_targets(md_path: &Path, vault: &mut Vault,entries:&[super::library::BoardEntry],targets:&HashMap<String,String>) -> Result<(Board, ImportReport)> {
    let text = std::fs::read_to_string(md_path)
        .with_context(|| format!("lendo {}", md_path.display()))?;
    crate::trace_vault_read(md_path,"excalidraw-import")?;
    if !frontmatter(&text).contains("excalidraw-plugin") {
        bail!("{} is not an Excalidraw board (no `excalidraw-plugin`)", md_path.display());
    }
    let md_rel = vault.relative(md_path);
    let md_dir = md_rel.as_deref().and_then(|r| r.rsplit_once('/').map(|(d, _)| d.to_string()));

    let element_links = section_map(&text, "## Element Links");
    let embedded = section_map(&text, "## Embedded Files");
    let json = drawing_json(&text)?;
    let scene: Value = serde_json::from_str(&json).context("Invalid drawing JSON")?;

    let mut report = ImportReport::default();
    let app_state = scene.get("appState").cloned().unwrap_or(Value::Null);
    let zoom = app_state.pointer("/zoom/value").and_then(Value::as_f64).unwrap_or(1.0);
    let camera = Camera {
        x: -app_state.get("scrollX").and_then(Value::as_f64).unwrap_or(0.0),
        y: -app_state.get("scrollY").and_then(Value::as_f64).unwrap_or(0.0),
        zoom: if zoom > 0.0 { zoom } else { 1.0 },
    };
    // Versões antigas do Excalidraw ligavam a grade só com `gridSize` numérico.
    let grid_number = app_state.get("gridSize").and_then(Value::as_u64).filter(|s| *s > 0 && *s <= 1000);
    let grid_mode_enabled = app_state.get("gridModeEnabled").and_then(Value::as_bool).unwrap_or(grid_number.is_some() && app_state.get("gridModeEnabled").is_none());
    let grid_size = grid_number.filter(|s| grid_mode_enabled && *s != 20).map(|s| s as u32);
    let grid_step = app_state.get("gridStep").and_then(Value::as_u64).filter(|s| (1..=100).contains(s) && *s != 5).map(|s| s as u32);
    let theme = match app_state.get("theme").and_then(Value::as_str) {
        Some("dark") => Theme::Dark,
        _ => Theme::Light,
    };
    let background = app_state
        .get("viewBackgroundColor")
        .and_then(Value::as_str)
        .unwrap_or("#ffffff")
        .to_string();

    let mut elements = Vec::new();
    let mut used_files: Vec<String> = Vec::new();
    let mut link_cache: HashMap<String, Option<LinkTarget>> = HashMap::new();
    for raw in scene.get("elements").and_then(Value::as_array).map(Vec::as_slice).unwrap_or(&[]) {
        if raw.get("isDeleted").and_then(Value::as_bool).unwrap_or(false) {
            report.deleted += 1;
            continue;
        }
        let ty = raw.get("type").and_then(Value::as_str).unwrap_or("?");
        let Some(kind) = kind_from(ty) else {
            *report.skipped.entry(ty.to_string()).or_default() += 1;
            continue;
        };
        let mut el = convert(raw, kind);
        if el.link.is_none() {
            if let Some(link) = element_links.get(&el.id) {
                el.link = Some(link.clone());
            }
        }
        if let Some(link) = el.link.clone() {
            el.link_target = resolve_link(&link, vault, md_dir.as_deref(), &mut link_cache);
            match el.link_target.as_ref().map(|t| t.kind.as_str()) {
                Some("board") => report.board_links += 1,
                Some("note") => report.note_links += 1,
                Some("url") => report.url_links += 1,
                _ => {
                    if !report.unresolved_links.contains(&link) {
                        report.unresolved_links.push(link);
                    }
                }
            }
        }
        if let Some(fid) = &el.image_id {
            if !used_files.contains(fid) {
                used_files.push(fid.clone());
            }
        }
        elements.push(el);
        report.converted += 1;
    }

    let mut images = BTreeMap::new();
    for fid in used_files {
        let link = embedded.get(&fid).cloned().unwrap_or_default();
        let target = parse_wikilink(&link).map(|(t, _)| t).unwrap_or_else(|| link.trim().to_string());
        let resolved = vault.resolve_file(&target, md_dir.as_deref());
        let (path, width, height) = match resolved {
            Some(rel) => match image::image_dimensions(vault.absolute(&rel)) {
                Ok((w, h)) => (rel, w, h),
                Err(_) => {
                    report.missing_images.push(link.clone());
                    (rel, 0, 0)
                }
            },
            None => {
                report.missing_images.push(if link.is_empty() { fid.clone() } else { link.clone() });
                (String::new(), 0, 0)
            }
        };
        images.insert(fid.clone(), ImageRef { path, hash: fid, link, width, height });
    }

    let name = board_name(md_path);
    let campaign = md_rel.as_deref().map(campaign_for).filter(|c| !c.is_empty());
    let mut board = Board {
        schema_version: SCHEMA_VERSION,
        name,
        campaign,
        edited: false,
        camera,
        theme,
        background,
        grid_mode_enabled,
        grid_size,
        grid_step,
        images,
        elements,
    };
    super::library::detach_import_links(&mut board,entries,targets);
    Ok((board, report))
}

/// Nome do board: o nome do `.md` sem as extensões do plugin.
pub fn board_name(md_path: &Path) -> String {
    let stem = md_path.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_else(|| "board".into());
    for suffix in [".excalidraw", ".ex"] {
        if let Some(s) = stem.strip_suffix(suffix) {
            if !s.is_empty() {
                return s.to_string();
            }
        }
    }
    stem
}

pub use crate::obsidian::campaign_for;

/// O arquivo do vault é um board do Excalidraw? Lê só o começo do arquivo.
pub fn is_excalidraw_md(path: &Path) -> bool {
    use std::io::Read as _;
    let Ok(f) = std::fs::File::open(path) else { return false };
    let mut buf = Vec::with_capacity(4096);
    if f.take(4096).read_to_end(&mut buf).is_err() {
        return false;
    }
    let _=crate::trace_vault_read(path,"excalidraw-scan");
    let text = String::from_utf8_lossy(&buf);
    frontmatter(&text).lines().any(|l| l.trim_start().starts_with("excalidraw-plugin:"))
}

/// Resolve o link de um elemento: URL, nota do vault ou outro board.
pub(crate) fn resolve_link(
    raw: &str,
    vault: &mut Vault,
    near_dir: Option<&str>,
    cache: &mut HashMap<String, Option<LinkTarget>>,
) -> Option<LinkTarget> {
    let s = raw.trim();
    if s.is_empty() {
        return None;
    }
    let lower = s.to_lowercase();
    if ["http://", "https://", "obsidian://", "mailto:"].iter().any(|p| lower.starts_with(p)) {
        return Some(LinkTarget { kind: "url".into(), target: s.to_string(), anchor: None });
    }
    let (target, anchor) = parse_wikilink(s).unwrap_or_else(|| match s.split_once('#') {
        Some((t, a)) => (t.trim().to_string(), Some(a.to_string())),
        None => (s.to_string(), None),
    });
    if target.is_empty() {
        // Link para uma seção da própria nota do board: não há destino fora dele.
        return None;
    }
    let key = format!("{}|{target}", near_dir.unwrap_or(""));
    let base = match cache.get(&key) {
        Some(b) => b.clone(),
        None => {
            let mut found = None;
            if !target.to_lowercase().ends_with(".md") {
                found = vault.resolve_file(&format!("{target}.md"), near_dir);
            }
            if found.is_none() {
                found = vault.resolve_file(&target, near_dir);
            }
            let b = found.map(|rel| {
                let board = rel.to_lowercase().ends_with(".md") && is_excalidraw_md(&vault.absolute(&rel));
                LinkTarget { kind: if board { "board" } else { "note" }.into(), target: rel, anchor: None }
            });
            cache.insert(key, b.clone());
            b
        }
    };
    base.map(|mut b| {
        b.anchor = anchor.filter(|a| !a.is_empty());
        b
    })
}

fn frontmatter(text: &str) -> &str {
    let t = text.trim_start_matches('\u{feff}');
    if let Some(rest) = t.strip_prefix("---") {
        if let Some(end) = rest.find("\n---") {
            return &rest[..end];
        }
    }
    ""
}

/// Lê as linhas `chave: valor` de uma seção `## ...` até a próxima seção.
/// Aceita quebras de linha LF e CRLF.
fn section_map(text: &str, header: &str) -> HashMap<String, String> {
    let mut map = HashMap::new();
    let mut lines = text.lines().map(str::trim);
    if !lines.any(|l| l == header) {
        return map;
    }
    for l in lines {
        if l.starts_with("## ") || l.starts_with("# ") || l == "%%" {
            break;
        }
        if let Some((k, v)) = l.split_once(": ") {
            map.insert(k.trim().to_string(), v.trim().to_string());
        }
    }
    map
}

pub(crate) fn drawing_json(text: &str) -> Result<String> {
    let start_from = text.find("## Drawing").unwrap_or(0);
    let body = &text[start_from..];
    if let Some(i) = body.find("```compressed-json") {
        let rest = &body[i + "```compressed-json".len()..];
        let end = rest.find("```").context("bloco compressed-json sem fim")?;
        let data: String = rest[..end].chars().filter(|c| !c.is_whitespace()).collect();
        let utf16 = lz_str::decompress_from_base64(&data).context("failed to decompress the drawing")?;
        return String::from_utf16(&utf16).context("decompressed drawing is not valid UTF-16");
    }
    if let Some(i) = body.find("```json") {
        let rest = &body[i + "```json".len()..];
        let end = rest.find("```").context("bloco json sem fim")?;
        return Ok(rest[..end].to_string());
    }
    bail!("the file has no `compressed-json` or `json` block")
}

fn kind_from(ty: &str) -> Option<ElementKind> {
    Some(match ty {
        "rectangle" => ElementKind::Rectangle,
        "ellipse" => ElementKind::Ellipse,
        "diamond" => ElementKind::Diamond,
        "line" => ElementKind::Line,
        "arrow" => ElementKind::Arrow,
        "freedraw" => ElementKind::Freedraw,
        "text" => ElementKind::Text,
        "image" => ElementKind::Image,
        "embeddable" | "iframe" => ElementKind::Embeddable,
        "frame" | "magicframe" => ElementKind::Frame,
        _ => return None,
    })
}

fn r(v: f64, decimals: i32) -> f64 {
    let m = 10f64.powi(decimals);
    (v * m).round() / m
}

fn f(raw: &Value, key: &str, default: f64) -> f64 {
    raw.get(key).and_then(Value::as_f64).unwrap_or(default)
}

fn s(raw: &Value, key: &str, default: &str) -> String {
    raw.get(key).and_then(Value::as_str).unwrap_or(default).to_string()
}

fn opt_s(raw: &Value, key: &str) -> Option<String> {
    raw.get(key).and_then(Value::as_str).filter(|v| !v.is_empty()).map(str::to_string)
}

fn convert(raw: &Value, kind: ElementKind) -> Element {
    let mut el = Element::new(
        s(raw, "id", ""),
        kind,
        r(f(raw, "x", 0.0), 3),
        r(f(raw, "y", 0.0), 3),
        r(f(raw, "width", 0.0), 3),
        r(f(raw, "height", 0.0), 3),
    );
    el.angle = f(raw, "angle", 0.0);
    el.stroke_color = s(raw, "strokeColor", "#1e1e1e");
    el.background_color = s(raw, "backgroundColor", "transparent");
    el.fill_style = s(raw, "fillStyle", "hachure");
    el.stroke_width = f(raw, "strokeWidth", 1.0);
    el.stroke_style = s(raw, "strokeStyle", "solid");
    el.roughness = f(raw, "roughness", 1.0);
    el.opacity = f(raw, "opacity", 100.0);
    el.roundness = raw.get("roundness").and_then(|r| {
        Some(Roundness {
            kind: r.get("type")?.as_u64()? as u8,
            value: r.get("value").and_then(Value::as_f64),
        })
    });
    el.seed = raw.get("seed").and_then(Value::as_u64).unwrap_or(1);
    el.group_ids = raw
        .get("groupIds")
        .and_then(Value::as_array)
        .map(|a| a.iter().filter_map(|g| g.as_str().map(str::to_string)).collect())
        .unwrap_or_default();
    el.frame_id = opt_s(raw, "frameId");
    el.link = opt_s(raw, "link");
    el.locked = raw.get("locked").and_then(Value::as_bool).unwrap_or(false);
    el.custom_data = raw.get("customData").cloned();

    if let Some(points) = raw.get("points").and_then(Value::as_array) {
        let pts: Vec<[f64; 2]> = points
            .iter()
            .filter_map(|p| {
                let a = p.as_array()?;
                Some([r(a.first()?.as_f64()?, 2), r(a.get(1)?.as_f64()?, 2)])
            })
            .collect();
        el.points = Some(pts);
    }
    el.start_arrowhead = opt_s(raw, "startArrowhead");
    el.end_arrowhead = opt_s(raw, "endArrowhead");
    el.elbowed = raw.get("elbowed").and_then(Value::as_bool).unwrap_or(false);
    el.polygon = raw.get("polygon").and_then(Value::as_bool).unwrap_or(false);
    el.start_binding = raw.pointer("/startBinding/elementId").and_then(Value::as_str).map(str::to_string);
    el.end_binding = raw.pointer("/endBinding/elementId").and_then(Value::as_str).map(str::to_string);

    if kind == ElementKind::Freedraw {
        el.simulate_pressure = raw.get("simulatePressure").and_then(Value::as_bool);
        el.stroke_options = raw.get("strokeOptions").filter(|v| v.is_object()).cloned();
        el.pressures = raw
            .get("pressures")
            .and_then(Value::as_array)
            .map(|a| a.iter().filter_map(Value::as_f64).map(|v| (v * 1000.0).round() as f32 / 1000.0).collect::<Vec<f32>>())
            .filter(|p| !p.is_empty());
    }
    if kind == ElementKind::Text {
        el.text = Some(s(raw, "text", ""));
        el.font_size = Some(r(f(raw, "fontSize", 20.0), 3));
        el.font_family = raw.get("fontFamily").and_then(Value::as_u64).map(|v| v as u32);
        el.text_align = opt_s(raw, "textAlign");
        el.vertical_align = opt_s(raw, "verticalAlign");
        el.line_height = Some(f(raw, "lineHeight", 1.25));
        el.container_id = opt_s(raw, "containerId");
    }
    if kind == ElementKind::Image {
        el.image_id = opt_s(raw, "fileId");
        el.crop = raw.get("crop").and_then(|c| {
            Some(Crop {
                x: c.get("x")?.as_f64()?,
                y: c.get("y")?.as_f64()?,
                width: c.get("width")?.as_f64()?,
                height: c.get("height")?.as_f64()?,
                natural_width: c.get("naturalWidth")?.as_f64()?,
                natural_height: c.get("naturalHeight")?.as_f64()?,
            })
        });
        el.scale = raw.get("scale").and_then(|v| {
            let a = v.as_array()?;
            let sc = [a.first()?.as_f64()?, a.get(1)?.as_f64()?];
            (sc != [1.0, 1.0]).then_some(sc)
        });
    }
    if kind == ElementKind::Frame {
        el.name = opt_s(raw, "name");
    }
    el
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sections_with_crlf_and_blank_lines() {
        let md = "---
excalidraw-plugin: parsed
---

## Embedded Files
abc: [[A.png]]

def: [[B.png]]

%%
## Drawing
";
        let m = section_map(md, "## Embedded Files");
        assert_eq!(m.get("abc").map(String::as_str), Some("[[A.png]]"));
        assert_eq!(m.get("def").map(String::as_str), Some("[[B.png]]"));
        assert!(frontmatter(md).contains("excalidraw-plugin"));
    }

    #[test]
    fn freedraw_keeps_stroke_options() {
        let raw=serde_json::json!({"id":"a","type":"freedraw","x":0,"y":0,"width":10,"height":10,"points":[[0,0],[10,10]],"strokeOptions":{"variability":"constant","streamline":0.5}});
        let el=convert(&raw,ElementKind::Freedraw);
        assert_eq!(el.stroke_options,Some(serde_json::json!({"variability":"constant","streamline":0.5})));
        assert_eq!(serde_json::to_value(&el).unwrap()["strokeOptions"]["variability"],"constant");
    }

    #[test]
    fn campaign_rules() {
        assert_eq!(campaign_for("Projects/Campaigns/Sunken Keep (Renew)/03 - References/x.md"), "Sunken Keep (Renew)");
        assert_eq!(campaign_for("03 - Resources/Games/AION 2.md"), "Games");
        assert_eq!(campaign_for("98 - Excalidraw/Workspace 01.md"), "Excalidraw");
        assert_eq!(board_name(Path::new("a/Death House.ex.md")), "Death House");
    }
}
