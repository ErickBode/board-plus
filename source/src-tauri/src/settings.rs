//! Pastas do app e `data/settings.json`. Tudo fica relativo ao exe; nada em AppData.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use anyhow::Result;
use serde::{Deserialize, Serialize};

/// No vault by default: Obsidian is optional and is chosen in Settings.
pub const DEFAULT_VAULT: &str = "";
pub const DEFAULT_BOARDS_DIR: &str = "data/boards";
/// Passos do tamanho da interface.
pub const UI_SCALES: [f32; 6] = [0.75, 0.8, 0.9, 1.0, 1.1, 1.25];

/// Passo seguinte (`dir` = +1 ou -1) do tamanho da interface.
pub fn step_ui_scale(current: f32, dir: i32) -> f32 {
    let i = UI_SCALES.iter().position(|s| (s - current).abs() < 0.01).unwrap_or(3) as i32;
    UI_SCALES[(i + dir).clamp(0, UI_SCALES.len() as i32 - 1) as usize]
}

#[derive(Clone, Debug)]
pub struct AppPaths {
    pub root: PathBuf,
    pub data: PathBuf,
    pub boards: PathBuf,
    pub cache: PathBuf,
}

impl AppPaths {
    /// A raiz é a pasta do exe. Durante o desenvolvimento (exe dentro de
    /// `source\target\...`) a raiz é a pasta acima de `source`.
    pub fn detect() -> Self {
        let exe = std::env::current_exe().unwrap_or_else(|_| PathBuf::from("."));
        let exe_dir = exe.parent().map(Path::to_path_buf).unwrap_or_else(|| PathBuf::from("."));
        let mut root = exe_dir.clone();
        let mut cur: Option<&Path> = Some(&exe_dir);
        while let Some(dir) = cur {
            if dir.file_name().is_some_and(|n| n.eq_ignore_ascii_case("target")) {
                if let Some(parent) = dir.parent() {
                    let source = if parent.file_name().is_some_and(|n| n == "src-tauri") { parent.parent().unwrap_or(parent) } else { parent };
                    if source.file_name().is_some_and(|n| n.eq_ignore_ascii_case("source")) {
                        if let Some(r) = source.parent() {
                            root = r.to_path_buf();
                        }
                    }
                }
                break;
            }
            cur = dir.parent();
        }
        let data = root.join("data");
        Self { boards: data.join("boards"), cache: data.join("cache"), data, root }
    }

    /// Aplica a pasta dos boards das Settings (relativa à pasta do app ou absoluta).
    pub fn with_boards_dir(mut self, dir: &str) -> Self {
        let d = dir.trim();
        if !d.is_empty() {
            let p = PathBuf::from(d.replace('/', "\\"));
            self.boards = if p.is_absolute() { p } else { self.root.join(p) };
        }
        self
    }

    pub fn thumbs(&self) -> PathBuf {
        self.cache.join("thumbs")
    }
}

/// Defaults: squares (Excalidraw lines), the plugin's 50% opacity, no snapping.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct GridSettings {
    /// 0 = transparent, 100 = opaque.
    pub opacity: u8,
    /// `lines` (squares) or `dots`.
    pub style: String,
    /// Drawing and moving snap to the grid while it shows.
    pub snap: bool,
}

impl Default for GridSettings {
    fn default() -> Self {
        Self { opacity: 50, style: "lines".into(), snap: false }
    }
}

/// Posição e tamanho da janela (pixels físicos), gravados ao fechar.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WindowGeometry {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub maximized: bool,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub vault_path: String,
    /// Nome do vault nos links `obsidian://` (vazio = nome da pasta do vault).
    pub vault_name: String,
    /// Pasta dos `.board`, relativa à pasta do app ou absoluta.
    pub boards_dir: String,
    /// Atalhos alterados pelo usuário (ação -> combinações). As ações que não
    /// aparecem aqui usam o padrão.
    pub shortcuts: BTreeMap<String, Vec<String>>,
    /// Tamanho da interface (1.0 = 100%), independente do zoom do canvas.
    pub ui_scale: f32,
    /// Boards fixed at the top of the library, in pin order (file names).
    pub pinned_boards: Vec<String>,
    /// Guias de alinhamento com outros elementos ao mover e redimensionar.
    pub snap_to_objects: bool,
    /// Board travado para consulta (sem selecionar nem editar).
    pub view_mode: bool,
    /// Drawing tools stay active after creating an element (Excalidraw's tool lock); off by default, like Excalidraw.
    pub keep_tool: bool,
    /// Grid look for every board: squares or dots, opacity, snapping.
    pub grid: GridSettings,
    /// Janela na última vez que o app fechou.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub window: Option<WindowGeometry>,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            vault_path: DEFAULT_VAULT.to_string(),
            vault_name: String::new(),
            boards_dir: DEFAULT_BOARDS_DIR.into(),
            shortcuts: BTreeMap::new(),
            ui_scale: 1.0,
            pinned_boards: Vec::new(),
            snap_to_objects: false,
            view_mode: false,
            keep_tool: false,
            grid: GridSettings::default(),
            window: None,
        }
    }
}

