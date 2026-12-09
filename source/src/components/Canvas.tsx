import { forwardRef,useEffect,useImperativeHandle,useReducer,useRef,useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import type { Board,Loaded,Settings,Shortcut,Tool,Point,LinkTarget,StoredImage,Rect,Camera } from '../lib/types';
import { clone,fontFamily,DEFAULT_GRID_STYLE,type GridStyle } from '../lib/types';
import { invoke } from '../lib/backend';
import { imageAddress,dataBytes } from '../lib/drop';
import { Editor } from '../lib/editor';
import { BoardRenderer,type FrameStats } from '../canvas/renderer';
import { Notes } from '../canvas/notes';
import { Properties } from './Properties';
import { Icon,IconButton } from './ui';
import { ChoiceGroup,ContextMenu,MenuButton,type MenuEntry } from './kit';
import { renderScene } from '../canvas/thumbnails';
import { bounds,union } from '../lib/geometry';
import { keyLabel } from '../lib/backend';
import { color,uncolor } from '../canvas/shapes';
import { findMatches } from '../lib/find';
import type { ColorKey } from './Properties';
import { runBenchmark } from '../canvas/benchmark';
import { runFeatureStress } from '../canvas/featureStress';
/** `camera` is the view when the board's tab was left, restored when it is shown again. */
export interface Session {file:string;editor:Editor;loaded:Loaded;renderer?:BoardRenderer;readonly?:boolean;openedAt?:number;loadedAt?:number;camera?:Camera;usedAt?:number}
let fontLoads:Map<string,Promise<FontFace[]>>|undefined;
export function prepareFonts(){
  fontLoads??=new Map(['Excalifont','Nunito','JetBrains Mono NL','Virgil','Liberation Sans','Cascadia','Lilita One','Comic Shanns'].map(font=>[font,document.fonts.load(`20px "${font}"`)]));
  return fontLoads;
}
export interface CanvasHandle {flush:()=>Promise<void>;action:(id:string,shift?:boolean)=>void;escape:()=>boolean;renderer?:BoardRenderer;editor:Editor;capture:(rect?:Rect)=>Promise<{png:string;width:number;height:number;rect:Rect}>}
interface Props {session:Session;settings:Settings;shortcuts:Shortcut[];args:string[];onHome:()=>void;onSettings:()=>void;onShortcuts:()=>void;onLink:(t:LinkTarget)=>void;toast:(s:string)=>void;onReady?:()=>void;keep?:(session:Session)=>boolean;onPreferences?:(patch:Partial<Settings>)=>void}
const tools:{tool:Tool;icon:string;label:string;badge?:string}[]=[{tool:'hand',icon:'hand-stop',label:'Hand'},{tool:'select',icon:'pointer',label:'Selection',badge:'1'},{tool:'lasso',icon:'lasso',label:'Lasso selection'},{tool:'rectangle',icon:'square',label:'Rectangle',badge:'2'},{tool:'diamond',icon:'square-rotated',label:'Diamond',badge:'3'},{tool:'ellipse',icon:'circle',label:'Ellipse',badge:'4'},{tool:'arrow',icon:'arrow-right',label:'Arrow',badge:'5'},{tool:'line',icon:'minus',label:'Line',badge:'6'},{tool:'pencil',icon:'pencil',label:'Draw',badge:'7'},{tool:'text',icon:'letter-a',label:'Text',badge:'8'},{tool:'image',icon:'photo',label:'Image',badge:'9'},{tool:'eraser',icon:'eraser',label:'Eraser',badge:'0'}];
const actionTool:Record<string,Tool>={selectTool:'select',lassoTool:'lasso',rectangleTool:'rectangle',diamondTool:'diamond',ellipseTool:'ellipse',arrowTool:'arrow',lineTool:'line',pencilTool:'pencil',textTool:'text',imageTool:'image',eraserTool:'eraser'};
export const Canvas=forwardRef<CanvasHandle,Props>(function Canvas(props,ref){
  const {session,toast}=props,ed=session.editor,host=useRef<HTMLDivElement>(null),notesHost=useRef<HTMLDivElement>(null),r=useRef<BoardRenderer|undefined>(undefined),notes=useRef<Notes|undefined>(undefined);
  const [styles,setStyles]=useState(true);
  // Eyedropper target (Excalidraw: I picks the stroke, Alt+click the background) and the canvas search box.
  const [picking,setPicking]=useState<ColorKey>(),pickingRef=useRef<ColorKey|undefined>(undefined);pickingRef.current=picking;
  const [find,setFind]=useState<{query:string;index:number}>(),findInput=useRef<HTMLInputElement>(null);
  const [tool,setToolState]=useState<Tool>('select'),toolRef=useRef<Tool>('select'),[hidden,setHidden]=useState(false),[perf,setPerf]=useState(false),[stats,setStats]=useState<FrameStats>(),[zoom,setZoom]=useState(1),[status,setStatus]=useState('Saved'),[ready,setReady]=useState(false),[,force]=useReducer(v=>v+1,0);
  const cursor=useRef<Point>([0,0]),holdHand=useRef(false),pan=useRef<{button:number;last:Point}|undefined>(undefined),saveTimer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined),savePromise=useRef<Promise<void>|undefined>(undefined),disposed=useRef(false),propsRef=useRef(props);propsRef.current=props;
  const automated=props.args.some(a=>/^--bench|^--screenshot=|^--render=/.test(a));
  const [menu,setMenu]=useState<{x:number;y:number;at:Point;element?:string}>();
  // View mode (global preference) locks editing like a read-only session; saving still follows the session.
  const viewMode=!!props.settings.viewMode,snap=!!props.settings.snapToObjects,locked=!!session.readonly||viewMode;
  ed.viewMode=viewMode;ed.snapObjects=snap;
  const lockedRef=useRef(locked);lockedRef.current=locked;ed.lockedTool=props.settings.keepTool===true;ed.snapToGrid=props.settings.grid?.snap===true;
  useEffect(()=>{if(!viewMode)return;ed.finishText();ed.finishLine();ed.cancel();ed.selected.clear();toolRef.current='select';setToolState('select');notes.current?.deactivate();ed.onChange();},[viewMode]);
  const center=():Point=>r.current?r.current.worldPoint([r.current.width/2,r.current.height/2]):[0,0];
  function setTool(t:Tool){if(lockedRef.current&&t!=='select'&&t!=='hand')return;if(t==='image'){void insertFiles(center(),true);return;}ed.finishText();ed.finishLine();toolRef.current=t;setToolState(t);notes.current?.deactivate();}
  function scheduleSave(){clearTimeout(saveTimer.current);if(!ed.dirty||automated||session.readonly)return;setStatus('Unsaved');saveTimer.current=setTimeout(()=>{if(ed.gesture||ed.text||ed.linear){scheduleSave();return;}void flush().catch(e=>{setStatus('Save failed');toast(String(e));});},650);}
  async function flush(){clearTimeout(saveTimer.current);if(automated||session.readonly)return;
    if(savePromise.current)await savePromise.current;
    ed.finishText();ed.finishLine();ed.commit();if(!ed.dirty)return;
    const revision=ed.revision,board=clone(ed.board);if(r.current)board.camera={...r.current.camera};
    setStatus('Saving…');const save=(async()=>{const fingerprint=await invoke<string>('save_board',{file:session.file,board,expected:session.loaded.fingerprint});session.loaded.fingerprint=fingerprint;ed.savedRevision=revision;setStatus(ed.dirty?'Unsaved':'Saved');})();
    savePromise.current=save;try{await save;}finally{savePromise.current=undefined;if(ed.dirty&&!disposed.current)scheduleSave();}
  }
  async function insertNotes(paths?:string[],point?:Point){
    if(lockedRef.current||!r.current||!ready)return;
    const destination=point??r.current.worldPoint([r.current.width/2,r.current.height/2]);
    try{
      const chosen=paths??await invoke<string[]>('pick_notes');
      const markdown=chosen.filter(path=>/\.md$/i.test(path));if(!markdown.length)return;
      const targets=await invoke<string[]>('note_targets',{paths:markdown});
      ed.insertNotes(targets,destination);
      const media=await invoke<Loaded['media']>('refresh_document',{file:session.file,board:ed.board});
      if(r.current){r.current.media=media;notes.current?.reload();r.current.invalidate();}
    }catch(error){toast(String(error));}
  }
  /** Images are copied into the app data (never the vault); notes keep the note embed flow. */
  async function insertPaths(paths:string[],point:Point){
    if(lockedRef.current||!r.current)return;
    const images:StoredImage[]=[];
    for(const path of paths.filter(p=>/\.(png|jpe?g|webp|gif|svg)$/i.test(p))){
      try{const stored=await invoke<StoredImage&{svg?:string}>('import_image',{path});images.push(stored.svg===undefined?stored:await storeSvg(stored.svg));}
      catch(error){toast(`${path.split(/[\\/]/).at(-1)}: ${String(error)}`);}}
    placeImages(images,point);
    const markdown=paths.filter(p=>/\.md$/i.test(p));
    if(markdown.length)await insertNotes(markdown,images.length?[point[0]+32*images.length,point[1]+32*images.length]:point);
  }
  async function insertFiles(point:Point,imagesOnly=false){
    if(lockedRef.current||!ready)return;
    try{const paths=await invoke<string[]>('pick_insert_files');await insertPaths(imagesOnly?paths.filter(p=>!/\.md$/i.test(p)):paths,point);}catch(error){toast(String(error));}
  }
  function placeImages(images:StoredImage[],point:Point){const renderer=r.current;if(!images.length||!renderer)return;
    // Excalidraw: a new image is at most as tall as the view (minus a margin).
    ed.insertImages(images,point,Math.max(160,(renderer.height-120)/renderer.camera.zoom));}
  /** HTML drop: Explorer files keep their path (WebView2); a browser's image comes as a file without one, else by its address. */
  async function drop(e:React.DragEvent){e.preventDefault();const renderer=r.current;
    if(lockedRef.current||!renderer||!ready||document.querySelector('.backdrop'))return;
    const at=renderer.worldPoint(position(e)),files=[...e.dataTransfer.files],html=e.dataTransfer.getData('text/html'),uri=e.dataTransfer.getData('text/uri-list');
    const paths=files.length?await droppedPaths(files):[],local=paths.filter(Boolean),images:StoredImage[]=[];
    const keep=async(stored:StoredImage&{svg?:string})=>images.push(stored.svg===undefined?stored:await storeSvg(stored.svg));
    for(const [i,file] of files.entries())if(!paths[i]&&(file.type.startsWith('image/')||/\.(png|jpe?g|webp|gif|svg|bmp)$/i.test(file.name))){
      try{await keep(await invoke('store_image_bytes',await file.arrayBuffer()));}catch(error){toast(`${file.name}: ${String(error)}`);}}
    const url=!images.length&&!local.length?imageAddress(html,uri):undefined;
    if(url)try{await keep(url.startsWith('data:')?await invoke('store_image_bytes',dataBytes(url)):await invoke('download_image',{url}));}catch(error){toast(String(error));}
    placeImages(images,at);
    if(local.length)await insertPaths(local,images.length?[at[0]+32*images.length,at[1]+32*images.length]:at);
  }
  async function paste(point?:Point){
    if(lockedRef.current)return;const at=point??r.current?.worldPoint(cursor.current)??[0,0];
    // Files copied in Explorer (Ctrl+C on an image or a note) insert like dropped files.
    const files=await invoke<string[]>('clipboard_files').catch(()=>[] as string[]);
    if(files.some(f=>/\.(png|jpe?g|webp|gif|svg|md)$/i.test(f))){await insertPaths(files,at);return;}
    let text='';try{text=await invoke<string>('clipboard',{text:null});}catch{/* no text on the clipboard */}
    if(text){ed.paste(text,at);return;}
    try{const image=await invoke<StoredImage|null>('paste_image');if(image)placeImages([image],at);else toast('Nothing to paste.');}catch(error){toast(String(error));}
  }
  async function copyPng(){const renderer=r.current;if(!renderer)return;
    try{const chosen=ed.selected.size?ed.board.elements.filter(e=>ed.selected.has(e.id)||(e.containerId&&ed.selected.has(e.containerId))):ed.board.elements;
      if(!chosen.length){toast('The board is empty.');return;}
      const b=chosen.map(bounds).reduce(union),pad=10,rect:Rect=[b[0]-pad,b[1]-pad,b[2]+pad,b[3]+pad];
      const scale=Math.min(2,8192/Math.max(1,rect[2]-rect[0],rect[3]-rect[1]));
      const png=await renderScene(session.file,{...ed.board,elements:chosen},renderer.media,rect,scale);
      await invoke('copy_png',await png.arrayBuffer());toast(ed.selected.size?'Selection copied as PNG.':'Board copied as PNG.');
    }catch(error){toast(String(error));}
  }
  async function clipboard(action:'copy'|'cut'|'paste'){try{if(action==='paste')await paste();else if(ed.selected.size){if(action==='cut'&&lockedRef.current)return;await invoke('clipboard',{text:ed.copy()});if(action==='cut')ed.delete();}}catch(e){toast(String(e));}}
  function action(id:string,shift=false){const renderer=r.current;
    if(lockedRef.current&&!viewSafe.has(id))return;
    if(actionTool[id]){setTool(actionTool[id]);return;}
    switch(id){
      case 'holdHand':holdHand.current=true;notes.current?.deactivate();break;
      case 'toggleHand':setTool(toolRef.current==='hand'?'select':'hand');break;
      case 'lockTool':propsRef.current.onPreferences?.({keepTool:!propsRef.current.settings.keepTool});break;
      case 'undo':ed.undo();break;case 'redo':ed.redo();break;case 'delete':ed.delete();break;case 'selectAll':ed.selectAll();break;
      case 'duplicate':ed.duplicate();break;case 'group':ed.group();break;case 'ungroup':ed.group(true);break;
      case 'bringFront':ed.order(true);break;case 'sendBack':ed.order(false);break;
      case 'lockSelection':if(ed.selected.size)ed.toggleLock();else ed.unlockAt(renderer?.worldPoint(cursor.current)??[0,0],6/(renderer?.camera.zoom??1));break;
      case 'unlockAll':ed.unlockAll();break;case 'editText':if(ed.linear){ed.finishLine();if(!ed.lockedTool)setTool('select');}else if(ed.selected.size)ed.editText([...ed.selected][0]);break;
      case 'moveLeft':ed.nudge([shift?-10:-1,0]);break;case 'moveRight':ed.nudge([shift?10:1,0]);break;case 'moveUp':ed.nudge([0,shift?-10:-1]);break;case 'moveDown':ed.nudge([0,shift?10:1]);break;
      case 'copy':case 'cut':case 'paste':void clipboard(id);break;
      case 'fit':renderer?.fit();break;case 'zoom100':renderer?.zoomAt(1);break;case 'zoomIn':if(renderer)renderer.zoomAt(renderer.camera.zoom*1.25);break;case 'zoomOut':if(renderer)renderer.zoomAt(renderer.camera.zoom*.8);break;
      case 'toggleUi':setHidden(v=>!v);break;
      case 'togglePerf':setPerf(v=>!v);break;
      case 'toggleGrid':ed.setGrid(!ed.board.gridModeEnabled);break;
      case 'snapToObjects':propsRef.current.onPreferences?.({snapToObjects:!propsRef.current.settings.snapToObjects});break;
      case 'viewMode':propsRef.current.onPreferences?.({viewMode:!propsRef.current.settings.viewMode});break;
      case 'copyPng':void copyPng();break;
      case 'flipHorizontal':ed.flip(0);break;case 'flipVertical':ed.flip(1);break;
      case 'bringForward':ed.order(true,true);break;case 'sendBackward':ed.order(false,true);break;
      case 'zoomSelection':{const b=ed.selectionBounds();if(b)renderer?.fit(b);break;}
      case 'find':setFind(f=>f??{query:'',index:0});setTimeout(()=>findInput.current?.select());break;
      case 'alignLeft':ed.align('left');break;case 'alignRight':ed.align('right');break;case 'alignTop':ed.align('top');break;case 'alignBottom':ed.align('bottom');break;
      case 'distributeHorizontally':ed.distribute(0);break;case 'distributeVertically':ed.distribute(1);break;
      case 'eyedropper':setPicking(v=>v?undefined:'strokeColor');break;
      case 'cropImage':{const one=[...ed.selected].map(id=>ed.byId.get(id)).filter(v=>v&&!v.containerId);if(one.length===1&&one[0]!.type==='image')ed.startCrop(one[0]!.id);break;}
      case 'copyStyles':if(ed.selected.size){ed.copyStyles();toast('Styles copied.');}break;case 'pasteStyles':ed.pasteStyles();break;
    }
    if(renderer){renderer.selected=ed.shownSelection;renderer.box=ed.boxRect;renderer.lasso=ed.lassoPath;renderer.cropping=ed.cropping;renderer.erasing=ed.erasing;renderer.trail=ed.eraserTrail;renderer.guides=ed.guides;renderer.connectHint=ed.connectHint;renderer.editing=ed.text?.id;renderer.sync(ed.board,ed.revision);}force();
  }
  /** Search hits: selects the hit and brings it into view, zooming in only when it is too small to read. */
  const matches=find?findMatches(ed.board.elements,find.query):[];
  function showMatch(index:number){const renderer=r.current;if(!renderer||!matches.length)return;const i=(index%matches.length+matches.length)%matches.length,e=matches[i];
    setFind(f=>f&&{...f,index:i});ed.finishText();ed.selected=new Set();ed.selectId(e.id);const b=bounds(e),v=renderer.viewRect(),inside=b[0]>=v[0]&&b[1]>=v[1]&&b[2]<=v[2]&&b[3]<=v[3];
    if(!inside||renderer.camera.zoom<.5)renderer.fit(b,Math.max(1,renderer.camera.zoom));ed.onChange();}
  /** Esc closes, in order: the search box, the eyedropper, crop mode. */
  function escape(){if(ed.linear){ed.finishLine();if(!ed.lockedTool)setTool('select');return true;}if(find){setFind(undefined);return true;}if(pickingRef.current){setPicking(undefined);return true;}if(ed.cropping){ed.finishCrop();force();return true;}return false;}
  /** MCP screenshot: frames `rect` (default: all content), waits for images and notes, captures without selection or grid, then restores the view. */
  async function capture(rect?:Rect){const renderer=r.current,layer=notes.current;if(!renderer)throw new Error('The board is not ready');
    const b=rect??ed.board.elements.map(bounds).reduce<Rect|undefined>((a,v)=>a?union(a,v):v,undefined);if(!b)throw new Error('The board is empty');
    const camera={...renderer.camera};renderer.fit(b,2);
    // A timer backs up requestAnimationFrame, which WebView2 pauses while the window is covered by another one.
    try{const start=performance.now();while(performance.now()-start<15000){await new Promise<void>(resolve=>{const timer=setTimeout(resolve,50);requestAnimationFrame(()=>{clearTimeout(timer);resolve();});});renderer.invalidate();if(!renderer.textures.pending.size&&!layer?.running&&!layer?.queue.length&&performance.now()-start>300)break;}
      const bytes=new Uint8Array(await (await renderer.capture(false)).arrayBuffer());let text='';for(let i=0;i<bytes.length;i+=0x8000)text+=String.fromCharCode(...bytes.subarray(i,i+0x8000));
      return {png:btoa(text),width:renderer.width,height:renderer.height,rect:renderer.viewRect()};
    }finally{renderer.camera=camera;renderer.invalidate();}}
  useImperativeHandle(ref,()=>({flush,action,escape,get renderer(){return r.current;},editor:ed,capture}));
  useEffect(()=>{
    session.loaded.profile??={};session.loaded.profile.renderWaitMs=performance.now()-(session.loadedAt??performance.now());
    disposed.current=false;const renderer=session.renderer&&!session.renderer.disposed?session.renderer:new BoardRenderer();r.current=renderer;if(!session.readonly)session.renderer=renderer;renderer.gridStyle={...DEFAULT_GRID_STYLE,...propsRef.current.settings.grid};let unlisten:()=>void=()=>{};let lastStats=0,lastZoom=0,active=true;
    const indexIds=new Set(session.loaded.board.elements.map(e=>e.id));let updating=false;
    ed.onChange=changedIds=>{renderer.selected=ed.shownSelection;renderer.box=ed.boxRect;renderer.lasso=ed.lassoPath;renderer.cropping=ed.cropping;renderer.erasing=ed.erasing;renderer.trail=ed.eraserTrail;renderer.guides=ed.guides;renderer.connectHint=ed.connectHint;renderer.editing=ed.text?.id;renderer.sync(ed.board,ed.revision,changedIds,ed.byId);if(!ed.gesture||ed.gesture.type==='box')force();scheduleSave();
      if(!updating&&ed.board.elements.some(e=>(e.type==='image'||e.type==='embeddable')&&!indexIds.has(e.id))){updating=true;void invoke<Record<string,Loaded['media'][string]>>('refresh_document',{file:session.file,board:ed.board}).then(media=>{renderer.media=media;for(const e of ed.board.elements)indexIds.add(e.id);renderer.invalidate();}).catch(e=>toast(String(e))).finally(()=>{updating=false;});}};
    renderer.onFrame=s=>{const now=performance.now();if(now-lastStats>150){lastStats=now;setStats(s);}if(Math.abs(renderer.camera.zoom-lastZoom)>.001){lastZoom=renderer.camera.zoom;setZoom(lastZoom);}notes.current?.update();};
    void (async()=>{
      const fonts=new Set(['Nunito','JetBrains Mono NL',...ed.board.elements.filter(element=>element.type==='text').map(element=>fontFamily(element.fontFamily))]);
      const fontLoads=prepareFonts();
      void Promise.all(fontLoads.values()).catch(error=>toast(String(error)));
      const setup=performance.now();
      await Promise.all([renderer.init(host.current!).then(()=>{session.loaded.profile!.pixiInitMs=performance.now()-setup;}),Promise.all([...fonts].map(font=>fontLoads.get(font))).then(()=>{session.loaded.profile!.fontsMs=performance.now()-setup;})]);
      if(!active)return;const reused=renderer.file===session.file&&!!renderer.board;if(!reused)renderer.setBoard(session.file,ed.board,session.loaded.media);
      const layer=new Notes(renderer,notesHost.current!);notes.current=layer;layer.onLink=t=>propsRef.current.onLink(t);layer.onError=toast;
      renderer.selected=ed.shownSelection;renderer.sync(ed.board,ed.revision);
      const view=props.args.find(a=>a.startsWith('--view='))?.slice(7).split(',').map(Number);
      if(view?.length===3&&view.every(Number.isFinite))renderer.camera={x:view[0]-renderer.width/(2*view[2]),y:view[1]-renderer.height/(2*view[2]),zoom:view[2]};
      else if(reused){}
      else if(session.camera&&!automated)renderer.camera={...session.camera};
      else if(automated||(!ed.board.edited&&ed.board.elements.length))renderer.fit();
      void listen<string>('notes-changed',e=>{if(e.payload===session.file)layer.reload();}).then(stop=>{if(active)unlisten=stop;else stop();}).catch(error=>toast(String(error)));
      renderer.invalidate();setReady(true);propsRef.current.onReady?.();
      if(props.args.some(a=>a.startsWith('--bench')))void (props.args.includes('--bench-features')?runFeatureStress(renderer,ed,session.file):runBenchmark(renderer,ed,layer,props.args,session.file,{openedAt:session.openedAt,loadedAt:session.loadedAt,profile:session.loaded.profile})).then(path=>toast(`Benchmark saved to ${path}`)).catch(async error=>{
        const message=String(error);toast(message);
        try{await invoke('write_measurement',{name:'webgl-error-'+Date.now(),data:{error:message}});}
        finally{await invoke('finish_automation',{code:1});}
      });
      if(props.args.some(a=>a.startsWith('--screenshot=')||a.startsWith('--render=')))void captureCLI(renderer,layer,props.args).catch(e=>toast(String(e)));
    })().catch(e=>toast(String(e)));
    const reset=()=>{holdHand.current=false;pan.current=undefined;if(ed.gesture)ed.release(renderer.worldPoint(cursor.current),6/renderer.camera.zoom);renderer.invalidate();};
    const keyup=(e:KeyboardEvent)=>{if((propsRef.current.settings.shortcuts.holdHand??propsRef.current.shortcuts.find(s=>s.id==='holdHand')?.defaults??['Space']).some(k=>k.split('+').at(-1)===e.code)){holdHand.current=false;if(toolRef.current!=='hand'&&pan.current?.button===0)pan.current=undefined;}};
    window.addEventListener('blur',reset);window.addEventListener('keyup',keyup);
    return()=>{if(renderer.board)session.camera={...renderer.camera};active=false;disposed.current=true;clearTimeout(saveTimer.current);ed.onChange=()=>{};unlisten();window.removeEventListener('blur',reset);window.removeEventListener('keyup',keyup);notes.current?.dispose();notes.current=undefined;if(!session.readonly&&propsRef.current.keep?.(session))renderer.detach();else renderer.dispose();r.current=undefined;};
  },[session]);
  const gridStyle:GridStyle={...DEFAULT_GRID_STYLE,...props.settings.grid},gridKey=JSON.stringify(gridStyle);
  useEffect(()=>{const renderer=r.current;if(!renderer)return;renderer.gridStyle=gridStyle;renderer.invalidate();},[gridKey]);
  useEffect(()=>{const el=host.current?.parentElement;if(!el)return;const wheel=(e:WheelEvent)=>{if((e.target as HTMLElement).closest('.island,.text-editor'))return;e.preventDefault();const renderer=r.current;if(!renderer)return;const rect=el.getBoundingClientRect();const p:Point=[e.clientX-rect.left,e.clientY-rect.top];const delta=e.deltaMode===1?e.deltaY*48:e.deltaY;renderer.zoomAt(renderer.camera.zoom*Math.exp(-delta*.0025),p);};el.addEventListener('wheel',wheel,{passive:false});return()=>el.removeEventListener('wheel',wheel);},[]);
  const position=(e:{clientX:number;clientY:number}):Point=>{const rect=host.current!.getBoundingClientRect();return [e.clientX-rect.left,e.clientY-rect.top];};
  function down(e:React.PointerEvent){if((e.target as HTMLElement).closest('button,input,textarea,select,.island,.kit-menu,a,.note-card'))return;const renderer=r.current;if(!renderer||!ready||e.button===2)return;e.preventDefault();const p=position(e);cursor.current=p;
    e.currentTarget.setPointerCapture(e.pointerId);
    if(e.button===1||((holdHand.current||toolRef.current==='hand')&&e.button===0)){pan.current={button:e.button,last:p};notes.current?.deactivate();return;}
    if(e.button===0&&pickingRef.current){const key:ColorKey=e.altKey?(pickingRef.current==='strokeColor'?'backgroundColor':'strokeColor'):pickingRef.current;ed.applyStyle({[key]:uncolor(renderer.pick(p))});setPicking(undefined);return;}
    if(e.button===0){const hit=renderer.index.hit(renderer.worldPoint(p),6/renderer.camera.zoom),link=renderer.linkAt(p)??(e.ctrlKey?hit:undefined);if(toolRef.current==='select'&&link?.link){props.onLink(link.linkTarget??parseLink(link.link));return;}notes.current?.deactivate();if(lockedRef.current){return;}ed.viewport=renderer.viewRect();const from=toolRef.current;ed.press(renderer.worldPoint(p),from,{shift:e.shiftKey,alt:e.altKey,ctrl:e.ctrlKey},6/renderer.camera.zoom);
      // Excalidraw: a new text goes back to selection right away (unless the tool is locked) while its editor stays open.
      if(from==='text'&&ed.text&&!ed.lockedTool){toolRef.current='select';setToolState('select');}}
  }
  function doubleClick(e:React.MouseEvent){
    if(toolRef.current==='select'&&r.current&&ready&&!(e.target as HTMLElement).closest('button,input,textarea,select,.island,.kit-menu,a,.note-card')){const note=r.current.index.hit(r.current.worldPoint(position(e)),0);if(note?.type==='embeddable'){void notes.current?.open(note);return;}}
    if(lockedRef.current||toolRef.current!=='select'||ed.text||(e.target as HTMLElement).closest('button,input,textarea,select,.island,.kit-menu,a'))return;
    const renderer=r.current;if(!renderer||!ready)return;
    const p=renderer.worldPoint(position(e)),hit=ed.hit(p,6/renderer.camera.zoom);
    if(hit&&(hit.type==='text'||hit.type==='image'||['rectangle','ellipse','diamond'].includes(hit.type)||hit.points))ed.press(p,'select',{shift:e.shiftKey,alt:e.altKey},6/renderer.camera.zoom,true);
  }
  function move(e:React.PointerEvent){const renderer=r.current;if(!renderer||!ready)return;const p=position(e);cursor.current=p;
    if(pan.current){if(e.buttons===0){pan.current=undefined;return;}renderer.camera.x-=(p[0]-pan.current.last[0])/renderer.camera.zoom;renderer.camera.y-=(p[1]-pan.current.last[1])/renderer.camera.zoom;pan.current.last=p;renderer.invalidate();return;}
    if(ed.gesture&&e.buttons===0){ed.release(renderer.worldPoint(p),6/renderer.camera.zoom);return;}
    if(!lockedRef.current)ed.moved(renderer.worldPoint(p),{shift:e.shiftKey,alt:e.altKey,ctrl:e.ctrlKey},6/renderer.camera.zoom,e.pointerType==='pen'?e.pressure:undefined);
    // Hover cursor (kept as set at press time while a gesture runs, so a resize keeps its arrows).
    if(!ed.gesture){const select=toolRef.current==='select'&&!holdHand.current&&!ed.linear&&!ed.text;(e.currentTarget as HTMLElement).style.cursor=!select?'':renderer.linkAt(p)?'pointer':lockedRef.current?'':ed.cursorAt(renderer.worldPoint(p),6/renderer.camera.zoom);
    const hover=!ed.gesture&&toolRef.current==='select'&&!holdHand.current&&!lockedRef.current?ed.connectorAt(renderer.worldPoint(p),6/renderer.camera.zoom)?.side:undefined;
    if(hover!==renderer.connectorHover){renderer.connectorHover=hover;renderer.invalidate();}}
  }
  function up(e:React.PointerEvent){const renderer=r.current;if(!renderer)return;if(pan.current?.button===e.button)pan.current=undefined;if(e.button===0&&ed.release(renderer.worldPoint(position(e)),6/renderer.camera.zoom))setTool('select');if(e.currentTarget.hasPointerCapture(e.pointerId))e.currentTarget.releasePointerCapture(e.pointerId);}
  const shortcut=(id:string)=>{const key=(props.settings.shortcuts[id]??props.shortcuts.find(s=>s.id===id)?.defaults)?.[0];return key?keyLabel(key).replace('Shift+?','?'):undefined;};
  const backgrounds=['#ffffff','#f8f9fa','#f5faff','#fffce8','#fdf8f6'],background=ed.board.background;
  const stylable=!locked&&!ed.text&&(ed.selected.size>0||['rectangle','diamond','ellipse','arrow','line','pencil','text'].includes(tool));
  const setGridStyle=(patch:Partial<GridStyle>)=>props.onPreferences?.({grid:{...gridStyle,...patch}});
  const gridOn=!!ed.board.gridModeEnabled;
  const gridMenu=<div className="menu-grid">
    <div className="menu-grid-head"><span>Grid</span><button type="button" role="switch" aria-checked={gridOn} title="Show grid" className={`switch ${gridOn?'on':''}`} onClick={()=>action('toggleGrid')}><i/></button></div>
    {gridOn&&<>
      <div className="menu-grid-row"><span>Style</span><ChoiceGroup label="Grid style" value={gridStyle.style} onChange={v=>setGridStyle({style:v})} options={[{value:'lines',icon:'grid-both',title:'Squares'},{value:'dots',icon:'grid-dots',title:'Dots'}]}/></div>
      <div className="menu-grid-row"><span>Opacity</span><div className="opacity"><input type="range" min={0} max={100} step={10} aria-label="Grid opacity" value={gridStyle.opacity} style={{'--fill':`${gridStyle.opacity}%`} as React.CSSProperties} onChange={v=>setGridStyle({opacity:Number(v.target.value)})}/><span style={{left:`calc(7px + (100% - 14px) * ${gridStyle.opacity/100})`}}>{gridStyle.opacity}</span></div></div>
      <div className="menu-grid-head snap"><span>Snap to grid</span><button type="button" role="switch" aria-checked={gridStyle.snap} title="Snap to grid" className={`switch ${gridStyle.snap?'on':''}`} onClick={()=>setGridStyle({snap:!gridStyle.snap})}><i/></button></div>
    </>}
  </div>;
  const menuEntries:MenuEntry[]=[
    {label:'Zoom to fit',icon:'maximize',shortcut:shortcut('fit'),onSelect:()=>action('fit')},
    {kind:'separator'},
    {kind:'custom',id:'background',content:<div className="menu-background"><span>Canvas background</span><div className="swatches">{(backgrounds.includes(background)?backgrounds:[...backgrounds,background]).map(c=><button key={c} type="button" title={c===background&&!backgrounds.includes(c)?'Current background':'Canvas background'} aria-label={`Background ${color(c,true)}`} className={`swatch ${c===background?'active':''}`} style={{background:color(c,true)}} disabled={locked} onClick={()=>{if(ed.board.background===c)return;ed.begin();ed.board.background=c;ed.changed();ed.commit();}}/>)}</div></div>},
    {kind:'custom',id:'grid',content:gridMenu},
    {label:'Preferences',icon:'adjustments',submenu:[
      {label:'Keep selected tool active',icon:'lock',checked:ed.lockedTool,shortcut:shortcut('lockTool'),onSelect:()=>action('lockTool')},
      {label:'Hide interface',icon:'eye-off',shortcut:shortcut('toggleUi'),onSelect:()=>action('toggleUi')},
      {label:'Performance panel',icon:'gauge',checked:perf,shortcut:shortcut('togglePerf'),onSelect:()=>action('togglePerf')},
      {kind:'separator'},
      {label:'Snap to objects',icon:'magnet',checked:snap,shortcut:shortcut('snapToObjects'),onSelect:()=>action('snapToObjects')},
      {label:'View mode',icon:'eye',checked:viewMode,shortcut:shortcut('viewMode'),onSelect:()=>action('viewMode')},
    ]},
    {kind:'separator'},
    {label:'Unlock all',icon:'lock-open',shortcut:shortcut('unlockAll'),disabled:locked,onSelect:()=>action('unlockAll')},
    {kind:'separator'},
    {label:'Keyboard shortcuts',icon:'keyboard',shortcut:shortcut('shortcuts'),onSelect:props.onShortcuts},
    {label:'Settings',icon:'settings',shortcut:shortcut('settings'),onSelect:props.onSettings},
    {label:'Home',icon:'home',shortcut:shortcut('home'),onSelect:props.onHome},
  ];
  const at=menu?.at;
  const contextEntries:MenuEntry[]=at?[
    {label:'Paste',icon:'clipboard-list',shortcut:shortcut('paste'),disabled:locked,onSelect:()=>void paste(at)},
    {label:'Copy to clipboard as PNG',icon:'photo',shortcut:shortcut('copyPng'),onSelect:()=>action('copyPng')},
    {kind:'separator'},
    {label:'Select all',icon:'pointer',shortcut:shortcut('selectAll'),disabled:locked,onSelect:()=>action('selectAll')},
    {kind:'separator'},
    {label:'Toggle grid',icon:'layout-grid',checked:!!ed.board.gridModeEnabled,shortcut:shortcut('toggleGrid'),onSelect:()=>action('toggleGrid')},
    {label:'Snap to objects',icon:'magnet',checked:snap,shortcut:shortcut('snapToObjects'),onSelect:()=>action('snapToObjects')},
    {kind:'separator'},
    {label:'Insert file',icon:'file-import',disabled:locked,onSelect:()=>void insertFiles(at)},
    {kind:'separator'},
    {label:'View mode',icon:'eye',checked:viewMode,shortcut:shortcut('viewMode'),onSelect:()=>action('viewMode')},
  ]:[];
  /** Element menu (Excalidraw): only what applies to the clicked object and the selection; a locked object only offers Unlock. */
  function elementEntries(id:string,at:Point):MenuEntry[]{const e=ed.byId.get(id);if(!e)return [];
    const run=(a:string)=>()=>action(a),sep:MenuEntry={kind:'separator'};
    const open:MenuEntry[]=e.link?[{label:e.linkTarget?.kind==='note'?'Open note':'Open link',icon:e.linkTarget?.kind==='note'?'file-text':'external-link',onSelect:()=>props.onLink(e.linkTarget??parseLink(e.link!))}]:[];
    if(locked)return open;
    if(e.locked)return [{label:'Unlock',icon:'lock-open',onSelect:()=>{ed.unlockAt(at,6/(r.current?.camera.zoom??1));action('');}},...open];
    const sel=ed.board.elements.filter(v=>ed.selected.has(v.id)&&!v.containerId),one=sel.length===1?sel[0]:undefined;
    const lastGroup=(v:typeof e)=>v.groupIds?.at(-1),grouped=sel.some(v=>lastGroup(v)),oneGroup=grouped&&sel.every(v=>lastGroup(v)===lastGroup(sel[0]));
    const flippable=sel.length>1||!!one&&(['image','line','arrow','freedraw'].includes(one.type)||!!one.angle);
    const textual=one&&(one.type==='text'||['rectangle','ellipse','diamond'].includes(one.type)),hasText=!!one&&(one.type==='text'||ed.board.elements.some(v=>v.containerId===one.id));
    const arrow=sel.length>0&&sel.every(v=>v.type==='arrow')?(sel[0].elbowed?'elbow':sel[0].roundness?'curve':'straight'):undefined;
    const specific:MenuEntry[]=[
      ...(textual?[{label:hasText?'Edit text':'Add text',icon:'letter-a',shortcut:shortcut('editText'),onSelect:run('editText')}]:[]),
      ...(one?.type==='image'?[{label:'Crop image',icon:'crop',shortcut:shortcut('cropImage')??shortcut('editText'),onSelect:()=>{ed.startCrop(one.id);force();}}]:[]),
      ...(arrow?[{label:'Arrow type',icon:'arrow-curve',submenu:(['straight','curve','elbow'] as const).map(t=>({label:t==='straight'?'Straight':t==='curve'?'Curved':'Elbow',icon:`arrow-${t}`,checked:arrow===t,onSelect:()=>{ed.changeArrowType(t);force();}}))}]:[]),
      ...(one?open:[])];
    return [
      {label:'Cut',icon:'scissors',shortcut:shortcut('cut'),onSelect:run('cut')},
      {label:'Copy',icon:'copy',shortcut:shortcut('copy'),onSelect:run('copy')},
      {label:'Paste',icon:'clipboard-list',shortcut:shortcut('paste'),onSelect:()=>void paste(at)},
      {label:'Copy to clipboard as PNG',icon:'photo',shortcut:shortcut('copyPng'),onSelect:run('copyPng')},
      sep,
      {label:'Copy styles',icon:'palette',shortcut:shortcut('copyStyles'),onSelect:()=>{ed.copyStyles(id);toast('Styles copied.');}},
      {label:'Paste styles',icon:'brush',shortcut:shortcut('pasteStyles'),disabled:!ed.canPasteStyles,onSelect:run('pasteStyles')},
      sep,
      {label:'Layers',icon:'layer-front',submenu:[
        {label:'Bring to front',icon:'layer-front',shortcut:shortcut('bringFront'),onSelect:run('bringFront')},
        {label:'Bring forward',icon:'arrow-up',shortcut:shortcut('bringForward'),onSelect:run('bringForward')},
        {label:'Send backward',icon:'arrow-down',shortcut:shortcut('sendBackward'),onSelect:run('sendBackward')},
        {label:'Send to back',icon:'layer-back',shortcut:shortcut('sendBack'),onSelect:run('sendBack')}]},
      ...(flippable?[{label:'Flip horizontal',icon:'flip-horizontal',shortcut:shortcut('flipHorizontal'),onSelect:run('flipHorizontal')},{label:'Flip vertical',icon:'flip-vertical',shortcut:shortcut('flipVertical'),onSelect:run('flipVertical')}]:[]),
      ...(sel.length>1&&!oneGroup?[{label:'Group selection',icon:'group',shortcut:shortcut('group'),onSelect:run('group')}]:[]),
      ...(grouped?[{label:'Ungroup',icon:'ungroup',shortcut:shortcut('ungroup'),onSelect:run('ungroup')}]:[]),
      ...(specific.length?[sep,...specific]:[]),
      sep,
      {label:'Duplicate',icon:'copy-plus',shortcut:shortcut('duplicate'),onSelect:run('duplicate')},
      {label:'Lock',icon:'lock',shortcut:shortcut('lockSelection'),onSelect:run('lockSelection')},
      {label:'Delete',icon:'trash',shortcut:shortcut('delete'),danger:true,onSelect:run('delete')},
    ];}
  /** Right click: on an object, selects it (keeping a selection it belongs to) and opens its menu; on empty canvas, the canvas menu. */
  function contextMenu(e:React.MouseEvent){e.preventDefault();const renderer=r.current;
    if(!renderer||!ready||(e.target as HTMLElement).closest('button,input,textarea,select,.island,.kit-menu,a,.note-card,.text-editor'))return;
    const at=renderer.worldPoint(position(e)),hit=renderer.index.hit(at,6/renderer.camera.zoom),target=hit?.containerId?ed.byId.get(hit.containerId)??hit:hit;
    if(target&&!locked){ed.finishText();ed.finishLine();if(!target.locked&&!ed.selected.has(target.id)){ed.selected.clear();ed.selectId(target.id);}ed.onChange();}
    if(target&&locked&&!target.link){setMenu({x:e.clientX,y:e.clientY,at});return;}
    setMenu({x:e.clientX,y:e.clientY,at,element:target?.id});}
  const textElement=ed.text?ed.byId.get(ed.text.id):undefined;
  return <div className={`board-surface ${tool==='hand'?'hand':tool==='select'?'select':tool==='eraser'?'drawing erasing':'drawing'}${picking?' picking':''}`} onPointerDown={down} onDoubleClick={doubleClick} onPointerMove={move} onPointerUp={up} onPointerCancel={()=>{pan.current=undefined;ed.cancel();}} onLostPointerCapture={()=>{if(ed.gesture&&r.current)ed.release(r.current.worldPoint(cursor.current),6/r.current.camera.zoom);pan.current=undefined;}} onContextMenu={contextMenu} onDragOver={e=>{e.preventDefault();e.dataTransfer.dropEffect=lockedRef.current?'none':'copy';}} onDrop={e=>void drop(e)}>
    <div className="webgl-host" ref={host}/><div className="notes-host" ref={notesHost}/>
    {!ready&&<div className="canvas-loading">Opening board…</div>}
    {!hidden&&<>
      {find&&<div className="find-box island" role="search"><input ref={findInput} autoFocus spellCheck={false} placeholder="Find on canvas" aria-label="Find on canvas" value={find.query}
        onChange={e=>setFind({query:e.target.value,index:0})} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();showMatch(find.index+(e.shiftKey?-1:matches.length&&ed.selected.has(matches[find.index]?.id)?1:0));}else if(e.key==='Escape'){e.preventDefault();setFind(undefined);}}}/>
        <span className="count">{find.query.trim()?matches.length?`${find.index+1}/${matches.length}`:'0/0':''}</span>
        <IconButton icon="arrow-up" title="Previous (Shift+Enter)" disabled={!matches.length} onClick={()=>showMatch(find.index-1)}/><IconButton icon="arrow-down" title="Next (Enter)" disabled={!matches.length} onClick={()=>showMatch(ed.selected.has(matches[find.index]?.id)?find.index+1:find.index)}/><IconButton icon="x" title="Close (Esc)" onClick={()=>setFind(undefined)}/></div>}<div className="toolbar island"><IconButton icon={ed.lockedTool?'lock':'lock-open'} title="Keep selected tool active" className={ed.lockedTool?'active':''} onClick={()=>action('lockTool')}/><span className="toolbar-separator"/>{tools.map(t=><IconButton key={t.tool} icon={t.icon} title={t.label} className={tool===t.tool?'active':''} disabled={locked&&t.tool!=='select'&&t.tool!=='hand'} onClick={()=>setTool(t.tool)}>{t.badge&&<small>{t.badge}</small>}</IconButton>)}{!locked&&<IconButton icon="file-text" title="Insert note" disabled={!ready} onClick={()=>void insertNotes()}/>}</div>
      {stylable&&styles&&<Properties ed={ed} tool={tool} zoom={zoom} picking={picking} onPick={k=>setPicking(v=>v===k?undefined:k)}/>}
      <div className="canvas-bottom-left"><div className="island history"><MenuButton icon="menu-2" title="Menu" entries={menuEntries}/>{stylable&&<IconButton icon="palette" title={styles?'Hide properties':'Show properties'} className={styles?'active':''} onClick={()=>setStyles(!styles)}/>}{!locked&&ed.selected.size>0&&<><IconButton icon="copy" title="Duplicate" onClick={()=>action('duplicate')}/><IconButton icon="trash" title="Delete" onClick={()=>action('delete')}/></>}<IconButton icon="arrow-back-up" title="Undo" disabled={locked||(!ed.past.length&&!ed.before)} onClick={()=>action('undo')}/><IconButton icon="arrow-forward-up" title="Redo" disabled={locked||!ed.future.length} onClick={()=>action('redo')}/></div><div className="island zoom-controls"><IconButton icon="minus" title="Zoom out" onClick={()=>action('zoomOut')}/><button title="Zoom 100%" onClick={()=>action('zoom100')}>{Math.round(zoom*100)}%</button><IconButton icon="plus" title="Zoom in" onClick={()=>action('zoomIn')}/></div></div><div className="canvas-bottom-right"><span className="save-status">{session.readonly?'Read-only':status}</span><div className="island"><IconButton icon="keyboard" title="Keyboard shortcuts" onClick={props.onShortcuts}/></div></div></>}
    {viewMode&&<button type="button" className="view-mode-badge" title={`Exit view mode${shortcut('viewMode')?` (${shortcut('viewMode')})`:''}`} onClick={()=>action('viewMode')}><Icon name="eye"/>View mode</button>}
    {menu&&<ContextMenu key={`${menu.x},${menu.y}`} x={menu.x} y={menu.y} label={menu.element?"Element menu":"Canvas menu"} entries={menu.element?elementEntries(menu.element,menu.at):contextEntries} onClose={()=>setMenu(undefined)}/>}
    {perf&&stats&&<pre className="perf island">{`WebGL · ${stats.visible}/${stats.total} elements\nCPU ${stats.cpuMs.toFixed(2)} ms · Textures ${stats.textureMB.toFixed(0)} MB\n${stats.pending} images pending`}</pre>}
    {textElement&&ed.text&&r.current&&<textarea className="text-editor" autoFocus spellCheck={false} value={ed.text.value} style={{left:r.current.screen([textElement.x,textElement.y])[0],top:r.current.screen([textElement.x,textElement.y])[1],width:Math.max(32,textElement.width*r.current.camera.zoom),height:Math.max(40,(textElement.height+(textElement.fontSize??20))*r.current.camera.zoom),fontFamily:fontFamily(textElement.fontFamily),fontSize:(textElement.fontSize??20)*r.current.camera.zoom,lineHeight:textElement.lineHeight??1.25,textAlign:(textElement.textAlign??'left') as 'left'|'center'|'right',color:color(textElement.strokeColor,true),transform:`rotate(${textElement.angle??0}rad)`,whiteSpace:textElement.wrapText?'pre-wrap':'pre'}} onChange={e=>ed.textChanged(e.target.value)} onBlur={()=>ed.finishText()} onKeyDown={e=>{e.stopPropagation();if(e.nativeEvent.isComposing)return;if(e.code==='Escape'||(e.ctrlKey&&e.code==='Enter')){e.preventDefault();ed.finishText(true);}}}/>}
  </div>;
});
const viewSafe=new Set(['holdHand','toggleHand','selectTool','fit','zoom100','zoomIn','zoomOut','toggleUi','togglePerf','viewMode','toggleGrid','snapToObjects','copyPng','copy']);
/** SVG is rasterized here (the backend decodes bitmaps only) at up to 2x, then stored as PNG; it keeps its natural size on the board. */
/** Paths of dropped files, from WebView2 (`web_drop.rs`); '' for a file with no path, e.g. an image dragged from a browser. */
function droppedPaths(files:File[]):Promise<string[]>{
  const webview=(window as unknown as {chrome?:{webview?:{postMessageWithAdditionalObjects?:(message:string,objects:ArrayLike<unknown>)=>void}}}).chrome?.webview;
  const none=()=>files.map(()=>'');if(!webview?.postMessageWithAdditionalObjects)return Promise.resolve(none());
  const id=Math.random().toString(36).slice(2);
  return new Promise(resolve=>{let done=false;
    const stop=listen<{id:string;paths:string[]}>('drop-paths',event=>{if(event.payload.id===id)finish(event.payload.paths);});
    const finish=(paths:string[])=>{if(done)return;done=true;resolve(paths);void stop.then(unlisten=>unlisten());};
    setTimeout(()=>finish(none()),3000);
    void stop.then(()=>webview.postMessageWithAdditionalObjects!(`board-plus-drop:${id}`,files)).catch(()=>finish(none()));});
}
export async function storeSvg(svg:string):Promise<StoredImage>{
  const url=URL.createObjectURL(new Blob([svg],{type:'image/svg+xml'}));
  try{const img=new Image();img.src=url;await img.decode();
    const box=/viewBox\s*=\s*["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(svg);
    let width=img.naturalWidth,height=img.naturalHeight;if(!width||!height){const vw=Number(box?.[1])||512,vh=Number(box?.[2])||512;width=512;height=Math.round(512*vh/vw);}
    const scale=Math.min(2,4096/Math.max(width,height)),canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(width*scale));canvas.height=Math.max(1,Math.round(height*scale));
    canvas.getContext('2d')!.drawImage(img,0,0,canvas.width,canvas.height);
    const png=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error('Could not convert the SVG')),'image/png'));
    return {...await invoke<StoredImage>('store_image_png',await png.arrayBuffer()),width,height};
  }finally{URL.revokeObjectURL(url);}
}
function parseLink(raw:string):LinkTarget {if(/^https?:|^obsidian:/i.test(raw))return {kind:'url',target:raw};const [target,anchor]=raw.replace(/^\[\[|\]\]$/g,'').split('|')[0].split('#');return {kind:'note',target,anchor};}
async function captureCLI(renderer:BoardRenderer,notes:Notes,args:string[]){const path=args.find(a=>a.startsWith('--screenshot=')||a.startsWith('--render='))?.split('=').slice(1).join('=');if(!path)return;
  const rect=args.find(a=>a.startsWith('--rect='))?.slice(7).split(',').map(Number),scale=Number(args.find(a=>a.startsWith('--scale='))?.slice(8)??1);
  if(rect?.length===4&&rect.every(Number.isFinite)){renderer.width=Math.ceil((rect[2]-rect[0])*scale);renderer.height=Math.ceil((rect[3]-rect[1])*scale);renderer.app.renderer.resize(renderer.width,renderer.height,1);renderer.camera={x:rect[0],y:rect[1],zoom:scale};renderer.invalidate();}
  const start=performance.now();while(performance.now()-start<30000){await new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()));renderer.invalidate();if(!renderer.textures.pending.size&&!notes.running&&!notes.queue.length&&performance.now()-start>500)break;}
  const blob=await renderer.capture(!args.some(a=>a.startsWith('--render=')));await invoke('write_capture',{path,png:[...new Uint8Array(await blob.arrayBuffer())]});await invoke('finish_automation');
}
