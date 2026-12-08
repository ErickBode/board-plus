//! Modelo do board: elementos, imagens e câmera. É também o formato `.board` v1
//! (ver `io::board`), por isso os nomes dos campos seguem o JSON.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

pub const SCHEMA_VERSION: u32 = 1;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Board {
    pub schema_version: u32,
    pub name: String,
    /// Campanha (pasta logo abaixo de `Campaigns/` no vault), usada no filtro
    /// da tela inicial.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[serde(rename = "folder", alias = "campaign")]
    pub campaign: Option<String>,
    /// Indicador legado preservado para compatibilidade dos arquivos.
    #[serde(default, skip_serializing_if = "is_false")]
    pub edited: bool,
    pub camera: Camera,
    #[serde(default)]
    pub theme: Theme,
    pub background: String,
    /// Grade do Excalidraw (`appState.gridModeEnabled`/`gridSize`), por board.
    #[serde(default, skip_serializing_if = "is_false")]
    pub grid_mode_enabled: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub grid_size: Option<u32>,
    /// Excalidraw `appState.gridStep`: a bold line every N grid lines (absent = 5).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub grid_step: Option<u32>,
    /// Tabela de imagens, indexada pelo id do arquivo (no Excalidraw, o sha1 dos bytes).
    #[serde(default)]
    pub images: BTreeMap<String, ImageRef>,
    pub elements: Vec<Element>,
}

/// Destino resolvido de um link (`link` guarda o texto original).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LinkTarget {
    /// `note` (abre no Obsidian), `url` (navegador) ou `board` (outro board).
    pub kind: String,
    /// Caminho relativo ao vault (nota), URL, ou nome do `.board` sem extensão.
    pub target: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub anchor: Option<String>,
}

/// Câmera no estilo Excalidraw: `x`/`y` é o canto superior esquerdo da tela em
/// coordenadas da cena e `zoom` é 1.0 para 100%.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
pub struct Camera {
    pub x: f64,
    pub y: f64,
    pub zoom: f64,
}

impl Default for Camera {
    fn default() -> Self {
        Self { x: 0.0, y: 0.0, zoom: 1.0 }
    }
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, Default, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Theme {
    #[default]
    Light,
    Dark,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ImageRef {
    /// Caminho relativo ao vault, com `/`. Vazio se o arquivo não foi encontrado.
    /// `app:` aponta para uma cópia dentro de `data/` (imagens inseridas no app).
    pub path: String,
    /// Hash do conteúdo (sha1 do Excalidraw).
    pub hash: String,
    /// Link original do Excalidraw (`[[...]]`), guardado para reapontar depois.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub link: String,
    pub width: u32,
    pub height: u32,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Hash)]
#[serde(rename_all = "lowercase")]
pub enum ElementKind {
    Rectangle,
    Ellipse,
    Diamond,
    Line,
    Arrow,
    Freedraw,
    Text,
    Image,
    Embeddable,
    Frame,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
pub struct Roundness {
    #[serde(rename = "type")]
    pub kind: u8,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub value: Option<f64>,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Crop {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    pub natural_width: f64,
    pub natural_height: f64,
}

fn is_zero(v: &f64) -> bool {
    *v == 0.0
}
fn is_false(v: &bool) -> bool {
    !*v
}
fn is_100(v: &f64) -> bool {
    *v == 100.0
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Element {
    pub id: String,
    #[serde(rename = "type")]
    pub kind: ElementKind,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    #[serde(default, skip_serializing_if = "is_zero")]
    pub angle: f64,
    pub stroke_color: String,
    pub background_color: String,
    pub fill_style: String,
    pub stroke_width: f64,
    pub stroke_style: String,
    pub roughness: f64,
    #[serde(default = "default_opacity", skip_serializing_if = "is_100")]
    pub opacity: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub roundness: Option<Roundness>,
    #[serde(default)]
    pub seed: u64,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub group_ids: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub frame_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub link: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub link_target: Option<LinkTarget>,
    #[serde(default, skip_serializing_if = "is_false")]
    pub locked: bool,
    /// Opções do embed do plugin Excalidraw, preservadas sem perda.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub custom_data: Option<serde_json::Value>,

    // Linhas, setas e lápis.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub points: Option<Vec<[f64; 2]>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub start_arrowhead: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub end_arrowhead: Option<String>,
    #[serde(default, skip_serializing_if = "is_false")]
    pub elbowed: bool,
    /// Conector curvo (estilo Miro): `points` é o polígono de controle de uma Bézier cúbica.
    #[serde(default, skip_serializing_if = "is_false")]
    pub bezier: bool,
    #[serde(default, skip_serializing_if = "is_false")]
    pub polygon: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub start_binding: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub end_binding: Option<String>,

    // Lápis.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pressures: Option<Vec<f32>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub simulate_pressure: Option<bool>,
    /// Excalidraw `strokeOptions` (pen pressure variability, streamline), kept as is.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stroke_options: Option<serde_json::Value>,

    // Texto.
    #[serde(default, skip_serializing_if = "is_false")]
    pub wrap_text: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub font_size: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub font_family: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text_align: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub vertical_align: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub line_height: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub container_id: Option<String>,

    // Imagem.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub image_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub crop: Option<Crop>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scale: Option<[f64; 2]>,

    // Frame.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
}

fn default_opacity() -> f64 {
    100.0
}

impl Element {
    /// Elemento vazio com os estilos padrão do Excalidraw.
    pub fn new(id: impl Into<String>, kind: ElementKind, x: f64, y: f64, w: f64, h: f64) -> Self {
        Self {
            id: id.into(),
            kind,
            x,
            y,
            width: w,
            height: h,
            angle: 0.0,
            stroke_color: "#1e1e1e".into(),
            background_color: "transparent".into(),
            fill_style: "solid".into(),
            stroke_width: 2.0,
            stroke_style: "solid".into(),
            roughness: 1.0,
            opacity: 100.0,
            roundness: None,
            seed: 1,
            group_ids: Vec::new(),
            frame_id: None,
            link: None,
            link_target: None,
            locked: false,
            custom_data: None,
            points: None,
            start_arrowhead: None,
            end_arrowhead: None,
            elbowed: false,
            bezier: false,
            polygon: false,
            start_binding: None,
            end_binding: None,
            pressures: None,
            simulate_pressure: None,
            stroke_options: None,
            wrap_text: false,
            text: None,
            font_size: None,
            font_family: None,
            text_align: None,
            vertical_align: None,
            line_height: None,
            container_id: None,
            image_id: None,
            crop: None,
            scale: None,
            name: None,
        }
    }
}
