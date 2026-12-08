import { Texture } from 'pixi.js';
import { escape,noteHTML } from './notes-markdown';
import { toCanvas, getFontEmbedCSS } from 'html-to-image';
import { binary,blobURL,invoke,cacheName } from '../lib/backend';
import type { BoardRenderer } from './renderer';
import type { Element,Note,LinkTarget,Point,Rect } from '../lib/types';
import { color,radius } from './shapes';
interface Card {note?:Note;html?:string;texture?:Texture;key?:string;contentKey?:string;wanted?:string;scale:number;scroll:number;loading:boolean;pending:boolean;last:number;urls:string[];error?:string;hydrated?:boolean;hydrating?:Promise<void>;
  /** Visible part of the note rasterized at the exact screen scale, when zoomed in past what a whole-note raster can hold. */
  detail?:{texture:Texture;rect:Rect;scale:number;key:string;contentKey:string};detailPending?:boolean;
  /** Last size seen and when it changed: while a note is being resized its raster is stretched instead of redone on every move. */
  size?:string;sizeAt?:number;
  /** Size (`WxH`) the base raster was made at. */
  rasterSize?:string}
/** html-to-image rewrites every `font-size` as floor(px)-0.1, which shrinks headings and changes
 * line wraps; copying the computed `font` shorthand instead keeps the exact size. */
