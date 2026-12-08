//! `--stress`: board sintético com 20.000 formas, 5.000 textos e 300 imagens
//! (reusing the images of a library board). Kept in memory only.

use std::collections::BTreeMap;

use anyhow::Result;

use crate::io;
use crate::model::{Board, Camera, Element, ElementKind, ImageRef, Roundness, SCHEMA_VERSION, Theme};
use crate::obsidian::Vault;
use crate::settings::AppPaths;


const SHAPES: usize = 20_000;
const TEXTS: usize = 5_000;
const IMAGES: usize = 300;
const COLS: usize = 160;
const CELL: f64 = 140.0;

struct Rng(u64);

impl Rng {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0
    }
    fn f(&mut self) -> f64 {
        (self.next() >> 11) as f64 / (1u64 << 53) as f64
    }
    fn range(&mut self, a: f64, b: f64) -> f64 {
        a + (b - a) * self.f()
    }
    fn pick<'a, T>(&mut self, v: &'a [T]) -> &'a T {
        &v[(self.next() % v.len() as u64) as usize]
    }
}

/// Images of the first library board that has any (the stress board works without them).
fn library_images(paths: &AppPaths) -> Result<BTreeMap<String, ImageRef>> {
    for e in io::library::catalog(&paths.boards) {
        let images: BTreeMap<_, _> = io::board::load(&e.path)?.images.into_iter().filter(|(_, r)| r.width > 0).collect();
        if !images.is_empty() { return Ok(images); }
    }
    Ok(BTreeMap::new())
}

pub fn generate(paths: &AppPaths, vault: &mut Vault) -> Result<Board> {
    let _ = vault;
    let images = library_images(paths)?;
    let image_ids: Vec<String> = images.keys().cloned().collect();
    let mut rng = Rng(0x9E3779B97F4A7C15);

    let mut kinds: Vec<u8> = Vec::with_capacity(SHAPES + TEXTS + IMAGES);
    kinds.extend(std::iter::repeat_n(0u8, SHAPES));
    kinds.extend(std::iter::repeat_n(1u8, TEXTS));
    kinds.extend(std::iter::repeat_n(if image_ids.is_empty() { 0u8 } else { 2u8 }, IMAGES));
    for i in (1..kinds.len()).rev() {
        let j = (rng.next() % (i as u64 + 1)) as usize;
        kinds.swap(i, j);
    }

    let strokes = ["#1e1e1e", "#e03131", "#2f9e44", "#1971c2", "#f08c00", "#6741d9"];
    let fills = ["transparent", "transparent", "#ffc9c9", "#b2f2bb", "#a5d8ff", "#ffec99"];
    let fill_styles = ["hachure", "cross-hatch", "solid"];
    let words = [
        "Espectro", "porta", "secreta", "Sabedoria", "CD 15", "armário", "tesouro", "po", "cripta",
        "vila", "escada", "quarto", "vela", "corredor", "TRIGGER", "Nótico", "pergaminho", "anel",
    ];

    let mut elements = Vec::with_capacity(kinds.len());
    for (i, k) in kinds.iter().enumerate() {
        let col = i % COLS;
        let row = i / COLS;
        let x = col as f64 * CELL + rng.range(0.0, 20.0);
        let y = row as f64 * CELL + rng.range(0.0, 20.0);
        let id = format!("s{i}");
        let el = match k {
            1 => {
                let lines = 1 + (rng.next() % 3) as usize;
                let text: Vec<String> = (0..lines)
                    .map(|_| (0..2 + rng.next() % 3).map(|_| *rng.pick(&words)).collect::<Vec<_>>().join(" "))
                    .collect();
                let fs = rng.range(12.0, 28.0);
                let mut e = Element::new(id, ElementKind::Text, x, y, 110.0, fs * 1.25 * lines as f64);
                e.text = Some(text.join("\n"));
                e.font_size = Some(fs);
                e.line_height = Some(1.25);
                e.font_family = Some(5);
                e.text_align = Some(if rng.f() < 0.5 { "left" } else { "center" }.into());
                e.stroke_color = rng.pick(&strokes).to_string();
                e
            }
            2 => {
                let fid = rng.pick(&image_ids).clone();
                let r = &images[&fid];
                let s = 120.0 / (r.width.max(r.height) as f64);
                let mut e = Element::new(id, ElementKind::Image, x, y, r.width as f64 * s, r.height as f64 * s);
                e.image_id = Some(fid);
                e.stroke_color = "transparent".into();
                e
            }
            _ => {
                let w = rng.range(50.0, 120.0);
                let h = rng.range(40.0, 110.0);
                let roll = rng.f();
                let kind = if roll < 0.30 {
                    ElementKind::Rectangle
                } else if roll < 0.50 {
                    ElementKind::Ellipse
                } else if roll < 0.60 {
                    ElementKind::Diamond
                } else if roll < 0.70 {
                    ElementKind::Line
                } else if roll < 0.85 {
                    ElementKind::Arrow
                } else {
                    ElementKind::Freedraw
                };
                let mut e = Element::new(id, kind, x, y, w, h);
                e.stroke_color = rng.pick(&strokes).to_string();
                e.background_color = rng.pick(&fills).to_string();
                e.fill_style = rng.pick(&fill_styles).to_string();
                e.stroke_width = *rng.pick(&[1.0, 2.0, 4.0]);
                match kind {
                    ElementKind::Rectangle => e.roundness = Some(Roundness { kind: 3, value: None }),
                    ElementKind::Line | ElementKind::Arrow => {
                        let n = 2 + (rng.next() % 3) as usize;
                        let pts: Vec<[f64; 2]> =
                            (0..n).map(|j| [w * j as f64 / (n - 1) as f64, rng.range(0.0, h)]).collect();
                        e.points = Some(pts);
                        e.roundness = Some(Roundness { kind: 2, value: None });
                        if kind == ElementKind::Arrow {
                            e.end_arrowhead = Some("arrow".into());
                        }
                    }
                    ElementKind::Freedraw => {
                        let n = 40;
                        let mut p = [0.0, 0.0];
                        let pts: Vec<[f64; 2]> = (0..n)
                            .map(|_| {
                                p[0] += rng.range(0.0, w / n as f64 * 2.0);
                                p[1] = (p[1] + rng.range(-6.0, 6.0)).clamp(0.0, h);
                                p
                            })
                            .collect();
                        e.points = Some(pts);
                    }
                    _ => {}
                }
                e
            }
        };
        elements.push(el);
    }

    Ok(Board {
        schema_version: SCHEMA_VERSION,
        name: "Estresse (20.000 formas, 5.000 textos, 300 imagens)".into(),
        campaign: None,
        edited: false,
        camera: Camera::default(),
        theme: Theme::Light,
        background: "#ffffff".into(),
        grid_mode_enabled: false,
        grid_step: None,
        grid_size: None,
        images,
        elements,
    })
}
