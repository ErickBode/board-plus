//! MCP server (`Board+.exe --mcp`, JSON-RPC over stdio) so AI agents can list, read and edit boards.
//!
//! Reads work from the files in `data/` even with the app closed. Edits go through the running app
//! (a localhost bridge whose port and token are in `data/cache/mcp-bridge.json`): the app applies them
//! in the editor, so they show up live, enter the undo history and are saved by the app itself.
//! When the app is closed, the first edit starts it. Nothing here writes to the vault.

use std::collections::{HashMap, HashSet};
use std::io::{BufRead, BufReader, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

use anyhow::{anyhow, bail, Context};
use serde_json::{json, Map, Value};

use crate::settings::{AppPaths, Settings};

const BRIDGE_FILE: &str = "mcp-bridge.json";
const PROTOCOL: &str = "2025-06-18";

// ---------------------------------------------------------------- app side

/// Requests waiting for the webview's answer, by id.
pub struct Bridge {
    pending: Mutex<HashMap<u64, mpsc::Sender<Result<Value, String>>>>,
    next: AtomicU64,
    ready: (Mutex<bool>, Condvar),
}

impl Bridge {
    pub fn new() -> Arc<Self> {
        Arc::new(Self { pending: Mutex::new(HashMap::new()), next: AtomicU64::new(1), ready: (Mutex::new(false), Condvar::new()) })
    }
    fn wait_ready(&self, limit: Duration) -> bool {
        let (lock, cv) = &self.ready;
        let Ok(guard) = lock.lock() else { return false };
        cv.wait_timeout_while(guard, limit, |ready| !*ready).map(|(g, _)| *g).unwrap_or(false)
    }
    fn forward(&self, app: &tauri::AppHandle, method: &str, params: Value) -> Result<Value, String> {
        use tauri::Emitter;
        if !self.wait_ready(Duration::from_secs(30)) { return Err("Board+ is still starting; try again.".into()); }
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = mpsc::channel();
        self.pending.lock().map_err(|e| e.to_string())?.insert(id, tx);
        let sent = app.emit_to("main", "mcp-request", json!({"id": id, "method": method, "params": params}));
        let result = match sent {
            Err(e) => Err(e.to_string()),
            Ok(()) => rx.recv_timeout(Duration::from_secs(180)).unwrap_or_else(|_| Err("Board+ did not answer in time".into())),
        };
        if let Ok(mut p) = self.pending.lock() { p.remove(&id); }
        result
    }
}

/// The webview's answer to an `mcp-request` event.
#[tauri::command]
pub fn mcp_reply(id: u64, result: Option<Value>, error: Option<String>, bridge: tauri::State<Arc<Bridge>>) {
    let sender = bridge.pending.lock().ok().and_then(|mut p| p.remove(&id));
    if let Some(tx) = sender { let _ = tx.send(match error { Some(e) => Err(e), None => Ok(result.unwrap_or(Value::Null)) }); }
}

/// Called once the webview listens for `mcp-request`.
#[tauri::command]
pub fn mcp_ready(bridge: tauri::State<Arc<Bridge>>) {
    let (lock, cv) = &bridge.ready;
    if let Ok(mut ready) = lock.lock() { *ready = true; }
    cv.notify_all();
}

/// Starts the localhost listener and writes its port and token for `--mcp` clients.
pub fn start(app: tauri::AppHandle, bridge: Arc<Bridge>, cache: PathBuf) -> anyhow::Result<()> {
    let listener = TcpListener::bind("127.0.0.1:0")?;
    let port = listener.local_addr()?.port();
    let token = new_token();
    std::fs::create_dir_all(&cache)?;
    std::fs::write(cache.join(BRIDGE_FILE), json!({"port": port, "token": token, "pid": std::process::id()}).to_string())?;
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let (app, bridge, token) = (app.clone(), bridge.clone(), token.clone());
            std::thread::spawn(move || { let _ = serve_connection(stream, &app, &bridge, &token); });
        }
    });
    Ok(())
}

