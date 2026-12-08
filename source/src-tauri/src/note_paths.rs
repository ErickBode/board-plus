//! Read-only paths for note embeds. External Markdown is authorized by the board element.
use std::path::{Path, PathBuf};
use anyhow::{bail, Context};
use crate::{model::Element, obsidian::Vault};

pub fn is_markdown(path: &Path) -> bool {
    path.extension().is_some_and(|ext| ext.eq_ignore_ascii_case("md"))
}
fn portable(path: &Path) -> String {
    path.to_string_lossy().trim_start_matches(r"\\?\").replace('\\', "/")
}
pub fn stored_target(vault: &Path, path: &Path) -> anyhow::Result<String> {
    let path=path.canonicalize()?;
    if !path.is_file() || !is_markdown(&path) { bail!("Select a .md file"); }
    if let Ok(root)=vault.canonicalize() {
        if let Ok(rel)=path.strip_prefix(root) {return Ok(portable(rel));}
    }
    Ok(portable(&path))
}
pub fn external_note(element: &Element) -> anyhow::Result<Option<PathBuf>> {
    let Some(target)=element.link_target.as_ref().filter(|t|t.kind=="note") else {return Ok(None)};
    let path=Path::new(&target.target);
    if !path.is_absolute() {return Ok(None)}
    if element.kind!=crate::model::ElementKind::Embeddable || !is_markdown(path) {bail!("Invalid external note");}
    // Keep a missing file's path so its parent can still be watched for recreation.
    Ok(Some(path.canonicalize().unwrap_or_else(|_|path.to_path_buf())))
}
pub fn resolve_resource(vault: &mut Vault, note: &str, target: &str, campaign: Option<&str>) -> anyhow::Result<PathBuf> {
    let origin=Path::new(note);
    if origin.is_absolute() {
        let local=origin.parent().context("Missing note folder")?.join(target.replace('/', "\\"));
        if local.is_file() {return Ok(local.canonicalize()?)}
    }
    let near=note.rsplit_once('/').map(|(dir,_)|dir).unwrap_or("");
    let dirs=if origin.is_absolute(){vec![]}else{vec![near]};
    let rel=vault.resolve_in(target,&dirs,campaign).context("File not found")?;
    let root=vault.root.canonicalize()?;
    let path=vault.absolute(&rel).canonicalize()?;
    if !path.starts_with(root) {bail!("File outside the vault");}
    Ok(path)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{ElementKind,LinkTarget};
    #[test]
    fn external_paths_are_authorized_and_resolve_locally_before_vault() {
        let root=std::env::temp_dir().join(format!("board-notes-{}-{}",std::process::id(),std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()));
        let vault=root.join("vault");let outside=root.join("outside");
        std::fs::create_dir_all(&vault).unwrap();std::fs::create_dir_all(&outside).unwrap();
        for (dir,name) in [(&vault,"Inside.md"),(&outside,"Note.MD"),(&outside,"Sibling.md"),(&vault,"Sibling.md"),(&vault,"Fallback.md"),(&outside,"image.png"),(&vault,"image.png"),(&vault,"fallback.png")] {
            std::fs::write(dir.join(name),name).unwrap();
        }
        assert_eq!(stored_target(&vault,&vault.join("Inside.md")).unwrap(),"Inside.md");
        let target=stored_target(&vault,&outside.join("Note.MD")).unwrap();
        assert!(Path::new(&target).is_absolute());assert!(!target.starts_with(r"\\?\"));
        assert!(stored_target(&vault,&outside.join("image.png")).is_err());
        let mut element=Element::new("note",ElementKind::Embeddable,0.,0.,560.,480.);
        assert!(external_note(&element).unwrap().is_none());
        element.link_target=Some(LinkTarget{kind:"note".into(),target:target.clone(),anchor:None});
        assert_eq!(external_note(&element).unwrap().unwrap(),outside.join("Note.MD").canonicalize().unwrap());
        element.link_target.as_mut().unwrap().target=outside.join("image.png").to_string_lossy().into();assert!(external_note(&element).is_err());
        let mut v=Vault::new(&vault);
        for name in ["Sibling.md","image.png"] {assert_eq!(resolve_resource(&mut v,&target,name,None).unwrap(),outside.join(name).canonicalize().unwrap());}
        for name in ["Fallback.md","fallback.png"] {assert_eq!(resolve_resource(&mut v,&target,name,None).unwrap(),vault.join(name).canonicalize().unwrap());}
        assert!(resolve_resource(&mut v,&target,"missing.png",None).is_err());
        element.link_target.as_mut().unwrap().target=outside.join("Missing.md").to_string_lossy().into();assert!(external_note(&element).unwrap().is_some());
        let md="---\nsecret: hidden\n---\n# Title\n\n- [x] Task";
        assert!(!crate::notes::excerpt(md,None).unwrap().contains("secret"));
        std::fs::remove_dir_all(&root).unwrap();
    }
}
