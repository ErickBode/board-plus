import { useEffect,useMemo,useRef,useState } from 'react';
import type { Entry,Recent } from '../lib/types';
import { binary,blobURL,invoke } from '../lib/backend';
import { createThumbnailCache } from '../lib/thumbnail-cache';
import { Icon,IconButton,Sheet } from './ui';
import { Count,Dropdown,EmptyState,NavItem,SectionHeading,StatusTag } from './kit';
import { childPath,folderRows,leafOf,moveTarget,parentOf,showPath,within } from '../lib/folders';
const EXPANDED='board.expandedFolders';
/** A drop place in the sidebar: which folder it means and what it takes. */
interface DropPlace {folder:string|null;boards:boolean;folders:boolean}
const thumbnailEntries=new Map<string,Entry>();
const thumbs=createThumbnailCache<string>(async(key,needed)=>{
  try {
    const bytes=await binary('thumbnail',{name:key});
    const image=await createImageBitmap(new Blob([bytes as Uint8Array<ArrayBuffer>],{type:'image/png'}));image.close();
    return blobURL(bytes);
  } catch {
    if(!needed())return;
    const {requestThumbnail}=await import('../canvas/thumbnails');
    const blob=await requestThumbnail(thumbnailEntries.get(key)!,needed);
    return blob?URL.createObjectURL(blob):undefined;
  }
});
function Thumbnail({entry}:{entry:Entry}){
  const [url,setURL]=useState<string>(),[status,setStatus]=useState('Loading preview');
  const ref=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    setURL(undefined);setStatus('Loading preview');thumbnailEntries.set(entry.thumbnail,entry);
    let unsubscribe=()=>{};
    const observer=new IntersectionObserver(list=>{
      if(!list.some(value=>value.isIntersecting))return;observer.disconnect();
      unsubscribe=thumbs.subscribe(entry.thumbnail,value=>{setURL(value);setStatus(value?'':'Preview unavailable');});
    });
    if(ref.current)observer.observe(ref.current);
    return()=>{observer.disconnect();unsubscribe();};
  },[entry.thumbnail]);
  return <div ref={ref} className="thumbnail">{url?<img src={url} alt="" draggable={false}/>:<div className="thumbnail-empty"><Icon name="layout-grid"/><span>{status}</span></div>}</div>;
}
export function Home({folder,setFolder,entries,recents,folders,pinned,togglePin,open,reshelved,refresh,create,newBoardKey,showSettings,showImport,toast}:{folder:string|null|undefined;setFolder:(folder:string|null|undefined)=>void;entries:Entry[];recents:Recent[];folders:string[];pinned:string[];togglePin:(file:string)=>void;open:(file:string,newTab?:boolean)=>void;reshelved:(from:string,to:string|null)=>void;refresh:()=>Promise<void>;create:(folder:string|null)=>void;newBoardKey?:string;showSettings:()=>void;showImport:()=>void;toast:(s:string)=>void}){
  const [search,setSearch]=useState(''),[sort,setSort]=useState('recent'),[busy,setBusy]=useState(false),[refreshing,setRefreshing]=useState(false),[name,setName]=useState(''),[destination,setDestination]=useState<string|null>(null);
  // For 'folder-create' `folder` is the parent (none: top level).
  const [action,setAction]=useState<{type:'rename'|'delete'|'move';entry:Entry}|{type:'folder-create'|'folder-rename'|'folder-delete';folder?:string}>();
  const [expanded,setExpanded]=useState<Set<string>>(()=>{try{return new Set(JSON.parse(localStorage.getItem(EXPANDED)??'[]') as string[]);}catch{return new Set();}});
  const [dropTarget,setDropTarget]=useState<string>(),drag=useRef<{kind:'board'|'folder';id:string}|undefined>(undefined);
  const saveExpanded=(next:Set<string>)=>{try{localStorage.setItem(EXPANDED,JSON.stringify([...next]));}catch{/* per-viewer convenience only */}return next;};
  const expand=(path:string|null,self=false)=>setExpanded(s=>{let n=s,p=self?path:path&&parentOf(path);while(p){if(!n.has(p)){if(n===s)n=new Set(s);n.add(p);}p=parentOf(p);}return n===s?s:saveExpanded(n);});
  const toggle=(path:string)=>setExpanded(s=>{const n=new Set(s);if(!n.delete(path))n.add(path);return saveExpanded(n);});
  useEffect(()=>{if(folder)expand(folder);},[folder]);
  const rows=useMemo(()=>folderRows(folders,p=>expanded.has(p)),[folders,expanded]);
  const counts=useMemo(()=>{const m=new Map<string,number>();for(const e of entries){let p:string|null=e.folder||null;while(p){m.set(p,(m.get(p)??0)+1);p=parentOf(p);}}return m;},[entries]);
  // The home view gets its own "Pinned" section; folder and search views list pinned boards first.
  const overview=folder===undefined&&!search,pins=useMemo(()=>new Set(pinned),[pinned]);
  const sorted=useMemo(()=>entries.filter(e=>(folder===undefined||(folder===null?!e.folder:within(e.folder,folder)))&&`${e.name} ${e.folder}`.toLocaleLowerCase().includes(search.toLocaleLowerCase())).sort((a,b)=>(overview?0:Number(pins.has(b.file))-Number(pins.has(a.file)))||(sort==='name'?a.name.localeCompare(b.name):b.mtime-a.mtime)),[entries,folder,search,sort,overview,pins]);
  const pinnedEntries=pinned.map(file=>entries.find(e=>e.file===file)).filter((e):e is Entry=>!!e);
  const recent=recents.map(r=>entries.find(e=>e.file===r.file)).filter((e):e is Entry=>!!e).slice(0,4);
  useEffect(()=>{if(folder&&!folders.includes(folder))setFolder(undefined);},[folders,folder]);
  useEffect(()=>{if(!action)return;const close=(e:KeyboardEvent)=>{if(e.key==='Escape'&&!busy)setAction(undefined);};window.addEventListener('keydown',close);return()=>window.removeEventListener('keydown',close);},[action,busy]);
  async function reload(){if(refreshing)return;setRefreshing(true);try{await Promise.all([refresh(),new Promise(resolve=>setTimeout(resolve,300))]);}finally{setRefreshing(false);}}
  async function manage(entry:Entry,type:string,newName?:string|null){setBusy(true);try{const renamed=await invoke<string|null>('manage_board',{file:entry.file,action:type,name:newName??null});if(type==='rename'&&renamed)reshelved(entry.file,renamed);if(type==='delete')reshelved(entry.file,null);setAction(undefined);await refresh();}catch(e){toast(String(e));}finally{setBusy(false);}}
  async function submit(){if(!action||busy)return;if('entry' in action){await manage(action.entry,action.type,action.type==='move'?destination:name.trim());return;}
    setBusy(true);try{const kind=action.type.slice(7),path=action.folder??null;
      const target=kind==='create'?childPath(path,name):kind==='rename'?childPath(parentOf(path!),name):null;
      await invoke('manage_folder',{action:kind,name:kind==='create'?target:path,newName:kind==='rename'?target:null});
      if(kind==='rename'&&folder&&within(folder,path!))setFolder(target+folder.slice(path!.length));
      if(kind==='delete'&&within(folder,path!))setFolder(parentOf(path!));
      if(kind==='create')expand(path,true);
      setAction(undefined);await refresh();}catch(e){toast(String(e));}finally{setBusy(false);}}
  const editFolder=(type:'folder-create'|'folder-rename'|'folder-delete',path?:string)=>{setName(type==='folder-rename'&&path?leafOf(path):'');setAction({type,folder:path});};
  async function moveFolder(from:string,into:string|null){const to=moveTarget(from,into);if(!to)return;
    try{await invoke('manage_folder',{action:'rename',name:from,newName:to});if(folder&&within(folder,from))setFolder(to+folder.slice(from.length));expand(to);await refresh();}catch(e){toast(String(e));}}
  const accepts=(place:DropPlace)=>{const d=drag.current;if(!d)return false;
    if(d.kind==='board')return place.boards&&(entries.find(e=>e.file===d.id)?.folder||null)!==place.folder;
    return place.folders&&moveTarget(d.id,place.folder)!==undefined;};
  const endDrag=()=>{drag.current=undefined;setDropTarget(undefined);};
  /** Boards drop into a folder or "No folder"; folders drop into another folder or the top level. */
  const dropProps=(place:DropPlace,key:string)=>({
    onDragOver:(e:React.DragEvent)=>{if(!accepts(place))return;e.preventDefault();e.dataTransfer.dropEffect='move';if(dropTarget!==key)setDropTarget(key);},
    onDragLeave:(e:React.DragEvent)=>{if(!e.currentTarget.contains(e.relatedTarget as Node))setDropTarget(t=>t===key?undefined:t);},
    onDrop:(e:React.DragEvent)=>{e.preventDefault();e.stopPropagation();const d=drag.current;const ok=accepts(place);endDrag();if(!d||!ok)return;
      if(d.kind==='board'){const entry=entries.find(x=>x.file===d.id);if(entry)void manage(entry,'move',place.folder);}else void moveFolder(d.id,place.folder);}});
  const dragStart=(kind:'board'|'folder',id:string)=>(e:React.DragEvent)=>{e.stopPropagation();drag.current={kind,id};e.dataTransfer.setData('text/plain',id);e.dataTransfer.effectAllowed='move';};
  const card=(entry:Entry)=><article className="board-card" key={entry.file} draggable onDragStart={dragStart('board',entry.file)} onDragEnd={endDrag}><button className="board-open" onClick={e=>open(entry.file,e.ctrlKey)} onMouseDown={e=>{if(e.button===1)e.preventDefault();}} onAuxClick={e=>{if(e.button===1)open(entry.file,true);}} aria-label={`Open ${entry.name}`}><Thumbnail entry={entry}/><div className="board-info"><strong title={entry.name}>{pins.has(entry.file)&&<span className="board-pin" aria-label="Pinned"><Icon name="pin"/></span>}{entry.name}</strong><span className="board-folder" title={entry.folder}>{entry.folder?showPath(entry.folder):'No folder'}</span><div className="board-meta"><time dateTime={new Date(entry.mtime*1000).toISOString()} title="Last modified">{new Date(entry.mtime*1000).toLocaleDateString('en-US',{day:'2-digit',month:'short',year:'numeric'})}</time>{entry.edited&&<StatusTag>Edited</StatusTag>}</div></div></button><div className="card-actions"><Dropdown icon="dots-vertical" title={`Actions: ${entry.name}`} items={[
    {label:pins.has(entry.file)?'Unpin':'Pin to top',onSelect:()=>togglePin(entry.file)},
    {label:'Rename',onSelect:()=>{setName(entry.name);setAction({entry,type:'rename'});}},
    {label:'Duplicate',onSelect:()=>void manage(entry,'duplicate')},
    {label:'Move to folder',onSelect:()=>{setDestination(entry.folder||null);setAction({entry,type:'move'});}},
    {label:'Delete',danger:true,onSelect:()=>setAction({entry,type:'delete'})}
  ]}/></div></article>;
  const heading=folder===undefined?'Your boards':folder?showPath(folder):'No folder';
  const renaming=action?.type==='rename'||action?.type==='folder-create'||action?.type==='folder-rename';
  const deleting=action?.type==='delete'||action?.type==='folder-delete';
  const title=action?(action.type==='folder-create'&&action.folder?`New folder in ${leafOf(action.folder)}`:{'rename':'Rename board','delete':'Delete board','move':'Move to folder','folder-create':'New folder','folder-rename':'Rename folder','folder-delete':'Delete folder'}[action.type]):'';
  const deleted=action?.type==='folder-delete'&&action.folder?{subfolders:folders.some(f=>f!==action.folder&&within(f,action.folder!)),parent:parentOf(action.folder)}:undefined;
  return <div className="home"><aside className="sidebar" aria-label="Library"><div className="sidebar-actions"><button className="primary new-board" onClick={()=>create(folder??null)}><Icon name="plus"/>New board{newBoardKey&&<kbd>{newBoardKey}</kbd>}</button></div><nav aria-label="Boards"><div className={`drop-zone ${dropTarget==='top'?'drop':''}`} {...dropProps({folder:null,boards:false,folders:true},'top')}><NavItem icon="layout-grid" label="All boards" count={entries.length} selected={folder===undefined} onClick={()=>setFolder(undefined)}/></div><div className={`drop-zone ${dropTarget==='none'?'drop':''}`} {...dropProps({folder:null,boards:true,folders:false},'none')}><NavItem icon="folder-open" label="No folder" count={entries.filter(e=>!e.folder).length} selected={folder===null} onClick={()=>setFolder(null)}/></div><div className={`folder-heading ${dropTarget==='heading'?'drop':''}`} {...dropProps({folder:null,boards:false,folders:true},'heading')}><h2 className="nav-heading">Folders</h2><IconButton icon="plus" title="New folder" onClick={()=>editFolder('folder-create')}/></div><div className="folder-list">{rows.map(r=>{const open=expanded.has(r.path);return <div className={`folder-row ${dropTarget===r.path?'drop':''}`} key={r.path} style={{paddingLeft:r.depth*14}} draggable onDragStart={dragStart('folder',r.path)} onDragEnd={endDrag} {...dropProps({folder:r.path,boards:true,folders:true},r.path)}>{r.children?<button className="folder-toggle" title={open?'Collapse':'Expand'} aria-label={`${open?'Collapse':'Expand'} ${r.name}`} aria-expanded={open} onClick={()=>toggle(r.path)}><Icon name={open?'chevron-down':'chevron-right'}/></button>:<span className="folder-toggle"/>}<NavItem icon={r.children&&open?'folder-open':'folder'} label={r.name} count={counts.get(r.path)??0} selected={folder===r.path} onClick={()=>setFolder(r.path)}/><Dropdown icon="dots-vertical" title={`Folder actions: ${r.name}`} items={[{label:'New subfolder',onSelect:()=>editFolder('folder-create',r.path)},{label:'Rename folder',onSelect:()=>editFolder('folder-rename',r.path)},{label:'Delete folder',danger:true,onSelect:()=>editFolder('folder-delete',r.path)}]}/></div>;})}</div></nav><footer className="sidebar-footer"><IconButton icon="file-import" title="Import from Obsidian" onClick={showImport}/><IconButton icon="settings" title="Settings" onClick={showSettings}/><span className="footer-hint">Import · Settings</span></footer></aside><main className="library"><header className="library-heading"><h1>{heading}</h1><Count>{sorted.length} {sorted.length===1?'board':'boards'}</Count></header><div className="library-controls"><label className="search"><Icon name="search"/><input aria-label="Search boards" placeholder="Search boards…" value={search} onChange={e=>setSearch(e.target.value)}/>{search&&<IconButton icon="x" title="Clear search" onClick={()=>setSearch('')}/>}</label><div className="library-sort"><span>Sort by</span><Dropdown title="Sort boards" label={sort==='recent'?'Most recent':'Name'} items={[{label:'Most recent',selected:sort==='recent',onSelect:()=>setSort('recent')},{label:'Name',selected:sort==='name',onSelect:()=>setSort('name')}]}/></div><IconButton icon="refresh" title={refreshing?'Refreshing library':'Refresh library'} aria-busy={refreshing} disabled={refreshing} className={refreshing?'refreshing':''} onClick={()=>void reload()}/></div>{overview&&pinnedEntries.length>0&&<section aria-label="Pinned"><SectionHeading title="Pinned" count={pinnedEntries.length}/><div className="board-grid recent-grid">{pinnedEntries.map(card)}</div></section>}{overview&&recent.length>0&&<section aria-label="Recent"><SectionHeading title="Recent" count={recent.length}/><div className="board-grid recent-grid">{recent.map(card)}</div></section>}<section aria-label="All boards"><SectionHeading title={folder===undefined?'All boards':heading} count={sorted.length}/><div className="board-grid">{sorted.map(card)}</div>{!sorted.length&&<EmptyState icon="folder-open" title={search?'No boards found':folder!==undefined?'No boards in this folder':'Your library is empty'}>{search?'Try another name.':'Create a board or import your drawings from Obsidian.'}</EmptyState>}</section></main>
    {action&&<Sheet title={title} close={()=>{if(!busy)setAction(undefined);}}>{renaming?<input className="text-input" aria-label={action.type==='rename'?'Board name':'Folder name'} autoFocus value={name} disabled={busy} onChange={e=>setName(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&name.trim())void submit();}}/>:action.type==='move'?<div className="move-folders" role="listbox" aria-label="Destination folder"><NavItem icon="folder-open" label="No folder" selected={destination===null} disabled={busy} onClick={()=>setDestination(null)}/>{folderRows(folders,()=>true).map(r=><NavItem key={r.path} icon="folder" label={r.name} style={{paddingLeft:12+r.depth*18}} selected={destination===r.path} disabled={busy} onClick={()=>setDestination(r.path)}/>)}</div>:action.type==='folder-delete'?<p>Delete the folder “{showPath(action.folder??'')}”{deleted?.subfolders?' and its subfolders':''}? Its boards will move to “{deleted?.parent?showPath(deleted.parent):'No folder'}”.</p>:'entry' in action?<p>Move “{action.entry.name}” to the trash?</p>:null}<footer><button disabled={busy} onClick={()=>setAction(undefined)}>Cancel</button><button className={deleting?'danger-button':'primary'} disabled={busy||(renaming&&(!name.trim()||(action.type!=='rename'&&name.includes('/'))))} onClick={()=>void submit()}>{busy?'Saving…':action.type==='move'?'Move':deleting?'Delete':action.type==='folder-create'?'Create':'Rename'}</button></footer></Sheet>}
  </div>;
}