fn serve_connection(stream: TcpStream, app: &tauri::AppHandle, bridge: &Bridge, token: &str) -> anyhow::Result<()> {
    let mut line = String::new();
    BufReader::new(stream.try_clone()?).read_line(&mut line)?;
    let request: Value = serde_json::from_str(&line)?;
    let reply = if request["token"].as_str() != Some(token) {
        json!({"error": "Invalid token"})
    } else {
        let method = request["method"].as_str().unwrap_or("");
        let result = if method == "ping" { Ok(json!("pong")) } else { bridge.forward(app, method, request["params"].clone()) };
        match result { Ok(v) => json!({"result": v}), Err(e) => json!({"error": e}) }
    };
    let mut out = stream;
    out.write_all(format!("{reply}\n").as_bytes())?;
    Ok(())
}

fn new_token() -> String {
    use sha2::Digest;
    let local = 0u8;
    let seed = format!("{:?}|{}|{:p}", std::time::SystemTime::now(), std::process::id(), &local);
    sha2::Sha256::digest(seed.as_bytes()).iter().take(16).map(|b| format!("{b:02x}")).collect()
}

// ---------------------------------------------------------------- client side (`--mcp`)

struct Client { paths: AppPaths }

impl Client {
    fn new() -> Self {
        let paths = AppPaths::detect();
        let raw = std::fs::read(paths.data.join("settings.json")).ok().and_then(|v| serde_json::from_slice::<Value>(&v).ok()).unwrap_or(json!({}));
        let settings: Settings = serde_json::from_value(raw).unwrap_or_default();
        let paths = paths.with_boards_dir(&settings.boards_dir);
        Self { paths }
    }

    /// Sends one request to the running app; `None` when the app is not running.
    fn call_app(&self, method: &str, params: &Value) -> Option<anyhow::Result<Value>> {
        let info: Value = serde_json::from_slice(&std::fs::read(self.paths.cache.join(BRIDGE_FILE)).ok()?).ok()?;
        let port = info["port"].as_u64()? as u16;
        let mut stream = TcpStream::connect_timeout(&([127, 0, 0, 1], port).into(), Duration::from_millis(800)).ok()?;
        let mut run = || -> anyhow::Result<Value> {
            stream.set_read_timeout(Some(Duration::from_secs(200)))?;
            stream.write_all(format!("{}\n", json!({"token": info["token"], "method": method, "params": params})).as_bytes())?;
            let mut line = String::new();
            BufReader::new(&stream).read_line(&mut line)?;
            let reply: Value = serde_json::from_str(&line).context("No answer from Board+")?;
            if let Some(e) = reply.get("error") { bail!("{}", e.as_str().unwrap_or("Board+ error")); }
            Ok(reply["result"].clone())
        };
        Some(run())
    }

