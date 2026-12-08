//! Acesso somente leitura ao vault do Obsidian: resolver links `[[...]]` para
//! caminhos. Nada aqui grava no vault.

use std::collections::HashMap;
use std::path::{Path, PathBuf};

pub struct Vault {
    pub root: PathBuf,
    /// Índice nome-do-arquivo (minúsculo) -> caminhos relativos. Montado sob
    /// demanda, só com a listagem das pastas (nenhum arquivo é aberto).
    by_name: Option<HashMap<String, Vec<String>>>,
}

impl Vault {
    pub fn new(root: impl Into<PathBuf>) -> Self {
        Self { root: root.into(), by_name: None }
    }

    /// Caminho relativo ao vault, com `/`, se `abs` estiver dentro dele.
    pub fn relative(&self, abs: &Path) -> Option<String> {
        let rel = abs.strip_prefix(&self.root).ok()?;
        Some(to_slash(rel))
    }

    pub fn absolute(&self, rel: &str) -> PathBuf {
        self.root.join(rel.replace('/', "\\"))
    }

    /// Resolve o alvo de um link de arquivo (`pasta/arquivo.png` ou só
    /// `arquivo.png`). A campanha preferida vem de `near_dir`.
    pub fn resolve_file(&mut self, target: &str, near_dir: Option<&str>) -> Option<String> {
        let near: Vec<&str> = near_dir.into_iter().collect();
        self.resolve_in(target, &near, None)
    }

    /// Resolução de nomes repetidos (decisão do usuário, 03/12/2026), em ordem:
    ///
    /// 1. caminho explícito (`pasta/arquivo` que existe a partir da raiz);
    /// 2. mesma pasta de um dos `near` (pasta do board ou da nota de origem);
    /// 3. mesma campanha (`campaign`, ou a campanha do primeiro `near`);
    /// 4. regra do Obsidian: o caminho mais curto.
    ///
    /// Dentro da mesma campanha, ganha o caminho que divide mais pastas com
    /// `near` e, empatado, o mais curto.
    pub fn resolve_in(&mut self, target: &str, near: &[&str], campaign: Option<&str>) -> Option<String> {
        let target = target.trim().trim_start_matches('/');
        if target.is_empty() {
            return None;
        }
        if target.contains('/') && self.absolute(target).is_file() {
            return Some(target.to_string());
        }
        for dir in near {
            let candidate = if dir.is_empty() { target.to_string() } else { format!("{dir}/{target}") };
            if self.absolute(&candidate).is_file() {
                return Some(candidate);
            }
        }
        let campaign = campaign
            .map(str::to_string)
            .or_else(|| near.first().map(|d| campaign_for(&format!("{d}/x"))))
            .filter(|c| !c.is_empty());
        let name = target.rsplit('/').next().unwrap_or(target).to_lowercase();
        // Caminho parcial (`pasta/nota`): só os arquivos que terminam nele.
        let suffix = target.contains('/').then(|| format!("/{}", target.to_lowercase()));
        let index = self.index();
        let list: Vec<&String> = index
            .get(&name)?
            .iter()
            .filter(|p| suffix.as_ref().is_none_or(|s| format!("/{}", p.to_lowercase()).ends_with(s.as_str())))
            .collect();
        let same: Vec<&String> = match &campaign {
            Some(c) => list.iter().copied().filter(|p| campaign_for(p).eq_ignore_ascii_case(c)).collect(),
            None => Vec::new(),
        };
        if !same.is_empty() {
            let best = same.into_iter().max_by(|a, b| {
                let ca = near.iter().map(|d| common_prefix_len(d, a)).max().unwrap_or(0);
                let cb = near.iter().map(|d| common_prefix_len(d, b)).max().unwrap_or(0);
                ca.cmp(&cb).then(b.len().cmp(&a.len())).then(b.cmp(a))
            })?;
            return Some(best.clone());
        }
        list.into_iter().min_by(|a, b| a.len().cmp(&b.len()).then(a.cmp(b))).cloned()
    }

    fn index(&mut self) -> &HashMap<String, Vec<String>> {
        if self.by_name.is_none() {
            let mut map: HashMap<String, Vec<String>> = HashMap::new();
            let mut stack = vec![self.root.clone()];
            while let Some(dir) = stack.pop() {
                let Ok(entries) = std::fs::read_dir(&dir) else { continue };
                for entry in entries.flatten() {
                    let name = entry.file_name().to_string_lossy().to_string();
                    let Ok(ft) = entry.file_type() else { continue };
                    if ft.is_dir() {
                        // Pastas ocultas (.obsidian, .git, .trash) e de build ficam de fora.
                        if name.starts_with('.') || name == "node_modules" || name == "target" {
                            continue;
                        }
                        stack.push(entry.path());
                    } else if ft.is_file() {
                        if let Some(rel) = self.relative(&entry.path()) {
                            map.entry(name.to_lowercase()).or_default().push(rel);
                        }
                    }
                }
            }
            self.by_name = Some(map);
        }
        self.by_name.as_ref().unwrap()
    }
}