let styleProperties:string[]|undefined;
const cloneStyleProperties=()=>styleProperties??=['font',...Array.from(getComputedStyle(document.documentElement)).filter(p=>p!=='font-size')];
/** `exact`: a raster at the current screen scale (1 texel = 1 device pixel), memory only; otherwise a power-of-two raster kept on disk. */
interface NoteTask {e:Element;card:Card;key:string;contentKey:string;scale:number;exact:boolean;queued:number;detail?:Rect;prepared?:Promise<{diskKey:string;image?:ImageBitmap}>}
/** One interactive HTML document; all other visible notes are cached WebGL textures. */
export class Notes {
  profile={requests:0,backendMs:0,ipcMs:0};
  cards=new Map<string,Card>();queue:NoteTask[]=[];running=false;disposed=false;upgradeTimer?:ReturnType<typeof setTimeout>;
  active?:{id:string;outer:HTMLDivElement;body:HTMLDivElement};
  /** Live HTML of a note being resized, laid out at its current size every frame (text rewraps as in Obsidian) until the new raster is ready. */
  live?:{id:string;outer:HTMLDivElement;size:string};hint?:HTMLButtonElement;rasterHost:HTMLDivElement;fontCSS?:string;
  onLink=(_t:LinkTarget)=>{};onError=(_message:string)=>{};
  escape=(event:KeyboardEvent)=>{if(event.key==='Escape'&&this.active){event.stopPropagation();this.deactivate();}};
  constructor(public renderer:BoardRenderer,public host:HTMLElement){
    this.rasterHost=document.createElement('div');this.rasterHost.className='note-raster-host';document.body.append(this.rasterHost);
    renderer.noteTexture=(e,scale)=>this.texture(e,scale);window.addEventListener('keydown',this.escape,true);
  }
  get(id:string){let c=this.cards.get(id);if(!c){c={scale:0,scroll:0,loading:false,pending:false,last:performance.now(),urls:[]};this.cards.set(id,c);}return c;}
  later(){this.upgradeTimer??=setTimeout(()=>{this.upgradeTimer=undefined;this.renderer.invalidate();},180);}
  /** Like Excalidraw's DOM embeds, text must land 1:1 on screen pixels: once the camera rests the note is re-rasterized at the exact
   * screen scale (a coarser power-of-two raster, minified by the GPU, is what made zoomed-out text blurry). */
  texture(e:Element,scale:number){const c=this.get(e.id);c.last=performance.now();const max=2048/Math.max(e.width,e.height),exact=Math.min(scale,max);
    const capped=Math.min(Math.min(2,Math.max(.125,2**Math.ceil(Math.log2(scale)))),max);
    const contentKey=JSON.stringify([e.width,e.height,e.customData,e.backgroundColor,e.strokeColor,'dark',this.renderer.board?.background,c.scroll]);
    const result=()=>{if(!c.texture)return;const d=c.detail;return {texture:c.texture,scale:c.scale,stretch:c.contentKey!==contentKey,live:this.live?.id===e.id,detail:d&&d.contentKey===c.contentKey?{texture:d.texture,rect:d.rect,scale:d.scale}:undefined};};
    if(this.active?.id===e.id)return result();
    const size=`${e.width}x${e.height}`,now=performance.now();if(c.size!==size){c.size=size;c.sizeAt=now;}
    if(c.texture&&c.rasterSize&&c.rasterSize!==size){if(c.hydrated)this.showLive(e,c,size);else void this.hydrate(e,c).then(()=>this.renderer.invalidate());}
    else if(this.live?.id===e.id)this.hideLive();
    // Rasterizing the note's HTML takes tens of ms, so a resize redoes it only once the size has rested.
    if(c.texture&&c.contentKey!==contentKey&&now-(c.sizeAt??0)<180){this.later();return result();}
    this.detailFor(e,c,scale,max,contentKey);
    let target=capped,isExact=false;
    if(c.texture&&c.key&&c.contentKey===contentKey){
      // Below ~0.2 the text is unreadable anyway; the cached power-of-two raster is enough.
      if(Math.abs(c.scale/exact-1)<.002||(exact<.2&&c.scale>=capped))return result();
      if(performance.now()-this.renderer.cameraChangedAt<180){this.later();return result();}
      if(exact>=.2){target=exact;isExact=true;}
    }
    const key=JSON.stringify([contentKey,target]);
    c.wanted=key;if(c.key!==key&&!c.pending){c.pending=true;this.queue.push({e:structuredClone(e),card:c,key,contentKey,scale:target,exact:isExact,queued:performance.now()});void this.pump();}
    return result();
  }
  async load(e:Element,c:Card){if(c.note)return;c.loading=true;
    const started=performance.now();
    try{c.note=await invoke<Note>('read_note',{file:this.renderer.file,id:e.id});this.profile.requests++;this.profile.backendMs+=c.note.backendMs??0;this.profile.ipcMs+=performance.now()-started;c.html=noteHTML(c.note.markdown);
    }catch(error){c.error=String(error);c.html=`<h1>Note not found</h1><p>${escape(c.error)}</p>`;}finally{c.loading=false;}
  }
  async hydrate(e:Element,c:Card){if(c.hydrated)return;if(c.hydrating)return c.hydrating;c.hydrating=(async()=>{
      await this.load(e,c);if(!c.note)return;
      const template=document.createElement('template');template.innerHTML=c.html??'';
      const near=c.note.rel.split('/').slice(0,-1).join('/');
      for(const img of template.content.querySelectorAll('img')){const wiki=img.dataset.wiki,src=img.getAttribute('src');const target=wiki??(src&&!/^https?:|^data:|^blob:/i.test(src)?decodeURIComponent(src):undefined);if(!target){img.removeAttribute('src');continue;}
        try{const bytes=await binary('vault_asset',{target:target.split('#')[0],near,campaign:this.renderer.board?.campaign,file:this.renderer.file,id:e.id});const url=blobURL(bytes);c.urls.push(url);img.src=url;}catch{img.alt=`Image not found: ${target}`;}img.removeAttribute('data-wiki');}
      c.html=template.innerHTML;c.hydrated=true;
    })();try{await c.hydrating;}finally{c.hydrating=undefined;}
  }
  make(e:Element,c:Card){const outer=document.createElement('div');outer.className='note-card';outer.style.width=`${e.width}px`;outer.style.height=`${e.height}px`;outer.style.borderRadius=`${radius(e,Math.min(e.width,e.height))}px`;outer.style.opacity=String((e.opacity??100)/100);
    const data=e.customData??c.note?.customData,md=(data?.mdProps??{}) as Record<string,unknown>,defaults=md.useObsidianDefaults!==false,dark=true;
    if(!defaults){const bg=md.backgroundMatchCanvas?this.renderer.board?.background:md.backgroundMatchElement?e.backgroundColor:typeof md.backgroundColor==='string'?md.backgroundColor:e.backgroundColor;
      outer.style.background=color(bg??'#1e1e2e',dark);outer.style.borderColor=color(md.borderMatchElement!==false?e.strokeColor:typeof md.borderColor==='string'?md.borderColor:e.strokeColor,dark);
      if(typeof md.backgroundOpacity==='number')outer.style.background=`color-mix(in srgb, ${outer.style.background} ${md.backgroundOpacity}%, transparent)`;
      if(typeof md.borderOpacity==='number')outer.style.borderColor=`color-mix(in srgb, ${outer.style.borderColor} ${md.borderOpacity}%, transparent)`;}
    const body=document.createElement('div');body.className='note-body '+(c.note?.classes.filter(v=>['center-titles','center-images'].includes(v)).join(' ')??'');
    const zoom=Number(md.zoom??data?.embeddableZoom??data?.zoom??1),safeZoom=Number.isFinite(zoom)?Math.max(.1,Math.min(10,zoom)):1;
    body.style.zoom=String(safeZoom);body.innerHTML=c.html??'<p>Loading…</p>';
    if(!defaults&&md.filenameVisible){const title=document.createElement('div');title.className='note-filename';title.textContent=c.note?.name??'';body.prepend(title);}
    outer.append(body);outer.scrollTop=c.scroll;return {outer,body};
  }
  /** Past the whole-note raster limit (2048 px) the GPU would stretch it and blur the text (Obsidian shows live DOM text instead):
   *  once the camera rests, the part of the note on screen is rasterized at the exact screen scale and drawn over it. */
  private detailFor(e:Element,c:Card,scale:number,max:number,contentKey:string){
    const drop=()=>{c.detail?.texture.destroy(true);c.detail=undefined;};
    if(scale<=max*1.02||e.angle){if(c.detail)drop();return;}
    const v=this.renderer.viewRect(),x0=Math.floor(Math.max(0,v[0]-e.x)),y0=Math.floor(Math.max(0,v[1]-e.y)),x1=Math.ceil(Math.min(e.width,v[2]-e.x)),y1=Math.ceil(Math.min(e.height,v[3]-e.y));
    if(x1<=x0||y1<=y0||(x1-x0)*scale>8192||(y1-y0)*scale>8192)return;
    const rect:Rect=[x0,y0,x1-x0,y1-y0],key=JSON.stringify([contentKey,scale,rect]);
    if(c.detail?.key===key||c.detailPending||!c.texture||c.contentKey!==contentKey)return;
    if(performance.now()-this.renderer.cameraChangedAt<180){this.later();return;}
    c.detailPending=true;this.queue.push({e:structuredClone(e),card:c,key,contentKey,scale,exact:true,detail:rect,queued:performance.now()});void this.pump();
  }
  async prepare(task:NoteTask):Promise<{diskKey:string;image?:ImageBitmap}>{
    await this.load(task.e,task.card);
    const diskKey='notes-v9|'+task.card.note?.version+'|'+task.key;
    if(task.exact)return {diskKey};
    try{
      const bytes=await binary('note_snapshot',{key:diskKey});
      const image=await createImageBitmap(new Blob([bytes as Uint8Array<ArrayBuffer>],{type:'image/png'}));
      if(this.disposed){image.close();return {diskKey};}
      return {diskKey,image};
    }catch{return {diskKey};}
  }
  async pump(){if(this.running||this.disposed)return;this.running=true;
    try{while(this.queue.length&&!this.disposed){
      for(const task of this.queue.slice(0,3))task.prepared??=this.prepare(task);
      const task=this.queue.shift()!,{e,card:c,key,contentKey,scale}=task;
      const {diskKey,image}=await task.prepared!;
      if(this.disposed){image?.close();return;}
      const done=()=>{if(task.detail)c.detailPending=false;else c.pending=false;};
      if(!this.renderer.visible.some(element=>element.id===e.id)){image?.close();done();continue;}
      // A screen-scale raster is stale as soon as the camera moves again; the next resting frame asks for a new one.
      if(task.exact&&this.renderer.cameraChangedAt>task.queued){done();this.later();continue;}
      if(image){
        c.texture?.destroy(true);c.texture=Texture.from(image);c.key=key;c.contentKey=contentKey;c.scale=scale;c.rasterSize=`${e.width}x${e.height}`;c.pending=false;
        this.renderer.invalidate();continue;
      }
      await this.hydrate(e,c);if(this.disposed)return;const {outer}=this.make(e,c);outer.style.opacity='1';this.rasterHost.replaceChildren(outer);outer.scrollTop=c.scroll;
      try{await Promise.all([...outer.querySelectorAll('img')].map(img=>img.decode().catch(()=>{})));if(this.disposed)return;outer.style.overflow='hidden';outer.scrollTop=0;const body=outer.firstElementChild as HTMLElement;if(body)body.style.transform=`translateY(${-c.scroll}px)`;this.fontCSS??=await getFontEmbedCSS(outer);
        // Whole-pixel canvas: html-to-image would truncate width*ratio and stretch the note by a fraction of a pixel.
        // A detail raster keeps the note's own size (same line wraps) and shifts it so only `rect` lands in the image.
        const d=task.detail,[rx,ry,rw,rh]=d??[0,0,e.width,e.height];
        const canvas=await toCanvas(outer,{width:rw,height:rh,canvasWidth:Math.max(1,Math.round(rw*scale)),canvasHeight:Math.max(1,Math.round(rh*scale)),pixelRatio:1,fontEmbedCSS:this.fontCSS,skipAutoScale:true,includeStyleProperties:cloneStyleProperties(),
          style:d?{width:`${e.width}px`,height:`${e.height}px`,transform:`translate(${-rx}px,${-ry}px)`,transformOrigin:'0 0',opacity:'1'}:{transform:'none',opacity:'1'}});
        if(this.disposed)return;
        if(d){c.detail?.texture.destroy(true);c.detail={texture:Texture.from(canvas),rect:d,scale,key,contentKey};this.renderer.invalidate();continue;}
        c.texture?.destroy(true);c.texture=Texture.from(canvas);c.key=key;c.contentKey=contentKey;c.scale=scale;c.rasterSize=`${e.width}x${e.height}`;
        if(!task.exact)canvas.toBlob(blob=>{if(blob&&!this.disposed)void blob.arrayBuffer().then(buffer=>invoke('store_note_snapshot',buffer,{headers:{'x-board-note-key':cacheName(diskKey)}})).catch(()=>{});},'image/png');
      }catch(error){if(!task.detail)c.key=key;this.onError(`Could not rasterize the note: ${error}`);}finally{done();outer.remove();}
      this.renderer.invalidate();await new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()));
    }}finally{this.running=false;}
  }
  /** Like Excalidraw embeds: a note is inert canvas content (wheel zooms, click selects) until it is opened by
   * double-click or by the "Click to interact" button shown on a lone selected note. */
  async open(e:Element){const c=this.get(e.id);await this.hydrate(e,c);if(this.disposed)return;this.activate(e);this.renderer.invalidate();}
  updateHint(){const selected=this.renderer.selected,id=selected.size===1?[...selected][0]:undefined,e=id&&this.active?.id!==id?this.renderer.nodes.get(id)?.e:undefined;
    if(e?.type!=='embeddable'||!this.renderer.visible.some(v=>v.id===e.id)){this.hint?.remove();this.hint=undefined;return;}
    if(!this.hint){const b=document.createElement('button');b.type='button';b.className='note-hint';b.textContent='Click to interact';
      b.addEventListener('click',()=>{const target=b.dataset.id?this.renderer.nodes.get(b.dataset.id)?.e:undefined;if(target)void this.open(target);});this.hint=b;this.host.append(b);}
    const p=this.renderer.screen([e.x+e.width/2,e.y+e.height/2]);this.hint.dataset.id=e.id;this.hint.style.left=`${p[0]}px`;this.hint.style.top=`${p[1]}px`;
  }
  activate(e:Element){
    this.deactivate();const c=this.get(e.id);if(!c.hydrated||this.disposed)return;
    const node=this.make(e,c);this.active={id:e.id,...node};this.host.append(node.outer);node.outer.scrollTop=c.scroll;
    node.outer.addEventListener('scroll',()=>{c.scroll=node.outer.scrollTop;c.key=undefined;this.renderer.invalidate();},{passive:true});
    node.outer.addEventListener('wheel',event=>{if(!event.ctrlKey){event.stopPropagation();event.preventDefault();node.outer.scrollTop+=event.deltaY;}},{passive:false});
    node.outer.addEventListener('click',event=>{const a=(event.target as HTMLElement).closest('a');if(!a)return;event.preventDefault();event.stopPropagation();const href=a.getAttribute('href')??'';if(href.startsWith('wiki:')){const raw=decodeURIComponent(href.slice(5)),[target,anchor]=raw.split('#');void invoke<LinkTarget>('note_link',{file:this.renderer.file,id:e.id,target,anchor:anchor??null}).then(link=>this.onLink(link)).catch(error=>this.onError(String(error)));}else if(/^https?:|^obsidian:/i.test(href))this.onLink({kind:'url',target:href});});
    this.position(e);
  }
  private showLive(e:Element,c:Card,size:string){let live=this.live;
    if(live?.id!==e.id){this.hideLive();const {outer,body}=this.make(e,c);outer.style.pointerEvents='none';outer.style.overflow='hidden';outer.scrollTop=0;body.style.transform=`translateY(${-c.scroll}px)`;
      this.host.append(outer);live=this.live={id:e.id,outer,size:''};}
    if(live.size!==size){live.size=size;live.outer.style.width=`${e.width}px`;live.outer.style.height=`${e.height}px`;live.outer.style.borderRadius=`${radius(e,Math.min(e.width,e.height))}px`;}
    this.place(live.outer,e);}
  hideLive(){this.live?.outer.remove();this.live=undefined;}
  position(e:Element){if(this.active)this.place(this.active.outer,e);}
  private place(outer:HTMLDivElement,e:Element){const p=this.renderer.screen([e.x,e.y]),z=this.renderer.camera.zoom;outer.style.transformOrigin=`${e.width/2}px ${e.height/2}px`;outer.style.left=`${p[0]+e.width/2*(z-1)}px`;outer.style.top=`${p[1]+e.height/2*(z-1)}px`;outer.style.transform=`scale(${z}) rotate(${e.angle??0}rad)`;}
  update(){if(this.live&&!this.renderer.visible.some(v=>v.id===this.live!.id))this.hideLive();
    if(this.active){const e=this.renderer.nodes.get(this.active.id)?.e;
      // Selecting something else ends the interaction, as in Excalidraw (read-only boards have no selection).
      if(e&&!(this.renderer.selected.size&&!this.renderer.selected.has(e.id)))this.position(e);else this.deactivate();}
    this.updateHint();
    // Keep off-screen note textures within a separate 64 MB budget.
    let bytes=[...this.cards.values()].reduce((s,c)=>s+(c.texture?c.texture.width*c.texture.height*4:0),0);
    if(bytes>64*1048576){const visible=new Set(this.renderer.visible.map(e=>e.id));for(const [id,c] of [...this.cards].sort((a,b)=>a[1].last-b[1].last)){if(visible.has(id)||!c.texture)continue;bytes-=c.texture.width*c.texture.height*4;c.texture.destroy(true);c.texture=undefined;c.key=undefined;if(bytes<=64*1048576)break;}}
  }
  deactivate(){this.hideLive();if(this.active){this.active.outer.remove();this.active=undefined;}}
  reload(){this.deactivate();for(const c of this.cards.values()){c.note=undefined;c.html=undefined;c.key=undefined;c.hydrated=false;for(const url of c.urls)URL.revokeObjectURL(url);c.urls=[];}this.renderer.invalidate();}
  dispose(){this.disposed=true;clearTimeout(this.upgradeTimer);window.removeEventListener('keydown',this.escape,true);this.deactivate();this.hint?.remove();this.rasterHost.remove();for(const c of this.cards.values()){c.texture?.destroy(true);c.detail?.texture.destroy(true);for(const url of c.urls)URL.revokeObjectURL(url);}this.cards.clear();}
}