    /// Like `call_app`, starting Board+ first when it is closed.
    fn app(&self, method: &str, params: Value) -> anyhow::Result<Value> {
        if let Some(r) = self.call_app(method, &params) { return r; }
        let exe = std::env::current_exe()?;
        let mut cmd = std::process::Command::new(&exe);
        cmd.current_dir(exe.parent().unwrap_or(Path::new("."))).stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null());
        #[cfg(windows)] { use std::os::windows::process::CommandExt; cmd.creation_flags(0x0000_0008 | 0x0000_0200); }
        cmd.spawn().context("Could not start Board+")?;
        let started = Instant::now();
        while started.elapsed() < Duration::from_secs(40) {
            std::thread::sleep(Duration::from_millis(400));
            if let Some(Ok(_)) = self.call_app("ping", &Value::Null) { return self.call_app(method, &params).unwrap_or_else(|| Err(anyhow!("Board+ closed"))); }
        }
        bail!("Board+ did not start in time")
    }

    fn folders(&self) -> Vec<String> {
        let raw = std::fs::read(self.paths.data.join("library.json")).ok().and_then(|v| serde_json::from_slice::<Value>(&v).ok()).unwrap_or(json!({}));
        let mut set: Vec<String> = serde_json::from_value(raw["folders"].clone()).unwrap_or_default();
        for e in crate::io::library::catalog(&self.paths.boards) { if !e.campaign.is_empty() && !set.contains(&e.campaign) { set.push(e.campaign); } }
        let mut i = 0;
        while i < set.len() { if let Some((p, _)) = set[i].rsplit_once('/') { let p = p.to_string(); if !set.contains(&p) { set.push(p); } } i += 1; }
        set.sort_by_key(|f| f.to_lowercase());
        set
    }

    /// Board file name from a file name or a board name (case-insensitive).
    fn resolve(&self, board: &str) -> anyhow::Result<String> {
        let board = board.trim();
        let list = crate::io::library::catalog(&self.paths.boards);
        let file = |e: &crate::io::library::BoardEntry| e.path.file_name().unwrap().to_string_lossy().into_owned();
        let lower = board.to_lowercase();
        let stem = lower.strip_suffix(".board").unwrap_or(&lower);
        list.iter().find(|e| file(e).to_lowercase() == lower || e.stem.to_lowercase() == stem)
            .or_else(|| list.iter().find(|e| e.name.to_lowercase() == stem))
            .map(file).ok_or_else(|| anyhow!("Board not found: {board}. Use list_boards."))
    }

    fn read_file(&self, file: &str) -> anyhow::Result<Value> {
        Ok(serde_json::from_slice(&std::fs::read(self.paths.boards.join(file))?)?)
    }

    fn call(&self, tool: &str, args: &Value) -> anyhow::Result<Vec<Value>> {
        let text = |v: Value| Ok(vec![json!({"type": "text", "text": serde_json::to_string(&v).unwrap_or_default()})]);
        let board = || -> anyhow::Result<String> { self.resolve(args["board"].as_str().context("`board` is required")?) };
        let with_board = |b: String| { let mut a = args.clone(); a["board"] = json!(b); a };
        match tool {
            "list_folders" => text(json!({"folders": self.folders()})),
            "list_boards" => {
                let folder = args["folder"].as_str().map(crate::folders::clean_path);
                let deep = args["recursive"].as_bool().unwrap_or(true);
                let mut list: Vec<_> = crate::io::library::catalog(&self.paths.boards).into_iter()
                    .filter(|e| match &folder { None => true, Some(f) if f.is_empty() => e.campaign.is_empty() || deep, Some(f) => if deep { crate::folders::within(&e.campaign, f) } else { e.campaign == *f } })
                    .collect();
                list.sort_by(|a, b| b.mtime.cmp(&a.mtime));
                text(json!({"boards": list.iter().map(|e| json!({"file": e.path.file_name().unwrap().to_string_lossy(), "name": e.name, "folder": e.campaign, "modified": e.mtime})).collect::<Vec<_>>()}))
            }
            "read_board" => {
                let file = board()?;
                let live = self.call_app("snapshot", &json!({"board": file})).and_then(Result::ok).and_then(|v| v.get("board").cloned()).filter(|v| !v.is_null());
                let raw = match live { Some(v) => v, None => self.read_file(&file)? };
                text(summarize(&file, &raw, args))
            }
            "create_folder" => text(self.app("create_folder", json!({"path": args["path"]}))?),
            "create_board" => {
                if args["name"].as_str().is_none_or(|n| n.trim().is_empty()) { bail!("`name` is required"); }
                text(self.app("create_board", args.clone())?)
            }
            "open_board" | "rename_board" | "move_board" | "add_elements" | "update_elements" | "delete_elements" | "group_elements" => {
                text(self.app(tool, with_board(board()?))?)
            }
            "screenshot_board" => {
                let v = self.app("screenshot", with_board(board()?))?;
                let data = v["png"].as_str().context("No image")?.to_string();
                Ok(vec![json!({"type": "image", "data": data, "mimeType": "image/png"}),
                    json!({"type": "text", "text": json!({"rect": v["rect"], "width": v["width"], "height": v["height"]}).to_string()})])
            }
            _ => bail!("Unknown tool: {tool}"),
        }
    }
}

