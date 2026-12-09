import { AlphaFilter, Application, Container, Graphics, GraphicsContext, Sprite, Text, Texture, Rectangle } from 'pixi.js';
import photoOff from '../../assets/icons/photo-off.svg?raw';
import 'pixi.js/unsafe-eval'; // CSP-safe uniform synchronizers; no eval is enabled.
import type { Board,Camera,Element,GridStyle,Media,Point,Rect } from '../lib/types';
import { fontFamily,DEFAULT_GRID_STYLE } from '../lib/types';
import { SpatialIndex,bounds,union,handles,world,hasBoundingBox,pointHandles,midHandles,bindable,connectorHandles,CONNECTOR_GAP,rotationHandle } from '../lib/geometry';
import { textLines,GRID_SIZE,GRID_STEP,type Guide,type TrailPoint } from '../lib/editor';
import { shape,color,radius,roundedRect,gridColors } from './shapes';
import { ImageTextures } from './textures';
import { DotGrid } from './dotGrid';
interface Node {container:Container;signature:string;e:Element;view?:Sprite;text?:Text;level?:number;textureKey?:string;lastSeen:number;mask?:Graphics;placeholder?:Graphics;revision:number;full?:Sprite;fade?:AlphaFilter;detail?:Sprite;gap?:Graphics;gapKey?:string;cropped?:{base:Texture;key:string;texture:Texture}}
/** Missing-image mark drawn over the canvas, like the native UI layer. */
interface Mark {icon:Graphics;label:Text;name:string;width:number}
let photoOffIcon:GraphicsContext|undefined;
const photoOffContext=()=>photoOffIcon??=new GraphicsContext().svg(photoOff.replace(/currentColor/g,'#ffffff'));
const linear=(e:Element)=>e.type==='line'||e.type==='arrow';
/** Label of each line/arrow: text bound to it (Excalidraw files) or a text sharing a two-element group with it (Board+ and MCP labels). */
export function arrowLabels(elements:readonly Element[]):Map<string,Element>{const out=new Map<string,Element>(),groups=new Map<string,Element[]>(),lines=new Set<string>();
  for(const e of elements)if(linear(e))lines.add(e.id);
  for(const e of elements){if(!linear(e)&&e.type!=='text')continue;if(e.type==='text'&&e.containerId){if(lines.has(e.containerId))out.set(e.containerId,e);continue;}
    for(const g of e.groupIds??[]){let l=groups.get(g);if(!l)groups.set(g,l=[]);l.push(e);}}
  for(const l of groups.values())if(l.length===2){const a=l.find(linear),t=l.find(v=>v.type==='text');if(a&&t&&!out.has(a.id))out.set(a.id,t);}
  return out;}
/** Outline of `label` (padded) in the local space of `line`'s node, where the line is cut like Excalidraw does under arrow labels. */
export function labelGap(line:Element,label:Element,pad=5):number[]{const a=line.angle??0,b=label.angle??0,cx=line.x+line.width/2,cy=line.y+line.height/2,tx=label.x+label.width/2,ty=label.y+label.height/2,w=label.width/2+pad,h=label.height/2+pad;
  return [[-w,-h],[w,-h],[w,h],[-w,h]].flatMap(([x,y])=>{const wx=tx+x*Math.cos(b)-y*Math.sin(b)-cx,wy=ty+x*Math.sin(b)+y*Math.cos(b)-cy;return [wx*Math.cos(-a)-wy*Math.sin(-a)+line.width/2,wx*Math.sin(-a)+wy*Math.cos(-a)+line.height/2];});}
/** Grid line sets at `zoom`: `every` grid cells, `skip` drops the lines a bolder set draws. See `drawGrid`. */
export function gridLayers(size:number,step:number,zoom:number,min=10):{every:number;bold:boolean;skip?:number}[]{
  const grow=step>1?step:5,showRegular=size*zoom>=min;let every=step>1?step:grow;while(size*every*zoom<min)every*=grow;
  const layers:{every:number;bold:boolean;skip?:number}[]=[];
  if(showRegular)layers.push({every:1,bold:false,skip:step>1?every:undefined});
  if(step>1||!showRegular)layers.push({every,bold:step>1});
  return layers;
}
/** Pixi 8 keeps a Graphics' own context when destroyed with options ({children:true}), and the renderer keeps its GPU data,
 *  so rebuilding a node (every pointer move while drawing) leaked the old geometry. Frees those contexts; the shared icon one stays. */
export function destroyNode(n:{container:Container;fade?:AlphaFilter}){const contexts:GraphicsContext[]=[];const walk=(o:Container)=>{if(o instanceof Graphics&&o.context!==photoOffIcon)contexts.push(o.context);for(const k of o.children)walk(k);};
  walk(n.container);n.container.destroy({children:true});for(const c of contexts)c.destroy();n.fade?.destroy();}