impl Settings {
    /// Lê `data/settings.json`; cria com os valores padrão na primeira execução.
    /// Campos novos ganham o valor padrão e o arquivo é regravado completo.
    pub fn load_or_create(paths: &AppPaths) -> Result<Self> {
        let file = paths.data.join("settings.json");
        if let Ok(bytes) = std::fs::read(&file) {
            if let Ok(s) = serde_json::from_slice::<Settings>(&bytes) {
                let full = serde_json::to_string_pretty(&s)? + "\n";
                if full.as_bytes() != bytes.as_slice() {
                    let _ = std::fs::write(&file, full);
                }
                return Ok(s);
            }
        }
        let s = Settings::default();
        s.save(paths)?;
        Ok(s)
    }

    pub fn save(&self, paths: &AppPaths) -> Result<()> {
        std::fs::create_dir_all(&paths.data)?;
        let file = paths.data.join("settings.json");
        let tmp = file.with_extension("json.tmp");
        std::fs::write(&tmp, serde_json::to_string_pretty(self)? + "\n")?;
        std::fs::rename(&tmp, &file)?;
        Ok(())
    }

    /// Tamanho da interface dentro dos passos aceitos.
    pub fn ui_scale(&self) -> f32 {
        if self.ui_scale.is_finite() { self.ui_scale.clamp(0.75, 1.25) } else { 1.0 }
    }

    /// Nome do vault para os links `obsidian://`.
    pub fn vault_name(&self) -> String {
        if !self.vault_name.trim().is_empty() {
            return self.vault_name.trim().to_string();
        }
        Path::new(&self.vault_path).file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default()
    }
}

#[cfg(test)]
mod compatibility_tests {
    #[test]
    fn legacy_appearance_is_ignored_without_losing_preferences() {
        let s: super::Settings=serde_json::from_str(r#"{"theme":"light","note_style":"board","noteStyle":"board","uiScale":0.8,"vaultName":"Meu vault"}"#).unwrap();
        assert_eq!(s.ui_scale(),0.8);
        assert_eq!(s.vault_name,"Meu vault");
        let json=serde_json::to_value(s).unwrap();
        assert!(json.get("theme").is_none() && json.get("noteStyle").is_none());
    }

    #[test]
    fn canvas_preferences_round_trip() {
        let s: super::Settings=serde_json::from_str(r#"{"snapToObjects":true,"viewMode":true}"#).unwrap();
        assert!(s.snap_to_objects && s.view_mode);
        let json=serde_json::to_value(s).unwrap();
        assert_eq!(json["snapToObjects"],true);
        assert_eq!(json["viewMode"],true);
        let d: super::Settings=serde_json::from_str("{}").unwrap();
        assert!(!d.snap_to_objects && !d.view_mode && !d.keep_tool);
        let k: super::Settings=serde_json::from_str(r#"{"keepTool":true}"#).unwrap();
        assert!(k.keep_tool);
        assert_eq!(d.grid, super::GridSettings { opacity: 50, style: "lines".into(), snap: false });
        let g: super::Settings=serde_json::from_str(r#"{"grid":{"opacity":20,"style":"dots","color":"","vertical":false}}"#).unwrap();
        assert_eq!((g.grid.opacity,g.grid.style.as_str(),g.grid.snap),(20,"dots",false));
        assert_eq!(serde_json::to_value(&g).unwrap()["grid"]["opacity"],20);
    }

    #[test]
    fn legacy_graphics_block_is_ignored() {
        let s: super::Settings=serde_json::from_str(r#"{"graphics":{"fpsLimit":30,"presentMode":"fifo","msaa":1,"backend":"vulkan"},"uiScale":0.9}"#).unwrap();
        assert_eq!(s.ui_scale(),0.9);
        assert!(serde_json::to_value(s).unwrap().get("graphics").is_none());
    }
}
