#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod io;
mod folders;
mod model;
mod obsidian;
mod settings;
mod util;
mod render;
mod notes;
mod note_paths;
mod keymap;
mod web_drop;
mod stress;
mod tests;
#[cfg(test)]
mod detach_migration;
mod mcp;

use std::{collections::HashMap, path::{Path, PathBuf}, sync::{Arc, Mutex}};
use anyhow::{bail, Context};
use serde_json::{json, Value};
use tauri::{Emitter, Manager, State};
use model::{Board, Element};
use settings::{AppPaths, Settings};
use render::scene::ImageSourceDesc;

type ApiResult<T> = Result<T, String>;
const NO_VAULT: &str = "Choose your Obsidian vault in Settings first.";
/// Board shown the first time the app runs (no settings and no boards yet).
const WELCOME_BOARD: &str = include_str!("../assets/Welcome.board");
fn first_run(paths:&AppPaths) {
    if paths.data.join("settings.json").exists() {return;}
    let empty=std::fs::read_dir(&paths.boards).map(|d|!d.flatten().any(|e|e.path().extension().is_some_and(|x|x=="board"))).unwrap_or(true);
    if empty {if let Err(e)=atomic_write(&paths.boards.join("Welcome.board"),WELCOME_BOARD.as_bytes()){log(format!("Welcome board: {e}"));}}
}
fn error(e: impl std::fmt::Display) -> String { e.to_string() }
pub fn log(message: impl AsRef<str>) { eprintln!("{}", message.as_ref()); }

struct Document {
    board: Board,
    fingerprint: String,
    images: HashMap<String, Arc<ImageSourceDesc>>,
    watcher: Option<notify::RecommendedWatcher>,
    watched: Vec<PathBuf>,
}
struct Backend { paths: AppPaths, settings: Settings, preferences: Value, docs: HashMap<String, Document>, vault:obsidian::Vault }
struct AppState(Mutex<Backend>);

fn fingerprint(bytes: &[u8]) -> String {
    let mut h = 0xcbf29ce484222325u64;
    for b in bytes { h ^= *b as u64; h = h.wrapping_mul(0x100000001b3); }
    format!("{h:016x}")
}

