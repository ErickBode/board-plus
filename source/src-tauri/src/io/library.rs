//! Biblioteca de boards: o catálogo da pasta `data/boards` (sem subpastas), a
//! varredura do vault atrás dos boards do Excalidraw, os nomes planos dos
//! arquivos, a importação em lote com o relatório e a lista de recentes.

use std::collections::HashMap;
use std::path::{Path, PathBuf};

use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};

use super::excalidraw::{self, ImportReport};
use crate::obsidian::{Vault, to_slash};
use crate::settings::AppPaths;
use crate::util;

/// Um `.board` da pasta de boards, com os metadados do cabeçalho.
#[derive(Clone, Debug)]
pub struct BoardEntry {
    pub path: PathBuf,
    /// Nome do arquivo sem `.board`.
    pub stem: String,
    pub name: String,
    pub campaign: String,
    pub edited: bool,
    pub mtime: i64,
    pub size: u64,
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
struct Header {
    name: String,
    campaign: Option<String>,
    folder: serde_json::Value,
    edited: bool,
}

/// Lê os cabeçalhos de todos os `.board` da pasta (sem subpastas).
pub fn catalog(dir: &Path) -> Vec<BoardEntry> {
    let mut out = Vec::new();
    let Ok(entries) = std::fs::read_dir(dir) else { return out };
    for e in entries.flatten() {
        let path = e.path();
        if !path.extension().is_some_and(|x| x.eq_ignore_ascii_case("board")) || !path.is_file() {
            continue;
        }
        let meta = e.metadata().ok();
        let stem = path.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
        let raw: serde_json::Value = std::fs::read(&path).ok().and_then(|bytes| serde_json::from_slice(&bytes).ok()).unwrap_or_default();
        let has_folder = raw.get("folder").is_some();
        let header: Header = serde_json::from_value(raw).unwrap_or_default();
        out.push(BoardEntry {
            stem: stem.clone(),
            name: if header.name.is_empty() { stem } else { header.name },
            campaign: if has_folder { header.folder.as_str().unwrap_or_default().to_owned() } else { header.campaign.unwrap_or_default() },
            edited: header.edited,
            mtime: meta.as_ref().and_then(|m| m.modified().ok()).map(util::unix_of).unwrap_or(0),
            size: meta.map(|m| m.len()).unwrap_or(0),
            path,
        });
    }
    out.sort_by_key(|b| b.stem.to_lowercase());
    out
}

/// Um board do Excalidraw encontrado no vault.
#[derive(Clone, Debug)]
pub struct VaultBoard {
    /// Caminho relativo ao vault, com `/`.
    pub rel: String,
    pub campaign: String,
    /// Arquivo de destino em `data/boards`.
    pub target: PathBuf,
}

/// Varre o vault atrás dos `.md` com `excalidraw-plugin` no frontmatter.
/// Lê só o começo de cada `.md`; ignora `.obsidian` e as pastas ocultas.
pub fn scan_vault(vault_root: &Path, boards_dir: &Path, existing: &[BoardEntry]) -> Vec<VaultBoard> {
    let mut found: Vec<String> = Vec::new();
    let mut stack = vec![vault_root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let Ok(entries) = std::fs::read_dir(&dir) else { continue };
        for e in entries.flatten() {
            let name = e.file_name().to_string_lossy().to_string();
            let Ok(ft) = e.file_type() else { continue };
            if ft.is_dir() {
                if name.starts_with('.') || name == "node_modules" || name == "target" {
                    continue;
                }
                stack.push(e.path());
            } else if ft.is_file() && ((name.to_lowercase().ends_with(".md") && excalidraw::is_excalidraw_md(&e.path())) || super::canvas::is_canvas(&e.path())) {
                if let Ok(rel) = e.path().strip_prefix(vault_root) {
                    found.push(to_slash(rel));
                }
            }
        }
    }
    found.sort();
    plan_names(&found, boards_dir, existing)
}

/// Escolhe o arquivo de cada board: o nome do board; com nomes repetidos, a
/// campanha entre parênteses. Cada importação usa um arquivo novo.
pub fn plan_names(rels: &[String], boards_dir: &Path, existing: &[BoardEntry]) -> Vec<VaultBoard> {
    let names: Vec<String> = rels.iter().map(|r| if super::canvas::is_canvas(Path::new(r)) { super::canvas::board_name(Path::new(r)) } else { excalidraw::board_name(Path::new(r)) }).collect();
    let mut count: HashMap<String, usize> = HashMap::new();
    for n in &names {
        *count.entry(n.to_lowercase()).or_default() += 1;
    }
    let mut taken: HashMap<String, String> = HashMap::new();
    for e in existing {
        taken.insert(e.stem.to_lowercase(), String::new());
    }
    let mut out = Vec::new();
    for (rel, name) in rels.iter().zip(names) {
        let campaign = excalidraw::campaign_for(rel);
        let mut stem = if count[&name.to_lowercase()] > 1 && !campaign.is_empty() {
            format!("{name} ({})", clean_campaign(&campaign))
        } else {
            name.clone()
        };
        stem = sanitize(&stem);
        let base = stem.clone();
        let mut n = 2;
        while taken.contains_key(&stem.to_lowercase()) {
            stem = format!("{base} {n}");
            n += 1;
        }
        taken.insert(stem.to_lowercase(), rel.clone());
        out.push(VaultBoard {
            rel: rel.clone(),
            campaign,
            target: boards_dir.join(format!("{stem}.board")),
        });
    }
    out
}

/// Campanha sem parênteses internos: "Sunken Keep (Renew)" -> "Sunken Keep Renew".
fn clean_campaign(c: &str) -> String {
    c.replace(['(', ')'], " ").split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Tira do nome os caracteres que o Windows não aceita em arquivos.
pub fn sanitize(s: &str) -> String {
    let t: String = s.chars().map(|c| if r#"<>:"/\|?*"#.contains(c) || c.is_control() { '_' } else { c }).collect();
    t.trim().trim_end_matches('.').to_string()
}

/// Resultado de um board na importação.
pub struct ImportOutcome {
    pub rel: String,
    pub file: PathBuf,
    pub result: std::result::Result<ImportReport, String>,
}

/// Importa uma cópia independente em um arquivo novo.
pub fn import_one(vault: &mut Vault, vb: &VaultBoard, targets:&HashMap<String,String>) -> ImportOutcome {
    let abs = vault.absolute(&vb.rel);
    let result = (|| -> Result<ImportReport> {
        let entries=catalog(vb.target.parent().context("pasta ausente")?);
        let (board, report) = if super::canvas::is_canvas(&abs) { super::canvas::import_canvas(&abs,vault)? } else { excalidraw::import_md_with_targets(&abs,vault,&entries,targets)? };
        // create_new closes the race with a concurrent import; never overwrite.
        use std::io::Write;
        let text=super::board::to_string(&board)?;
        let mut file=std::fs::OpenOptions::new().write(true).create_new(true).open(&vb.target)?;
        file.write_all(text.as_bytes())?;file.sync_all()?;
        Ok(report)
    })()
    .map_err(|e| format!("{e:#}"));
    ImportOutcome { rel: vb.rel.clone(), file: vb.target.clone(), result }
}

/// Grava `data/import-report.md`.
pub fn write_report(paths: &AppPaths, outcomes: &[ImportOutcome]) -> Result<PathBuf> {
    let mut s = String::new();
    let ok = outcomes.iter().filter(|o| o.result.is_ok()).count();
    s.push_str("# Board+ import report\n\n");
    s.push_str(&format!("Gerado em {} pelo Board+ {}.\n\n", util::now_local(), env!("CARGO_PKG_VERSION")));
    s.push_str(&format!("Boards imported: {ok} of {}.\n\n", outcomes.len()));
    s.push_str("What the items mean:\n\n");
    s.push_str("- **Skipped**: Excalidraw element types Board+ does not draw yet. They are left out of the `.board`; the original `.md` stays intact in the vault.\n");
    s.push_str("- **Images not found**: the `Embedded Files` link does not point to a file in the vault. Board+ shows a red rectangle in its place.\n");
    s.push_str("- **Unresolved links**: the element link does not match any note in the vault (note not created yet or renamed). Clicking tries to open it by name in Obsidian.\n\n");
    let mut totals = (0usize, 0usize, 0usize, 0usize, 0usize);
    for o in outcomes {
        let file = o.file.file_name().map(|f| f.to_string_lossy().to_string()).unwrap_or_default();
        s.push_str(&format!("## {file}\n\n"));
        s.push_str(&format!("- Origem: `{}`\n", o.rel));
        match &o.result {
            Err(e) => s.push_str(&format!("- **Falhou**: {e}\n")),
            Ok(r) => {
                totals.0 += r.converted;
                totals.1 += r.note_links;
                totals.2 += r.board_links;
                totals.3 += r.missing_images.len();
                totals.4 += r.unresolved_links.len();
                s.push_str(&format!(
                    "- {} elementos convertidos{}\n",
                    r.converted,
                    ""
                ));
                s.push_str(&format!("- Links: {} to notes, {} to boards, {} external\n", r.note_links, r.board_links, r.url_links));
                if !r.skipped.is_empty() {
                    let list: Vec<String> = r.skipped.iter().map(|(k, v)| format!("`{k}` ×{v}")).collect();
                    s.push_str(&format!("- Ignorados: {}\n", list.join(", ")));
                }
                for m in &r.missing_images {
                    s.push_str(&format!("- Image not found: `{m}`\n"));
                }
                for l in &r.unresolved_links {
                    s.push_str(&format!("- Link sem destino: `{l}`\n"));
                }
            }
        }
        s.push('\n');
    }
    s.push_str(&format!(
        "## Total\n\n- {} elements; {} note links; {} board links; {} images not found; {} unresolved links.\n",
        totals.0, totals.1, totals.2, totals.3, totals.4
    ));
    let file = paths.data.join("import-report.md");
    std::fs::write(&file, s).with_context(|| format!("gravando {}", file.display()))?;
    Ok(file)
}

/// A F0 gravava os boards numa árvore de pastas igual à do vault. Move os
/// `.board` das subpastas para a raiz e apaga as subpastas que ficarem vazias.
pub fn migrate_nested(boards_dir: &Path) -> usize {
    let mut moved = 0;
    let Ok(entries) = std::fs::read_dir(boards_dir) else { return 0 };
    let subdirs: Vec<PathBuf> = entries.flatten().map(|e| e.path()).filter(|p| p.is_dir()).collect();
    for sub in subdirs {
        let mut files = Vec::new();
        let mut stack = vec![sub.clone()];
        while let Some(d) = stack.pop() {
            for e in std::fs::read_dir(&d).into_iter().flatten().flatten() {
                let p = e.path();
                if p.is_dir() {
                    stack.push(p);
                } else if p.extension().is_some_and(|x| x.eq_ignore_ascii_case("board")) {
                    files.push(p);
                }
            }
        }
        for f in files {
            let Some(name) = f.file_name() else { continue };
            let dest = boards_dir.join(name);
            if dest.exists() {
                continue;
            }
            if std::fs::rename(&f, &dest).is_ok() {
                crate::log(format!("Board moved to the root: {}", dest.display()));
                moved += 1;
            }
        }
        remove_empty_dirs(&sub);
    }
    moved
}

fn remove_empty_dirs(dir: &Path) -> bool {
    let mut empty = true;
    for e in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        let p = e.path();
        if p.is_dir() {
            if !remove_empty_dirs(&p) {
                empty = false;
            }
        } else {
            empty = false;
        }
    }
    empty && std::fs::remove_dir(dir).is_ok()
}

// ---------------------------------------------------------------- recentes

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Recent {
    /// Nome do arquivo (`X.board`) na pasta de boards.
    pub file: String,
    /// Última abertura (segundos Unix).
    pub opened: i64,
}

fn recents_file(paths: &AppPaths) -> PathBuf {
    paths.data.join("recent.json")
}

pub fn load_recents(paths: &AppPaths) -> Vec<Recent> {
    std::fs::read(recents_file(paths)).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
}

pub fn save_recents(paths: &AppPaths, list: &[Recent]) {
    if let Ok(s) = serde_json::to_string_pretty(list) {
        let _ = std::fs::write(recents_file(paths), s + "\n");
    }
}

/// Marca um board como aberto agora.
pub fn touch_recent(paths: &AppPaths, file: &str) {
    let mut list = load_recents(paths);
    list.retain(|r| !r.file.eq_ignore_ascii_case(file));
    list.insert(0, Recent { file: file.to_string(), opened: util::unix_now() });
    list.truncate(50);
    save_recents(paths, &list);
}

/// Atualiza ou remove (`to = None`) um board da lista de recentes.
pub fn rename_recent(paths: &AppPaths, from: &str, to: Option<&str>) {
    let mut list = load_recents(paths);
    match to {
        Some(t) => list.iter_mut().filter(|r| r.file.eq_ignore_ascii_case(from)).for_each(|r| r.file = t.to_string()),
        None => list.retain(|r| !r.file.eq_ignore_ascii_case(from)),
    }
    save_recents(paths, &list);
}

/// Caminho livre para um board novo ou cópia: `base.board`, `base 2.board`...
pub fn free_path(dir: &Path, base: &str) -> PathBuf {
    let base = sanitize(base);
    let mut p = dir.join(format!("{base}.board"));
    let mut n = 2;
    while p.exists() {
        p = dir.join(format!("{base} {n}.board"));
        n += 1;
    }
    p
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn duplicate_names_get_campaign() {
        let rels = vec![
            "Projects/Campaigns/Sunken Keep (Renew)/03 - References/06 - Boards/Board - E. Vila de Pórtico.md".to_string(),
            "Projects/Campaigns/Sunken Keep/01 - Source/Livro Base/03 - Vila da Pórtico/Board - E. Vila de Pórtico.md".to_string(),
            "98 - Excalidraw/Workspace 01.md".to_string(),
            "06 - Archives/Patreon Idea/Death House.ex.md".to_string(),
        ];
        let plan = plan_names(&rels, Path::new("B"), &[]);
        let stems: Vec<String> = plan.iter().map(|p| p.target.file_stem().unwrap().to_string_lossy().to_string()).collect();
        assert_eq!(stems[0], "Board - E. Vila de Pórtico (Sunken Keep Renew)");
        assert_eq!(stems[1], "Board - E. Vila de Pórtico (Sunken Keep)");
        assert_eq!(stems[2], "Workspace 01");
        assert_eq!(plan[2].campaign, "Excalidraw");
        assert_eq!(stems[3], "Death House");
        assert_eq!(plan[3].campaign, "Patreon Idea");
    }

    #[test]
    fn repeated_import_gets_new_file() {
        let rels=vec!["A/Campaigns/X/Board - Y.md".into()];
        let entry=BoardEntry{path:"B/Board - Y.board".into(),stem:"Board - Y".into(),name:"Board - Y".into(),campaign:"X".into(),edited:true,mtime:0,size:0};
        let plan=plan_names(&rels,Path::new("B"),&[entry]);
        assert_eq!(plan[0].target,PathBuf::from("B/Board - Y 2.board"));
    }
}

pub fn import_targets(plan:&[VaultBoard],_existing:&[BoardEntry])->HashMap<String,String> {
    let mut out=HashMap::new();
    for item in plan {
        let file=item.target.clone();
        out.insert(item.rel.clone(),file.file_name().unwrap().to_string_lossy().into_owned());
    }
    out
}
pub fn detach_import_links(board:&mut crate::model::Board,entries:&[BoardEntry],targets:&HashMap<String,String>) {
    for element in &mut board.elements {
        if let Some(target)=element.link_target.as_mut().filter(|t|t.kind=="board"&&t.target.ends_with(".md")) {
            let name=excalidraw::board_name(Path::new(&target.target));
            let campaign=excalidraw::campaign_for(&target.target);
            target.target=targets.get(&target.target).cloned().or_else(||entries.iter()
                .find(|e|e.name==name&&e.campaign==campaign).map(|e|format!("{}.board",e.stem)))
                .unwrap_or_else(||format!("{}.board",sanitize(&name)));
        }
        if element.kind==crate::model::ElementKind::Embeddable&&element.custom_data.is_none(){element.custom_data=Some(serde_json::json!({}));}
    }
}
