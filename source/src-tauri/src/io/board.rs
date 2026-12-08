//! Formato `.board` v1: JSON legível. O cabeçalho e a tabela de imagens ficam
//! indentados; cada elemento ocupa uma linha, o que deixa o diff no git legível.

use std::path::Path;
use std::io::Write;

use anyhow::{Context, Result, bail};

use crate::model::{Board, SCHEMA_VERSION};

pub fn load(path: &Path) -> Result<Board> {
    let bytes = std::fs::read(path).with_context(|| format!("lendo {}", path.display()))?;
    let board: Board = serde_json::from_slice(&bytes)
        .with_context(|| format!("Invalid JSON in {}", path.display()))?;
    if board.schema_version > SCHEMA_VERSION {
        bail!(
            "{} uses schema {} and this app only knows up to {}",
            path.display(),
            board.schema_version,
            SCHEMA_VERSION
        );
    }
    Ok(board)
}

pub fn to_string(board: &Board) -> Result<String> {
    let mut value = serde_json::to_value(board)?;
    let obj = value.as_object_mut().context("board is not an object")?;
    let elements = obj.shift_remove("elements").unwrap_or_default();
    let mut out = serde_json::to_string_pretty(&value)?;
    // Tira o `}` final para anexar os elementos, um por linha.
    let end = out.rfind('}').context("JSON truncado")?;
    out.truncate(end);
    while out.ends_with(char::is_whitespace) {
        out.pop();
    }
    out.push_str(",\n  \"elements\": [\n");
    let list = elements.as_array().map(Vec::as_slice).unwrap_or(&[]);
    for (i, el) in list.iter().enumerate() {
        out.push_str("    ");
        out.push_str(&serde_json::to_string(el)?);
        if i + 1 < list.len() {
            out.push(',');
        }
        out.push('\n');
    }
    out.push_str("  ]\n}\n");
    Ok(out)
}

pub fn save(path: &Path, board: &Board) -> Result<()> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let text = to_string(board)?;
    let tmp = path.with_extension("board.tmp");
    let mut file=std::fs::File::create(&tmp)?;
    file.write_all(text.as_bytes())?;
    file.sync_all()?;
    drop(file);
    std::fs::rename(&tmp, path)?;
    Ok(())
}