/// Every destination is checked here, including when a user changes boardsDir.
fn writable(path: &Path, vault: &Path) -> anyhow::Result<()> {
    let mut parent = path.to_path_buf();
    let mut tail = Vec::new();
    while !parent.exists() {
        tail.push(parent.file_name().context("invalid destination")?.to_os_string());
        parent = parent.parent().context("invalid destination")?.to_path_buf();
    }
    let mut resolved = parent.canonicalize()?;
    for part in tail.iter().rev() { resolved.push(part); }
    if let Ok(vault) = vault.canonicalize() {
        if resolved.to_string_lossy().to_lowercase().starts_with(&format!("{}\\", vault.to_string_lossy().to_lowercase())) || resolved == vault {
            bail!("The Obsidian vault is read-only.");
        }
    }
    Ok(())
}
fn board_path(b: &Backend, file: &str) -> anyhow::Result<PathBuf> {
    let p = Path::new(file);
    if p.file_name().and_then(|n| n.to_str()) != Some(file) || !file.to_lowercase().ends_with(".board") { bail!("Invalid board name"); }
    let path = b.paths.boards.join(file);
    writable(&path, Path::new(&b.settings.vault_path))?;
    Ok(path)
}
fn read_vault(b: &Backend, relative: &str) -> anyhow::Result<PathBuf> {
    let root = Path::new(&b.settings.vault_path).canonicalize()?;
    let path = root.join(relative.replace('/', "\\")).canonicalize()?;
    if !path.starts_with(&root) { bail!("File outside the vault"); }
    Ok(path)
}
fn image_desc(b: &Backend, el: &Element, board: &Board) -> Option<Arc<ImageSourceDesc>> {
    let r = board.images.get(el.image_id.as_ref()?)?;
    let path = if r.path.is_empty() || r.width == 0 || r.height == 0 { None }
        else if let Some(rel) = r.path.strip_prefix("app:") { app_file(b, rel) }
        else { read_vault(b, &r.path).ok().filter(|path| path.is_file()) };
    let (fw, fh) = (r.width, r.height);
    // The whole image is always loaded: the webview applies `crop` itself, so cropping is live and needs no reload.
    let crop_px: Option<[u32;4]> = None;
    let mut key = String::new();
    if let Some(p) = &path {
        let meta = p.metadata().ok();
        let size = meta.as_ref().map(|m| m.len()).unwrap_or(0);
        let mtime = meta.and_then(|m| m.modified().ok()).map(util::unix_of).unwrap_or(0);
        // Same spelling and cache key as the native image loader.
        let printable = match r.path.strip_prefix("app:") {
            Some(rel) => b.paths.data.join(rel.replace('/', "\\")),
            None => Path::new(&b.settings.vault_path).join(r.path.replace('/', "\\")),
        };
        key = format!("{:016x}", util::fnv(&format!("{}|{size}|{mtime}|{crop_px:?}", printable.display())));
    }
    let (width,height) = crop_px.map(|c| (c[2],c[3])).unwrap_or((fw,fh));
    Some(Arc::new(ImageSourceDesc { key, path, crop_px, width, height, label:r.link.clone() }))
}
/// Copy stored inside `data/` (images inserted in the app); never outside it.
fn app_file(b: &Backend, relative: &str) -> Option<PathBuf> {
    let root = b.paths.data.canonicalize().ok()?;
    let path = root.join(relative.replace('/', "\\")).canonicalize().ok()?;
    (path.starts_with(&root) && path.is_file()).then_some(path)
}
/// Stores image bytes in `data/images/<sha256>.<ext>` and returns the `.board` image entry.
fn store_image(b: &Backend, bytes: &[u8], ext: &str) -> anyhow::Result<Value> {
    use sha2::Digest;
    let (width, height) = image::ImageReader::new(std::io::Cursor::new(bytes)).with_guessed_format()?.into_dimensions().context("Unsupported image")?;
    let hash: String = sha2::Sha256::digest(bytes).iter().map(|v| format!("{v:02x}")).collect();
    let id = hash[..40].to_string();
    let name = format!("{id}.{ext}");
    let path = b.paths.data.join("images").join(&name);
    writable(&path, Path::new(&b.settings.vault_path))?;
    if !path.is_file() { atomic_write(&path, bytes)?; }
    Ok(json!({"id":id,"ref":{"path":format!("app:images/{name}"),"hash":hash,"width":width,"height":height}}))
}
fn descriptors(b: &Backend, board: &Board) -> HashMap<String,Arc<ImageSourceDesc>> {
    board.elements.iter().filter_map(|e| Some((e.id.clone(), image_desc(b,e,board)?))).collect()
}
fn note_destination(el:&Element,vault:&mut obsidian::Vault,campaign:Option<&str>) -> anyhow::Result<(String,Option<String>)> {
    // Text cards imported from an Obsidian canvas: their images resolve next to the canvas.
    if let Some((_,source))=inline_note(el) { return Ok((source,None)); }
    if let Some(target)=el.link_target.as_ref().filter(|t|t.kind=="note") {
        return Ok((target.target.clone(),target.anchor.clone()));
    }
    let (target,anchor)=el.link.as_deref().and_then(obsidian::parse_wikilink).context("Invalid note link")?;
    let name=if target.ends_with(".md"){target}else{format!("{target}.md")};
    let rel=vault.resolve_in(&name,&[],campaign).with_context(||format!("Note not found: {name}"))?;
    Ok((rel,anchor))
}
/// Markdown kept in the board itself (text cards of an Obsidian canvas) and the vault file it came from.
fn inline_note(el:&Element) -> Option<(String,String)> {
    let data=el.custom_data.as_ref()?;
    let md=data.get("markdown")?.as_str()?.to_string();
    Some((md,data.get("source").and_then(Value::as_str).unwrap_or("").to_string()))
}
fn trace_vault_read(path:&Path,kind:&str)->anyhow::Result<()> {
    if let Ok(trace)=std::env::var("BOARD_READ_TRACE") {
        use std::io::Write;
        let record=json!({"path":path,"kind":kind});
        let mut file=std::fs::OpenOptions::new().create(true).append(true).open(trace)?;
        writeln!(file,"{record}")?;
    }
    Ok(())
}
fn read_note_markdown(path:&Path) -> anyhow::Result<String> {
    let text=std::fs::read_to_string(path)?;
    let drawing=text.trim_start_matches('\u{feff}').strip_prefix("---")
        .and_then(|rest|rest.split_once("\n---")).is_some_and(|(head,_)|head.contains("excalidraw-plugin:"));
    trace_vault_read(path,if drawing{"excalidraw"}else{"note"})?;
    Ok(text)
}
fn lossless_text(raw: &Value) -> anyhow::Result<String> {
    let mut head = raw.clone();
    folders::normalize(&mut head);
    let elements = head.as_object_mut().context("invalid board")?.shift_remove("elements").context("elementos ausentes")?;
    let mut text = serde_json::to_string_pretty(&head)?;
    text.truncate(text.rfind('}').context("invalid board")?);
    while text.ends_with(char::is_whitespace) { text.pop(); }
    text.push_str(",\n  \"elements\": [\n");
    let list = elements.as_array().context("invalid elements")?;
    for (i,e) in list.iter().enumerate() {
        text.push_str("    "); text.push_str(&serde_json::to_string(e)?);
        if i+1<list.len() { text.push(','); } text.push('\n');
    }
    text.push_str("  ]\n}\n"); Ok(text)
}
fn atomic_write(path: &Path, bytes: &[u8]) -> anyhow::Result<()> {
    use std::io::Write;
    use std::sync::atomic::{AtomicU64, Ordering};
    static NEXT_WRITE: AtomicU64 = AtomicU64::new(0);
    if let Some(dir) = path.parent() { std::fs::create_dir_all(dir)?; }
    let sequence=NEXT_WRITE.fetch_add(1,Ordering::Relaxed);
    let tmp = path.with_extension(format!("tmp-{}-{sequence}", std::process::id()));
    let mut f = std::fs::File::create(&tmp)?;
    f.write_all(bytes)?; f.sync_all()?; drop(f);
    std::fs::rename(tmp,path)?; Ok(())
}
fn entries(b: &Backend) -> Vec<Value> {
    io::library::catalog(&b.paths.boards).iter().map(|e| {
        let key = util::fnv(&format!("{}|{}|{}|v4", e.path.display(),e.mtime,e.size));
        json!({"file":e.path.file_name().unwrap().to_string_lossy(),"name":e.name,"folder":e.campaign,"edited":e.edited,"mtime":e.mtime,"size":e.size,"thumbnail":format!("{key:016x}.png")})
    }).collect()
}

