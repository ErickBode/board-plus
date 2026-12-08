//! Explicit one-shot migration. Never runs at application startup.
use super::*;

fn migrate(raw:&Value,vault:&mut obsidian::Vault,targets:&HashMap<String,String>)->anyhow::Result<(Value,Value)> {
    let mut out=raw.clone();
    let source=raw.pointer("/source/vaultPath").and_then(Value::as_str);
    let near=source.and_then(|s|s.rsplit_once('/').map(|(d,_)|d));
    let campaign=raw["campaign"].as_str();
    let missing=raw["elements"].as_array().unwrap().iter().any(|e|e["type"]=="embeddable"&&e.get("customData").is_none());
    let props:HashMap<String,Value>=if missing&&source.is_some(){
        let markdown=std::fs::read_to_string(vault.absolute(source.unwrap()))?;
        let scene:Value=serde_json::from_str(&io::excalidraw::drawing_json(&markdown)?)?;
        scene["elements"].as_array().unwrap().iter().filter_map(|e|Some((e["id"].as_str()?.into(),e.get("customData")?.clone()))).collect()
    }else{HashMap::new()};
    let mut notes=0;let mut links=0;let mut options=0;let mut boards=0;
    let mut before_notes=Vec::new();let mut after_notes=Vec::new();
    let mut cache=HashMap::new();
    for e in out["elements"].as_array_mut().unwrap(){
        let embedded=e["type"]=="embeddable";
        if embedded&&e.get("customData").is_none(){e["customData"]=props.get(e["id"].as_str().unwrap()).cloned().unwrap_or(json!({}));options+=1;}
        let existing=e.get("linkTarget").cloned().filter(|v|!v.is_null());
        let mut target=existing.clone().or_else(||e["link"].as_str().and_then(|s|io::excalidraw::resolve_link(s,vault,near,&mut cache)).and_then(|t|serde_json::to_value(t).ok()));
        if embedded&&target.as_ref().is_none_or(|t|t["kind"]=="note") {
            let pair=existing.as_ref().filter(|t|t["kind"]=="note").and_then(|t|Some((t["target"].as_str()?.to_string(),t["anchor"].as_str().map(str::to_string))))
                .or_else(||e["link"].as_str().and_then(obsidian::parse_wikilink));
            if let Some((name,anchor))=pair {
                let name=if name.ends_with(".md"){name}else{format!("{name}.md")};
                if let Some(rel)=vault.resolve_in(&name,&near.into_iter().collect::<Vec<_>>(),campaign){
                    before_notes.push((e["id"].clone(),rel.clone(),anchor.clone()));
                    target=Some(json!({"kind":"note","target":rel,"anchor":anchor}));
                }
            }
        }
        if let Some(t)=target.as_mut(){
            if t["kind"]=="note" {
                let name=t["target"].as_str().context("destino ausente")?;
                let name=if name.ends_with(".md"){name.into()}else{format!("{name}.md")};
                if let Some(rel)=vault.resolve_in(&name,&near.into_iter().collect::<Vec<_>>(),campaign){t["target"]=json!(rel);}
            }
            if let Some(file)=t["target"].as_str().and_then(|s|targets.get(s)) {t["target"]=json!(file);t["kind"]=json!("board");boards+=1;}
            if t["kind"]=="board" {anyhow::ensure!(t["target"].as_str().unwrap().ends_with(".board"),"board sem destino: {t}");}
            if embedded&&t["kind"]=="note" {notes+=1;after_notes.push((e["id"].clone(),t["target"].as_str().unwrap().to_string(),t["anchor"].as_str().map(str::to_string)));}
            if e["link"].as_str().is_some_and(|s|!s.is_empty()){links+=1;}
            e["linkTarget"]=t.clone();
        }
    }
    anyhow::ensure!(before_notes==after_notes,"note targets changed");
    out.as_object_mut().unwrap().shift_remove("source");
    Ok((out,json!({"notes":notes,"resolvedLinks":links,"customDataAdded":options,"boardLinksConverted":boards,"noteDestinationsUnchanged":true})))
}

#[test]
#[ignore = "manual one-shot: cargo test detach_all_boards -- --ignored --nocapture"]
fn detach_all_boards(){
    let root=Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let dir=root.join("data/boards");
    let backup=root.join("data/cache/migration/boards-backup-pre-detach");
    assert!(backup.is_dir(),"backup required");
    let settings:Value=serde_json::from_slice(&std::fs::read(root.join("data/settings.json")).unwrap()).unwrap();
    let mut vault=obsidian::Vault::new(settings["vaultPath"].as_str().unwrap());
    let mut targets=HashMap::new();let mut inputs=Vec::new();
    for entry in std::fs::read_dir(&backup).unwrap().flatten(){
        let path=entry.path();if path.extension().is_none_or(|x|x!="board"){continue;}
        let raw:Value=serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
        if let Some(source)=raw.pointer("/source/vaultPath").and_then(Value::as_str){targets.insert(source.to_string(),path.file_name().unwrap().to_string_lossy().to_string());}
    }
    for entry in std::fs::read_dir(&dir).unwrap().flatten(){let path=entry.path();if path.extension().is_none_or(|x|x!="board"){continue;}let raw:Value=serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();inputs.push((path,raw));}
    // Validate every board before writing any file.
    let plans:Vec<_>=inputs.into_iter().map(|(p,raw)|{let (out,stats)=migrate(&raw,&mut vault,&targets).unwrap_or_else(|e|panic!("{}: {e:#}",p.display()));(p,raw,out,stats)}).collect();
    let mut writes=0;let mut report=Vec::new();
    for (path,raw,out,stats) in plans {
        let (second,_)=migrate(&out,&mut vault,&targets).unwrap();assert_eq!(out,second,"segunda passagem mudou {}",path.display());
        if raw!=out{atomic_write(&path,lossless_text(&out).unwrap().as_bytes()).unwrap();writes+=1;}
        report.push(json!({"file":path.file_name().unwrap().to_string_lossy(),"stats":stats}));
    }
    atomic_write(&root.join(if writes==0{"data/cache/migration/detach/second-pass.json"}else{"data/cache/migration/detach/migration.json"}),&serde_json::to_vec_pretty(&json!({"writes":writes,"secondPassWrites":0,"boards":report})).unwrap()).unwrap();
    println!("{} boards, {writes} writes, second pass: 0",report.len());
}
