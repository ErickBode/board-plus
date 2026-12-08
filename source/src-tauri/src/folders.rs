//! Folder metadata only: board files stay in place and unknown JSON is preserved.
use super::*;

pub fn normalize(raw: &mut Value) {
    if let Some(obj)=raw.as_object_mut() {
        let legacy=obj.remove("campaign");
        if !obj.contains_key("folder") { obj.insert("folder".into(),legacy.unwrap_or(Value::Null)); }
    }
}
pub fn backup(b:&Backend)->anyhow::Result<()> {
    let dest=b.paths.cache.join("redesign/boards-backup-pre-folders");
    writable(&dest,Path::new(&b.settings.vault_path))?;
    if dest.join(".complete").exists(){return Ok(());}
    fn copy(src:&Path,dst:&Path)->anyhow::Result<()> {
        std::fs::create_dir_all(dst)?;
        for entry in std::fs::read_dir(src)? {
            let entry=entry?;let target=dst.join(entry.file_name());
            if entry.file_type()?.is_dir(){copy(&entry.path(),&target)?;}
            else if !target.exists(){std::fs::copy(entry.path(),target)?;}
        }
        Ok(())
    }
    if b.paths.boards.exists(){copy(&b.paths.boards,&dest.join("boards"))?;}
    atomic_write(&dest.join(".complete"),b"Backup completed before folder migration\n")
}
/// Folders are paths: `RPG/Sunken Keep/Renew` is a subfolder of `RPG/Sunken Keep`.
pub fn clean_path(path:&str)->String {path.split('/').map(str::trim).collect::<Vec<_>>().join("/")}
fn valid_path(path:&str)->bool {!path.is_empty()&&path.split('/').all(|s|!s.is_empty())}
/// `folder` is `root` or one of its subfolders.
pub fn within(folder:&str,root:&str)->bool {folder==root||folder.strip_prefix(root).is_some_and(|rest|rest.starts_with('/'))}
fn parent(path:&str)->Option<&str> {path.rsplit_once('/').map(|(p,_)|p)}
/// Adds the missing parent folders; true when something was added.
fn add_parents(folders:&mut Vec<String>)->bool {
    let mut changed=false;let mut i=0;
    while i<folders.len() {
        let mut up=parent(&folders[i]).map(str::to_string);
        while let Some(p)=up {if !folders.contains(&p){folders.push(p.clone());changed=true;}up=parent(&p).map(str::to_string);}
        i+=1;
    }
    changed
}
pub fn list(b:&Backend)->anyhow::Result<Vec<String>> {
    let file=b.paths.data.join("library.json");
    let mut raw=if file.exists(){serde_json::from_slice::<Value>(&std::fs::read(&file)?)?}else{json!({"folders":[]})};
    let mut folders:Vec<String>=serde_json::from_value(raw["folders"].clone())?;
    let mut changed=false;
    for entry in io::library::catalog(&b.paths.boards) {
        if !entry.campaign.is_empty()&&!folders.contains(&entry.campaign){folders.push(entry.campaign.clone());changed=true;}
        let mut board:Value=serde_json::from_slice(&std::fs::read(&entry.path)?)?;
        if board.get("campaign").is_some() {
            backup(b)?;writable(&entry.path,Path::new(&b.settings.vault_path))?;
            normalize(&mut board);
            let old=util::fnv(&format!("{}|{}|{}|v2",entry.path.display(),entry.mtime,entry.size));
            let modified=entry.path.metadata()?.modified()?;
            atomic_write(&entry.path,lossless_text(&board)?.as_bytes())?;
            // Migration is metadata only: keep "last edited" order and dates intact.
            std::fs::OpenOptions::new().write(true).open(&entry.path)?.set_modified(modified)?;
            let meta=entry.path.metadata()?;
            let new=util::fnv(&format!("{}|{}|{}|v2",entry.path.display(),meta.modified().map(util::unix_of).unwrap_or(0),meta.len()));
            let from=b.paths.thumbs().join(format!("{old:016x}.png"));
            let to=b.paths.thumbs().join(format!("{new:016x}.png"));
            if from.exists()&&!to.exists(){std::fs::copy(from,to)?;}
        }
    }
    changed|=add_parents(&mut folders);
    if changed||!file.exists(){writable(&file,Path::new(&b.settings.vault_path))?;raw["folders"]=json!(folders);atomic_write(&file,serde_json::to_string_pretty(&raw)?.as_bytes())?;}
    Ok(folders)
}
#[tauri::command]
pub fn manage_folder(action:String,name:String,new_name:Option<String>,state:State<AppState>)->ApiResult<()> {
    let mut b=state.0.lock().map_err(error)?;
    let mut folders=list(&b).map_err(error)?;
    let name=clean_path(&name);let replacement=clean_path(new_name.as_deref().unwrap_or(""));
    if !valid_path(&name){return Err("Enter a folder name".into());}
    let taken=|folders:&[String],path:&str,skip:&str|folders.iter().any(|f|f.eq_ignore_ascii_case(path)&&!(!skip.is_empty()&&within(f,skip)));
    if action=="create"&&taken(&folders,&name,""){return Err("Folder name is empty or already exists".into());}
    if action!="create"&&!folders.iter().any(|f|*f==name){return Err("Folder not found".into());}
    // Where each board of the folder (and of its subfolders) goes.
    let destination=|folder:&str|->Option<String> {match action.as_str(){
        "rename"=>Some(format!("{replacement}{}",&folder[name.len()..])),
        _=>parent(&name).map(str::to_string),
    }};
    match action.as_str(){
        "create"=>{folders.push(name.clone());add_parents(&mut folders);}
        "rename"=>{
            if !valid_path(&replacement){return Err("Folder name is empty or already exists".into());}
            if within(&replacement,&name)&&replacement!=name{return Err("A folder can't move into its own subfolder".into());}
            for f in folders.iter().filter(|f|within(f,&name)) {
                let moved=format!("{replacement}{}",&f[name.len()..]);
                if taken(&folders,&moved,&name){return Err("Folder name is empty or already exists".into());}
            }
            for f in &mut folders{if within(f,&name){*f=format!("{replacement}{}",&f[name.len()..]);}}
            add_parents(&mut folders);
        }
        "delete"=>folders.retain(|f|!within(f,&name)),
        _=>return Err("Invalid action".into())
    }
    let mut changes=Vec::new();
    if action!="create" {
        for entry in io::library::catalog(&b.paths.boards).into_iter().filter(|e|within(&e.campaign,&name)){
            writable(&entry.path,Path::new(&b.settings.vault_path)).map_err(error)?;
            let original=std::fs::read(&entry.path).map_err(error)?;
            let mut raw:Value=serde_json::from_slice(&original).map_err(error)?;normalize(&mut raw);
            raw["folder"]=json!(destination(&entry.campaign));
            changes.push((entry.path,original,lossless_text(&raw).map_err(error)?.into_bytes()));
        }
    }
    if !changes.is_empty(){backup(&b).map_err(error)?;}
    let file=b.paths.data.join("library.json");writable(&file,Path::new(&b.settings.vault_path)).map_err(error)?;
    let mut library:Value=serde_json::from_slice(&std::fs::read(&file).map_err(error)?).map_err(error)?;library["folders"]=json!(folders);
    let result=(||->anyhow::Result<()>{for (path,_,bytes) in &changes{atomic_write(path,bytes)?;}atomic_write(&file,serde_json::to_string_pretty(&library)?.as_bytes())})();
    if let Err(e)=result {for (path,bytes,_) in &changes{atomic_write(path,bytes).map_err(error)?;}return Err(error(e));}
    b.docs.clear();Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn migration_preserves_files_payload_empty_folders_and_order() {
        let root=std::env::temp_dir().join(format!("board-folders-{}-{}",std::process::id(),std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()));
        let paths=AppPaths{root:root.clone(),data:root.join("data"),boards:root.join("data/boards"),cache:root.join("data/cache")};
        std::fs::create_dir_all(&paths.boards).unwrap();
        let path=paths.boards.join("same.board");
        let original=json!({"name":"Board","campaign":"Legacy","elements":[{"custom":7}],"future":{"preserve":true}});
        std::fs::write(&path,serde_json::to_vec(&original).unwrap()).unwrap();
        std::fs::write(paths.data.join("library.json"),br#"{"folders":["Empty","First"]}"#).unwrap();
        let mut settings=Settings::default();settings.vault_path=root.join("vault").to_string_lossy().into_owned();
        let backend=Backend{paths,preferences:json!({}),vault:obsidian::Vault::new(&settings.vault_path),settings,docs:HashMap::new()};
        assert_eq!(list(&backend).unwrap(),vec!["Empty","First","Legacy"]);
        let migrated:Value=serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
        let mut expected=original.clone();normalize(&mut expected);assert_eq!(migrated,expected);
        let backup=backend.paths.cache.join("redesign/boards-backup-pre-folders/boards/same.board");
        assert_eq!(serde_json::from_slice::<Value>(&std::fs::read(backup).unwrap()).unwrap(),original);
        let bytes=std::fs::read(&path).unwrap();assert_eq!(list(&backend).unwrap(),vec!["Empty","First","Legacy"]);assert_eq!(bytes,std::fs::read(&path).unwrap());
        let mixed=backend.paths.boards.join("mixed.board");std::fs::write(&mixed,br#"{"folder":null,"campaign":"Ignored"}"#).unwrap();
        assert_eq!(io::library::catalog(&backend.paths.boards).iter().find(|entry|entry.path==mixed).unwrap().campaign,"");
        std::fs::remove_dir_all(root).unwrap();
    }
    #[test] fn folder_paths(){
        assert!(within("RPG/Keep","RPG")&&within("RPG","RPG")&&!within("RPGs","RPG"));
        assert_eq!(clean_path(" RPG / Keep "),"RPG/Keep");assert!(!valid_path("RPG//x"));
        let mut f=vec!["A/B/C".to_string(),"D".to_string()];assert!(add_parents(&mut f));assert_eq!(f,["A/B/C","D","A/B","A"]);
    }
    #[test] fn folder_wins_and_unknown_data_survives(){let mut raw=json!({"folder":null,"campaign":"Old","custom":{"a":1}});normalize(&mut raw);assert_eq!(raw,json!({"folder":null,"custom":{"a":1}}));let mut old=json!({"campaign":"Old"});normalize(&mut old);assert_eq!(old,json!({"folder":"Old"}));}
}