/// Campanha de um caminho do vault: a pasta logo abaixo de `Campaigns/`. Fora
/// de `Campaigns`, a primeira pasta sem o prefixo numérico (`01 - Projects`),
/// ou a última pasta sem o prefixo.
pub fn campaign_for(vault_rel: &str) -> String {
    let parts: Vec<&str> = vault_rel.split('/').collect();
    let dirs = &parts[..parts.len().saturating_sub(1)];
    if let Some(i) = dirs.iter().position(|d| d.eq_ignore_ascii_case("Campaigns")) {
        if let Some(c) = dirs.get(i + 1) {
            return c.to_string();
        }
    }
    if let Some(d) = dirs.iter().find(|d| strip_number(d) == **d) {
        return d.to_string();
    }
    dirs.last().map(|d| strip_number(d).to_string()).unwrap_or_default()
}

/// Tira o prefixo `NN - ` de uma pasta.
fn strip_number(d: &str) -> &str {
    match d.split_once(" - ") {
        Some((n, rest)) if !n.is_empty() && n.chars().all(|c| c.is_ascii_digit()) => rest,
        _ => d,
    }
}

fn common_prefix_len(a: &str, b: &str) -> usize {
    a.split('/').zip(b.split('/')).take_while(|(x, y)| x == y).count()
}

pub fn to_slash(p: &Path) -> String {
    p.components()
        .map(|c| c.as_os_str().to_string_lossy().to_string())
        .collect::<Vec<_>>()
        .join("/")
}

/// Separa um link `[[alvo#âncora|apelido]]` em (alvo, âncora).
pub fn parse_wikilink(raw: &str) -> Option<(String, Option<String>)> {
    let s = raw.trim();
    let inner = s.strip_prefix("![[").or_else(|| s.strip_prefix("[["))?;
    let inner = inner.strip_suffix("]]").unwrap_or(inner);
    let inner = inner.split('|').next().unwrap_or(inner);
    let (target, anchor) = match inner.split_once('#') {
        Some((t, a)) => (t.to_string(), Some(a.to_string())),
        None => (inner.to_string(), None),
    };
    Some((target.trim().to_string(), anchor))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Vault falso em `data/cache` (nada no vault real).
    fn fake_vault(files: &[&str]) -> (PathBuf, Vault) {
        let root = crate::settings::AppPaths::detect().cache.join(format!("vault-test-{}-{}", std::process::id(), files.len()));
        let _ = std::fs::remove_dir_all(&root);
        for f in files {
            let p = root.join(f.replace('/', "\\"));
            std::fs::create_dir_all(p.parent().unwrap()).unwrap();
            std::fs::write(&p, "x").unwrap();
        }
        (root.clone(), Vault::new(root))
    }

    const ORIGINAL: &str = "Projects/Campaigns/Sunken Keep/03 - References/N2c. Bar.md";
    const RENEW: &str = "Projects/Campaigns/Sunken Keep (Renew)/03 - References/N/Locais/N2c. Bar.md";
    const BOARDS: &str = "Projects/Campaigns/Sunken Keep (Renew)/03 - References/06 - Boards";

    #[test]
    fn repeated_names_prefer_board_campaign() {
        let (root, mut v) = fake_vault(&[
            ORIGINAL,
            RENEW,
            "Projects/Campaigns/Sunken Keep (Renew)/03 - References/06 - Boards/Local.md",
            "Projects/Campaigns/Sunken Keep/03 - References/Local.md",
            "Notas/Curta.md",
            "01 - Projects/Longa/Pasta/Curta.md",
            "Projects/Campaigns/Outra/Mapa.png",
        ]);
        // 3. Mesma campanha do board, mesmo com o original mais curto (o Obsidian escolheria o original).
        assert_eq!(v.resolve_in("N2c. Bar.md", &[BOARDS], Some("Sunken Keep (Renew)")).as_deref(), Some(RENEW));
        // A campanha sai da pasta do board quando não é informada.
        assert_eq!(v.resolve_file("N2c. Bar.md", Some(BOARDS)).as_deref(), Some(RENEW));
        // Board da campanha original continua com a nota original.
        assert_eq!(v.resolve_in("N2c. Bar.md", &[], Some("Sunken Keep")).as_deref(), Some(ORIGINAL));
        // 1. Caminho explícito ganha de tudo.
        assert_eq!(v.resolve_in(ORIGINAL, &[BOARDS], Some("Sunken Keep (Renew)")).as_deref(), Some(ORIGINAL));
        // Caminho parcial filtra pelo final.
        assert_eq!(v.resolve_in("Sunken Keep/03 - References/N2c. Bar.md", &[BOARDS], None).as_deref(), Some(ORIGINAL));
        // 2. Mesma pasta do board ou da nota de origem.
        let near_original = "Projects/Campaigns/Sunken Keep/03 - References";
        assert_eq!(
            v.resolve_in("Local.md", &[BOARDS, near_original], Some("Sunken Keep (Renew)")).as_deref(),
            Some("Projects/Campaigns/Sunken Keep (Renew)/03 - References/06 - Boards/Local.md")
        );
        assert_eq!(
            v.resolve_in("Local.md", &[near_original], Some("Sunken Keep (Renew)")).as_deref(),
            Some("Projects/Campaigns/Sunken Keep/03 - References/Local.md")
        );
        // 4. Sem campanha em comum: o caminho mais curto, como o Obsidian.
        assert_eq!(v.resolve_in("Curta.md", &[BOARDS], None).as_deref(), Some("Notas/Curta.md"));
        assert_eq!(v.resolve_in("Mapa.png", &[BOARDS], None).as_deref(), Some("Projects/Campaigns/Outra/Mapa.png"));
        assert!(v.resolve_in("Nada.md", &[BOARDS], None).is_none());
        std::fs::remove_dir_all(root).unwrap();
    }
}