/// Runs the stdio server until stdin closes.
pub fn serve() {
    let client = Client::new();
    let stdin = std::io::stdin();
    let mut out = std::io::stdout();
    for line in stdin.lock().lines() {
        let Ok(line) = line else { break };
        if line.trim().is_empty() { continue; }
        let Ok(msg) = serde_json::from_str::<Value>(&line) else {
            let _ = writeln!(out, "{}", json!({"jsonrpc": "2.0", "id": null, "error": {"code": -32700, "message": "Parse error"}}));
            let _ = out.flush();
            continue;
        };
        let Some(id) = msg.get("id").cloned() else { continue }; // notifications
        let method = msg["method"].as_str().unwrap_or("");
        let result: Result<Value, (i64, String)> = match method {
            "initialize" => Ok(json!({
                "protocolVersion": msg["params"]["protocolVersion"].as_str().unwrap_or(PROTOCOL),
                "capabilities": {"tools": {}},
                "serverInfo": {"name": "board-plus", "version": env!("CARGO_PKG_VERSION")},
                "instructions": INSTRUCTIONS})),
            "ping" => Ok(json!({})),
            "tools/list" => Ok(json!({"tools": tools()})),
            "tools/call" => {
                let name = msg["params"]["name"].as_str().unwrap_or("");
                let args = msg["params"].get("arguments").cloned().unwrap_or(json!({}));
                Ok(match client.call(name, &args) {
                    Ok(content) => json!({"content": content}),
                    Err(e) => json!({"content": [{"type": "text", "text": format!("{e:#}")}], "isError": true}),
                })
            }
            _ => Err((-32601, format!("Method not found: {method}"))),
        };
        let reply = match result {
            Ok(r) => json!({"jsonrpc": "2.0", "id": id, "result": r}),
            Err((code, message)) => json!({"jsonrpc": "2.0", "id": id, "error": {"code": code, "message": message}}),
        };
        let _ = writeln!(out, "{reply}");
        let _ = out.flush();
    }
}

// ---------------------------------------------------------------- read_board summary

fn round(v: &Value) -> Value { v.as_f64().map(|f| json!((f * 10.0).round() / 10.0)).unwrap_or(Value::Null) }
fn num(e: &Value, k: &str) -> f64 { e[k].as_f64().unwrap_or(0.0) }

fn element_bounds(e: &Value) -> [f64; 4] {
    let (x, y) = (num(e, "x"), num(e, "y"));
    if let Some(ps) = e["points"].as_array().filter(|p| !p.is_empty()) {
        let mut b = [f64::MAX, f64::MAX, f64::MIN, f64::MIN];
        for p in ps { let (px, py) = (x + p[0].as_f64().unwrap_or(0.0), y + p[1].as_f64().unwrap_or(0.0)); b = [b[0].min(px), b[1].min(py), b[2].max(px), b[3].max(py)]; }
        return b;
    }
    [x, y, x + num(e, "width"), y + num(e, "height")]
}