/** Dashed outline of a rounded rectangle, sampled along its perimeter. */
function dashedRoundRect(g:Graphics,x:number,y:number,w:number,h:number,r:number,dash:number,gap:number){
  r=Math.max(0,Math.min(r,w/2,h/2));const pts:Point[]=[],corner=(cx:number,cy:number,a0:number)=>{for(let i=0;i<=6;i++){const a=a0+i/6*Math.PI/2;pts.push([cx+Math.cos(a)*r,cy+Math.sin(a)*r]);}};
  corner(x+w-r,y+r,-Math.PI/2);corner(x+w-r,y+h-r,0);corner(x+r,y+h-r,Math.PI/2);corner(x+r,y+r,Math.PI);pts.push(pts[0]);
  let on=true,left=dash;for(let i=1;i<pts.length;i++){let [ax,ay]=pts[i-1];const [bx,by]=pts[i];let len=Math.hypot(bx-ax,by-ay);
    while(len>0){const step=Math.min(left,len),t=step/len,nx=ax+(bx-ax)*t,ny=ay+(by-ay)*t;if(on)g.moveTo(ax,ay).lineTo(nx,ny);ax=nx;ay=ny;len-=step;left-=step;if(left<=0){on=!on;left=on?dash:gap;}}}
}
/** `destroy(true)` also releases Pixi's global pools (batches...), which other live renderers (the next board's, prepared while
 *  this one is shown) still use: a destroyed batch handed out again threw "Cannot read properties of null (reading 'clear')". */
