//! Imagens: decodificação em threads separadas, pirâmide de níveis (cada nível
//! com metade do tamanho do anterior) e cache dos níveis reduzidos em
//! `data/cache/img/` (QOI, alfa pré-multiplicado). O nível 0 de uma imagem sem
//! recorte vem sempre do arquivo original do vault, que só é lido.

use std::collections::VecDeque;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Condvar, Mutex};
use std::time::Instant;

use image::{ImageFormat, ImageReader};

use super::scene::ImageSourceDesc;

/// O menor nível da pirâmide tem o lado maior com até este tamanho.
const MIN_LEVEL_SIDE: u32 = 16;

pub fn level_count(w: u32, h: u32) -> u32 {
    let mut side = w.max(h).max(1);
    let mut n = 1;
    while side > MIN_LEVEL_SIDE {
        side >>= 1;
        n += 1;
    }
    n
}

pub fn level_size(w: u32, h: u32, level: u32) -> (u32, u32) {
    ((w >> level).max(1), (h >> level).max(1))
}

pub struct LoadRequest {
    pub generation: u64,
    pub source: u32,
    pub level: u32,
    pub desc: Arc<ImageSourceDesc>,
}

pub struct LoadResult {
    pub generation: u64,
    pub source: u32,
    pub level: u32,
    /// Níveis a partir de `level`, do maior para o menor: (largura, altura, RGBA).
    pub mips: Vec<(u32, u32, Vec<u8>)>,
    pub error: Option<String>,
    pub ms: f32,
}

struct Shared {
    queue: Mutex<VecDeque<LoadRequest>>,
    cv: Condvar,
    results: Mutex<Vec<LoadResult>>,
}

pub struct Loader {
    shared: Arc<Shared>,
}

impl Loader {
    pub fn new(cache_dir: PathBuf, threads: usize, notify: Arc<dyn Fn() + Send + Sync>) -> Self {
        let shared = Arc::new(Shared {
            queue: Mutex::new(VecDeque::new()),
            cv: Condvar::new(),
            results: Mutex::new(Vec::new()),
        });
        let img_dir = cache_dir.join("img");
        for i in 0..threads {
            let shared = shared.clone();
            let notify = notify.clone();
            let dir = img_dir.clone();
            std::thread::Builder::new()
                .name(format!("imagens-{i}"))
                .spawn(move || worker(shared, dir, notify))
                .expect("image thread");
        }
        Self { shared }
    }

    /// Pedidos urgentes (imagens na tela) vão para a frente da fila.
    pub fn request(&self, req: LoadRequest, urgent: bool) {
        let mut q = self.shared.queue.lock().unwrap();
        if urgent {
            q.push_front(req);
        } else {
            q.push_back(req);
        }
        drop(q);
        self.shared.cv.notify_one();
    }

    /// Descarta pedidos de boards anteriores.
    pub fn retain_generation(&self, generation: u64) {
        self.shared.queue.lock().unwrap().retain(|r| r.generation == generation);
    }

    pub fn drain(&self) -> Vec<LoadResult> {
        std::mem::take(&mut *self.shared.results.lock().unwrap())
    }

    pub fn queued(&self) -> usize {
        self.shared.queue.lock().unwrap().len()
    }
}

fn worker(shared: Arc<Shared>, dir: PathBuf, notify: Arc<dyn Fn() + Send + Sync>) {
    loop {
        let req = {
            let mut q = shared.queue.lock().unwrap();
            loop {
                if let Some(r) = q.pop_front() {
                    break r;
                }
                q = shared.cv.wait(q).unwrap();
            }
        };
        let t = Instant::now();
        let (mips, error) = match load(&req, &dir) {
            Ok(m) => (m, None),
            Err(e) => (Vec::new(), Some(format!("{e:#}"))),
        };
        let res = LoadResult {
            generation: req.generation,
            source: req.source,
            level: req.level,
            mips,
            error,
            ms: t.elapsed().as_secs_f32() * 1000.0,
        };
        shared.results.lock().unwrap().push(res);
        notify();
    }
}

/// Carrega um nível direto, na thread atual (miniaturas). `cache_dir` é `data/cache`.
pub fn load_sync(desc: Arc<ImageSourceDesc>, source: u32, level: u32, generation: u64, cache_dir: &Path) -> LoadResult {
    let t = Instant::now();
    let req = LoadRequest { generation, source, level, desc };
    let (mips, error) = match load(&req, &cache_dir.join("img")) {
        Ok(m) => (m, None),
        Err(e) => (Vec::new(), Some(format!("{e:#}"))),
    };
    LoadResult { generation, source, level, mips, error, ms: t.elapsed().as_secs_f32() * 1000.0 }
}