/// Compact, agent-friendly view of a board: bound texts are folded into their containers,
/// points are absolute, and default styles are left out.
pub fn summarize(file: &str, board: &Value, args: &Value) -> Value {
    let all: Vec<&Value> = board["elements"].as_array().map(|v| v.iter().filter(|e| e["isDeleted"].as_bool() != Some(true)).collect()).unwrap_or_default();
    let labels: HashMap<&str, &str> = all.iter().filter_map(|e| Some((e["containerId"].as_str()?, e["text"].as_str().unwrap_or("")))).collect();
    let ids: Option<HashSet<&str>> = args["ids"].as_array().map(|v| v.iter().filter_map(Value::as_str).collect());
    let types: Option<HashSet<&str>> = args["types"].as_array().map(|v| v.iter().filter_map(Value::as_str).collect());
    let region: Option<[f64; 4]> = args["region"].as_array().filter(|r| r.len() == 4).map(|r| [0, 1, 2, 3].map(|i| r[i].as_f64().unwrap_or(0.0)));
    let limit = args["limit"].as_u64().unwrap_or(400) as usize;
    let shown_type = |e: &Value| match e["type"].as_str().unwrap_or("") { "embeddable" => "note", t => t }.to_string();
    let mut total_bounds: Option<[f64; 4]> = None;
    let mut out = Vec::new();
    let mut matched = 0usize;
    for e in &all {
        if e["containerId"].is_string() { continue; }
        let b = element_bounds(e);
        total_bounds = Some(match total_bounds { None => b, Some(t) => [t[0].min(b[0]), t[1].min(b[1]), t[2].max(b[2]), t[3].max(b[3])] });
        let id = e["id"].as_str().unwrap_or("");
        let kind = shown_type(e);
        if ids.as_ref().is_some_and(|s| !s.contains(id)) || types.as_ref().is_some_and(|s| !s.contains(kind.as_str())) { continue; }
        if let Some(r) = region { if b[2] < r[0] || b[3] < r[1] || b[0] > r[2] || b[1] > r[3] { continue; } }
        matched += 1;
        if out.len() >= limit { continue; }
        let mut m = Map::new();
        m.insert("id".into(), json!(id));
        m.insert("type".into(), json!(kind));
        for k in ["x", "y", "width", "height"] { m.insert(k.into(), round(&e[k])); }
        if let Some(a) = e["angle"].as_f64().filter(|a| a.abs() > 1e-6) { m.insert("angle".into(), json!((a.to_degrees() * 10.0).round() / 10.0)); }
        let text = e["text"].as_str().or_else(|| labels.get(id).copied());
        if let Some(t) = text { m.insert("text".into(), json!(t)); }
        let defaults = [("strokeColor", "#1e1e1e"), ("backgroundColor", "transparent"), ("fillStyle", "solid"), ("strokeStyle", "solid")];
        for (k, d) in defaults { if let Some(v) = e[k].as_str().filter(|v| *v != d) { m.insert(k.into(), json!(v)); } }
        if let Some(w) = e["strokeWidth"].as_f64().filter(|w| (*w - 2.0).abs() > 1e-6) { m.insert("strokeWidth".into(), json!(w)); }
        if let Some(o) = e["opacity"].as_f64().filter(|o| (*o - 100.0).abs() > 1e-6) { m.insert("opacity".into(), json!(o)); }
        if e["type"] == "text" || labels.contains_key(id) {
            if let Some(f) = e["fontSize"].as_f64() { m.insert("fontSize".into(), json!(f)); }
        }
        match e["type"].as_str().unwrap_or("") {
            "line" | "arrow" | "freedraw" => {
                let (x, y) = (num(e, "x"), num(e, "y"));
                let ps = e["points"].as_array().cloned().unwrap_or_default();
                if e["type"] != "freedraw" && ps.len() <= 16 {
                    m.insert("points".into(), json!(ps.iter().map(|p| [(x + p[0].as_f64().unwrap_or(0.0)).round(), (y + p[1].as_f64().unwrap_or(0.0)).round()]).collect::<Vec<_>>()));
                } else { m.insert("pointCount".into(), json!(ps.len())); }
                if e["type"] == "arrow" || e["type"] == "line" {
                    if let Some(s) = e["startBinding"].as_str() { m.insert("from".into(), json!(s)); }
                    if let Some(s) = e["endBinding"].as_str() { m.insert("to".into(), json!(s)); }
                    let kind = if e["elbowed"].as_bool() == Some(true) { "elbow" } else if e["bezier"].as_bool() == Some(true) || e["roundness"].is_object() { "curve" } else { "straight" };
                    m.insert("arrowType".into(), json!(kind));
                }
                for k in ["startArrowhead", "endArrowhead"] { if e.get(k).is_some() { m.insert(k.into(), e[k].clone()); } }
            }
            "embeddable" => {
                if e["linkTarget"]["kind"] == "note" { m.insert("path".into(), e["linkTarget"]["target"].clone()); }
                if let Some(md) = e["customData"]["markdown"].as_str() {
                    let short: String = md.chars().take(400).collect();
                    m.insert("markdown".into(), json!(if short.len() < md.len() { format!("{short}…") } else { short }));
                }
            }
            "image" => {
                if let Some(i) = e["imageId"].as_str() { m.insert("source".into(), board["images"][i]["path"].clone()); }
            }
            "frame" => { if let Some(n) = e["name"].as_str() { m.insert("name".into(), json!(n)); } }
            _ => {}
        }
        if let Some(l) = e["link"].as_str().filter(|_| e["type"] != "embeddable") { m.insert("link".into(), json!(l)); }
        if let Some(g) = e["groupIds"].as_array().filter(|g| !g.is_empty()) { m.insert("groupIds".into(), json!(g)); }
        if let Some(f) = e["frameId"].as_str() { m.insert("frame".into(), json!(f)); }
        if e["locked"].as_bool() == Some(true) { m.insert("locked".into(), json!(true)); }
        out.push(Value::Object(m));
    }
    let mut result = json!({
        "file": file, "name": board["name"], "folder": board["folder"], "theme": board["theme"], "background": board["background"],
        "bounds": total_bounds.map(|b| b.map(|v| v.round())), "count": matched, "elements": out,
    });
    if matched > limit { result["truncated"] = json!(format!("Showing {limit} of {matched}; use region, types, ids or limit.")); }
    result
}

