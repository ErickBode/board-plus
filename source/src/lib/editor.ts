import { clone, newElement, uid, fontFamily, type Board, type Element, type Kind, type Tool, type Point, type Rect, type StoredImage } from './types';
import { SpatialIndex, bounds, union, contains, handles, distance, segDist, local, world, rotate, normalizePoints, hit as hitElement, hasBoundingBox, pointHandles, midHandles, routeElbow, sideHeading, bindable, connectorHandles, CONNECTOR_GAP, routeCurve, sideNormal, nearestSide, rotationHandle } from './geometry';
export interface Mods {shift:boolean;alt:boolean;ctrl?:boolean}
/** Excalidraw snap line: from `a` to `b`, with a cross on each aligned point. */
export interface Guide {a:Point;b:Point;points:Point[]}
export const GRID_SIZE=20,GRID_STEP=5;
type Gesture = {type:'move';start:Point} | {type:'box';start:Point;end:Point;base:Set<string>} |
  {type:'resize';i:number;bounds:Rect} | {type:'rotate';start:number;center:Point} |
  {type:'draw';id:string;start:Point;origin:Point;connector?:string} | {type:'point';id:string;i:number} | {type:'bend';id:string} | {type:'segment';id:string;i:number;start:Point;route:Point[]} | {type:'erase';trail:TrailPoint[];pending:Set<string>} |
  {type:'lasso';points:Point[];base:Set<string>;hits?:Set<string>} | {type:'crop';id:string;i:number} | {type:'cropPan';id:string;start:Point};
/** Eraser path point (world) and when it was added, for Excalidraw's fading eraser trail. */
export interface TrailPoint {p:Point;t:number}
export type AlignEdge='left'|'hcenter'|'right'|'top'|'vcenter'|'bottom';
/** Even-odd test: is `p` inside the closed polygon `poly`? */
function inPolygon(p:Point,poly:Point[]){let inside=false;for(let i=0,j=poly.length-1;i<poly.length;j=i++){const [xi,yi]=poly[i],[xj,yj]=poly[j];if((yi>p[1])!==(yj>p[1])&&p[0]<(xj-xi)*(p[1]-yi)/(yj-yi)+xi)inside=!inside;}return inside;}
const shapes=(e:Element)=>['rectangle','ellipse','diamond'].includes(e.type);
const linear=(e:Element)=>['line','arrow'].includes(e.type);
const styleKeys=['strokeColor','backgroundColor','fillStyle','strokeWidth','strokeStyle','roughness','opacity','roundness','fontFamily','fontSize','textAlign','startArrowhead','endArrowhead'] as const;
const textKeys:readonly (keyof Element)[]=['fontFamily','fontSize','textAlign'];
const pick=(e:Element,keys:readonly (keyof Element)[])=>Object.fromEntries(keys.filter(k=>e[k]!==undefined).map(k=>[k,clone(e[k])])) as Partial<Element>;
/** Excalidraw Copy styles: one clipboard for the whole app, so styles also paste into another board. */
/** Deep equality of JSON-like values (a missing key equals an undefined one, as in the saved JSON). */
export function same(a:unknown,b:unknown):boolean{if(a===b)return true;if(typeof a!=='object'||typeof b!=='object'||!a||!b)return false;
  if(Array.isArray(a)){if(!Array.isArray(b)||a.length!==b.length)return false;for(let i=0;i<a.length;i++)if(!same(a[i],b[i]))return false;return true;}if(Array.isArray(b))return false;
  const x=a as Record<string,unknown>,y=b as Record<string,unknown>;for(const k in x)if(!same(x[k],y[k]))return false;for(const k in y)if(!(k in x)&&y[k]!==undefined)return false;return true;}
const sameBoard=(a:Board,b:Board)=>{if(a.elements.length!==b.elements.length)return false;for(let i=0;i<a.elements.length;i++)if(!same(a.elements[i],b.elements[i]))return false;
  const {elements:_a,...ra}=a,{elements:_b,...rb}=b;return same(ra,rb);};