const KEEP_GLOBALS={removeView:true,releaseGlobalResources:false};
export interface FrameStats {cpuMs:number;visible:number;total:number;textureMB:number;pending:number}
export class BoardRenderer {
  /** GPU upload budget per frame: newly decoded image levels are swapped in a few at a time, so a burst of arrivals cannot stall one frame. */
  private labels=new Map<string,Element>();private labelsFor?:{board:Board;revision:number};
  private uploaded=new WeakSet<object>();private uploadBudget=0;
  app=new Application();world=new Container({isRenderGroup:true});grid=new Graphics();gridLayer=new Container();showGrid=true;gridStyle:GridStyle={...DEFAULT_GRID_STYLE};guides:Guide[]=[];selection=new Graphics();eraserTrail=new Graphics();erasing?:ReadonlySet<string>;trail?:TrailPoint[];marks=new Container();markCache=new Map<string,Mark>();nodes=new Map<string,Node>();index=new SpatialIndex();textures=new ImageTextures();
  board?:Board;camera:Camera={x:0,y:0,zoom:1};media:Record<string,Media>={};visible:Element[]=[];file='';
  selected=new Set<string>();box?:Rect;lasso?:Point[];cropping?:string;editing?:string;onFrame=(_s:FrameStats)=>{};onVisible=(_e:Element[])=>{};
  raf=0;disposed=false;ready=false;dirty=true;revision=-1;observer?:ResizeObserver;
  width=1;height=1;dpr=devicePixelRatio;frameHook?:()=>boolean;lastStats:FrameStats={cpuMs:0,visible:0,total:0,textureMB:0,pending:0};
  noteTexture?: (e:Element,scale:number)=>{texture:Texture;scale:number;stretch?:boolean;live?:boolean;detail?:{texture:Texture;rect:Rect;scale:number}}|undefined;
  linkRects:{rect:Rect;e:Element}[]=[];
  initialization?:Promise<void>;prepared=false;firstDrawMs?:number;firstDrawAt?:number;sceneBuildMs?:number;sceneRenderMs?:number;
  cameraChangedAt=0;previousCamera?:Camera;settleTimer?:ReturnType<typeof setTimeout>;
  linkAt(p:Point){return [...this.linkRects].reverse().find(v=>p[0]>=v.rect[0]&&p[1]>=v.rect[1]&&p[0]<=v.rect[2]&&p[1]<=v.rect[3])?.e;}
  prepare(){
    this.initialization??=this.app.init({width:1,height:1,resolution:this.dpr,autoDensity:true,preference:'webgl',antialias:true,autoStart:false,sharedTicker:false,backgroundAlpha:1,powerPreference:'high-performance',eventMode:'none'}).then(()=>{
      if(this.disposed)this.app.destroy(KEEP_GLOBALS,{children:true});
      else {
        // Compile the shared graphics pipeline while the board/font requests are in flight.
        const warmup=new Graphics().rect(0,0,1,1).fill('#fff');
        this.app.stage.addChild(warmup);this.app.render();this.app.stage.removeChild(warmup);warmup.destroy();
        this.prepared=true;
      }
    });
    return this.initialization;
  }
  async init(host:HTMLElement,width?:number,height?:number){
    if(this.ready&&!width){this.attach(host);return;}
    this.width=width??host.clientWidth;this.height=height??host.clientHeight;
    await this.prepare();
    if(this.disposed)return;
    this.app.renderer.resize(this.width,this.height,this.dpr);
    host.appendChild(this.app.canvas);this.eraserTrail.filters=[new AlphaFilter({alpha:.2})];this.gridLayer.addChild(this.dots.mesh,this.grid);this.app.stage.addChild(this.gridLayer,this.world,this.marks,this.selection,this.eraserTrail);this.world.sortableChildren=true;this.ready=true;
    if(!width)this.observe(host);
    this.app.canvas.addEventListener('webglcontextrestored',()=>this.invalidate());this.invalidate();
  }
  setBoard(file:string,board:Board,media:Record<string,Media>){this.clearNodes();this.file=file;this.board=board;this.camera={...board.camera};this.media=media;this.index.rebuild(board.elements);this.revision=-1;this.invalidate();}
  sync(board:Board,revision:number,changedIds?:ReadonlySet<string>,byId?:ReadonlyMap<string,Element>){
    this.board=board;
    if(this.revision!==revision){
      const previousRevision=this.revision;
      this.revision=revision;
      if(changedIds){
        this.index.update(changedIds,byId??new Map(board.elements.map(element=>[element.id,element])));
        for(const [id,node] of this.nodes)if(node.revision===previousRevision&&!changedIds.has(id))node.revision=revision;
      }else{
        this.index.rebuild(board.elements);
        const ids=new Set(board.elements.map(element=>element.id));
        for(const [id,node] of this.nodes)if(!ids.has(id)){destroyNode(node);this.nodes.delete(id);}
      }
    }
    this.invalidate();
  }
  viewRect():Rect{return [this.camera.x,this.camera.y,this.camera.x+this.width/this.camera.zoom,this.camera.y+this.height/this.camera.zoom];}
  screen(p:Point):Point{return [(p[0]-this.camera.x)*this.camera.zoom,(p[1]-this.camera.y)*this.camera.zoom];}
  worldPoint(p:Point):Point{return [p[0]/this.camera.zoom+this.camera.x,p[1]/this.camera.zoom+this.camera.y];}
  zoomAt(zoom:number,p:Point=[this.width/2,this.height/2]){const anchor=this.worldPoint(p);this.camera.zoom=Math.max(.01,Math.min(30,zoom));this.camera.x=anchor[0]-p[0]/this.camera.zoom;this.camera.y=anchor[1]-p[1]/this.camera.zoom;this.invalidate();}
  /** Frames `rect` (default: the whole board), Excalidraw zoom to fit / zoom to selection. */
  /** `min` is the lowest zoom (the editor's 1%; thumbnails pass 0 so a huge board still fits whole). */
  fit(rect?:Rect,max=4,min=.01){const b=rect??this.board?.elements.map(bounds).reduce<Rect|undefined>((a,b)=>a?union(a,b):b,undefined);if(!b)return;const pad=70,z=Math.max(min,Math.min((this.width-pad*2)/Math.max(1,b[2]-b[0]),(this.height-pad*2)/Math.max(1,b[3]-b[1]),max))||.01;this.camera={x:(b[0]+b[2])/2-this.width/(2*z),y:(b[1]+b[3])/2-this.height/(2*z),zoom:z};this.invalidate();}
  invalidate(){this.dirty=true;if(!this.raf&&!this.disposed)this.raf=requestAnimationFrame(()=>{this.raf=0;this.draw();});}
  draw(){if(!this.ready||this.disposed||!this.board)return;const start=performance.now(),keep=this.frameHook?.()??false;if(!this.dirty&&!keep)return;this.dirty=false;this.uploadBudget=12*1048576;
    const board=this.board,dark=true;
    if(!this.previousCamera||this.previousCamera.x!==this.camera.x||this.previousCamera.y!==this.camera.y||this.previousCamera.zoom!==this.camera.zoom){this.cameraChangedAt=start;this.previousCamera={...this.camera};}
    const moving=start-this.cameraChangedAt<180;if(moving)this.settleTimer??=setTimeout(()=>{this.settleTimer=undefined;this.invalidate();},200);
    this.app.renderer.background.color=color(board.background,dark);this.world.position.set(-this.camera.x*this.camera.zoom,-this.camera.y*this.camera.zoom);this.world.scale.set(this.camera.zoom);
    const items=this.index.visible(this.viewRect()),active=new Set<string>();this.visible=items.map(v=>v.e);
    if(this.labelsFor?.board!==board||this.labelsFor.revision!==this.revision){this.labels=arrowLabels(board.elements);this.labelsFor={board,revision:this.revision};}
    const visibleIds=new Set(items.map(v=>v.e.id));for(const [id,n] of this.nodes)if(!visibleIds.has(id))n.container.visible=false;
    // Tessellation is cached in WebGL buffers; ordinary pan/zoom only changes transforms.
    for(const {e,z} of items){let n=this.nodes.get(e.id);
      const signature=n?.revision===this.revision?n.signature:JSON.stringify([e.type,e.width,e.height,e.strokeColor,e.backgroundColor,e.fillStyle,e.strokeWidth,e.strokeStyle,e.roughness,e.roundness,e.points,e.pressures,e.simulatePressure,e.strokeOptions,e.seed,e.text,e.fontSize,e.fontFamily,e.textAlign,e.lineHeight,e.wrapText,e.startArrowhead,e.endArrowhead,e.elbowed,e.polygon,board.theme,this.media[e.id]?.missing]);
      if(!n||n.signature!==signature){if(n)destroyNode(n);const container=new Container();n={container,signature,e,lastSeen:performance.now(),revision:this.revision};this.nodes.set(e.id,n);this.world.addChild(container);
        if(e.type==='image'||e.type==='embeddable'){// Native placeholders: translucent grey while loading, almost clear when the file is missing.
          // Rounded cards clip everything (placeholder and note texture) to the stroke's own path; images use a circular roundRect like Excalidraw.
          const r=radius(e,Math.min(e.width,e.height)),outline=()=>{const g=new Graphics();return r?(e.type==='embeddable'?g.path(roundedRect(e.width,e.height,r)):g.roundRect(0,0,e.width,e.height,r)):g.rect(0,0,e.width,e.height);};
          const placeholder=e.type==='embeddable'?outline().fill('#1e1e2e'):outline().fill(this.media[e.id]?.missing?{color:'#c6c6c6',alpha:18/255}:{color:'#aaaaaa',alpha:90/255});container.addChild(placeholder);n.placeholder=placeholder;n.view=new Sprite(Texture.EMPTY);if(e.type==='embeddable')n.view.roundPixels=true;container.addChild(n.view);
          if(r){const mask=outline().fill('#fff');container.addChild(mask);n.view.mask=mask;n.mask=mask;}
          // Like Excalidraw: the embed outline is the element's own stroke (color, width, style, sloppiness and corners).
          if(e.type==='embeddable'){container.addChild(shape({...e,type:'rectangle',backgroundColor:'transparent'},dark,board.background));}
        }else if(e.type==='text'){const lines=textLines(e),text=new Text({text:lines.join('\n'),resolution:Math.min(4,Math.max(1,this.camera.zoom*this.dpr)),style:{fontFamily:fontFamily(e.fontFamily),fontSize:e.fontSize??20,fill:color(e.strokeColor,dark),align:(e.textAlign??'left') as 'left'|'center'|'right',lineHeight:(e.fontSize??20)*(e.lineHeight??1.25),padding:3}});const anchor=e.textAlign==='center'?.5:e.textAlign==='right'?1:0;text.anchor.x=anchor;text.x=e.width*anchor;text.roundPixels=true;n.text=text;container.addChild(text);
        }else{container.addChild(shape(e,dark,board.background));if(e.type==='frame'){const label=new Text({text:e.name??'Frame',style:{fontFamily:'Nunito',fontSize:14,fill:'#999'}});label.y=-21;container.addChild(label);}}
      }
      n.e=e;n.revision=this.revision;n.lastSeen=performance.now();const c=n.container;c.visible=e.id!==this.editing;c.zIndex=z;const alpha=(e.opacity??100)/100*(this.erasing&&(this.erasing.has(e.id)||(!!e.containerId&&this.erasing.has(e.containerId)))?.2:1);
      // A pen stroke is built from overlapping pieces, so a translucent one is faded as a whole (Excalidraw draws each element with one globalAlpha).
      if(e.type==='freedraw'&&alpha<1){n.fade??=new AlphaFilter();n.fade.alpha=alpha;if(c.filters?.[0]!==n.fade)c.filters=[n.fade];c.alpha=1;}else{if(n.fade&&c.filters?.length)c.filters=null;c.alpha=alpha;}c.pivot.set(e.width/2,e.height/2);c.position.set(e.x+e.width/2,e.y+e.height/2);c.rotation=e.angle??0;
      if(n.text){// Like Excalidraw, text is always drawn, however small (no placeholder bars when zoomed out).
        // While the camera moves a coarse power-of-two raster is reused; at rest the glyphs are re-rasterized at the exact screen scale,
        // like Excalidraw's canvas text (a larger raster minified by the GPU looks pixelated).
        const screenScale=this.camera.zoom*this.dpr,exact=Math.min(4,Math.max(.25,screenScale)),desired=Math.min(4,Math.max(.5,2**Math.ceil(Math.log2(screenScale))));
        {if(moving){if(n.text.resolution<screenScale*.75||n.text.resolution>desired*2)n.text.resolution=desired;}else if(Math.abs(n.text.resolution/exact-1)>.002)n.text.resolution=exact;}}
      if(linear(e))this.gap(e,n);
      if(e.type==='image')this.image(e,n,active);
      if(e.type==='embeddable'&&n.view){const note=this.noteTexture?.(e,this.camera.zoom*this.dpr);// Texels map 1:1 to device pixels at the raster's scale (roundPixels snaps the quad to the pixel grid).
        n.view.visible=!note?.live;if(note){n.view.texture=note.texture;// A raster of an older size (mid-resize) is stretched to the element until the new one is ready.
          n.view.width=note.stretch?e.width:note.texture.width/note.scale;n.view.height=note.stretch?e.height:note.texture.height/note.scale;}else{if(n.view.texture.destroyed)n.view.texture=Texture.EMPTY;n.view.width=e.width;n.view.height=e.height;}
        // Zoomed in past the whole-note raster: the visible part, rasterized at the screen scale, drawn over it.
        const d=note?.detail;if(d&&!n.detail){n.detail=new Sprite(Texture.EMPTY);n.detail.roundPixels=true;n.container.addChildAt(n.detail,n.container.getChildIndex(n.view)+1);}
        if(n.detail){n.detail.visible=!!d&&!note?.live;if(d){n.detail.texture=d.texture;n.detail.position.set(d.rect[0],d.rect[1]);n.detail.width=d.texture.width/d.scale;n.detail.height=d.texture.height/d.scale;}else if(n.detail.texture.destroyed)n.detail.texture=Texture.EMPTY;}}
    }
    this.textures.trim(active);
    this.drawGrid();this.selection.clear();this.drawSelection();const fading=this.drawTrail();const renderStart=performance.now();this.app.render();
    if(this.firstDrawAt===undefined){this.sceneBuildMs=renderStart-start;this.sceneRenderMs=performance.now()-renderStart;}
    if(this.firstDrawAt===undefined){this.firstDrawAt=performance.now();this.firstDrawMs=this.firstDrawAt-start;}
    this.lastStats={cpuMs:performance.now()-start,visible:items.length,total:board.elements.length,textureMB:this.textures.bytes/1048576,pending:this.textures.pending.size};this.onFrame(this.lastStats);this.onVisible(this.visible);
    if(keep||fading)this.invalidate();
  }
  /** Cuts the line under its label (an inverse stencil mask), so the text never sits on the stroke. */
  private gap(e:Element,n:Node){const t=this.labels.get(e.id),key=t?.text?.trim()?JSON.stringify([t.x,t.y,t.width,t.height,t.angle,e.x,e.y,e.width,e.height,e.angle]):'';if(n.gapKey===key)return;n.gapKey=key;
    if(n.gap){n.container.mask=null;n.gap.destroy();n.gap=undefined;}if(!t||!key)return;
    const g=new Graphics().poly(labelGap(e,t)).fill('#fff');n.container.addChild(g);n.container.setMask({mask:g,inverse:true});n.gap=g;}
  image(e:Element,n:Node,active:Set<string>){const m=this.media[e.id];if(!m||m.missing||!n.view)return;
    if(n.view.texture.destroyed||n.cropped?.base.destroyed){n.view.texture=Texture.EMPTY;n.cropped=undefined;}
    // `crop` is in the image's natural pixels; the whole image is loaded and the sprite shows only that part.
    const c=e.crop,sx=c?m.width/Math.max(1,c.naturalWidth):1,sy=c?m.height/Math.max(1,c.naturalHeight):1,cw=c?c.width*sx:m.width,ch=c?c.height*sy:m.height;
    const ratio=Math.min(cw/Math.max(1,e.width*this.camera.zoom*this.dpr),ch/Math.max(1,e.height*this.camera.zoom*this.dpr)),maxLevel=Math.max(0,Math.ceil(Math.log2(Math.max(m.width,m.height)/16)));
    const level=Math.min(maxLevel,Math.max(0,Math.floor(Math.log2(ratio)),Math.ceil(Math.log2(Math.max(m.width,m.height)/4096))));
    const key=`${m.key}:${level}`,coarse=Math.max(level,Math.ceil(Math.log2(Math.max(m.width,m.height)/256))),coarseKey=`${m.key}:${coarse}`;
    active.add(key);active.add(coarseKey);let tex=this.textures.get(key);if(!tex)tex=this.textures.get(coarseKey);
    let shown=tex;
    if(tex&&c){const f=tex.source.width/m.width,frame=new Rectangle(Math.max(0,c.x*sx*f),Math.max(0,c.y*sy*f),Math.max(1,Math.min(tex.source.width,cw*f)),Math.max(1,Math.min(tex.source.height,ch*f))),cropKey=`${frame.x},${frame.y},${frame.width},${frame.height}`;
      if(n.cropped?.base!==tex||n.cropped.key!==cropKey){const previous=n.cropped?.texture;n.cropped={base:tex,key:cropKey,texture:new Texture({source:tex.source,frame})};if(previous&&n.view.texture!==previous)previous.destroy(false);}
      shown=n.cropped.texture;}
    // While refining, retain the previous texture, so images never flash on zoom.
    if(shown&&n.view.texture!==shown&&!this.uploaded.has(shown.source)){const cost=shown.source.pixelWidth*shown.source.pixelHeight*4;
      if(cost>this.uploadBudget&&this.uploadBudget<12*1048576){shown=undefined;this.invalidate();}else{this.uploadBudget-=cost;this.uploaded.add(shown.source);}}
    if(shown&&n.view.texture!==shown){const old=n.view.texture;n.view.texture=shown;if(old!==tex&&old!==n.cropped?.texture&&old!==Texture.EMPTY&&!this.textures.owns(old))old.destroy(false);}
    if(n.placeholder)n.placeholder.visible=n.view.texture===Texture.EMPTY;
    if(n.textureKey)active.add(n.textureKey);if(tex)n.textureKey=this.textures.cache.has(key)?key:coarseKey;
    n.view.width=e.width;n.view.height=e.height;n.view.scale.x=Math.abs(n.view.scale.x)*(e.scale?.[0]??1);n.view.scale.y=Math.abs(n.view.scale.y)*(e.scale?.[1]??1);n.view.x=(e.scale?.[0]??1)<0?e.width:0;n.view.y=(e.scale?.[1]??1)<0?e.height:0;
    // Crop mode (Excalidraw): the rest of the image shows faded around the crop.
    if(this.cropping===e.id&&tex){const nw=c?c.naturalWidth:m.width,nh=c?c.naturalHeight:m.height,kx=e.width/(c?c.width:nw),ky=e.height/(c?c.height:nh),W=nw*kx,H=nh*ky,X=-(c?c.x:0)*kx,Y=-(c?c.y:0)*ky;
      if(!n.full){n.full=new Sprite(tex);n.full.alpha=.35;n.container.addChildAt(n.full,0);}
      const full=n.full,fx=(e.scale?.[0]??1)<0,fy=(e.scale?.[1]??1)<0;full.texture=tex;full.visible=true;full.width=W;full.height=H;
      full.scale.x=Math.abs(full.scale.x)*(fx?-1:1);full.scale.y=Math.abs(full.scale.y)*(fy?-1:1);full.x=fx?e.width-X:X;full.y=fy?e.height-Y:Y;}
    else if(n.full)n.full.visible=false;
    const needed=()=>!this.disposed&&n.container.visible&&this.nodes.get(e.id)===n;
    if(!tex&&coarse!==level)this.textures.request(coarseKey,this.file,e.id,coarse,needed,()=>this.invalidate());
    else this.textures.request(key,this.file,e.id,level,needed,()=>this.invalidate());
  }
  /** Excalidraw eraser trail (dark theme): white at 20%, 5 px head, the last 10 points taper and each fades within 200 ms. Returns whether it is still fading. */
  drawTrail():boolean{const g=this.eraserTrail;g.clear();const trail=this.trail;if(!trail?.length)return false;const now=performance.now(),ease=(x:number)=>1-Math.pow(1-x,4),n=trail.length;
    const pts:Point[]=[];for(const {p} of trail){const q=this.screen(p),last=pts.at(-1);pts.push(last?[last[0]+(q[0]-last[0])*.8,last[1]+(q[1]-last[1])*.8]:q);}
    const r=pts.map((_,i)=>i===n-1?5:5*Math.min(ease((10-Math.min(10,n-i))/10),ease(Math.max(0,1-(now-trail[i].t)/200))));
    for(let i=0;i<n;i++){if(r[i]>.1)g.circle(pts[i][0],pts[i][1],r[i]);if(i>0&&(r[i]>.1||r[i-1]>.1)){const a=pts[i-1],b=pts[i],d=Math.hypot(b[0]-a[0],b[1]-a[1])||1,nx=-(b[1]-a[1])/d,ny=(b[0]-a[0])/d;
      g.poly([a[0]+nx*r[i-1],a[1]+ny*r[i-1],b[0]+nx*r[i],b[1]+ny*r[i],b[0]-nx*r[i],b[1]-ny*r[i],a[0]-nx*r[i-1],a[1]-ny*r[i-1]]);}}
    g.fill(0xffffff);return trail.some((v,i)=>i<n-1&&now-v.t<220);}
  drawSelection(){const g=this.selection,z=this.camera.zoom,b=this.board?.elements.filter(e=>this.selected.has(e.id)).map(bounds).reduce<Rect|undefined>((a,b)=>a?union(a,b):b,undefined);
    this.linkRects=[];this.drawMarks(g);
    for(const e of this.visible){if(!e.link)continue;const b=bounds(e);if(Math.max(b[2]-b[0],b[3]-b[1])*z<36)continue;const corner=this.screen(world(e,[e.width,0])),x=e.points?corner[0]+4:corner[0]-25,y=e.points?corner[1]-24:corner[1]+5;this.linkRects.push({rect:[x,y,x+20,y+20],e});
      g.roundRect(x,y,20,20,5).fill({color:'#252525',alpha:.85});g.moveTo(x+8,y+12).lineTo(x+12,y+8).stroke({color:'#1971c2',width:1.6});g.moveTo(x+8,y+8).bezierCurveTo(x+8,y+4,x+17,y+4,x+15,y+9).lineTo(x+13,y+11).stroke({color:'#1971c2',width:1.6});g.moveTo(x+12,y+12).bezierCurveTo(x+12,y+16,x+3,y+16,x+5,y+11).lineTo(x+7,y+9).stroke({color:'#1971c2',width:1.6});}
    const cropped=this.cropping?this.board?.elements.find(e=>e.id===this.cropping):undefined;
    if(cropped){const corners=([[0,0],[cropped.width,0],[cropped.width,cropped.height],[0,cropped.height]] as Point[]).map(q=>this.screen(world(cropped,q)));
      g.poly(corners.flat(),true).stroke({color:'#a5a0ff',width:1});for(const h of handles([0,0,cropped.width,cropped.height])){const p=this.screen(world(cropped,h));g.roundRect(p[0]-3.5,p[1]-3.5,7,7,1).fill('#fff').stroke({color:'#6965db',width:1});}}
    if(b&&!cropped){const els=this.board?.elements.filter(e=>this.selected.has(e.id))??[],locked=els.some(e=>e.locked);
      if(hasBoundingBox(els)){const p=this.screen([b[0],b[1]]),w=(b[2]-b[0])*z,h=(b[3]-b[1])*z;g.rect(...p,w,h).stroke({color:'#a5a0ff',width:1});if(!locked){for(const h of handles(b)){const p=this.screen(h);g.roundRect(p[0]-3.5,p[1]-3.5,7,7,1).fill('#fff').stroke({color:'#6965db',width:1});}this.rotationIcon(g,this.screen(rotationHandle(b,z)));}}
      // Excalidraw renderLinearPointHandles, dark theme: points (r 5, #121212 at 90% ringed #928ffb) and segment midpoints (#6c55ac at 70%, no ring).
      const e=els.length===1&&!locked?els[0]:undefined;
      if(e){for(const h of pointHandles(e))g.circle(...this.screen(h.p),5).fill({color:'#121212',alpha:.9}).stroke({color:'#928ffb',width:1});
        for(const h of midHandles(e,z))g.circle(...this.screen(h.p),5).fill({color:'#6c55ac',alpha:.7});}}
    // Connector dots: one outside the middle of each side of a lone unlocked element; dragging one draws an attached arrow.
    const one=this.selected.size===1&&!cropped?this.board?.elements.find(e=>this.selected.has(e.id)):undefined;
    if(one&&!one.locked&&bindable(one))connectorHandles(one,CONNECTOR_GAP/z).forEach((h,i)=>{const on=i===this.connectorHover;g.circle(...this.screen(h.p),on?6:4.5).fill('#6965db').stroke({color:'#fff',width:1.5});});
    const hint=this.connectHint,target=hint&&this.board?.elements.find(e=>e.id===hint.id);
    if(hint&&target)connectorHandles(target,0).forEach((h,i)=>{const on=i===hint.side;g.circle(...this.screen(h.anchor),on?6:4.5).fill('#6965db').stroke({color:'#fff',width:1.5});});
    if(this.lasso&&this.lasso.length>1){const pts=this.lasso.map(q=>this.screen(q)).flat();g.poly(pts,true).fill({color:'#6965db',alpha:.08});g.moveTo(pts[0],pts[1]);for(let i=2;i<pts.length;i+=2)g.lineTo(pts[i],pts[i+1]);g.stroke({color:'#6965db',width:1});}
    if(this.box){const p=this.screen([this.box[0],this.box[1]]);g.rect(...p,(this.box[2]-this.box[0])*z,(this.box[3]-this.box[1])*z).fill({color:'#6965db',alpha:.1}).stroke({color:'#6965db',width:1});}
    // Excalidraw snap lines (dark theme): 1 px line through the aligned points, a small cross on each point.
    if(this.guides.length){const snap='#ff6b6b';
      for(const guide of this.guides){g.moveTo(...this.screen(guide.a)).lineTo(...this.screen(guide.b));
        for(const point of guide.points){const [x,y]=this.screen(point);g.moveTo(x-3,y-3).lineTo(x+3,y+3).moveTo(x+3,y-3).lineTo(x-3,y+3);}}
      g.stroke({color:snap,width:1});}
  }
  /** Excalidraw grid: a line every `gridSize`, a bold one every `gridStep`; the regular lines hide when closer than 10 px, the bold ones always show.
   *  Past Excalidraw's 10% minimum zoom the bold spacing grows by the step (x5 with no bold lines), so the grid thins out instead of vanishing. */
  drawGrid(){const g=this.grid,b=this.board,st=this.gridStyle,on=this.showGrid&&!!b?.gridModeEnabled&&st.opacity>0;
    if(this.ready)this.dots.mesh.visible=on&&st.style==='dots';g.clear();if(!on||!b)return;
    const size=b.gridSize||GRID_SIZE,step=b.gridStep||GRID_STEP,z=this.camera.zoom,{regular,bold,alpha}=gridColors(b.background,st.opacity);
    if(st.style==='dots'){this.dots.update({x:this.camera.x,y:this.camera.y,zoom:z,width:this.width,height:this.height,dpr:this.dpr,size,step,regular,bold,alpha});return;}
    for(const l of gridLayers(size,step,z)){const gap=size*l.every;let any=false;
      for(let n=Math.ceil(this.camera.x/gap);(n*gap-this.camera.x)*z<=this.width;n++){if(l.skip&&(n*l.every)%l.skip===0)continue;const s=Math.round((n*gap-this.camera.x)*z)+.5;g.moveTo(s,0).lineTo(s,this.height);any=true;}
      for(let n=Math.ceil(this.camera.y/gap);(n*gap-this.camera.y)*z<=this.height;n++){if(l.skip&&(n*l.every)%l.skip===0)continue;const s=Math.round((n*gap-this.camera.y)*z)+.5;g.moveTo(0,s).lineTo(this.width,s);any=true;}
      if(any)g.stroke({color:l.bold?bold:regular,alpha,width:1});}
  }
  /** Dot grid: a dot on each grid crossing (larger on the bold ones), drawn by a shader; see `DotGrid`. */
  private dots=new DotGrid();
  /** Connector dot under the pointer (index into `connectorHandles`), drawn larger. */
  connectorHover?:number;
  /** Element and side a dragged connector end will attach to: its four side middles are shown, the chosen one filled. */
  connectHint?:{id:string;side:number};
  /** Rotation handle, like Miro's: a white circular arrow (open at the top right, head at its end) with a dark halo for any background. */
  private rotationIcon(g:Graphics,[x,y]:Point){const r=6,a0=-Math.PI*.3,a1=a0+Math.PI*1.55,tip:Point=[x+r*Math.cos(a1),y+r*Math.sin(a1)];
    const t:Point=[-Math.sin(a1),Math.cos(a1)],n:Point=[Math.cos(a1),Math.sin(a1)],head=[tip[0]+t[0]*3.5,tip[1]+t[1]*3.5,tip[0]+n[0]*3.2,tip[1]+n[1]*3.2,tip[0]-n[0]*3.2,tip[1]-n[1]*3.2];
    for(const [width,color] of [[4,'#000'],[1.6,'#fff']] as const){g.moveTo(x+r*Math.cos(a0),y+r*Math.sin(a0)).arc(x,y,r,a0,a1).stroke({color,width,alpha:color==='#000'?.45:1,cap:'round'});}
    g.poly(head).fill('#fff').stroke({color:'#000',width:1,alpha:.45});}
  /** Missing images: dashed outline, icon and file name, as the native canvas marks. */
  drawMarks(g:Graphics){const z=this.camera.zoom,dark=true,tint=dark?0xffffff:0x000000,alpha=92/255,seen=new Set<string>();
    for(const e of this.visible){if(e.type!=='image'||!this.media[e.id]?.missing)continue;const b=bounds(e),[x,y]=this.screen([b[0],b[1]]),w=(b[2]-b[0])*z,h=(b[3]-b[1])*z;if(w<24||h<24)continue;
      dashedRoundRect(g,x+1,y+1,w-2,h-2,8,6,4);g.stroke({color:tint,alpha,width:1.2});
      const side=Math.max(14,Math.min(40,Math.min(w,h)*.22)),named=h>side+40&&w>70,cx=x+w/2,cy=y+h/2-(named?10:0);
      let m=this.markCache.get(e.id);if(!m){const ref=e.imageId?this.board?.images[e.imageId]:undefined,raw=String(ref?.link||ref?.path||e.imageId||'');
        const name=raw.split(/[\\/]/).at(-1)!.replace(/^\[\[|\]\]$/g,'');
        m={icon:new Graphics(photoOffContext()),name,label:new Text({text:name,style:{fontFamily:'Segoe UI',fontSize:11.5,fill:'#ffffff'},resolution:this.dpr}),width:-1};this.markCache.set(e.id,m);this.marks.addChild(m.icon,m.label);}
      seen.add(e.id);m.icon.visible=true;m.icon.tint=tint;m.icon.alpha=alpha;m.icon.scale.set(side/24);m.icon.position.set(cx-side/2,cy-side/2);
      m.label.visible=named;if(named){if(m.width!==w){m.width=w;let text=m.name;m.label.text=text;while(m.label.width>w-16&&text.length>1){text=text.slice(0,-1);m.label.text=text+'…';}}
        m.label.tint=tint;m.label.alpha=alpha;m.label.position.set(Math.round(cx-m.label.width/2),Math.round(cy+side/2+8));}}
    for(const [id,m] of this.markCache)if(!seen.has(id)){m.icon.visible=false;m.label.visible=false;}
  }
  /** Eyedropper: the color shown at screen point `p` (scene only, over the canvas background). */
  pick(p:Point):string{this.draw();this.selection.visible=this.marks.visible=this.gridLayer.visible=false;
    let px:Uint8ClampedArray|Uint8Array;try{px=this.app.renderer.extract.pixels({target:this.app.stage,frame:new Rectangle(Math.floor(p[0]),Math.floor(p[1]),1,1),resolution:1}).pixels;}finally{this.selection.visible=this.marks.visible=this.gridLayer.visible=true;}
    const bg=color(this.board?.background??'#ffffff',true),base=[1,3,5].map(i=>parseInt(bg.slice(i,i+2),16)),a=px[3]/255;
    // Extracted pixels are premultiplied: add the background behind what is not opaque.
    return '#'+[0,1,2].map(i=>Math.round(Math.min(255,px[i]+base[i]*(1-a))).toString(16).padStart(2,'0')).join('');}
  /** `overlay=false` renders the scene only, like the native `--render`. */
  async capture(overlay=true):Promise<Blob>{this.draw();this.selection.visible=this.marks.visible=this.gridLayer.visible=overlay;const canvas=this.app.renderer.extract.canvas({target:this.app.stage,frame:new Rectangle(0,0,this.width,this.height),resolution:1,clearColor:this.app.renderer.background.color});this.selection.visible=this.marks.visible=this.gridLayer.visible=true;return new Promise((resolve,reject)=>{(canvas as HTMLCanvasElement).toBlob(b=>b?resolve(b):reject(Error('Capture failed')),'image/png');});}
  clearNodes(){for(const n of this.nodes.values())destroyNode(n);this.nodes.clear();this.marks.removeChildren().forEach(c=>c.destroy());this.markCache.clear();this.textures.dispose();this.textures=new ImageTextures();}
  private observe(host:HTMLElement){this.observer?.disconnect();this.observer=new ResizeObserver(()=>{this.width=host.clientWidth;this.height=host.clientHeight;this.dpr=devicePixelRatio;this.app.renderer.resize(this.width,this.height,this.dpr);this.invalidate();});this.observer.observe(host);}
  /** A background tab keeps its renderer (scene, textures, camera): `detach` takes the canvas out of the page and stops drawing, `attach` puts it back. */
  detach(){if(this.disposed)return;cancelAnimationFrame(this.raf);this.raf=0;clearTimeout(this.settleTimer);this.settleTimer=undefined;this.observer?.disconnect();this.observer=undefined;if(this.ready)this.app.canvas.remove();}
  attach(host:HTMLElement){this.width=host.clientWidth;this.height=host.clientHeight;this.dpr=devicePixelRatio;this.app.renderer.resize(this.width,this.height,this.dpr);host.appendChild(this.app.canvas);this.observe(host);this.dirty=true;this.invalidate();}
  dispose(){if(this.disposed)return;this.disposed=true;cancelAnimationFrame(this.raf);clearTimeout(this.settleTimer);this.observer?.disconnect();this.clearNodes();if(this.prepared)this.app.destroy(KEEP_GLOBALS,{children:true});}
}