// ---------------------------------------------------------------- tool definitions

const INSTRUCTIONS: &str = "Board+ is the user's whiteboard app (Excalidraw-like). Coordinates are world pixels, x to the right and y down; x/y is an element's top-left. \
Edits are applied live in the open app (it starts if closed), as one undo step per call, and saved automatically. \
Use list_boards/read_board to inspect, add_elements to build (many elements per call, link them with `ref`), update_elements/delete_elements to change, \
and screenshot_board to check the result visually. Boards can be referenced by file name or by name. The Obsidian vault is read-only.";

fn element_schema(update: bool) -> Value {
    let mut p = json!({
        "x": {"type": "number"}, "y": {"type": "number"}, "width": {"type": "number"}, "height": {"type": "number"},
        "angle": {"type": "number", "description": "Rotation in degrees."},
        "strokeColor": {"type": "string", "description": "CSS color, e.g. #1e1e1e (default), #e03131, #2f9e44, #1971c2, #f08c00."},
        "backgroundColor": {"type": "string", "description": "Fill color or 'transparent' (default). Excalidraw pastel fills: #ffc9c9, #b2f2bb, #a5d8ff, #ffec99."},
        "fillStyle": {"type": "string", "enum": ["solid", "hachure", "cross-hatch", "zigzag"]},
        "strokeWidth": {"type": "number", "description": "1 thin, 2 bold (default), 4 extra bold."},
        "strokeStyle": {"type": "string", "enum": ["solid", "dashed", "dotted"]},
        "roughness": {"type": "number", "enum": [0, 1, 2], "description": "0 architect (clean), 1 artist (default), 2 cartoonist."},
        "opacity": {"type": "number", "description": "0-100."},
        "rounded": {"type": "boolean", "description": "Rounded corners (shapes) or curved line."},
        "locked": {"type": "boolean"},
        "link": {"type": "string", "description": "URL, or [[Note]] for a vault note."},
        "group": {"type": "string", "description": "Elements of this call sharing this value are grouped together."},
        "frame": {"type": ["string", "null"], "description": "Id or ref of a frame to put the element in."},
        "text": {"type": "string", "description": "Text content; on rectangle/ellipse/diamond it is the centered label (the shape grows to fit)."},
        "fontSize": {"type": "number", "description": "16 small, 20 medium (default), 28 large, 36 very large."},
        "fontFamily": {"type": ["number", "string"], "description": "Excalifont (default, hand-drawn), Nunito, Lilita One, Comic Shanns, Liberation Sans, Cascadia (code), Virgil."},
        "textAlign": {"type": "string", "enum": ["left", "center", "right"]},
        "verticalAlign": {"type": "string", "enum": ["top", "middle", "bottom"]},
        "textColor": {"type": "string", "description": "Color of a shape's label."},
        "points": {"type": "array", "items": {"type": "array", "items": {"type": "number"}, "minItems": 2, "maxItems": 2}, "description": "line/arrow/freedraw: absolute world points [[x,y],...]."},
        "from": {"type": ["string", "null"], "description": "arrow: id or ref of the element the arrow starts at (bound, follows it when moved)."},
        "to": {"type": ["string", "null"], "description": "arrow: id or ref of the element the arrow ends at."},
        "arrowType": {"type": "string", "enum": ["straight", "curve", "elbow"]},
        "startArrowhead": {"type": ["string", "null"], "description": "null, arrow, triangle, bar, dot, circle, diamond… (arrow default: none at start)."},
        "endArrowhead": {"type": ["string", "null"], "description": "Arrow default: arrow."},
        "label": {"type": "string", "description": "arrow/line: text placed at the middle, grouped with it."},
        "path": {"type": "string", "description": "note: vault-relative path of a .md note (embedded, read-only)."},
        "markdown": {"type": "string", "description": "note: markdown stored in the board itself (note card)."},
        "source": {"type": "string", "description": "image: local file path or http(s) URL; copied into Board+'s data."},
        "name": {"type": "string", "description": "frame: title."},
        "children": {"type": "array", "items": {"type": "string"}, "description": "frame: ids or refs of the elements inside it."}
    });
    let o = p.as_object_mut().unwrap();
    if update {
        o.insert("id".into(), json!({"type": "string"}));
        o.remove("group"); o.remove("children"); o.remove("source");
        json!({"type": "object", "properties": p, "required": ["id"]})
    } else {
        o.insert("type".into(), json!({"type": "string", "enum": ["rectangle", "ellipse", "diamond", "text", "line", "arrow", "freedraw", "note", "image", "frame"]}));
        o.insert("ref".into(), json!({"type": "string", "description": "Name for this element within the call, usable in from/to/frame/children."}));
        json!({"type": "object", "properties": p, "required": ["type"]})
    }
}