let copiedStyle:{shape:Partial<Element>;text?:Partial<Element>;type:Kind}|undefined;
export class Editor {
  selected=new Set<string>();defaults=newElement('rectangle',[0,0]);lockedTool=false;variability:'constant'|'variable'='variable';
  text?:{id:string;value:string};revision=0;savedRevision=0;changedAt=0;
  past:Board[]=[];future:Board[]=[];before?:Board;beforeById=new Map<string,Element>();
  gesture?:Gesture;linear?:string;index=new SpatialIndex();byId=new Map<string,Element>();
  onChange=(_changedIds?:ReadonlySet<string>)=>{};
  /** View mode: the board can only be looked at (no selection or edits). */
  viewMode=false;snapObjects=false;guides:Guide[]=[];viewport?:Rect;
  /** Element and side a dragged connector end will attach to, shown on the canvas while dragging. */
  connectHint?:{id:string;side:number};
  private snapCache?:{bounds?:Rect;refs?:Point[]};
  /** Snap to grid is a separate preference: the grid can show without moving anything onto it. */
  snapToGrid=false;
  get gridSize(){return this.board.gridModeEnabled&&this.snapToGrid?this.board.gridSize||GRID_SIZE:0;}
  /** Grid on/off is a view setting saved in the board, not an undo step. */
  setGrid(on:boolean){this.board.gridModeEnabled=on;this.changed(new Set());}
  private keepView(b:Board){for(const k of ['gridModeEnabled','gridSize','gridStep'] as const){if(this.board[k]===undefined||this.board[k]===false)delete b[k];else (b as Record<string,unknown>)[k]=this.board[k];}return b;}
  gridPoint(p:Point,mods?:Partial<Mods>):Point{return [this.gridSnap(p[0],mods),this.gridSnap(p[1],mods)];}
  private gridSnap(v:number,mods?:Partial<Mods>){const g=this.gridSize;return g&&!mods?.ctrl?Math.round(v/g)*g:v;}
  /** Corners and centers of the other elements in view (Excalidraw snaps to these). */
  private snapRefs():Point[]{const cache=this.snapCache??={};if(cache.refs)return cache.refs;
    const skip=(e:Element)=>this.selected.has(e.id)||!!(e.containerId&&this.selected.has(e.containerId))||e.containerId!==undefined||e.id===this.linear;
    const els=this.viewport?this.index.visible(this.viewport).map(v=>v.e):this.board.elements;
    return cache.refs=els.filter(e=>!skip(e)).flatMap(e=>{const b=bounds(e);return [[b[0],b[1]],[b[2],b[1]],[b[0],b[3]],[b[2],b[3]],[(b[0]+b[2])/2,(b[1]+b[3])/2]] as Point[];});}
  /** Offset that aligns one of `cands` with another element on `axis`, within 8 screen px (tol is 6 px). */
  private objectSnap(cands:number[],axis:0|1,mods:Mods,tol:number):number|undefined{if(!this.snapObjects||mods.ctrl)return;let best:number|undefined,dist=tol*4/3;
    for(const q of this.snapRefs())for(const c of cands){const diff=q[axis]-c;if(Math.abs(diff)<=dist){dist=Math.abs(diff);best=diff;}}return best;}
  private guideLines(r:Rect,mods:Mods):Guide[]{if(!this.snapObjects||mods.ctrl)return [];const own:Point[]=[[r[0],r[1]],[r[2],r[1]],[r[0],r[3]],[r[2],r[3]],[(r[0]+r[2])/2,(r[1]+r[3])/2]],out:Guide[]=[];
    for(const axis of [0,1] as const){const seen=new Set<number>();for(const c of own.map(p=>p[axis])){const key=Math.round(c*100);if(seen.has(key))continue;seen.add(key);
      const refs=this.snapRefs().filter(q=>Math.abs(q[axis]-c)<.01);if(!refs.length)continue;const points=[...own.filter(p=>Math.abs(p[axis]-c)<.01),...refs],o=axis?0:1,lo=Math.min(...points.map(p=>p[o])),hi=Math.max(...points.map(p=>p[o]));
      out.push({a:axis?[lo,c]:[c,lo],b:axis?[hi,c]:[c,hi],points});}}return out;}
  private startBounds():Rect|undefined{const cache=this.snapCache??={};if(!cache.bounds)cache.bounds=[...this.selected].map(id=>this.beforeById.get(id)).filter((e):e is Element=>!!e).map(bounds).reduce<Rect|undefined>((a,b)=>a?union(a,b):b,undefined);return cache.bounds;}
  constructor(public board:Board) {this.reindex();}
  reindex() {this.byId=new Map(this.board.elements.map(e=>[e.id,e]));this.index.rebuild(this.board.elements);}
  get dirty(){return this.revision!==this.savedRevision;}
  /** Undo history with structural sharing: each live element maps to a frozen deep copy that is reused by every snapshot while the element
   *  stays equal, so a step on a big board copies only what changed (a whole-board clone per edit was 25 ms and 100 copies of the board). */
  private frozen=new WeakMap<Element,Element>();
  private freeze(e:Element):Element{const f=this.frozen.get(e);if(f&&same(e,f))return f;const c=clone(e);this.frozen.set(e,c);return c;}
  /** Frozen copy of the board for the history; never mutated, so it is thawed (copied) before it becomes the live board again. */
  snapshot():Board{const {elements,...rest}=this.board;return {...clone(rest),elements:elements.map(e=>this.freeze(e))} as Board;}
  private thaw(b:Board):Board{const live=new Map<Element,Element>();for(const e of this.board.elements){const f=this.frozen.get(e);if(f)live.set(f,e);}
    // A live element still equal to its frozen copy is kept as is (undo then only copies what the step changed).
    const {elements,...rest}=b;return {...clone(rest),elements:elements.map(f=>{const e=live.get(f);if(e&&same(e,f))return e;const c=clone(f);this.frozen.set(c,f);return c;})} as Board;}
  /** Swaps in a history state; when no element was added, removed or reordered only the copied ones are re-indexed. */
  private restore(b:Board){const old=this.board.elements;this.board=this.keepView(this.thaw(b));const now=this.board.elements;
    if(old.length===now.length&&old.every((e,i)=>e.id===now[i].id)){const ids=new Set<string>();now.forEach((e,i)=>{if(e!==old[i]){ids.add(e.id);this.byId.set(e.id,e);}});this.changed(ids);}else this.changed();}
  begin(){if(!this.before){this.before=this.snapshot();this.beforeById=new Map(this.before.elements.map(e=>[e.id,e]));}}
  changed(changedIds?:ReadonlySet<string>){this.revision++;this.changedAt=performance.now();if(changedIds)this.index.update(changedIds,this.byId);else this.reindex();this.onChange(changedIds);}
  commit(){if(this.before){if(!sameBoard(this.before,this.board)){this.past.push(this.before);if(this.past.length>100)this.past.shift();this.future=[];}this.before=undefined;this.beforeById.clear();}this.onChange();}
  cancel(){this.connectHint=undefined;if(this.before){this.board=this.keepView(this.thaw(this.before));this.before=undefined;this.changed();}this.gesture=undefined;this.guides=[];this.snapCache=undefined;this.linear=undefined;this.text=undefined;this.validSelection();}
  validSelection(){this.selected=new Set([...this.selected].filter(id=>this.byId.has(id)));}
  undo(){if(this.viewMode)return;if(this.before){this.cancel();return;}const b=this.past.pop();if(b){this.future.push(this.snapshot());this.restore(b);this.validSelection();}}
  redo(){if(this.viewMode)return;const b=this.future.pop();if(b){this.past.push(this.snapshot());this.restore(b);this.validSelection();}}
  selectionBounds():Rect|undefined{return this.board.elements.filter(e=>this.selected.has(e.id)).map(bounds).reduce<Rect|undefined>((a,b)=>a?union(a,b):b,undefined);}
  hit(p:Point,tol:number){return this.index.hit(p,tol);}
  selectId(id:string,toggle=false){const e=this.byId.get(id);if(!e)return;const parent=e.containerId??id,group=this.byId.get(parent)?.groupIds?.at(-1);
    const remove=toggle&&this.selected.has(parent);for(const v of this.board.elements)if(v.id===parent||v.containerId===parent||(group&&v.groupIds?.includes(group))){if(remove)this.selected.delete(v.id);else this.selected.add(v.id);}}
  create(kind:Kind,p:Point):Element {const e={...clone(this.defaults),...newElement(kind,p)};for(const k of styleKeys)if(this.defaults[k]!==undefined)(e as Record<string,unknown>)[k]=clone(this.defaults[k]);if(kind!=='arrow')delete e.elbowed;
    e.wrapText=kind==='text';if(kind==='arrow')e.endArrowhead??='arrow';if(['line','arrow','freedraw'].includes(kind))e.points=[[0,0],[0,0]];
    if(kind==='freedraw'){e.pressures=[0.5,0.5];e.simulatePressure=true;e.strokeOptions={variability:this.variability,streamline:.5};}return e;}
  insertNotes(targets:string[],p:Point){if(this.viewMode)return;
    if(!targets.length)return;
    this.finishText();this.finishLine();this.begin();
    const elements=targets.map((target,i)=>({...newElement('embeddable',[p[0]+i*32,p[1]+i*32]),width:560,height:480,
      link:`[[${target}]]`,linkTarget:{kind:'note',target},
      customData:{mdProps:{useObsidianDefaults:true,backgroundColor:'#fff',backgroundMatchCanvas:false,backgroundMatchElement:true,backgroundOpacity:100,borderColor:'#fff',borderMatchElement:true,borderOpacity:0,filenameVisible:true}}}));
    this.board.elements.push(...elements);this.selected=new Set(elements.map(e=>e.id));this.changed();this.commit();
  }
  /** Image elements centered on `p` (Excalidraw), at natural size but no larger than `max` on either side. */
  insertImages(images:StoredImage[],p:Point,max=Infinity){if(this.viewMode)return;
    if(!images.length)return;
    this.finishText();this.finishLine();this.begin();
    const elements=images.map((image,i)=>{this.board.images[image.id]=clone(image.ref);
      const w=image.width??image.ref.width,h=image.height??image.ref.height,k=Math.min(1,max/Math.max(1,w,h)),width=Math.max(1,w*k),height=Math.max(1,h*k);
      const [x,y]=this.gridPoint([p[0]-width/2+i*32,p[1]-height/2+i*32]);
      return {...newElement('image',[x,y]),width,height,strokeColor:'transparent',imageId:image.id,scale:[1,1] as Point};});
    this.board.elements.push(...elements);this.selected=new Set(elements.map(e=>e.id));this.changed();this.commit();
  }
  press(p:Point,tool:Tool,mods:Mods,tol:number,double=false){if(this.viewMode)return;
    this.guides=[];this.snapCache=undefined;
    if(this.text){this.finishText();return;}
    if(this.cropping&&this.cropPress(p,tol))return;
    const raw=p;if(tool!=='pencil'&&tool!=='select'&&tool!=='lasso'&&tool!=='eraser')p=this.gridPoint(p,mods);
    if(this.linear){if(double){this.finishLine();return;}const e=this.byId.get(this.linear);if(e?.points){e.points[e.points.length-1]=[p[0]-e.x,p[1]-e.y];e.points.push([p[0]-e.x,p[1]-e.y]);this.changed();}return;}
    if(tool==='text'){this.begin();const e=this.create('text',p);e.wrapText=false;e.width=1;e.height=30;e.text='';this.board.elements.push(e);this.selected=new Set([e.id]);this.reindex();this.startText(e.id);this.changed();return;}
    if(tool==='eraser'){this.begin();this.gesture={type:'erase',trail:[{p,t:performance.now()}],pending:new Set()};this.onChange();return;}
    if(['rectangle','diamond','ellipse','arrow','line','pencil'].includes(tool)){this.begin();const e=this.create(tool==='pencil'?'freedraw':tool as Kind,p);this.board.elements.push(e);this.selected=new Set([e.id]);this.gesture={type:'draw',id:e.id,start:p,origin:raw};this.changed();return;}
    if(tool!=='select'&&tool!=='lasso')return;
    const e=this.hit(p,tol);
    if(double&&e&&!e.locked){if(e.type==='image'){this.startCrop(e.id);return;}if(e.type==='text'||shapes(e)){this.editText(e.id);return;}if(e.points&&!e.bezier&&this.editPoints(e,p,tol))return;if(e.points&&!e.bezier&&!e.elbowed){const q=local(e,p);let best=1,dist=Infinity;for(let i=1;i<e.points.length;i++){const d=segDist(e.points[i-1],e.points[i],q);if(d<dist){dist=d;best=i;}}this.begin();e.points.splice(best,0,q);this.changed();this.commit();return;}}
    if(this.selected.size===1){const s=this.byId.get([...this.selected][0]);if(s&&!s.locked){
      // Excalidraw linear editing: drag a point; drag a 2-point line's midpoint to bend it; drag an elbow arrow's inner segment sideways.
      const point=pointHandles(s).find(h=>distance(h.p,p)<tol*1.6);if(point){this.begin();this.gesture={type:'point',id:s.id,i:point.i};return;}
      const mid=midHandles(s,6/tol).find(h=>distance(h.p,p)<tol*1.6);
      if(mid&&s.bezier){this.begin();this.gesture={type:'bend',id:s.id};return;}
      if(mid&&!s.elbowed){this.begin();s.points!.splice(mid.i+1,0,local(s,mid.p));this.gesture={type:'point',id:s.id,i:mid.i+1};this.changed();return;}
      if(mid&&s.elbowed){this.begin();const route=s.points!.map(q=>world(s,q));let i=mid.i;
        // The first or last segment gets a short stub along it at the bound end, so that end stays put and keeps leaving its side.
        const stub=(a:Point,b:Point):Point=>{const k=Math.min(40,distance(a,b)/3)/Math.max(1e-6,distance(a,b));return [a[0]+(b[0]-a[0])*k,a[1]+(b[1]-a[1])*k];};
        if(i===route.length-2){const c=stub(route[i+1],route[i]);route.splice(i+1,0,c,[...c]);}
        if(i===0){const c=stub(route[0],route[1]);route.splice(1,0,c,[...c]);i=2;}
        this.gesture={type:'segment',id:s.id,i,start:p,route};return;}}}
    const selection=this.board.elements.filter(v=>this.selected.has(v.id));
    const b=hasBoundingBox(selection)?this.selectionBounds():undefined;
    // Connector dot: dragging it draws a new arrow from that side, attached to the element.
    const link=this.connectorAt(p,tol);if(link){this.begin();const a=this.create('arrow',link.anchor);a.startBinding=link.id;if(!a.elbowed){a.bezier=true;a.roundness={type:2};}this.board.elements.push(a);this.selected=new Set([a.id]);this.gesture={type:'draw',id:a.id,start:link.anchor,origin:raw,connector:link.id};this.changed();return;}
    if(b&&!selection.some(v=>v.locked)){const c:Point=[(b[0]+b[2])/2,(b[1]+b[3])/2];if(distance(rotationHandle(b,6/tol),p)<tol*1.8){this.begin();this.gesture={type:'rotate',start:Math.atan2(p[1]-c[1],p[0]-c[0]),center:c};return;}const i=handles(b).findIndex(h=>distance(h,p)<tol*1.5);if(i>=0){this.begin();this.gesture={type:'resize',i,bounds:b};return;}}
    // Excalidraw: while the selection shows a bounding box, pressing anywhere inside it drags the selection (not only on the stroke),
    // unless another, unselected element is under the cursor.
    if(!mods.shift&&b&&!selection.some(v=>v.locked)&&(!e||this.selected.has(e.id))&&p[0]>=b[0]-tol&&p[0]<=b[2]+tol&&p[1]>=b[1]-tol&&p[1]<=b[3]+tol){this.begin();this.gesture={type:'move',start:p};this.onChange();return;}
    // Lasso tool (Excalidraw): a press on a selected element still drags the selection; anywhere else starts a lasso.
    if(e&&!(tool==='lasso'&&!this.selected.has(e.id))){if(mods.shift)this.selectId(e.id,true);else if(!this.selected.has(e.id)){this.selected.clear();this.selectId(e.id);}if(!e.locked&&this.selected.has(e.id)){this.begin();this.gesture={type:'move',start:p};}}
    else {const base=mods.shift?new Set(this.selected):new Set<string>();this.selected=new Set(base);this.gesture=tool==='lasso'?{type:'lasso',points:[p],base}:{type:'box',start:p,end:p,base};}this.onChange();
  }
  /** Where a connector end dragged to `p` attaches (Miro): the middle of the side of the element under the pointer nearest to it, or, with the
   *  pointer in the middle of the element, the side nearest to the other end `other`. */
  connectTarget(p:Point,tol:number,exclude:ReadonlySet<string>,other:Point):{id:string;side:number;anchor:Point}|undefined{
    const t=this.index.visible([p[0]-tol,p[1]-tol,p[0]+tol,p[1]+tol]).reverse().find(v=>!exclude.has(v.e.id)&&bindable(v.e)&&this.pointHits(v.e,p,tol))?.e;if(!t)return;
    const hs=connectorHandles(t,0),q=local(t,p),central=Math.abs(q[0]/Math.max(1,t.width)-.5)<.25&&Math.abs(q[1]/Math.max(1,t.height)-.5)<.25;
    const side=central?hs.map(h=>distance(h.anchor,other)).reduce((best,d,i,a)=>d<a[best]?i:best,0):nearestSide(t,p);
    return {id:t.id,side,anchor:hs[side].anchor};}
  /** Double click on a line or arrow point: removes a middle point of a straight line or arrow; on an elbow arrow, the bend at a segment's dot
   *  (an end segment reroutes the arrow). Elbow arrows never get free points (they would make a diagonal). Returns whether the click was used. */
  editPoints(e:Element,p:Point,tol:number):boolean{const ps=e.points!,n=ps.length;
    if(!e.elbowed){const h=pointHandles(e).find(h=>distance(h.p,p)<tol*1.6&&h.i>0&&h.i<n-1);if(!h||n<=2)return false;this.begin();ps.splice(h.i,1);normalizePoints(e);this.changed();this.commit();return true;}
    const m=midHandles(e,6/tol).find(h=>distance(h.p,p)<tol*1.6);if(!m)return true;this.begin();
    if(m&&m.i>0&&m.i<n-2){const w=ps.map(q=>world(e,q)),a=w[m.i-1],d=w[m.i+2],vertical=Math.abs(a[0]-w[m.i][0])<Math.abs(a[1]-w[m.i][1]);
      w.splice(m.i,2,vertical?[a[0],d[1]]:[d[0],a[1]]);const clean:Point[]=[];
      for(const q of w){if(clean.length&&distance(clean.at(-1)!,q)<.5)continue;if(clean.length>1){const x=clean.at(-2)!,y=clean.at(-1)!;if((Math.abs(x[0]-y[0])<.5&&Math.abs(y[0]-q[0])<.5)||(Math.abs(x[1]-y[1])<.5&&Math.abs(y[1]-q[1])<.5))clean.pop();}clean.push(q);}
      e.angle=0;e.x=clean[0][0];e.y=clean[0][1];e.points=clean.map(q=>[q[0]-e.x,q[1]-e.y]);normalizePoints(e);}
    else this.reroute(e);
    this.changed();this.commit();return true;}
  /** Moves end `end` (0 start, 1 end) of an arrow to `p`, attaching it to the connection point of the element side under the pointer (curved and
   *  elbow arrows reroute). */
  private dragConnectorEnd(e:Element,end:0|1,p:Point,tol:number){const ps=e.points!,other=world(e,end?ps[0]:ps.at(-1)!),key=end?'endBinding':'startBinding';
    const t=this.connectTarget(p,tol,new Set([e.id]),other),q=t?.anchor??p;ps[end?ps.length-1:0]=local(e,q);
    if(t)e[key]=t.id;else delete e[key];this.connectHint=t&&{id:t.id,side:t.side};if(e.bezier||e.elbowed)this.reroute(e);}
  /** The selected element's connector dot under `p` (see `connectorHandles`): only for one unlocked bindable element, and not where a resize handle or the
   *  closer rotation handle takes the press. `tol` is 6 screen px in world units. */
  connectorAt(p:Point,tol:number):{id:string;anchor:Point;side:number}|undefined{if(this.viewMode||this.cropping||this.selected.size!==1)return;
    const e=this.byId.get([...this.selected][0]);if(!e||e.locked||!bindable(e))return;const b=bounds(e);if(handles(b).some(h=>distance(h,p)<tol*1.5))return;
    const rotation=distance(rotationHandle(b,6/tol),p),hs=connectorHandles(e,tol/6*CONNECTOR_GAP);let side=-1,best=tol*1.6;
    hs.forEach((h,i)=>{const d=distance(h.p,p);if(d<best&&d<rotation){best=d;side=i;}});return side<0?undefined:{id:e.id,anchor:hs[side].anchor,side};}
  /** Select-tool cursor at `p`, as Excalidraw sets it on hover: resize/rotate on handles, pointer on draggable points, move over an element or inside a boxed selection. */
  cursorAt(p:Point,tol:number):string{
    const selection=this.board.elements.filter(v=>this.selected.has(v.id)),locked=selection.some(v=>v.locked),near=(q:Point,k:number)=>distance(q,p)<tol*k;
    if(selection.length===1&&!locked){const s=selection[0],n=s.points?.length??0;
      if(pointHandles(s).some(h=>near(h.p,1.6))||midHandles(s,6/tol).some(h=>near(h.p,1.6)))return 'pointer';}
    const b=hasBoundingBox(selection)?this.selectionBounds():undefined;
    if(b&&!locked){const i=handles(b).findIndex(h=>near(h,1.5));if(i>=0)return ['nwse-resize','ns-resize','nesw-resize','ew-resize'][i%4];}
    if(this.connectorAt(p,tol))return 'crosshair';
    if(b&&!locked&&near(rotationHandle(b,6/tol),1.8))return 'grab';
    const e=this.hit(p,tol);
    if(b&&!locked&&(!e||this.selected.has(e.id))&&p[0]>=b[0]-tol&&p[0]<=b[2]+tol&&p[1]>=b[1]-tol&&p[1]<=b[3]+tol)return 'move';
    return e&&!e.locked?'move':'';
  }
  moved(p:Point,mods:Mods,tol:number,pressure?:number){if(this.viewMode)return;
    if(this.linear){p=this.gridPoint(p,mods);const e=this.byId.get(this.linear);if(e?.points){e.points[e.points.length-1]=[p[0]-e.x,p[1]-e.y];this.changed(new Set([e.id]));}return;}
    const g=this.gesture;if(!g)return;
    if(g.type==='lasso'){if(distance(g.points.at(-1)!,p)>tol*.5){g.points.push(p);this.lassoPick(g,tol);}this.onChange();return;}
    if(g.type==='crop'||g.type==='cropPan'){this.cropMove(g,p);return;}
    if((g.type==='draw'&&this.byId.get(g.id)?.type!=='freedraw')||g.type==='point')p=this.gridPoint(p,mods);
    if(g.type==='box'){const b:Rect=[Math.min(g.start[0],p[0]),Math.min(g.start[1],p[1]),Math.max(g.start[0],p[0]),Math.max(g.start[1],p[1])];this.selected=new Set(g.base);for(const {e} of this.index.visible(b))if(!e.locked&&contains(b,bounds(e)))this.selectId(e.id);g.end=p;this.onChange();return;}
    if(g.type==='erase'){const last=g.trail.at(-1)!.p;if(distance(last,p)<tol*.15)return;g.trail.push({p,t:performance.now()});if(g.trail.length>40)g.trail.splice(0,g.trail.length-40);this.eraseAlong(g.pending,last,p,tol,mods.alt);this.onChange();return;}
    if(g.type==='move'){let d:Point=[p[0]-g.start[0],p[1]-g.start[1]];if(mods.shift)d=Math.abs(d[0])>Math.abs(d[1])?[d[0],0]:[0,d[1]];
      // Excalidraw: snap the selection box to other elements on each axis; an axis that does not snap follows the grid.
      const b0=this.startBounds();if(b0){for(const axis of [0,1] as const){if(mods.shift&&d[axis]===0)continue;const lo=b0[axis]+d[axis],hi=b0[axis+2]+d[axis],o=this.objectSnap([lo,(lo+hi)/2,hi],axis,mods,tol);d[axis]+=o??this.gridSnap(lo,mods)-lo;}
        this.guides=this.guideLines([b0[0]+d[0],b0[1]+d[1],b0[2]+d[0],b0[3]+d[1]],mods);}for(const id of this.selected){const e=this.byId.get(id),o=this.beforeById.get(id);if(e&&o&&!e.locked){e.x=o.x+d[0];e.y=o.y+d[1];}}}
    if(g.type==='resize'){const b=g.bounds,nb=[...b] as Rect,h=handles(b)[g.i];p=[...p];
      for(const axis of [0,1] as const){if(h[axis]!==b[axis]&&h[axis]!==b[axis+2])continue;const o=this.objectSnap([p[axis]],axis,mods,tol);p[axis]=o!==undefined?p[axis]+o:this.gridSnap(p[axis],mods);}if(h[0]===b[0])nb[0]=p[0];else if(h[0]===b[2])nb[2]=p[0];if(h[1]===b[1])nb[1]=p[1];else if(h[1]===b[3])nb[3]=p[1];
      if(mods.alt){if(h[0]===b[0])nb[2]=b[0]+b[2]-nb[0];else if(h[0]===b[2])nb[0]=b[0]+b[2]-nb[2];if(h[1]===b[1])nb[3]=b[1]+b[3]-nb[1];else if(h[1]===b[3])nb[1]=b[1]+b[3]-nb[3];}
      let sx=Math.max(.01,(nb[2]-nb[0])/Math.max(1,b[2]-b[0])),sy=Math.max(.01,(nb[3]-nb[1])/Math.max(1,b[3]-b[1]));
      // Excalidraw: a lone image keeps its aspect ratio unless Shift is held; anything else keeps it only with Shift.
      if(this.soleImage()!==mods.shift){sx=sy=Math.abs(sx-1)>Math.abs(sy-1)?sx:sy;const c:Point=[(b[0]+b[2])/2,(b[1]+b[3])/2],a:Point=mods.alt?c:[h[0]===b[0]?b[2]:h[0]===b[2]?b[0]:c[0],h[1]===b[1]?b[3]:h[1]===b[3]?b[1]:c[1]];nb[0]=a[0]+(b[0]-a[0])*sx;nb[1]=a[1]+(b[1]-a[1])*sy;nb[2]=a[0]+(b[2]-a[0])*sx;nb[3]=a[1]+(b[3]-a[1])*sy;}
      for(const id of this.selected){const e=this.byId.get(id),o=this.beforeById.get(id);if(!e||!o||e.locked)continue;e.x=nb[0]+(o.x-b[0])*sx;e.y=nb[1]+(o.y-b[1])*sy;e.width=Math.max(1,o.width*sx);e.height=Math.max(1,o.height*sy);if(o.points)e.points=o.points.map(q=>[q[0]*sx,q[1]*sy]);if(e.type==='text')e.fontSize=(o.fontSize??20)*sy;}
      this.guides=this.guideLines([Math.min(nb[0],nb[2]),Math.min(nb[1],nb[3]),Math.max(nb[0],nb[2]),Math.max(nb[1],nb[3])],mods);}
    if(g.type==='rotate'){let a=Math.atan2(p[1]-g.center[1],p[0]-g.center[0])-g.start;if(mods.shift)a=Math.round(a/(Math.PI/12))*Math.PI/12;for(const id of this.selected){const e=this.byId.get(id),o=this.beforeById.get(id);if(!e||!o||e.locked)continue;const c=rotate([o.x+o.width/2,o.y+o.height/2],g.center,a);e.x=c[0]-o.width/2;e.y=c[1]-o.height/2;e.angle=(o.angle??0)+a;}}
    if(g.type==='point'){const e=this.byId.get(g.id);if(e?.points){if(e.bezier||(e.type==='arrow'&&(e.elbowed||g.i===0||g.i===e.points.length-1)))this.dragConnectorEnd(e,g.i>0?1:0,p,tol);else if(e.elbowed){e.points[g.i>0?e.points.length-1:0]=local(e,p);delete e.startBinding;delete e.endBinding;routeElbow(e);}else{e.points[g.i]=local(e,p);if(e.type!=='arrow'){delete e.startBinding;delete e.endBinding;}}}}
    // Curved connector: the curve passes through the dragged middle point (kept when its ends move).
    if(g.type==='bend'){const e=this.byId.get(g.id),ps=e?.points;if(e&&ps){const q=local(e,p);if(ps.length===7)ps[3]=q;else e.points=[ps[0],ps[0],ps[0],q,ps.at(-1)!,ps.at(-1)!,ps.at(-1)!];this.reroute(e);}}
    if(g.type==='segment'){const e=this.byId.get(g.id),a=g.route[g.i],b=g.route[g.i+1];if(e&&a&&b){const vertical=Math.abs(a[0]-b[0])<Math.abs(a[1]-b[1]),route=g.route.map(q=>[...q] as Point);
      for(const k of [g.i,g.i+1]){if(vertical)route[k][0]+=p[0]-g.start[0];else route[k][1]+=p[1]-g.start[1];}
      e.angle=0;e.x=route[0][0];e.y=route[0][1];e.points=route.map(q=>[q[0]-e.x,q[1]-e.y]);}}
    if(g.type==='draw'&&g.connector){const e=this.byId.get(g.id);if(e){e.x=g.start[0];e.y=g.start[1];e.angle=0;e.points=[[0,0],[p[0]-g.start[0],p[1]-g.start[1]]];
      const t=this.connectTarget(p,tol,new Set([e.id,g.connector]),g.start);if(t){e.points[1]=[t.anchor[0]-e.x,t.anchor[1]-e.y];e.endBinding=t.id;}else delete e.endBinding;
      this.connectHint=t&&{id:t.id,side:t.side};this.reroute(e);}}
    else if(g.type==='draw'){const e=this.byId.get(g.id);if(e){let d:Point=[p[0]-g.start[0],p[1]-g.start[1]];
      if(mods.shift){if(linear(e)){const len=Math.hypot(...d),a=Math.round(Math.atan2(d[1],d[0])/(Math.PI/4))*Math.PI/4;d=[len*Math.cos(a),len*Math.sin(a)];}else{const side=Math.max(Math.abs(d[0]),Math.abs(d[1]));d=[side*Math.sign(d[0]),side*Math.sign(d[1])];}}
      if(e.type==='freedraw'){const q:Point=[p[0]-e.x,p[1]-e.y];if(distance(e.points!.at(-1)!,q)>tol*.15){e.points!.push(q);e.pressures!.push(pressure??.5);if(pressure!==undefined)e.simulatePressure=false;}e.width=Math.max(e.width,Math.abs(q[0]));e.height=Math.max(e.height,Math.abs(q[1]));}
      else if(linear(e)){if(e.type==='arrow'){// The end snaps to the connection point of the element side under the pointer, like a connector.
        const t=this.connectTarget(p,tol,new Set([e.id]),g.start);if(t)d=[t.anchor[0]-g.start[0],t.anchor[1]-g.start[1]];this.connectHint=t&&{id:t.id,side:t.side};}
        e.x=g.start[0];e.y=g.start[1];e.points=[[0,0],d];e.width=Math.max(1,Math.abs(d[0]));e.height=Math.max(1,Math.abs(d[1]));if(e.elbowed)routeElbow(e);}
      else {e.x=g.start[0]+Math.min(0,d[0]);e.y=g.start[1]+Math.min(0,d[1]);e.width=Math.max(1,Math.abs(d[0]));e.height=Math.max(1,Math.abs(d[1]));if(mods.alt){e.x=g.start[0]-Math.abs(d[0]);e.y=g.start[1]-Math.abs(d[1]);e.width*=2;e.height*=2;}}}}
    if(g.type!=='move')for(const id of this.selected){const e=this.byId.get(id);if(e?.points)normalizePoints(e);}
    // Only what the gesture touches is re-indexed (a full rebuild on every pointer move cost ~1 ms per pen point on a big board).
    const changedIds=new Set(this.selected);if('id' in g)changedIds.add(g.id);if(g.type!=='move')for(const e of this.board.elements)if(e.containerId&&changedIds.has(e.containerId))changedIds.add(e.id);
    this.updateBindings(changedIds,g.type!=='move');if(g.type!=='move')this.layoutBoundText();this.changed(changedIds);
  }
  release(p:Point,tol:number){const g=this.gesture;this.gesture=undefined;this.guides=[];this.snapCache=undefined;if(!g)return false;
    // Excalidraw eraser: what the path crossed fades while dragging and is deleted on release; a click erases what is under it.
    if(g.type==='erase'){if(g.trail.length<2){const e=this.hit(p,tol);if(e&&!e.locked)for(const id of this.eraseUnit(e))g.pending.add(id);}
      if(g.pending.size){this.selected=new Set(g.pending);this.deleteInner();this.changed();}else this.onChange();this.commit();return false;}
    if(g.type==='draw'&&g.connector){const e=this.byId.get(g.id);
      // A click on a connector dot (no drag) leaves the board as it was, with the element still selected.
      if(!e||distance(g.origin,p)<tol*2){this.cancel();this.selected=new Set([g.connector]);this.onChange();return false;}
      this.connectHint=undefined;if(this.byId.has(g.connector))e.startBinding=g.connector;this.reroute(e);this.changed();this.commit();return false;}
    if(g.type==='draw'){const e=this.byId.get(g.id);if(e&&linear(e)&&distance(g.origin,p)<tol){this.linear=e.id;return false;}if(e&&distance(g.origin,p)<tol*.3){e.width=100;e.height=100;}this.bindEndpoints(g.id,tol*3);if(e?.type==='freedraw'||this.lockedTool)this.selected.clear();}
    if(g.type==='point'&&this.byId.get(g.id)?.type!=='arrow')this.bindEndpoints(g.id,tol*3);this.connectHint=undefined;if(g.type==='draw'||g.type==='point'){const e=this.byId.get(g.id);if(e?.elbowed||e?.bezier)this.reroute(e!);this.changed();}this.commit();return g.type==='draw'&&!this.lockedTool&&this.byId.get(g.id)?.type!=='freedraw';
  }
  finishLine(){if(!this.linear)return;const id=this.linear,e=this.byId.get(id);this.linear=undefined;if(this.lockedTool)this.selected.clear();if(e?.points){const ps=e.points;if(ps.length>2&&distance(ps.at(-1)!,ps.at(-2)!)<.1)ps.pop();normalizePoints(e);}this.bindEndpoints(id,20);this.changed();this.commit();}
  /** What the canvas outlines as selected: nothing while a shape is being drawn or a text typed (Excalidraw shows the box only after release). */
  get shownSelection():Set<string>{return this.gesture?.type==='draw'||this.linear||this.text?new Set():this.selected;}
  get lassoPath():Point[]|undefined {const g=this.gesture;return g?.type==='lasso'?g.points:undefined;}
  get boxRect():Rect|undefined {const g=this.gesture;return g?.type==='box'?[Math.min(g.start[0],g.end[0]),Math.min(g.start[1],g.end[1]),Math.max(g.start[0],g.end[0]),Math.max(g.start[1],g.end[1])]:undefined;}
  get erasing():ReadonlySet<string>|undefined {const g=this.gesture;return g?.type==='erase'?g.pending:undefined;}
  get eraserTrail():TrailPoint[]|undefined {const g=this.gesture;return g?.type==='erase'?g.trail:undefined;}
  /** Marks (or with Alt restores) everything the segment a→b touches, with its outermost group, container and bound text. */
  private eraseAlong(pending:Set<string>,a:Point,b:Point,tol:number,restore:boolean){const steps=Math.max(1,Math.ceil(distance(a,b)/Math.max(tol,.5)));
    for(const {e} of this.index.visible([Math.min(a[0],b[0])-tol,Math.min(a[1],b[1])-tol,Math.max(a[0],b[0])+tol,Math.max(a[1],b[1])+tol])){if(e.locked)continue;
      let touched=false;for(let i=0;i<=steps&&!touched;i++)touched=hitElement(e,[a[0]+(b[0]-a[0])*i/steps,a[1]+(b[1]-a[1])*i/steps],tol);
      if(touched)for(const id of this.eraseUnit(e)){if(restore)pending.delete(id);else pending.add(id);}}}
  private eraseUnit(e:Element):string[]{const owner=e.containerId??e.id,group=this.byId.get(owner)?.groupIds?.at(-1);
    return this.board.elements.filter(v=>!v.locked&&(v.id===owner||v.containerId===owner||(!!group&&!!v.groupIds?.includes(group)))).map(v=>v.id);}
  /** Excalidraw's Pressure option for the pen: the default for new strokes and, when pen strokes are selected, theirs. */
  setVariability(v:'constant'|'variable'){if(this.viewMode)return;this.variability=v;const els=this.board.elements.filter(e=>this.selected.has(e.id)&&!e.locked&&e.type==='freedraw');if(!els.length){this.onChange();return;}
    this.begin();for(const e of els)e.strokeOptions={...e.strokeOptions,variability:v};this.changed(new Set(els.map(e=>e.id)));this.commit();}
  deleteInner(){const gone=new Set(this.board.elements.filter(e=>!e.locked&&(this.selected.has(e.id)||(e.containerId&&this.selected.has(e.containerId)))).map(e=>e.id));this.board.elements=this.board.elements.filter(e=>!gone.has(e.id));for(const e of this.board.elements){if(e.startBinding&&gone.has(e.startBinding))delete e.startBinding;if(e.endBinding&&gone.has(e.endBinding))delete e.endBinding;}this.selected.clear();}
  delete(){if(this.viewMode)return;this.begin();this.deleteInner();this.changed();this.commit();}
  selectAll(){if(this.viewMode)return;this.selected=new Set(this.board.elements.filter(e=>!e.locked).map(e=>e.id));this.onChange();}
  /** Lasso (Excalidraw): selects what the path encloses or crosses; groups and bound text come along. */
  /** Excalidraw lasso: an element is picked when the path crosses it or encloses it. Crossings are tested only for each new path point and
   *  remembered for the gesture; enclosure only for elements whose bounds lie inside the path's bounds (it was every point x every element per move). */
  private lassoPick(g:{points:Point[];base:Set<string>;hits?:Set<string>},tol:number){this.selected=new Set(g.base);const poly=g.points;
    const fresh=g.hits?poly.slice(-1):poly,hits=g.hits??=new Set();
    for(const q of fresh)for(const {e} of this.index.visible([q[0]-tol,q[1]-tol,q[0]+tol,q[1]+tol]))if(!e.locked&&!e.containerId&&!hits.has(e.id)&&hitElement(e,q,tol))hits.add(e.id);
    if(poly.length<3)return;
    const area:Rect=[Infinity,Infinity,-Infinity,-Infinity];for(const [x,y] of poly){if(x<area[0])area[0]=x;if(y<area[1])area[1]=y;if(x>area[2])area[2]=x;if(y>area[3])area[3]=y;}
    for(const {e} of this.index.visible(area)){if(e.locked||e.containerId)continue;if(hits.has(e.id)){this.selectId(e.id);continue;}
      const b=bounds(e);if(b[0]<area[0]||b[1]<area[1]||b[2]>area[2]||b[3]>area[3])continue;
      const pts=e.points?.length?e.points:[[0,0],[e.width,0],[e.width,e.height],[0,e.height]] as Point[];let inside=true;for(const q of pts)if(!inPolygon(world(e,q),poly)){inside=false;break;}
      if(inside)this.selectId(e.id);}}
  /** Selected top-level elements as alignment units: a group moves as one, bound text follows its container. */
  private units(){const map=new Map<string,Element[]>();for(const e of this.board.elements){if(!this.selected.has(e.id)||e.containerId||e.locked)continue;const k=e.groupIds?.at(-1)??e.id;if(!map.has(k))map.set(k,[]);map.get(k)!.push(e);}
    return [...map.values()].map(els=>({els,b:els.map(bounds).reduce(union)}));}
  private shiftUnit(els:Element[],d:Point){if(!d[0]&&!d[1])return;for(const e of els){e.x+=d[0];e.y+=d[1];for(const t of this.board.elements)if(t.containerId===e.id){t.x+=d[0];t.y+=d[1];}}}
  get alignable(){return this.units().length>1;}
  get distributable(){return this.units().length>2;}
  /** Excalidraw Align: lines the units up on an edge or center of the selection box. */
  align(edge:AlignEdge){if(this.viewMode)return;const units=this.units();if(units.length<2)return;const s=units.map(u=>u.b).reduce(union);this.begin();
    for(const {els,b} of units){const d:Point=[0,0];
      if(edge==='left')d[0]=s[0]-b[0];else if(edge==='right')d[0]=s[2]-b[2];else if(edge==='hcenter')d[0]=(s[0]+s[2]-b[0]-b[2])/2;
      else if(edge==='top')d[1]=s[1]-b[1];else if(edge==='bottom')d[1]=s[3]-b[3];else d[1]=(s[1]+s[3]-b[1]-b[3])/2;
      this.shiftUnit(els,d);}
    this.updateBindings();this.changed();this.commit();}
  /** Excalidraw Distribute: equal gaps between the units, keeping the outermost two in place. */
  distribute(axis:0|1){if(this.viewMode)return;const units=this.units();if(units.length<3)return;
    units.sort((a,b)=>(a.b[axis]+a.b[axis+2])-(b.b[axis]+b.b[axis+2]));
    const lo=Math.min(...units.map(u=>u.b[axis])),hi=Math.max(...units.map(u=>u.b[axis+2])),size=units.reduce((t,u)=>t+u.b[axis+2]-u.b[axis],0),gap=(hi-lo-size)/(units.length-1);
    this.begin();let at=lo;for(const u of units){const d:Point=[0,0];d[axis]=at-u.b[axis];this.shiftUnit(u.els,d);at+=u.b[axis+2]-u.b[axis]+gap;}
    this.updateBindings();this.changed();this.commit();}
  /** Image being cropped (Excalidraw: double-click or Enter on an image). */
  cropping?:string;
  startCrop(id:string){const e=this.byId.get(id);if(this.viewMode||!e||e.type!=='image'||e.locked||!e.imageId)return;this.selected=new Set([id]);this.cropping=id;this.onChange();}
  finishCrop(){if(!this.cropping)return;this.cropping=undefined;this.onChange();}
  /** Crop in the image's natural pixels; no crop means the whole image. */
  cropOf(e:Element):NonNullable<Element['crop']>{const r=e.imageId?this.board.images[e.imageId]:undefined,nw=r?.width||e.width,nh=r?.height||e.height;
    return e.crop?{...e.crop}:{x:0,y:0,width:nw,height:nh,naturalWidth:nw,naturalHeight:nh};}
  /** The 8 crop handles, on the element's own (rotated) box. */
  cropHandles(e:Element):Point[]{return handles([0,0,e.width,e.height]).map(q=>world(e,q));}
  private cropPress(p:Point,tol:number):boolean{const e=this.byId.get(this.cropping!);if(!e||e.locked){this.cropping=undefined;return false;}
    const i=this.cropHandles(e).findIndex(h=>distance(h,p)<tol*1.5);if(i>=0){this.begin();this.gesture={type:'crop',id:e.id,i};return true;}
    const q=local(e,p);if(q[0]>=0&&q[1]>=0&&q[0]<=e.width&&q[1]<=e.height){this.begin();this.gesture={type:'cropPan',id:e.id,start:p};return true;}
    this.finishCrop();return false;}
  /** Dragging a crop handle moves that edge over the image; dragging inside slides the image under the crop. Both stay inside the image. */
  private cropMove(g:{type:'crop';id:string;i:number}|{type:'cropPan';id:string;start:Point},p:Point){const e=this.byId.get(g.id),o=this.beforeById.get(g.id);if(!e||!o)return;
    const c=this.cropOf(o),kx=c.width/Math.max(1e-6,o.width),ky=c.height/Math.max(1e-6,o.height),flip=[(o.scale?.[0]??1)<0,(o.scale?.[1]??1)<0],k=[kx,ky],nat=[c.naturalWidth,c.naturalHeight],start=[c.x,c.y],len=[c.width,c.height],size=[o.width,o.height];
    // Local box edge (lo, hi) on an axis <-> natural crop range; a flipped axis reads the image backwards.
    const toNatural=(axis:0|1,lo:number,hi:number):[number,number]=>{const a=start[axis]+(flip[axis]?size[axis]-hi:lo)*k[axis];return [a,a+(hi-lo)*k[axis]];};
    const toLocal=(axis:0|1,a:number,b:number):[number,number]=>flip[axis]?[size[axis]-(b-start[axis])/k[axis],size[axis]-(a-start[axis])/k[axis]]:[(a-start[axis])/k[axis],(b-start[axis])/k[axis]];
    const box:[number,number][]=[[0,o.width],[0,o.height]];
    if(g.type==='crop'){const q=local(o,p),h=handles([0,0,o.width,o.height])[g.i];
      for(const axis of [0,1] as const){const min=Math.min(size[axis],8);
        if(h[axis]===0)box[axis][0]=Math.min(q[axis],box[axis][1]-min);else if(h[axis]===size[axis])box[axis][1]=Math.max(q[axis],box[axis][0]+min);
        let [a,b]=toNatural(axis,box[axis][0],box[axis][1]);a=Math.max(0,a);b=Math.min(nat[axis],b);box[axis]=toLocal(axis,a,b);
        if(axis===0){c.x=a;c.width=b-a;}else{c.y=a;c.height=b-a;}}}
    else{const d=[local(o,p)[0]-local(o,g.start)[0],local(o,p)[1]-local(o,g.start)[1]];
      for(const axis of [0,1] as const){const shift=(flip[axis]?d[axis]:-d[axis])*k[axis],a=Math.max(0,Math.min(nat[axis]-len[axis],start[axis]+shift));if(axis===0)c.x=a;else c.y=a;}}
    const w=box[0][1]-box[0][0],h=box[1][1]-box[1][0],center=world(o,[(box[0][0]+box[0][1])/2,(box[1][0]+box[1][1])/2]);
    e.width=Math.max(1,w);e.height=Math.max(1,h);e.x=center[0]-e.width/2;e.y=center[1]-e.height/2;
    if(c.x<=.01&&c.y<=.01&&Math.abs(c.width-c.naturalWidth)<=.01&&Math.abs(c.height-c.naturalHeight)<=.01)delete e.crop;else e.crop=c;
    this.changed(new Set([e.id]));}
  /** Selection is one image (with nothing else but its own bound text). */
  private soleImage(){const s=[...this.selected].map(id=>this.byId.get(id)).filter(e=>e&&!e.containerId);return s.length===1&&s[0]!.type==='image';}
  /** Excalidraw Shift+H / Shift+V: mirrors the selection across its center; images and lines flip their content, text only moves. */
  flip(axis:0|1){if(this.viewMode)return;const b=this.selectionBounds(),els=this.board.elements.filter(e=>this.selected.has(e.id)&&!e.locked);if(!b||!els.length)return;
    this.begin();const c=b[axis]+b[axis+2],size=axis?'height':'width',pos=axis?'y':'x';
    for(const e of els){const w=e[size];e[pos]=c-e[pos]-w;if(e.angle)e.angle=-e.angle;if(e.points&&e.type!=='text')e.points=e.points.map(q=>(axis?[q[0],w-q[1]]:[w-q[0],q[1]]) as Point);
      if(e.type==='image'){const k:Point=[...(e.scale??[1,1])] as Point;k[axis]=-k[axis];e.scale=k;}}
    this.updateBindings();this.layoutBoundText();this.changed();this.commit();}
  nudge(d:Point){if(this.viewMode)return;this.begin();for(const id of this.selected){const e=this.byId.get(id);if(e&&!e.locked){e.x+=d[0];e.y+=d[1];}}this.updateBindings();this.changed();this.commit();}
  group(ungroup=false){if(this.viewMode)return;this.begin();const id=uid();const groups=new Set(this.board.elements.filter(e=>this.selected.has(e.id)).flatMap(e=>e.groupIds?.slice(-1)??[]));for(const e of this.board.elements)if(this.selected.has(e.id)&&!e.locked)e.groupIds=ungroup?(e.groupIds??[]).filter(g=>!groups.has(g)):[...(e.groupIds??[]),id];this.changed();this.commit();}
  /** step: uma posição (Excalidraw: para frente/para trás); sem step: até o fim da pilha. */
  order(front:boolean,step=false){if(this.viewMode)return;if(step){this.begin();const els=[...this.board.elements],picked=(e:Element)=>this.selected.has(e.id)&&!e.locked,swap=(i:number)=>{[els[i],els[i+1]]=[els[i+1],els[i]];};
    if(front){for(let i=els.length-2;i>=0;i--)if(picked(els[i])&&!picked(els[i+1]))swap(i);}else{for(let i=0;i<els.length-1;i++)if(!picked(els[i])&&picked(els[i+1]))swap(i);}
    this.board.elements=els;this.changed();this.commit();return;}
    this.begin();const chosen=this.board.elements.filter(e=>this.selected.has(e.id)&&!e.locked),others=this.board.elements.filter(e=>!chosen.includes(e));this.board.elements=front?[...others,...chosen]:[...chosen,...others];this.changed();this.commit();}
  toggleLock(){if(this.viewMode)return;this.begin();const lock=!this.board.elements.filter(e=>this.selected.has(e.id)).every(e=>e.locked);for(const e of this.board.elements)if(this.selected.has(e.id))e.locked=lock;this.changed();this.commit();}
  unlockAll(){if(this.viewMode)return;this.begin();for(const e of this.board.elements)e.locked=false;this.changed();this.commit();}
  unlockAt(p:Point,tol:number){if(this.viewMode)return;const e=this.hit(p,tol);if(e?.locked){this.begin();e.locked=false;this.selected=new Set([e.id]);this.changed();this.commit();}}
  copy(){const elements=this.board.elements.filter(e=>this.selected.has(e.id)||(e.containerId&&this.selected.has(e.containerId)));return 'board-plus:'+JSON.stringify({elements,images:Object.fromEntries(elements.filter(e=>e.imageId&&this.board.images[e.imageId]).map(e=>[e.imageId,this.board.images[e.imageId!]]))});}
  paste(text:string,p:Point){if(this.viewMode)return;if(!text)return;this.begin();this.selected.clear();
    if(text.startsWith('board-plus:')){let raw:{elements:Element[];images:Board['images']};try{raw=JSON.parse(text.slice(11));if(!Array.isArray(raw.elements))throw Error();}catch{this.before=undefined;return;}
      const es=raw.elements,b=es.length?es.map(bounds).reduce(union):[p[0],p[1],p[0],p[1]],remap=new Map(es.map(e=>[e.id,uid()])),groups=new Map<string,string>();Object.assign(this.board.images,raw.images??{});
      for(const e of es){e.id=remap.get(e.id)!;e.x+=p[0]-b[0];e.y+=p[1]-b[1];e.locked=false;e.groupIds=(e.groupIds??[]).map(g=>{if(!groups.has(g))groups.set(g,uid());return groups.get(g)!;});for(const key of ['containerId','startBinding','endBinding'] as const)if(e[key]){const v=remap.get(e[key]!);if(v)e[key]=v;else delete e[key];}this.selected.add(e.id);}this.board.elements.push(...es);
    }else{const e=this.create('text',p);e.text=text;e.width=400;e.height=30;sizeText(e);this.board.elements.push(e);this.selected.add(e.id);}this.changed();this.commit();}
  duplicate(){if(this.viewMode)return;const b=this.selectionBounds();if(b)this.paste(this.copy(),[b[0]+20,b[1]+20]);}
  startText(id:string){if(this.viewMode)return;const e=this.byId.get(id);if(!e||e.locked)return;if(e.containerId)e.wrapText=true;this.text={id,value:e.text??''};this.onChange();}
  editText(id:string){if(this.viewMode)return;const e=this.byId.get(id);if(!e||e.locked)return;if(e.type==='image'){if(this.cropping===id)this.finishCrop();else this.startCrop(id);return;}this.begin();let t=e.type==='text'?e:this.board.elements.find(v=>v.containerId===id);
    if(!t){if(!shapes(e))return;const b=textBox(e);t=this.create('text',[b[0],b[1]]);t.containerId=id;t.width=b[2];t.height=30;t.text='';t.textAlign='center';t.verticalAlign='middle';this.board.elements.push(t);this.reindex();}this.startText(t.id);}
  textChanged(value:string){if(!this.text)return;this.text.value=value;const e=this.byId.get(this.text.id);if(e){e.text=value;this.layoutText(e);}this.changed();}
  /** Excalidraw: the edited text (or its container) stays selected only when confirmed from the keyboard with the tool unlocked. */
  finishText(viaKeyboard=false){if(!this.text)return;const id=this.text.id;this.text=undefined;const e=this.byId.get(id),kept=!!e?.text?.trim();this.board.elements=this.board.elements.filter(e=>e.id!==id||e.text?.trim());if(e)this.layoutText(e);
    this.selected.delete(id);if(e?.containerId)this.selected.delete(e.containerId);if(viaKeyboard&&!this.lockedTool&&e&&(e.containerId||kept))this.selectId(e.containerId??id);this.changed();this.commit();this.validSelection();}
  layoutText(t:Element){const c=t.containerId?this.byId.get(t.containerId):undefined;if(!c||!shapes(c)){sizeText(t);return;}placeBoundText(t,c);const inner=t.height+10,need=c.type==='ellipse'?inner*Math.SQRT2:c.type==='diamond'?inner*2:inner;if(need>c.height+.01){c.height=need;placeBoundText(t,c);}}
  layoutBoundText(){for(const e of this.board.elements)if(e.type==='text'&&(this.selected.has(e.id)||(e.containerId&&this.selected.has(e.containerId))))this.layoutText(e);}
  /** Copies the look of `id` (or the first selected element), with the font of its text. */
  copyStyles(id?:string){const e=this.byId.get(id&&this.selected.has(id)?id:[...this.selected].find(v=>!this.byId.get(v)?.containerId)??'');if(!e)return;
    const t=e.type==='text'?e:this.board.elements.find(v=>v.containerId===e.id);
    copiedStyle={shape:pick(e,styleKeys.filter(k=>!textKeys.includes(k))),text:t?pick(t,textKeys):undefined,type:e.type};}
  get canPasteStyles(){return !!copiedStyle;}
  /** Excalidraw Paste styles: shapes take the look, texts the font and color, images and notes only the opacity. */
  pasteStyles(){if(this.viewMode||!copiedStyle)return;const {shape,text,type}=copiedStyle;this.begin();
    for(const e of this.board.elements){if(e.locked||!(this.selected.has(e.id)||(e.containerId&&this.selected.has(e.containerId))))continue;
      if(e.type==='text'){Object.assign(e,clone(text??{}),pick(shape as Element,['strokeColor','opacity']));continue;}
      if(e.type==='image'||e.type==='embeddable'||e.type==='frame'){if(shape.opacity!==undefined)e.opacity=shape.opacity;continue;}
      const patch=clone(shape);if(e.type!=='arrow'||type!=='arrow'){delete patch.startArrowhead;delete patch.endArrowhead;}if(linear(e)!==linear({type} as Element))delete patch.roundness;
      Object.assign(e,patch);}
    this.layoutBoundText();this.changed();this.commit();}
  /** `each` adds per-element fields that must not become defaults (e.g. a fresh seed per element). */
  applyStyle(patch:Partial<Element>,each?:(e:Element)=>Partial<Element>){if(this.viewMode)return;this.begin();Object.assign(this.defaults,patch);for(const e of this.board.elements)if(!e.locked&&(this.selected.has(e.id)||(e.containerId&&this.selected.has(e.containerId))))Object.assign(e,clone(patch),each?.(e));this.layoutBoundText();this.changed();this.commit();}
  /** Like Excalidraw's actionChangeSloppiness: every click also rolls a new seed for each element, so the sketch varies. */
  /** Excalidraw `actionChangeArrowType`: switching to or from elbow resets the arrow to its two ends (elbow then reroutes). */
  changeArrowType(type:'straight'|'curve'|'elbow'){if(this.viewMode)return;this.begin();const elbowed=type==='elbow',roundness=type==='curve'?{type:2}:null;Object.assign(this.defaults,{elbowed,roundness});
    for(const e of this.board.elements){if(e.locked||e.type!=='arrow'||!this.selected.has(e.id)||!e.points?.length)continue;
      if(type==='curve'&&e.bezier)continue;
      if(elbowed||e.elbowed||e.bezier){delete e.bezier;const s=world(e,e.points[0]),t=world(e,e.points.at(-1)!);e.angle=0;e.x=s[0];e.y=s[1];e.points=[[0,0],[t[0]-s[0],t[1]-s[1]]];normalizePoints(e);}
      e.elbowed=elbowed;e.roundness=clone(roundness);if(elbowed)this.reroute(e);}
    this.changed();this.commit();}
  /** Route an elbow arrow, leaving each bound end perpendicular to the side it is attached to. */
  reroute(e:Element){const ps=e.points;if(!ps?.length)return;
    if(e.bezier){const normal=(id:string|undefined,q:Point)=>{const shape=id?this.byId.get(id):undefined;return shape?sideNormal(shape,nearestSide(shape,world(e,q))):undefined;};
      routeCurve(e,[normal(e.startBinding,ps[0]),normal(e.endBinding,ps.at(-1)!)]);return;}
    const head=(id:string|undefined,q:Point)=>{const shape=id?this.byId.get(id):undefined;return shape?sideHeading(shape,world(e,q)):undefined;};
    routeElbow(e,[head(e.startBinding,ps[0]),head(e.endBinding,ps.at(-1)!)]);}
  changeSloppiness(roughness:number){this.applyStyle({roughness},()=>({seed:Math.floor(Math.random()*2**31)}));}
  bindEndpoints(id:string,tol:number){const e=this.byId.get(id);if(!e||!linear(e)||!e.points?.length)return;const targets=[e.points[0],e.points.at(-1)!].map(p=>{const q=world(e,p);return this.index.visible([q[0]-tol,q[1]-tol,q[0]+tol,q[1]+tol]).reverse().find(v=>v.e.id!==id&&bindable(v.e)&&this.pointHits(v.e,q,tol))?.e.id;});if(targets[0])e.startBinding=targets[0];else delete e.startBinding;if(targets[1])e.endBinding=targets[1];else delete e.endBinding;}
  pointHits(e:Element,p:Point,tol:number){const q=local(e,p);return q[0]>=-tol&&q[1]>=-tol&&q[0]<=e.width+tol&&q[1]<=e.height+tol;}
  updateBindings(changedIds?:Set<string>,rerouteAll=false){if(!this.before)return;for(const e of this.board.elements){if(this.selected.has(e.id))continue;const old=this.beforeById.get(e.id);if(!old?.points?.length||!e.points)continue;
      for(const [end,id] of [[0,old.startBinding],[old.points.length-1,old.endBinding]] as [number,string|undefined][]){if(!id)continue;const a=this.beforeById.get(id),b=this.byId.get(id);if(!a||!b||!this.selected.has(id))continue;const q=local(a,world(old,old.points[end])),point=world(b,[q[0]/Math.max(1,a.width)*b.width,q[1]/Math.max(1,a.height)*b.height]);e.points[end?e.points.length-1:0]=local(e,point);changedIds?.add(e.id);}
      if((e.elbowed||e.bezier)&&(rerouteAll||changedIds?.has(e.id)!==false)&&(this.selected.has(e.startBinding??'')||this.selected.has(e.endBinding??''))){this.reroute(e);changedIds?.add(e.id);}}}
}
let measure:CanvasRenderingContext2D|undefined;
export function textLines(e:Element):string[]{
  const text=e.text??'';if(!e.wrapText)return text.split('\n');
  measure??=document.createElement('canvas').getContext('2d')!;measure.font=`${e.fontSize??20}px "${fontFamily(e.fontFamily)}"`;
  const result:string[]=[];for(const line of text.split('\n')){let current='';for(const word of line.split(/(\s+)/)){if(current&&measure.measureText(current+word).width>e.width){result.push(current.trimEnd());current=word.trimStart();}else current+=word;}result.push(current);}return result;
}
export function sizeText(e:Element){if(typeof document==='undefined'){e.height=Math.max(1,(e.text??'').split('\n').length)*(e.fontSize??20)*(e.lineHeight??1.25);return;}
  const lines=textLines(e);e.height=Math.max(1,lines.length)*(e.fontSize??20)*(e.lineHeight??1.25);
  if(!e.wrapText&&!e.containerId){measure??=document.createElement('canvas').getContext('2d')!;measure.font=`${e.fontSize??20}px "${fontFamily(e.fontFamily)}"`;const w=Math.max(1,...lines.map(s=>measure!.measureText(s).width));if(e.textAlign==='center')e.x+=(e.width-w)/2;else if(e.textAlign==='right')e.x+=e.width-w;e.width=w;}}
function textBox(c:Element):Rect {let ox=0,oy=0,w=c.width,h=c.height;if(c.type==='ellipse'){const k=1-Math.SQRT1_2;ox=w/2*k;oy=h/2*k;w=Math.round(w*Math.SQRT1_2);h=Math.round(h*Math.SQRT1_2);}if(c.type==='diamond'){ox=w/4;oy=h/4;w=Math.round(w/2);h=Math.round(h/2);}return [c.x+ox+5,c.y+oy+5,Math.max(20,w-10),h-10];}
function placeBoundText(t:Element,c:Element){const [x,y,w,h]=textBox(c);t.x=x;t.width=w;t.angle=c.angle;sizeText(t);t.y=t.verticalAlign==='top'?y:t.verticalAlign==='bottom'?y+h-t.height:y+(h-t.height)/2;}