#[tauri::command]
fn bootstrap(state: State<AppState>) -> ApiResult<Value> {
    let b = state.0.lock().map_err(error)?;
    let folders=folders::list(&b).map_err(error)?;
    Ok(json!({"folders":folders,"settings":b.preferences,"entries":entries(&b),"recents":io::library::load_recents(&b.paths),
        "shortcuts":keymap::Action::ALL.iter().map(|a| json!({"id":a.id(),"label":a.label(),"defaults":a.defaults()})).collect::<Vec<_>>(),
        "args":std::env::args().skip(1).collect::<Vec<_>>()}))
}
#[tauri::command]
fn catalog(state: State<AppState>) -> ApiResult<Value> {
    let b=state.0.lock().map_err(error)?;
    let folders=folders::list(&b).map_err(error)?;
    Ok(json!({"folders":folders,"entries":entries(&b),"recents":io::library::load_recents(&b.paths),"pinned":b.settings.pinned_boards}))
}
#[tauri::command]
async fn load_board(file: String, recent: bool, state: State<'_,AppState>) -> ApiResult<Value> {
    let clock=std::time::Instant::now();
    let mut profile=serde_json::Map::new();
    let mut b=state.0.lock().map_err(error)?;
    let path=board_path(&b,&file).map_err(error)?;
    let bytes=std::fs::read(path).map_err(error)?;
    profile.insert("readMs".into(),json!(clock.elapsed().as_secs_f64()*1000.0));
    let raw:Value=serde_json::from_slice(&bytes).map_err(error)?;
    profile.insert("jsonParseAtMs".into(),json!(clock.elapsed().as_secs_f64()*1000.0));
    let board:Board=serde_json::from_slice(&bytes).map_err(error)?;
    profile.insert("typedParseAtMs".into(),json!(clock.elapsed().as_secs_f64()*1000.0));
    if board.schema_version>model::SCHEMA_VERSION { return Err("Board version is newer than the app".into()); }
    let images=descriptors(&b,&board);
    let media:HashMap<_,_>=images.iter().map(|(id,d)| (id.clone(),json!({"key":d.key,"width":d.width,"height":d.height,"missing":d.path.is_none()}))).collect();
    profile.insert("descriptorsAtMs".into(),json!(clock.elapsed().as_secs_f64()*1000.0));
    let fingerprint=fingerprint(&bytes);
    b.vault=obsidian::Vault::new(&b.settings.vault_path);
    if recent { io::library::touch_recent(&b.paths,&file); }
    b.docs.insert(file,Document {board,fingerprint:fingerprint.clone(),images,watcher:None,watched:vec![]});
    profile.insert("documentAtMs".into(),json!(clock.elapsed().as_secs_f64()*1000.0));
    Ok(json!({"board":raw,"fingerprint":fingerprint,"media":media,"profile":profile}))
}
#[tauri::command]
async fn load_board_bytes(file:String,recent:bool,state:State<'_,AppState>) -> ApiResult<tauri::ipc::Response> {
    let loaded=load_board(file,recent,state).await?;
    let started=std::time::Instant::now();
    let mut bytes=serde_json::to_vec(&loaded).map_err(error)?;
    // Append transport diagnostics without serializing the board a second time.
    let serialized_ms=started.elapsed().as_secs_f64()*1000.0;
    bytes.pop();
    bytes.extend_from_slice(format!(",\"serializationMs\":{serialized_ms}}}").as_bytes());
    Ok(tauri::ipc::Response::new(bytes))
}
#[tauri::command]
async fn save_board(file:String, board:Value, expected:String, state:State<'_,AppState>) -> ApiResult<String> {
    let typed:Board=serde_json::from_value(board.clone()).map_err(error)?;
    if typed.schema_version!=model::SCHEMA_VERSION { return Err("Invalid board schema".into()); }
    let mut b=state.0.lock().map_err(error)?;
    let path=board_path(&b,&file).map_err(error)?;
    let bytes=std::fs::read(&path).map_err(error)?;
    if fingerprint(&bytes)!=expected { return Err("The board was changed outside the app. Reopen it before saving to keep the external change.".into()); }
    let text=lossless_text(&board).map_err(error)?;
    folders::backup(&b).map_err(error)?;
    atomic_write(&path,text.as_bytes()).map_err(error)?;
    let fp=fingerprint(text.as_bytes());
    let images=descriptors(&b,&typed);
    if let Some(doc)=b.docs.get_mut(&file) {doc.board=typed;doc.fingerprint=fp.clone();doc.images=images;}
    Ok(fp)
}
#[tauri::command]
async fn image_level(file:String, id:String, level:u32, state:State<'_,AppState>) -> ApiResult<tauri::ipc::Response> {
    let (desc,cache)={let b=state.0.lock().map_err(error)?;
        (b.docs.get(&file).and_then(|d| d.images.get(&id)).cloned().ok_or("Missing image")?,b.paths.cache.clone())};
    tauri::async_runtime::spawn_blocking(move || {
        let result=render::images::load_sync(desc,0,level,0,&cache);
        if let Some(e)=result.error {return Err(e);}
        let (w,h,rgba)=result.mips.into_iter().next().ok_or("Empty image")?;
        let mut bytes=Vec::with_capacity(rgba.len()+8);
        bytes.extend(w.to_le_bytes());bytes.extend(h.to_le_bytes());bytes.extend(rgba);
        Ok(tauri::ipc::Response::new(bytes))
    }).await.map_err(error)?
}
#[tauri::command]
fn thumbnail(name:String,state:State<AppState>) -> ApiResult<tauri::ipc::Response> {
    if name.len()!=20 || !name.ends_with(".png") || !name[..16].bytes().all(|c| c.is_ascii_hexdigit()) {return Err("Invalid thumbnail".into());}
    let b=state.0.lock().map_err(error)?;
    Ok(tauri::ipc::Response::new(std::fs::read(b.paths.thumbs().join(name)).map_err(error)?))
}
#[tauri::command]
fn save_thumbnail(file:String, png:Vec<u8>,expected:String,state:State<AppState>) -> ApiResult<()> {
    let b=state.0.lock().map_err(error)?;
    let path=board_path(&b,&file).map_err(error)?;
    if fingerprint(&std::fs::read(&path).map_err(error)?)!=expected {return Err("Board changed while the thumbnail was generated".into());}
    let meta=path.metadata().map_err(error)?;
    let mtime=meta.modified().map(util::unix_of).unwrap_or(0);
    let key=util::fnv(&format!("{}|{}|{}|v4",path.display(),mtime,meta.len()));
    let target=b.paths.thumbs().join(format!("{key:016x}.png"));
    writable(&target,Path::new(&b.settings.vault_path)).map_err(error)?;
    atomic_write(&target,&png).map_err(error)
}
#[tauri::command]
fn new_board(name:String,folder:Option<String>,state:State<AppState>) -> ApiResult<String> {
    let b=state.0.lock().map_err(error)?;
    folders::backup(&b).map_err(error)?;
    let path=io::library::free_path(&b.paths.boards,&io::library::sanitize(&name));
    writable(&path,Path::new(&b.settings.vault_path)).map_err(error)?;
    if let Some(ref folder)=folder {if !folders::list(&b).map_err(error)?.contains(folder){return Err("Folder not found".into());}}
    let board=json!({"schemaVersion":1,"name":name,"folder":folder,"camera":{"x":0,"y":0,"zoom":1},"theme":"light","background":"#ffffff","images":{},"elements":[]});
    atomic_write(&path,lossless_text(&board).map_err(error)?.as_bytes()).map_err(error)?;
    Ok(path.file_name().unwrap().to_string_lossy().into_owned())
}
#[tauri::command]
/// Returns the board's new file name after a rename.
fn manage_board(file:String, action:String, name:Option<String>,state:State<AppState>) -> ApiResult<Option<String>> {
    let mut b=state.0.lock().map_err(error)?;let mut renamed=None;
    let path=board_path(&b,&file).map_err(error)?;
    folders::backup(&b).map_err(error)?;
    match action.as_str() {
        "move"=>{
            if let Some(ref folder)=name {if !folders::list(&b).map_err(error)?.contains(folder){return Err("Folder not found".into());}}
            let mut raw:Value=serde_json::from_slice(&std::fs::read(&path).map_err(error)?).map_err(error)?;
            folders::normalize(&mut raw);raw["folder"]=json!(name);
            atomic_write(&path,lossless_text(&raw).map_err(error)?.as_bytes()).map_err(error)?;
        }
        "delete"=>{if !util::move_to_trash(&path){return Err("Could not move the board to the trash".into());}io::library::rename_recent(&b.paths,&file,None);rename_pin(&mut b,&file,None);}
        "rename"|"duplicate"=>{
            let mut raw:Value=serde_json::from_slice(&std::fs::read(&path).map_err(error)?).map_err(error)?;
            let new_name=name.unwrap_or_else(|| format!("{} — copy",raw["name"].as_str().unwrap_or("Board")));
            raw["name"]=json!(new_name);
            let target=io::library::free_path(&b.paths.boards,&io::library::sanitize(&new_name));
            writable(&target,Path::new(&b.settings.vault_path)).map_err(error)?;
            atomic_write(&target,lossless_text(&raw).map_err(error)?.as_bytes()).map_err(error)?;
            if action=="rename" { std::fs::remove_file(&path).map_err(error)?; let to=target.file_name().and_then(|n| n.to_str()).map(str::to_string); io::library::rename_recent(&b.paths,&file,to.as_deref()); rename_pin(&mut b,&file,to.as_deref()); renamed=to; }
        }
        _=>return Err("Invalid action".into())
    }
    b.docs.remove(&file);Ok(renamed)
}
/// Pins follow a renamed board and disappear with a deleted one.
fn rename_pin(b:&mut Backend,from:&str,to:Option<&str>){
    let before=b.settings.pinned_boards.clone();
    match to {
        Some(t)=>b.settings.pinned_boards.iter_mut().filter(|p| p.eq_ignore_ascii_case(from)).for_each(|p| *p=t.to_string()),
        None=>b.settings.pinned_boards.retain(|p| !p.eq_ignore_ascii_case(from)),
    }
    if b.settings.pinned_boards==before {return;}
    b.preferences["pinnedBoards"]=json!(b.settings.pinned_boards);
    if let Ok(text)=serde_json::to_string_pretty(&b.preferences) {let _=atomic_write(&b.paths.data.join("settings.json"),(text+"
").as_bytes());}
}
#[tauri::command]
fn save_preferences(preferences:Value,state:State<AppState>) -> ApiResult<()> {
    let settings:Settings=serde_json::from_value(preferences.clone()).map_err(error)?;
    let mut b=state.0.lock().map_err(error)?;
    let paths=b.paths.clone().with_boards_dir(&settings.boards_dir);
    writable(&paths.boards,Path::new(&settings.vault_path)).map_err(error)?;
    writable(&paths.data,Path::new(&settings.vault_path)).map_err(error)?;
    atomic_write(&paths.data.join("settings.json"),(serde_json::to_string_pretty(&preferences).map_err(error)?+"\n").as_bytes()).map_err(error)?;
    if b.settings.vault_path!=settings.vault_path || b.settings.boards_dir!=settings.boards_dir {b.docs.clear();b.vault=obsidian::Vault::new(&settings.vault_path);}
    b.settings=settings;b.preferences=preferences;b.paths=paths;Ok(())
}
#[tauri::command]
async fn pick_folder() -> Option<String> { tauri::async_runtime::spawn_blocking(|| rfd::FileDialog::new().pick_folder().map(|p| p.to_string_lossy().into_owned())).await.ok().flatten() }
#[tauri::command]
async fn scan_imports(state:State<'_,AppState>) -> ApiResult<Vec<Value>> {
    let (paths,vault)={let b=state.0.lock().map_err(error)?;(b.paths.clone(),b.settings.vault_path.clone())};
    if vault.trim().is_empty() {return Err(NO_VAULT.into());}
    tauri::async_runtime::spawn_blocking(move || {
        io::library::scan_vault(Path::new(&vault),&paths.boards,&io::library::catalog(&paths.boards)).iter().map(|v|json!({"rel":v.rel,"campaign":v.campaign})).collect()
    }).await.map_err(error)
}
#[tauri::command]
async fn import_boards(rels:Vec<String>,state:State<'_,AppState>,app:tauri::AppHandle) -> ApiResult<Value> {
    let (paths,settings)={let b=state.0.lock().map_err(error)?;if b.settings.vault_path.trim().is_empty(){return Err(NO_VAULT.into());}folders::backup(&b).map_err(error)?;(b.paths.clone(),b.settings.clone())};
    tauri::async_runtime::spawn_blocking(move || -> ApiResult<Value> {
        let existing=io::library::catalog(&paths.boards);
        let list=io::library::plan_names(&rels,&paths.boards,&existing);
        let mut vault=obsidian::Vault::new(&settings.vault_path);
        let targets=io::library::import_targets(&list,&existing);
        let mut results=vec![];
        for (i,v) in list.iter().enumerate() {
            writable(&v.target,Path::new(&settings.vault_path)).map_err(error)?;
            let source=vault.root.join(&v.rel).canonicalize().map_err(error)?;
            if !source.starts_with(vault.root.canonicalize().map_err(error)?) {return Err("Source outside the vault".into());}
            results.push(io::library::import_one(&mut vault,v,&targets));
            let _=app.emit("import-progress",json!({"done":i+1,"total":list.len()}));
        }
        writable(&paths.data,Path::new(&settings.vault_path)).map_err(error)?;
        let report=io::library::write_report(&paths,&results).map_err(error)?;
        Ok(json!({"report":report,"results":results.iter().map(|r| json!({"rel":r.rel,"ok":r.result.is_ok(),"summary":r.result.as_ref().map(|v| v.summary()).unwrap_or_else(|e| e.clone())})).collect::<Vec<_>>()}))
    }).await.map_err(error)?
}
#[tauri::command]
async fn pick_notes() -> ApiResult<Vec<String>> {
    tauri::async_runtime::spawn_blocking(|| {
        Ok(rfd::FileDialog::new().set_title("Insert note").add_filter("Markdown", &["md"]).pick_files()
            .unwrap_or_default().into_iter().map(|p|p.to_string_lossy().into_owned()).collect())
    }).await.map_err(error)?
}
#[tauri::command]
async fn pick_insert_files() -> ApiResult<Vec<String>> {
    tauri::async_runtime::spawn_blocking(|| {
        Ok(rfd::FileDialog::new().set_title("Insert file").add_filter("Images and notes", &["png","jpg","jpeg","webp","gif","svg","md"])
            .add_filter("Images", &["png","jpg","jpeg","webp","gif","svg"]).add_filter("Markdown", &["md"]).pick_files()
            .unwrap_or_default().into_iter().map(|p|p.to_string_lossy().into_owned()).collect())
    }).await.map_err(error)?
}
/// Copies a picked image into `data/images`. SVG comes back as text so the webview rasterizes it (`store_image_png`).
#[tauri::command]
async fn import_image(path:String,state:State<'_,AppState>) -> ApiResult<Value> {
    let source=PathBuf::from(&path);
    let ext=source.extension().and_then(|e|e.to_str()).unwrap_or("").to_ascii_lowercase();
    let ext=match ext.as_str() {"jpeg"=>"jpg".to_string(),"png"|"jpg"|"webp"|"gif"|"svg"=>ext,_=>return Err("Unsupported image type".into())};
    let bytes=tauri::async_runtime::spawn_blocking(move || std::fs::read(source)).await.map_err(error)?.map_err(error)?;
    if ext=="svg" { return Ok(json!({"svg":String::from_utf8_lossy(&bytes)})); }
    let b=state.0.lock().map_err(error)?;
    store_image(&b,&bytes,&ext).map_err(error)
}
#[tauri::command]
async fn store_image_png(request:tauri::ipc::Request<'_>,state:State<'_,AppState>) -> ApiResult<Value> {
    let tauri::ipc::InvokeBody::Raw(png)=request.body() else { return Err("Image must use binary IPC".into()); };
    if !png.starts_with(b"\x89PNG\r\n\x1a\n") { return Err("Invalid PNG".into()); }
    let b=state.0.lock().map_err(error)?;
    store_image(&b,png,"png").map_err(error)
}
/// Files copied in Explorer, inserted like dropped files.
#[tauri::command]
async fn clipboard_files() -> ApiResult<Vec<String>> {
    tauri::async_runtime::spawn_blocking(web_drop::clipboard_files).await.map_err(error)
}
/// Image bytes from outside the app (a file dragged from a browser). SVG comes back as text, like `import_image`.
#[tauri::command]
async fn store_image_bytes(request:tauri::ipc::Request<'_>,state:State<'_,AppState>) -> ApiResult<Value> {
    let tauri::ipc::InvokeBody::Raw(bytes)=request.body() else { return Err("Image must use binary IPC".into()); };
    let b=state.0.lock().map_err(error)?;
    stored_bytes(&b,bytes).map_err(error)
}
/// Image dragged from a browser by its http(s) address.
#[tauri::command]
async fn download_image(url:String,state:State<'_,AppState>) -> ApiResult<Value> {
    let bytes=tauri::async_runtime::spawn_blocking(move || web_drop::download(&url)).await.map_err(error)?.map_err(error)?;
    let b=state.0.lock().map_err(error)?;
    stored_bytes(&b,&bytes).map_err(error)
}
fn stored_bytes(b:&Backend,bytes:&[u8]) -> anyhow::Result<Value> {
    match web_drop::sniff(bytes) {
        web_drop::Kind::Svg(svg)=>Ok(json!({"svg":svg})),
        web_drop::Kind::Raster("bmp")=>{
            let mut out=std::io::Cursor::new(Vec::new());
            image::load_from_memory(bytes)?.write_to(&mut out,image::ImageFormat::Png)?;
            store_image(b,&out.into_inner(),"png")
        }
        web_drop::Kind::Raster(ext)=>store_image(b,bytes,ext),
        web_drop::Kind::Other=>bail!("Unsupported image type"),
    }
}
/// Bitmap on the clipboard (screenshots, copied images), stored like an inserted file.
#[tauri::command]
async fn paste_image(state:State<'_,AppState>) -> ApiResult<Option<Value>> {
    let png=tauri::async_runtime::spawn_blocking(|| -> Option<Vec<u8>> {
        let data=arboard::Clipboard::new().ok()?.get_image().ok()?;
        let rgba=image::RgbaImage::from_raw(data.width as u32,data.height as u32,data.bytes.into_owned())?;
        let mut out=std::io::Cursor::new(Vec::new());
        rgba.write_to(&mut out,image::ImageFormat::Png).ok()?;
        Some(out.into_inner())
    }).await.map_err(error)?;
    let Some(png)=png else { return Ok(None) };
    let b=state.0.lock().map_err(error)?;
    store_image(&b,&png,"png").map(Some).map_err(error)
}
#[tauri::command]
async fn copy_png(request:tauri::ipc::Request<'_>) -> ApiResult<()> {
    let tauri::ipc::InvokeBody::Raw(png)=request.body() else { return Err("Image must use binary IPC".into()); };
    let png=png.clone();
    tauri::async_runtime::spawn_blocking(move || -> anyhow::Result<()> {
        let rgba=image::load_from_memory_with_format(&png,image::ImageFormat::Png)?.to_rgba8();
        let (width,height)=rgba.dimensions();
        arboard::Clipboard::new()?.set_image(arboard::ImageData{width:width as usize,height:height as usize,bytes:std::borrow::Cow::Owned(rgba.into_raw())})?;
        Ok(())
    }).await.map_err(error)?.map_err(error)
}
#[tauri::command]
fn note_targets(paths:Vec<String>,state:State<AppState>) -> ApiResult<Vec<String>> {
    let b=state.0.lock().map_err(error)?;
    paths.iter().map(|p|note_paths::stored_target(Path::new(&b.settings.vault_path),Path::new(p)).map_err(error)).collect()
}
#[tauri::command]
fn note_link(file:String,id:String,target:String,anchor:Option<String>,state:State<AppState>) -> ApiResult<Value> {
    let mut b=state.0.lock().map_err(error)?;
    let board=&b.docs.get(&file).ok_or("Board fechado")?.board;
    let el=board.elements.iter().find(|e|e.id==id).ok_or("Missing note")?.clone();
    let campaign=board.campaign.clone();
    let (origin,_)=note_destination(&el,&mut b.vault,campaign.as_deref()).map_err(error)?;
    note_paths::external_note(&el).map_err(error)?;
    let name=if target.is_empty(){origin.clone()}else if target.to_lowercase().ends_with(".md"){target}else{format!("{target}.md")};
    let path=if name==origin {Path::new(&b.settings.vault_path).join(&origin)}else{note_paths::resolve_resource(&mut b.vault,&origin,&name,campaign.as_deref()).map_err(error)?};
    let destination=note_paths::stored_target(Path::new(&b.settings.vault_path),&path).map_err(error)?;
    Ok(json!({"kind":"note","target":destination,"anchor":anchor}))
}
#[tauri::command]
async fn read_note(file:String,id:String,state:State<'_,AppState>,app:tauri::AppHandle) -> ApiResult<Value> {
    let clock=std::time::Instant::now();
    let mut b=state.0.lock().map_err(error)?;
    let board=&b.docs.get(&file).ok_or("Board fechado")?.board;
    let el=board.elements.iter().find(|e| e.id==id).ok_or("Missing note")?.clone();
    let campaign=board.campaign.clone();
    if let Some((content,rel))=inline_note(&el) {
        let custom_data=el.custom_data.clone();
        let version=format!("{:016x}",util::fnv(&format!("notes-webgl-v3|inline|{content}|{custom_data:?}")));
        return Ok(json!({"backendMs":clock.elapsed().as_secs_f64()*1000.0,"markdown":content,"version":version,"customData":custom_data,"classes":Vec::<String>::new(),"rel":rel,"name":"Text"}));
    }
    let (rel,anchor)=note_destination(&el,&mut b.vault,campaign.as_deref()).map_err(error)?;
    let name=rel.clone();
    let path=note_paths::external_note(&el).map_err(error)?.map(Ok).unwrap_or_else(||read_vault(&b,&rel)).map_err(error)?;
    let doc=b.docs.get_mut(&file).ok_or("Board fechado")?;
    if !doc.watched.contains(&path) {
        doc.watched.push(path.clone());
        let f=file.clone();
        doc.watcher=Some(notes::watch(&doc.watched,move ||{let _=app.emit("notes-changed",&f);}).map_err(error)?);
    }
    let md=read_note_markdown(&path).map_err(error)?;
    let content=notes::excerpt(&md,anchor.as_deref()).unwrap_or_else(|| format!("# Se\u{e7}\u{e3}o n\u{e3}o encontrada\n\n{}",anchor.unwrap_or_default()));
    let custom_data=el.custom_data.clone();
    let version=format!("{:016x}",util::fnv(&format!("notes-webgl-v3|{rel}|{content}|{custom_data:?}|{:?}",notes::css_classes(&md))));
    Ok(json!({"backendMs":clock.elapsed().as_secs_f64()*1000.0,"markdown":content,"version":version,"customData":custom_data,"classes":notes::css_classes(&md),"rel":rel,"name":name.trim_end_matches(".md").rsplit('/').next().unwrap_or(&name)}))
}
#[tauri::command]
async fn vault_asset(target:String,near:Option<String>,campaign:Option<String>,file:Option<String>,id:Option<String>,state:State<'_,AppState>) -> ApiResult<tauri::ipc::Response> {
    let path={
        let mut b=state.0.lock().map_err(error)?;
        if let (Some(file),Some(id))=(file,id) {
            let board=&b.docs.get(&file).ok_or("Board fechado")?.board;
            let el=board.elements.iter().find(|e|e.id==id).ok_or("Missing note")?.clone();
            let campaign=board.campaign.clone();
            let (origin,_)=note_destination(&el,&mut b.vault,campaign.as_deref()).map_err(error)?;
            // External origin must come from this embed's persisted destination.
            note_paths::external_note(&el).map_err(error)?;
            note_paths::resolve_resource(&mut b.vault,&origin,&target,campaign.as_deref()).map_err(error)?
        } else {
            let dirs=near.as_deref().into_iter().collect::<Vec<_>>();
            let rel=b.vault.resolve_in(&target,&dirs,campaign.as_deref()).ok_or("Image not found")?;
            read_vault(&b,&rel).map_err(error)?
        }
    };
    tauri::async_runtime::spawn_blocking(move || -> ApiResult<tauri::ipc::Response> {
        let img=image::open(path).map_err(error)?;
        let img=img.thumbnail(1600,1600);
        let mut bytes=std::io::Cursor::new(Vec::new());
        img.write_to(&mut bytes,image::ImageFormat::Png).map_err(error)?;
        Ok(tauri::ipc::Response::new(bytes.into_inner()))
    }).await.map_err(error)?
}
/// Opens `data/` (boards, images, settings) in Explorer, for people who look for their files.
#[tauri::command]
fn open_data_folder(state:State<AppState>) -> ApiResult<()> {
    let data=state.0.lock().map_err(error)?.paths.data.clone();
    std::fs::create_dir_all(&data).map_err(error)?;
    std::process::Command::new("explorer").arg(&data).spawn().map_err(error)?;Ok(())
}
#[tauri::command]
fn open_link(target:Value,state:State<AppState>) -> ApiResult<()> {
    let b=state.0.lock().map_err(error)?;
    let kind=target["kind"].as_str().unwrap_or("url");
    let t=target["target"].as_str().unwrap_or("");
    let url=if kind=="note" && Path::new(t).is_absolute() {
        let path=target["anchor"].as_str().map(|a|format!("{t}#{a}")).unwrap_or_else(||t.into());
        format!("obsidian://open?path={}",util::url_encode(&path))
    } else if kind=="note" {util::obsidian_url(&b.settings.vault_name(),t,target["anchor"].as_str())} else {t.into()};
    if !["https://","http://","obsidian://"].iter().any(|s|url.starts_with(s)) {return Err("Link protocol not allowed".into());}
    if util::open_url(&url){Ok(())}else{Err("Could not open the link".into())}
}
#[tauri::command]
fn clipboard(text:Option<String>) -> ApiResult<String> {
    let mut c=arboard::Clipboard::new().map_err(error)?;
    match text {Some(t)=>{c.set_text(t).map_err(error)?;Ok(String::new())},None=>c.get_text().map_err(error)}
}
#[tauri::command]
fn write_measurement(name:String,data:Value,state:State<AppState>) -> ApiResult<String> {
    let b=state.0.lock().map_err(error)?;
    let path=b.paths.cache.join("migration").join(format!("{}.json",io::library::sanitize(&name)));
    writable(&path,Path::new(&b.settings.vault_path)).map_err(error)?;
    atomic_write(&path,serde_json::to_string_pretty(&data).map_err(error)?.as_bytes()).map_err(error)?;
    Ok(path.to_string_lossy().into_owned())
}
#[tauri::command]
fn refresh_document(file:String,board:Value,state:State<AppState>) -> ApiResult<Value> {
    let typed:Board=serde_json::from_value(board.clone()).map_err(error)?;
    let mut b=state.0.lock().map_err(error)?;
    let images=descriptors(&b,&typed);
    let media:HashMap<_,_>=images.iter().map(|(id,d)|(id.clone(),json!({"key":d.key,"width":d.width,"height":d.height,"missing":d.path.is_none()}))).collect();
    let doc=b.docs.get_mut(&file).ok_or("Board fechado")?;doc.board=typed;doc.images=images;
    Ok(json!(media))
}
#[tauri::command]
fn resolve_link(target:Value,campaign:Option<String>,state:State<AppState>) -> ApiResult<Value> {
    let b=state.0.lock().map_err(error)?;
    let t=target["target"].as_str().unwrap_or("");
    let mut vault=obsidian::Vault::new(&b.settings.vault_path);
    let name=if t.ends_with(".md"){t.into()}else{format!("{t}.md")};
    let resolved=vault.resolve_in(&name,&[],campaign.as_deref());
    let mut value=target; if let Some(rel)=resolved{value["target"]=json!(rel);}Ok(value)
}
fn transient_document(b:&mut Backend,file:&str,board:Board) -> ApiResult<Value> {
    let raw=serde_json::to_value(&board).map_err(error)?;
    let images=descriptors(b,&board);
    let media:HashMap<_,_>=images.iter().map(|(id,d)|(id.clone(),json!({"key":d.key,"width":d.width,"height":d.height,"missing":d.path.is_none()}))).collect();
    b.docs.insert(file.into(),Document{board,fingerprint:String::new(),images,watcher:None,watched:vec![]});
    Ok(json!({"board":raw,"fingerprint":"","media":media}))
}
#[tauri::command]
async fn load_stress(state:State<'_,AppState>) -> ApiResult<Value> {
    let mut b=state.0.lock().map_err(error)?;
    let mut vault=obsidian::Vault::new(&b.settings.vault_path);
    let board=stress::generate(&b.paths,&mut vault).map_err(error)?;
    transient_document(&mut b,"__stress.board",board)
}
#[tauri::command]
async fn load_drawing(path:String,state:State<'_,AppState>) -> ApiResult<Value> {
    let mut b=state.0.lock().map_err(error)?;
    let root=Path::new(&b.settings.vault_path).canonicalize().map_err(error)?;
    let source=Path::new(&path).canonicalize().or_else(|_|root.join(&path).canonicalize()).map_err(error)?;
    if !source.starts_with(root){return Err("Drawing outside the vault".into());}
    let mut vault=obsidian::Vault::new(&b.settings.vault_path);
    let (board,_)=io::excalidraw::import_md(&source,&mut vault).map_err(error)?;
    transient_document(&mut b,"__preview.board",board)
}
#[tauri::command]
fn write_capture(path:String,png:Vec<u8>,state:State<AppState>) -> ApiResult<()> {
    let b=state.0.lock().map_err(error)?;
    let path=Path::new(&path);let path=if path.is_absolute(){path.to_path_buf()}else{b.paths.root.join(path)};
    writable(&path,Path::new(&b.settings.vault_path)).map_err(error)?;
    atomic_write(&path,&png).map_err(error)
}
#[tauri::command]
fn finish_automation(app:tauri::AppHandle,code:Option<i32>) { app.exit(code.unwrap_or(0)); }
#[tauri::command]
async fn note_snapshot(key:String,state:State<'_,AppState>) -> ApiResult<tauri::ipc::Response> {
    let path={
        let backend=state.0.lock().map_err(error)?;
        backend.paths.cache.join("notes-webgl").join(format!("{:016x}.png",util::fnv(&key)))
    };
    tauri::async_runtime::spawn_blocking(move || {
        std::fs::read(path).map(tauri::ipc::Response::new).map_err(error)
    }).await.map_err(error)?
}
#[tauri::command]
async fn store_note_snapshot(request:tauri::ipc::Request<'_>,state:State<'_,AppState>) -> ApiResult<()> {
    let key=request.headers().get("x-board-note-key").and_then(|value|value.to_str().ok()).ok_or("Missing note key")?;
    if key.len()!=16 || !key.bytes().all(|byte|byte.is_ascii_hexdigit()) {
        return Err("Invalid note key".into());
    }
    let png=match request.body() {
        tauri::ipc::InvokeBody::Raw(bytes)=>bytes.clone(),
        _=>return Err("Snapshot must use binary IPC".into()),
    };
    if !png.starts_with(b"\x89PNG\r\n\x1a\n") || png.len()>16*1024*1024 {
        return Err("Invalid PNG snapshot".into());
    }
    let path={
        let backend=state.0.lock().map_err(error)?;
        let path=backend.paths.cache.join("notes-webgl").join(format!("{key}.png"));
        writable(&path,Path::new(&backend.settings.vault_path)).map_err(error)?;
        path
    };
    tauri::async_runtime::spawn_blocking(move || atomic_write(&path,&png).map_err(error)).await.map_err(error)?
}
fn main() {
    if std::env::args().nth(1).as_deref()==Some("--mcp") { mcp::serve(); return; }
    let paths=AppPaths::detect();
    // Reading settings at startup must not normalize or overwrite existing user data.
    let raw=std::fs::read(paths.data.join("settings.json")).ok().and_then(|v|serde_json::from_slice::<Value>(&v).ok()).unwrap_or(json!({}));
    let settings:Settings=serde_json::from_value(raw.clone()).unwrap_or_default();
    let mut preferences=serde_json::to_value(&settings).unwrap();
    if let (Some(a),Some(b))=(preferences.as_object_mut(),raw.as_object()) { for (k,v) in b {if k!="graphics"{a.insert(k.clone(),v.clone());}} }
    let paths=paths.with_boards_dir(&settings.boards_dir);
    first_run(&paths);
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app,_,_|{if let Some(w)=app.get_webview_window("main"){let _=w.show();let _=w.set_focus();}}))
        .manage(AppState(Mutex::new(Backend {paths,vault:obsidian::Vault::new(&settings.vault_path),settings,preferences,docs:HashMap::new()})))
        .manage(mcp::Bridge::new())
        .setup(|app|{
            let state=app.state::<AppState>();let cache=state.0.lock().map(|b|b.paths.cache.clone());
            // The WebView2 profile lives in data/cache too, so the app keeps everything in its own folder (nothing in AppData).
            let mut builder=tauri::WebviewWindowBuilder::new(app,"main",tauri::WebviewUrl::default()).title("Board+").inner_size(1440.0,900.0).min_inner_size(720.0,480.0)
                .decorations(false).center().visible(false).theme(Some(tauri::Theme::Dark)).background_color(tauri::window::Color(0,0,0,255)).disable_drag_drop_handler();
            if let Ok(cache)=&cache {builder=builder.data_directory(cache.join("webview"));}
            let _w=builder.build()?;
            #[cfg(windows)] web_drop::install(&_w);
            if let Ok(cache)=cache {let bridge=app.state::<Arc<mcp::Bridge>>().inner().clone();if let Err(e)=mcp::start(app.handle().clone(),bridge,cache){log(format!("MCP bridge: {e}"));}}
            Ok(())})
        .invoke_handler(tauri::generate_handler![bootstrap,catalog,folders::manage_folder,load_board,load_board_bytes,save_board,image_level,thumbnail,save_thumbnail,new_board,manage_board,save_preferences,pick_folder,scan_imports,import_boards,pick_notes,pick_insert_files,import_image,store_image_png,paste_image,clipboard_files,store_image_bytes,download_image,copy_png,note_targets,note_link,read_note,vault_asset,open_link,clipboard,write_measurement,refresh_document,resolve_link,load_stress,load_drawing,write_capture,finish_automation,note_snapshot,store_note_snapshot,mcp::mcp_reply,mcp::mcp_ready,open_data_folder])
        .run(tauri::generate_context!()).expect("Failed to start Board+");
}
