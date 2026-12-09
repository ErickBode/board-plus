import { useCallback,useEffect,useRef,useState } from 'react';
import { getCurrentWindow,PhysicalPosition,PhysicalSize } from '@tauri-apps/api/window';
import { listen } from '@tauri-apps/api/event';
import { invoke,combo,keyLabel,loadBoard } from './lib/backend';
import { placeTab,cycleTab,afterClose } from './lib/tabs';
import { NavHistory,homePlace,homeFolderOf,isHomePlace } from './lib/navHistory';
import type { Bootstrap,Entry,Recent,Loaded,Settings as Preferences,LinkTarget,Rect,StoredImage } from './lib/types';
import { bounds,union } from './lib/geometry';
import { addElements,updateElements,deleteElements,groupElements } from './lib/mcp';
import { Editor } from './lib/editor';
import { Home } from './components/Home';
import { Canvas,prepareFonts,storeSvg,type CanvasHandle,type Session } from './components/Canvas';
import { BoardRenderer } from './canvas/renderer';
import { Settings,Shortcuts,Import } from './components/Settings';
import { IconButton } from './components/ui';
import { Titlebar } from './components/Titlebar';
export default function App(){
  const [bootstrap,setBootstrap]=useState<Bootstrap>(),[folders,setFolders]=useState<string[]>([]),[entries,setEntries]=useState<Entry[]>([]),[recents,setRecents]=useState<Recent[]>([]),[active,setActive]=useState<Session>(),[panel,setPanel]=useState<'settings'|'shortcuts'|'import'>(),[toast,setToast]=useState(''),[loading,setLoading]=useState(false),[homeFolder,setHomeFolder]=useState<string|null|undefined>();
  const [tabs,setTabs]=useState<string[]>([]),lastTab=useRef<string|undefined>(undefined);
  const canvas=useRef<CanvasHandle>(null),sessions=useRef(new Map<string,Session>()),toastTimer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined),openToken=useRef(0),state=useRef({bootstrap,active,panel,homeFolder,entries,tabs});state.current={bootstrap,active,panel,homeFolder,entries,tabs};
  const notify=useCallback((text:string)=>{setToast(text);clearTimeout(toastTimer.current);toastTimer.current=setTimeout(()=>setToast(''),6000);},[]);
  const refresh=useCallback(async()=>{try{const result=await invoke<{entries:Entry[];recents:Recent[];folders:string[];pinned:string[]}>('catalog');setFolders(result.folders);setEntries(result.entries);const gone=state.current.tabs.filter(f=>!result.entries.some(e=>e.file===f));if(gone.length){for(const f of gone)dropSession(f);setTabList(state.current.tabs.filter(f=>!gone.includes(f)));}setRecents(result.recents);setBootstrap(b=>b?{...b,settings:{...b.settings,pinnedBoards:result.pinned}}:b);}catch(e){notify(String(e));}},[notify]);
  const places=useRef(new NavHistory());
  type Via='back'|'forward'|undefined;
  const visited=(from:string|null,to:string|null,via:Via)=>places.current.visited(from,to,via);
  /** The place shown now: the open board, or Home with its folder. */
  const here=()=>state.current.active?.file??homePlace(state.current.homeFolder);
  /** Open boards in tab order. `lastTab` is the tab Home goes back to: a board opened from Home (or by a link) takes its place. */
  function setTabList(next:string[]){state.current.tabs=next;setTabs(next);}
  /** Forgets a board's session. A shown board's renderer is freed by its Canvas when it unmounts (see `keep`). */
  function dropSession(file:string){const s=sessions.current.get(file);sessions.current.delete(file);if(s&&s!==state.current.active)s.renderer?.dispose();}
  /** Background tabs keep their renderer (instant switch) up to this many; older ones are freed and reload from disk when shown. */
  const LIVE_RENDERERS=4;
  function trimRenderers(shown:Session){const live=[...sessions.current.values()].filter(s=>s!==shown&&s.renderer&&!s.renderer.disposed).sort((a,b)=>(b.usedAt??0)-(a.usedAt??0));
    let kept=0;for(const s of live){if(state.current.tabs.includes(s.file)&&kept<LIVE_RENDERERS){kept++;continue;}s.renderer!.dispose();s.renderer=undefined;}}
  /** A board renamed (`to`) or deleted (null) outside its tab. */
  function retab(from:string,to:string|null){dropSession(from);if(lastTab.current===from)lastTab.current=to??undefined;setTabList(to?state.current.tabs.map(f=>f===from?to:f):state.current.tabs.filter(f=>f!==from));}
  async function closeTab(file:string){const list=state.current.tabs,i=list.indexOf(file);if(i<0)return;const shown=state.current.active?.file===file;
    try{if(shown)await canvas.current?.flush();}catch(e){notify(String(e));return;}
    const next=list.filter(f=>f!==file);setTabList(next);dropSession(file);if(lastTab.current===file)lastTab.current=undefined;
    if(shown){const to=afterClose(next,i);if(to)await open(to);else await home();}}
  /** Ctrl+Tab / Ctrl+Shift+Tab; from Home, back to the last tab. */
  function showTab(step:number){const current=state.current.active?.file,to=cycleTab(state.current.tabs,current,lastTab.current,step);if(to&&to!==current)void open(to);}
  /** Home folder picked in the sidebar (or by back/forward). */
  function selectFolder(folder:string|null|undefined,via?:Via){visited(here(),homePlace(folder),via);setHomeFolder(folder);state.current.homeFolder=folder;}
  /** Mouse back/forward: the previous/next place in `places` (a board, or Home with the folder that was shown). */
  function go(via:'back'|'forward'){const to=places.current.take(via);if(to===undefined)return;if(to===null||isHomePlace(to)){const folder=homeFolderOf(to);if(state.current.active)void home(via,folder);else selectFolder(folder,via);}else void open(to,undefined,undefined,via);}
  const navigate=useRef(go);navigate.current=go;
  async function home(via?:Via,folder=state.current.homeFolder){try{const from=here();await canvas.current?.flush();setActive(undefined);setHomeFolder(folder);visited(from,homePlace(folder),via);await refresh();}catch(e){notify(String(e));}}
  async function open(file:string,initial?:Bootstrap,windowReady?:Promise<void>,via?:Via,target:'replace'|'new'='replace'){if(!initial&&state.current.active?.file===file)return;
    const from=here(),token=++openToken.current,start=performance.now();let prepared:BoardRenderer|undefined;
    // A tab whose renderer is still alive is shown as it was left, without reading the file again (Board+ is the only writer; saving still checks the fingerprint).
    const live=initial?undefined:sessions.current.get(file);
    if(live?.renderer&&!live.renderer.disposed){try{await canvas.current?.flush();}catch(e){notify(String(e));return;}if(token!==openToken.current)return;setLoading(false);show(live,from,via,target);return;}
    setLoading(true);try{
    await canvas.current?.flush();const data=initial??state.current.bootstrap;if(!data)return;
    prepared=new BoardRenderer();void prepared.prepare().catch(()=>{});
    void Promise.all(prepareFonts().values()).catch(error=>notify(String(error)));
    const automated=data.args.some(a=>/^--bench|^--screenshot=|^--render=/.test(a));
    const ipcStart=performance.now();
    const loaded=await loadBoard(file,!automated);if(token!==openToken.current)return;
    const ipcEnd=performance.now();loaded.profile={...loaded.profile,ipcMs:ipcEnd-ipcStart};
    await windowReady;if(token!==openToken.current)return;
    loaded.profile.windowWaitMs=performance.now()-ipcEnd;const editorStart=performance.now();
    const cached=sessions.current.get(file);const session=cached&&cached.loaded.fingerprint===loaded.fingerprint?{...cached,loaded,renderer:prepared}:{file,loaded,editor:new Editor(loaded.board),renderer:prepared};
    loaded.profile.editorMs=performance.now()-editorStart;
    session.openedAt=start;session.loadedAt=performance.now();
    const stale=cached&&cached!==session?cached.renderer:undefined;sessions.current.set(file,session);prepared=undefined;show(session,from,via,target);if(stale&&stale!==session.renderer)stale.dispose();
    if(automated)void invoke('write_measurement',{name:'webgl-open-ipc',data:{file,ipcMs:performance.now()-start}});
  }catch(e){notify(String(e));}finally{prepared?.dispose();if(token===openToken.current)setLoading(false);}}
  function show(session:Session,from:string|null,via:Via,target:'replace'|'new'){const file=session.file;
    if(!state.current.tabs.includes(file))setTabList(placeTab(state.current.tabs,file,state.current.active?.file??lastTab.current,target));
    lastTab.current=file;session.usedAt=performance.now();setActive(session);visited(from,file,via);setPanel(undefined);trimRenderers(session);}
  async function create(folder:string|null=null){try{await canvas.current?.flush();const file=await invoke<string>('new_board',{name:'Untitled',folder});await refresh();await open(file,undefined,undefined,undefined,'new');}catch(e){notify(String(e));}}
  async function save(settings:Preferences){await canvas.current?.flush();await invoke('save_preferences',{preferences:settings});setBootstrap(b=>b?{...b,settings}:b);
    if(settings.vaultPath!==state.current.bootstrap?.settings.vaultPath||settings.boardsDir!==state.current.bootstrap?.settings.boardsDir){for(const f of [...sessions.current.keys()])dropSession(f);setTabList([]);lastTab.current=undefined;setActive(undefined);await refresh();}}
  async function link(target:LinkTarget){try{let resolved=target;if(target.kind==='note'&&!target.target.endsWith('.md')){resolved=await invoke<LinkTarget>('resolve_link',{target,campaign:active?.editor.board.folder??active?.editor.board.campaign??null});}
    const board=entries.find(e=>e.file===resolved.target||(resolved.kind==='board'&&e.file===resolved.target+'.board'));if(board)await open(board.file);else await invoke('open_link',{target:resolved});
  }catch(e){notify(String(e));}}
  /** The open editor for `file`, opening the board first when another one (or Home) is shown. */
  async function editorFor(file:string){if(state.current.active?.file!==file)await open(file,undefined,undefined,undefined,'new');
    setPanel(undefined);const start=performance.now();while(!(state.current.active?.file===file&&canvas.current&&canvas.current.editor===state.current.active.editor&&canvas.current.renderer)){if(performance.now()-start>20000)throw new Error(`Could not open ${file}`);await new Promise(r=>setTimeout(r,30));}
    const handle=canvas.current;if(state.current.active?.readonly)throw new Error('This board is read-only');return handle;}
  const rectOf=(ids:Iterable<string>,handle:CanvasHandle)=>[...ids].map(id=>handle.editor.byId.get(id)).filter(e=>!!e).map(bounds).reduce<Rect|undefined>((a,b)=>a?union(a,b):b,undefined);
  /** Rename or move rewrite the file, so the open board is closed first and reopened under its (new) name. */
  async function reshelve(file:string,action:'rename'|'move',name:string|null){const wasOpen=state.current.active?.file===file;if(wasOpen)await home();dropSession(file);
    const next=await invoke<string|null>('manage_board',{file,action,name})??file;if(next!==file)retab(file,next);await refresh();
    if(wasOpen)await open(next);return {file:next};}
  async function ensureFolder(folder:string){if(!folder)return;const list=await invoke<{folders:string[]}>('catalog');if(!list.folders.includes(folder))await invoke('manage_folder',{action:'create',name:folder,newName:null});}
  const importImage=async(source:string):Promise<StoredImage>=>{const stored=await invoke<StoredImage&{svg?:string}>(/^https?:/i.test(source)?'download_image':'import_image',/^https?:/i.test(source)?{url:source}:{path:source});return stored.svg===undefined?stored:await storeSvg(stored.svg);};
  /** Requests from the MCP server (`Board+.exe --mcp`), forwarded by the backend bridge. */
  async function handleMcp(method:string,p:Record<string,unknown>):Promise<unknown>{
    const board=String(p.board??'');
    switch(method){
      case 'snapshot':{const s=state.current.active;return {board:s&&s.file===board&&!s.readonly?s.editor.board:null};}
      case 'create_folder':{await invoke('manage_folder',{action:'create',name:String(p.path??''),newName:null});await refresh();return {folder:p.path};}
      case 'create_board':{const folder=typeof p.folder==='string'&&p.folder.trim()?p.folder.trim():null;if(folder)await ensureFolder(folder);await canvas.current?.flush();
        const file=await invoke<string>('new_board',{name:String(p.name),folder});await refresh();if(p.open!==false)await open(file,undefined,undefined,undefined,'new');return {file};}
      case 'open_board':{const h=await editorFor(board);const rect=Array.isArray(p.rect)&&p.rect.length===4?p.rect as Rect:undefined;if(rect||p.fit)h.renderer?.fit(rect);h.renderer?.invalidate();return {file:board};}
      case 'rename_board':{const name=String(p.name??'').trim();if(!name)throw new Error('`name` is required');return reshelve(board,'rename',name);}
      case 'move_board':return reshelve(board,'move',typeof p.folder==='string'&&p.folder?p.folder:null);
      case 'add_elements':case 'update_elements':case 'delete_elements':case 'group_elements':{const h=await editorFor(board),ed=h.editor;let result:Record<string,unknown>;
        if(method==='add_elements'){const r=await addElements(ed,(p.elements??[]) as Parameters<typeof addElements>[1],{importImage});result=r;
          const b=rectOf(r.created,h),renderer=h.renderer;if(b&&renderer&&p.reveal!==false){const v=renderer.viewRect();if(!(b[0]>=v[0]&&b[1]>=v[1]&&b[2]<=v[2]&&b[3]<=v[3]))renderer.fit(b,Math.max(1,renderer.camera.zoom));}}
        else if(method==='update_elements')result=updateElements(ed,(p.updates??[]) as Parameters<typeof updateElements>[1]);
        else if(method==='delete_elements')result=deleteElements(ed,(p.ids??[]) as string[]);
        else result=groupElements(ed,(p.ids??[]) as string[],p.ungroup===true);
        h.renderer?.invalidate();await h.flush();return result;}
      case 'screenshot':{const h=await editorFor(board);const rect=Array.isArray(p.rect)&&p.rect.length===4?p.rect as Rect:Array.isArray(p.ids)?rectOf(p.ids as string[],h):undefined;
        if(Array.isArray(p.ids)&&!rect)throw new Error('None of the ids exist');return h.capture(rect);}
      default:throw new Error(`Unknown request: ${method}`);
    }
  }
  const mcp=useRef(handleMcp);mcp.current=handleMcp;
  useEffect(()=>{let unlisten:(()=>void)|undefined,disposed=false;
    void listen<{id:number;method:string;params:Record<string,unknown>|null}>('mcp-request',({payload:{id,method,params}})=>{
      void mcp.current(method,params??{}).then(result=>invoke('mcp_reply',{id,result:result??null,error:null}),e=>invoke('mcp_reply',{id,result:null,error:e instanceof Error?e.message:String(e)}));
    }).then(f=>{if(disposed)f();else{unlisten=f;void invoke('mcp_ready');}});return()=>{disposed=true;unlisten?.();};},[]);
  useEffect(()=>{let mounted=true;void invoke<Bootstrap>('bootstrap').then(async data=>{if(!mounted)return;setBootstrap(data);setFolders(data.folders);setEntries(data.entries);setRecents(data.recents);
    const w=getCurrentWindow(),automated=data.args.some(a=>/^--bench|^--screenshot=|^--render=/.test(a));
    const windowReady=(async()=>{
    if(data.settings.window&&!automated){const g=data.settings.window;if(g.width>=720&&g.height>=480){await w.setSize(new PhysicalSize(g.width,g.height));await w.setPosition(new PhysicalPosition(g.x,g.y));if(g.maximized)await w.maximize();}}
    if(data.args.includes('--fullscreen')||data.args.some(argument=>argument.startsWith('--bench')))await w.setFullscreen(true);await w.show();
    })();
    if(!automated&&!data.args.includes('--stress'))setTabList((data.settings.openTabs??[]).filter(f=>data.entries.some(e=>e.file===f)));
    const startupFile=data.args.find(a=>!a.startsWith('--'))?.replaceAll('\\','/').split('/').at(-1);
    const opening=startupFile?.toLowerCase().endsWith('.board')?open(startupFile,data,windowReady):undefined;
    await windowReady;
    const mode=data.args.find(a=>a.startsWith('--window='))?.slice(9);if(mode?.startsWith('settings'))setPanel('settings');if(mode==='import')setPanel('import');
    if(data.args.includes('--stress')){const loaded=await invoke<Loaded>('load_stress');const session={file:'__stress.board',loaded,editor:new Editor(loaded.board),readonly:true};setActive(session);}
    else {const file=data.args.find(a=>!a.startsWith('--'));if(file){const name=file.replaceAll('\\','/').split('/').at(-1)!;if(name.toLowerCase().endsWith('.board'))await (opening??open(name,data));else if(name.toLowerCase().endsWith('.md')){const loaded=await invoke<Loaded>('load_drawing',{path:file});setActive({file:'__preview.board',loaded,editor:new Editor(loaded.board),readonly:true});}}
      else if(!automated&&data.settings.activeTab&&state.current.tabs.includes(data.settings.activeTab))await open(data.settings.activeTab,data);}
    if(data.args.includes('--import-all')){const list=await invoke<{rel:string}[]>('scan_imports');await invoke('import_boards',{rels:list.map(v=>v.rel)});await invoke('finish_automation');}
  }).catch(e=>{notify(String(e));void getCurrentWindow().show();});return()=>{mounted=false;};},[]);
  // Mouse back/forward buttons (X1/X2) walk the history like a browser. Pointer events, since the canvas cancels pointerdown and with it the
  // compatibility mouse events; those are still cancelled here so the WebView does no page navigation of its own.
  useEffect(()=>{const side=(e:MouseEvent)=>{if(e.button!==3&&e.button!==4)return;e.preventDefault();e.stopPropagation();if(e.type==='pointerup'&&!state.current.panel)navigate.current(e.button===3?'back':'forward');};
    const types=['pointerdown','pointerup','mousedown','mouseup'] as const;for(const t of types)window.addEventListener(t,side,true);return()=>{for(const t of types)window.removeEventListener(t,side,true);};},[]);
  useEffect(()=>{const keydown=(e:KeyboardEvent)=>{const s=state.current;if((e.target as HTMLElement).closest('input,textarea,select,[contenteditable=true]'))return;
    if(e.code==='Escape'){if(s.panel){setPanel(undefined);return;}if(canvas.current?.escape())return;const ed=canvas.current?.editor;if(ed?.before){ed.cancel();return;}if(ed?.linear){ed.finishLine();return;}if(ed){ed.selected.clear();ed.onChange();}return;}
    if(s.panel||!s.bootstrap)return;const key=combo(e),action=s.bootstrap.shortcuts.find(a=>(s.bootstrap!.settings.shortcuts[a.id]??a.defaults).includes(key))?.id;if(!action)return;e.preventDefault();
    if(action==='home'){void home();return;}if(action==='nextTab'||action==='previousTab'){showTab(action==='nextTab'?1:-1);return;}if(action==='closeTab'){if(s.active)void closeTab(s.active.file);return;}if(action==='newBoard'){const folder=s.active?s.entries.find(x=>x.file===s.active!.file)?.folder||null:s.homeFolder??null;void create(folder);return;}if(action==='settings'){setPanel('settings');return;}if(action==='shortcuts'){setPanel('shortcuts');return;}if(action==='fullscreen'){const w=getCurrentWindow();void w.isFullscreen().then(v=>w.setFullscreen(!v));return;}canvas.current?.action(action,e.shiftKey);
  };window.addEventListener('keydown',keydown);return()=>window.removeEventListener('keydown',keydown);},[]);
  useEffect(()=>{
    // Fechar sempre termina em destroy(): o close() do Tauri reemite close-requested e, sem destroy, a janela nunca fecha.
    let closing=false,force=false;let unlisten:()=>void=()=>{};
    const within=<T,>(task:Promise<T>,ms:number)=>Promise.race([task,new Promise<never>((_,reject)=>setTimeout(()=>reject(new Error('tempo esgotado')),ms))]);
    void getCurrentWindow().onCloseRequested(async e=>{
      e.preventDefault();const w=getCurrentWindow();
      if(force){await w.destroy();return;}
      if(closing)return;closing=true;
      try{await within(Promise.resolve(canvas.current?.flush()),5000);}
      catch(error){closing=false;force=true;notify(`Could not save the board (${error}). Close again to quit without saving.`);return;}
      try{const b=state.current.bootstrap;if(b&&!b.args.some(a=>/^--bench|^--screenshot=|^--render=/.test(a))){const [position,size,maximized]=await within(Promise.all([w.outerPosition(),w.innerSize(),w.isMaximized()]),2000);const previous=b.settings.window;const geometry=maximized&&previous?{...previous,maximized:true}:{x:position.x,y:position.y,width:size.width,height:size.height,maximized};const shown=state.current.active?.file;await within(invoke('save_preferences',{preferences:{...b.settings,window:geometry,openTabs:state.current.tabs,activeTab:shown&&state.current.tabs.includes(shown)?shown:undefined}}),2000);}}
      catch(error){console.warn('Window preferences not saved',error);}
      await w.destroy();
    }).then(f=>{unlisten=f;});
    return()=>unlisten();
  },[]);
  const [maximized,setMaximized]=useState(false);
  const settings=bootstrap?.settings;
  return <div className={`app ${maximized?'is-maximized':''}`}><Titlebar name={active?.editor.board.name} tabs={tabs.map(file=>({file,name:file===active?.file?active.editor.board.name:entries.find(e=>e.file===file)?.name??file.replace(/\.board$/i,'')}))} active={active?.file} onSelect={file=>void open(file)} onClose={file=>void closeTab(file)} onHome={()=>void home()} onError={notify} onMaximized={setMaximized}/>
    <div className="app-content">{bootstrap&&settings?(active?<Canvas key={active.file} ref={canvas} session={active} keep={s=>sessions.current.get(s.file)===s} settings={settings} shortcuts={bootstrap.shortcuts} args={bootstrap.args} onHome={()=>void home()} onSettings={()=>setPanel('settings')} onShortcuts={()=>setPanel('shortcuts')} onLink={t=>void link(t)} toast={notify} onPreferences={patch=>void save({...settings,...patch}).catch(e=>notify(String(e)))}/>:loading?<div className="empty">Opening board…</div>:<div className="home-scale"><Home folder={homeFolder} setFolder={f=>selectFolder(f)} folders={folders} entries={entries} recents={recents} pinned={settings.pinnedBoards??[]} togglePin={file=>{const pins=settings.pinnedBoards??[];void save({...settings,pinnedBoards:pins.includes(file)?pins.filter(p=>p!==file):[...pins,file]}).catch(e=>notify(String(e)));}} open={(file,newTab)=>void open(file,undefined,undefined,undefined,newTab?'new':'replace')} reshelved={retab} refresh={refresh} create={folder=>void create(folder)} newBoardKey={(settings.shortcuts.newBoard??bootstrap.shortcuts.find(a=>a.id==='newBoard')?.defaults)?.[0]?.split('+').map(keyLabel).join(' ')} showSettings={()=>setPanel('settings')} showImport={()=>setPanel('import')} toast={notify}/></div>):<div className="empty">Loading library…</div>}</div>
    {settings&&bootstrap&&panel==='settings'&&<Settings settings={settings} shortcuts={bootstrap.shortcuts} save={save} close={()=>setPanel(undefined)} toast={notify}/>}{settings&&bootstrap&&panel==='shortcuts'&&<Shortcuts settings={settings} shortcuts={bootstrap.shortcuts} close={()=>setPanel(undefined)}/>}{panel==='import'&&<Import close={()=>setPanel(undefined)} done={()=>void refresh()} toast={notify}/>}
    {loading&&<div className="loading-badge">Opening board…</div>}{toast&&<div className="toast" role="status">{toast}<IconButton icon="x" title="Dismiss" onClick={()=>setToast('')}/></div>}
  </div>;
}