fn tools() -> Value {
    let board = json!({"type": "string", "description": "Board file name (e.g. 'Plan.board') or board name."});
    let tool = |name: &str, description: &str, props: Value, required: &[&str]| json!({
        "name": name, "description": description,
        "inputSchema": {"type": "object", "properties": props, "required": required}});
    json!([
        tool("list_folders", "List the library folders (paths with '/').", json!({}), &[]),
        tool("list_boards", "List boards (newest first) with file name, name and folder.",
            json!({"folder": {"type": "string", "description": "Only this folder ('' = all); includes subfolders unless recursive=false."}, "recursive": {"type": "boolean"}}), &[]),
        tool("read_board", "Read a board's elements in compact form (bound labels folded into shapes, absolute points, default styles omitted). Reads the live state when the board is open in the app.",
            json!({"board": board, "region": {"type": "array", "items": {"type": "number"}, "description": "[x1,y1,x2,y2]: only elements intersecting it."},
                "types": {"type": "array", "items": {"type": "string"}}, "ids": {"type": "array", "items": {"type": "string"}}, "limit": {"type": "number", "description": "Default 400."}}), &["board"]),
        tool("create_folder", "Create a library folder (use '/' for subfolders).", json!({"path": {"type": "string"}}), &["path"]),
        tool("create_board", "Create an empty board and open it in the app. Missing folders are created.",
            json!({"name": {"type": "string"}, "folder": {"type": "string", "description": "Folder path; omit for no folder."}, "open": {"type": "boolean", "description": "Default true."}}), &["name"]),
        tool("open_board", "Open a board in the app, optionally centering the view.",
            json!({"board": board, "fit": {"type": "boolean", "description": "Zoom to fit all content."}, "rect": {"type": "array", "items": {"type": "number"}, "description": "[x1,y1,x2,y2] to show."}}), &["board"]),
        tool("rename_board", "Rename a board.", json!({"board": board, "name": {"type": "string"}}), &["board", "name"]),
        tool("move_board", "Move a board to a folder (null for none).", json!({"board": board, "folder": {"type": ["string", "null"]}}), &["board", "folder"]),
        tool("add_elements", "Add elements to a board (opens it in the app). Shapes: rectangle, ellipse, diamond (with optional text label); text; line/arrow (points, or from/to to bind to elements, arrowType straight|curve|elbow, label); freedraw; note (vault .md path or inline markdown); image (file path or URL); frame (name, children). Returns ids by ref.",
            json!({"board": board, "elements": {"type": "array", "items": element_schema(false)}, "reveal": {"type": "boolean", "description": "Scroll the app to show the new elements (default true)."}}), &["board", "elements"]),
        tool("update_elements", "Change elements: move/resize (bound arrows follow), restyle, change text/label, points, from/to (null unbinds), frame, note content, lock.",
            json!({"board": board, "updates": {"type": "array", "items": element_schema(true)}}), &["board", "updates"]),
        tool("delete_elements", "Delete elements (with their labels; arrows bound to them are kept but unbound).",
            json!({"board": board, "ids": {"type": "array", "items": {"type": "string"}}}), &["board", "ids"]),
        tool("group_elements", "Group elements, or ungroup them with ungroup=true.",
            json!({"board": board, "ids": {"type": "array", "items": {"type": "string"}}, "ungroup": {"type": "boolean"}}), &["board", "ids"]),
        tool("screenshot_board", "Render a board (or part of it) to a PNG to check the result. Opens the board in the app.",
            json!({"board": board, "rect": {"type": "array", "items": {"type": "number"}, "description": "[x1,y1,x2,y2]; default: all content."}, "ids": {"type": "array", "items": {"type": "string"}, "description": "Frame these elements."}}), &["board"]),
    ])
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn summary_folds_labels_and_absolute_points() {
        let board = json!({"name": "T", "elements": [
            {"id": "r", "type": "rectangle", "x": 10, "y": 20, "width": 100, "height": 50, "strokeColor": "#1e1e1e", "backgroundColor": "#a5d8ff"},
            {"id": "t", "type": "text", "x": 15, "y": 30, "width": 90, "height": 25, "text": "Hello", "containerId": "r"},
            {"id": "a", "type": "arrow", "x": 110, "y": 45, "width": 50, "height": 0, "points": [[0, 0], [50, 0]], "startBinding": "r", "bezier": true},
            {"id": "n", "type": "embeddable", "x": 0, "y": 0, "width": 560, "height": 480, "linkTarget": {"kind": "note", "target": "A/B.md"}},
            {"id": "d", "type": "rectangle", "x": 0, "y": 0, "width": 1, "height": 1, "isDeleted": true}]});
        let s = summarize("T.board", &board, &json!({}));
        let els = s["elements"].as_array().unwrap();
        assert_eq!(els.len(), 3);
        assert_eq!(els[0]["text"], "Hello");
        assert_eq!(els[0]["backgroundColor"], "#a5d8ff");
        assert!(els[0].get("strokeColor").is_none());
        assert_eq!(els[1]["points"], json!([[110.0, 45.0], [160.0, 45.0]]));
        assert_eq!(els[1]["from"], "r");
        assert_eq!(els[1]["arrowType"], "curve");
        assert_eq!(els[2]["type"], "note");
        assert_eq!(els[2]["path"], "A/B.md");
        let r = summarize("T.board", &board, &json!({"region": [200, 200, 300, 300]}));
        assert_eq!(r["count"], 1); // only the note (0..560) intersects
        let l = summarize("T.board", &board, &json!({"limit": 1}));
        assert!(l["truncated"].is_string());
    }
    #[test]
    fn tool_schemas_are_objects() {
        for t in tools().as_array().unwrap() { assert_eq!(t["inputSchema"]["type"], "object"); }
    }
}