fn cache_file(dir: &Path, key: &str, level: u32) -> PathBuf {
    dir.join(format!("{key}_{level}.qoi"))
}

fn load(req: &LoadRequest, dir: &Path) -> anyhow::Result<Vec<(u32, u32, Vec<u8>)>> {
    let d = &req.desc;
    let path = d.path.as_ref().ok_or_else(|| anyhow::anyhow!("image not found"))?;
    let n = level_count(d.width, d.height);
    let level = req.level.min(n - 1);

    // Com o cache pronto, lê só os níveis pedidos.
    let cached_from = if d.crop_px.is_some() { 0 } else { 1 };
    if level >= cached_from {
        let mut mips = Vec::new();
        for l in level..n {
            match read_qoi(&cache_file(dir, &d.key, l)) {
                Some(m) => mips.push(m),
                None => break,
            }
        }
        if mips.len() == (n - level) as usize {
            return Ok(mips);
        }
    }

    // Sem cache: decodifica o original, recorta, pré-multiplica e monta a pirâmide.
    let img = ImageReader::open(path)?.with_guessed_format()?.decode()?;
    let mut rgba = img.into_rgba8();
    if let Some([x, y, w, h]) = d.crop_px {
        let w = w.min(rgba.width().saturating_sub(x));
        let h = h.min(rgba.height().saturating_sub(y));
        rgba = image::imageops::crop_imm(&rgba, x, y, w.max(1), h.max(1)).to_image();
    }
    let (mut w, mut h) = rgba.dimensions();
    if (w, h) != (d.width, d.height) {
        // O arquivo mudou de tamanho desde a importação: ajusta ao tamanho registrado.
        rgba = image::imageops::resize(&rgba, d.width.max(1), d.height.max(1), image::imageops::FilterType::Triangle);
        (w, h) = (d.width.max(1), d.height.max(1));
    }
    let mut data = rgba.into_raw();
    premultiply(&mut data);
    let mut levels = vec![(w, h, data)];
    for _ in 1..n {
        let (pw, ph, prev) = levels.last().unwrap();
        let next = downsample(prev, *pw, *ph);
        levels.push(next);
    }
    let _ = std::fs::create_dir_all(dir);
    for (l, (lw, lh, px)) in levels.iter().enumerate() {
        if (l as u32) < cached_from {
            continue;
        }
        let file = cache_file(dir, &d.key, l as u32);
        if !file.exists() {
            let tmp = file.with_extension(format!("tmp{}", std::process::id()));
            if image::save_buffer_with_format(&tmp, px, *lw, *lh, image::ExtendedColorType::Rgba8, ImageFormat::Qoi).is_ok() {
                let _ = std::fs::rename(&tmp, &file);
            } else {
                let _ = std::fs::remove_file(&tmp);
            }
        }
    }
    Ok(levels.split_off(level as usize))
}

fn read_qoi(path: &Path) -> Option<(u32, u32, Vec<u8>)> {
    let bytes = std::fs::read(path).ok()?;
    let img = image::load_from_memory_with_format(&bytes, ImageFormat::Qoi).ok()?.into_rgba8();
    let (w, h) = img.dimensions();
    Some((w, h, img.into_raw()))
}

fn premultiply(px: &mut [u8]) {
    for p in px.chunks_exact_mut(4) {
        let a = p[3] as u32;
        if a < 255 {
            p[0] = ((p[0] as u32 * a + 127) / 255) as u8;
            p[1] = ((p[1] as u32 * a + 127) / 255) as u8;
            p[2] = ((p[2] as u32 * a + 127) / 255) as u8;
        }
    }
}

/// Reduz pela metade com média 2×2 (tamanhos arredondados para baixo, como os
/// níveis de mipmap da GPU).
fn downsample(src: &[u8], w: u32, h: u32) -> (u32, u32, Vec<u8>) {
    let (nw, nh) = ((w >> 1).max(1), (h >> 1).max(1));
    let mut out = vec![0u8; (nw * nh * 4) as usize];
    let sw = w as usize;
    for y in 0..nh as usize {
        let y0 = (y * 2).min(h as usize - 1);
        let y1 = (y * 2 + 1).min(h as usize - 1);
        for x in 0..nw as usize {
            let x0 = (x * 2).min(w as usize - 1);
            let x1 = (x * 2 + 1).min(w as usize - 1);
            for c in 0..4 {
                let s = src[(y0 * sw + x0) * 4 + c] as u32
                    + src[(y0 * sw + x1) * 4 + c] as u32
                    + src[(y1 * sw + x0) * 4 + c] as u32
                    + src[(y1 * sw + x1) * 4 + c] as u32;
                out[(y * nw as usize + x) * 4 + c] = ((s + 2) / 4) as u8;
            }
        }
    }
    (nw, nh, out)
}
