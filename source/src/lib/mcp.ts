// Board edits requested through the MCP server (an AI agent): JSON specs validated here, applied to the Editor as one undo step per call.
import { Editor,sizeText } from './editor';
import { newElement,uid,clone,type Element,type Kind,type LinkTarget,type Point,type StoredImage } from './types';
import { bounds,connectorHandles,curveMid,distance,normalizePoints,world,bindable } from './geometry';

export interface McpServices { importImage(source:string):Promise<StoredImage> }
export type SpecType='rectangle'|'ellipse'|'diamond'|'text'|'line'|'arrow'|'freedraw'|'note'|'image'|'frame';
type Ref=string;
export interface ElementSpec {
  ref?:string;type:SpecType;x?:number;y?:number;width?:number;height?:number;angle?:number;
  strokeColor?:string;backgroundColor?:string;fillStyle?:string;strokeWidth?:number;strokeStyle?:string;roughness?:number;opacity?:number;
  rounded?:boolean;locked?:boolean;link?:string|null;group?:string;frame?:Ref|null;
  text?:string;fontSize?:number;fontFamily?:number|string;textAlign?:string;verticalAlign?:string;textColor?:string;
  points?:Point[];pressures?:number[];from?:Ref|null;to?:Ref|null;arrowType?:'straight'|'curve'|'elbow';
  startArrowhead?:string|null;endArrowhead?:string|null;label?:string|null;
  path?:string;markdown?:string;source?:string;name?:string;children?:Ref[];
}
export type UpdateSpec=Omit<Partial<ElementSpec>,'type'|'ref'>&{id:string};

const TYPES:SpecType[]=['rectangle','ellipse','diamond','text','line','arrow','freedraw','note','image','frame'];
const FILLS=['solid','hachure','cross-hatch','zigzag'],STROKES=['solid','dashed','dotted'],ALIGNS=['left','center','right'],VALIGNS=['top','middle','bottom'],ARROWS=['straight','curve','elbow'];
const HEADS=['arrow','bar','dot','circle','circle_outline','triangle','triangle_outline','diamond','diamond_outline',
  ...['one','many','one_or_many','exactly_one','zero_or_one','zero_or_many'].flatMap(c=>[`cardinality_${c}`,`crowfoot_${c}`])];
const FONTS:Record<string,number>={virgil:1,'liberation sans':2,helvetica:2,sans:2,'sans-serif':2,cascadia:3,code:3,monospace:3,excalifont:5,nunito:6,'lilita one':7,lilita:7,'comic shanns':8};
const NOTE_PROPS={useObsidianDefaults:true,backgroundColor:'#fff',backgroundMatchCanvas:false,backgroundMatchElement:true,backgroundOpacity:100,borderColor:'#fff',borderMatchElement:true,borderOpacity:0,filenameVisible:true};
const SHAPES=['rectangle','ellipse','diamond'];
const isShape=(e:Element)=>SHAPES.includes(e.type),isLinear=(e:Element)=>e.type==='line'||e.type==='arrow';
const has=(o:object,k:string)=>Object.prototype.hasOwnProperty.call(o,k)&&(o as Record<string,unknown>)[k]!==undefined;

// ---- validation helpers ----
function fail(msg:string):never{throw new Error(msg);}
function num(v:unknown,what:string,min=-Infinity,max=Infinity):number{if(typeof v!=='number'||!Number.isFinite(v))fail(`${what} must be a finite number`);if(v<min||v>max)fail(`${what} must be between ${min} and ${max}`);return v;}
function str(v:unknown,what:string):string{if(typeof v!=='string')fail(`${what} must be a string`);return v;}
function oneOf(v:unknown,list:readonly string[],what:string):string{if(typeof v!=='string'||!list.includes(v))fail(`${what} must be one of: ${list.join(', ')}`);return v;}
function points(v:unknown,what:string,min=2):Point[]{if(!Array.isArray(v)||v.length<min)fail(`${what} must be an array of at least ${min} [x,y] points`);
  return v.map((p,i)=>{if(!Array.isArray(p)||p.length<2)fail(`${what}[${i}] must be [x,y]`);return [num(p[0],`${what}[${i}][0]`),num(p[1],`${what}[${i}][1]`)] as Point;});}
function fontId(v:unknown):number{if(typeof v==='number'){if(![1,2,3,5,6,7,8].includes(v))fail('fontFamily id must be one of 1,2,3,5,6,7,8');return v;}
  const id=FONTS[str(v,'fontFamily').trim().toLowerCase()];if(!id)fail(`Unknown fontFamily "${v}" (use Virgil, Liberation Sans, Cascadia, Excalifont, Nunito, Lilita One or Comic Shanns)`);return id;}
function head(v:unknown,what:string):string|null{if(v===null||v==='none')return null;return oneOf(v,HEADS,what);}
/** Same as Canvas `parseLink`: http(s)/obsidian URLs, otherwise a `[[Note#anchor|alias]]` wiki link. */
function parseLink(raw:string):LinkTarget{if(/^https?:|^obsidian:/i.test(raw))return {kind:'url',target:raw};const [target,anchor]=raw.replace(/^\[\[|\]\]$/g,'').split('|')[0].split('#');return anchor?{kind:'note',target,anchor}:{kind:'note',target};}
const center=(e:Element):Point=>world(e,[e.width/2,e.height/2]);
const rounding=(e:Element)=>({type:['rectangle','image','embeddable','frame'].includes(e.type)?3:2});

/** Text size: wrapped/bound text keeps its width; free text gets its natural width (a character-width estimate without a DOM) and keeps `x`. */
function fitText(t:Element){if(t.wrapText||t.containerId){sizeText(t);return;}
  const align=t.textAlign;t.width=Math.max(1,...(t.text??'').split('\n').map(l=>[...l].length))*(t.fontSize??20)*.56;t.textAlign='left';sizeText(t);
  if(align===undefined)delete t.textAlign;else t.textAlign=align;}
function newText(text:string,p:Point):Element{return {...newElement('text',p),text,fontSize:20,fontFamily:5,textAlign:'left',verticalAlign:'top',lineHeight:1.25,wrapText:false};}
/** Halfway along a line/arrow (the curve's middle for a curved connector), world coordinates. */
function midpoint(e:Element):Point{if(e.bezier){const m=curveMid(e);if(m)return world(e,m);}const ps=(e.points??[]).map(q=>world(e,q));
  let total=0;for(let i=1;i<ps.length;i++)total+=distance(ps[i-1],ps[i]);let left=total/2;
  for(let i=1;i<ps.length;i++){const d=distance(ps[i-1],ps[i]);if(d>=left&&d>0){const k=left/d;return [ps[i-1][0]+(ps[i][0]-ps[i-1][0])*k,ps[i-1][1]+(ps[i][1]-ps[i-1][1])*k];}left-=d;}return ps[0]??[e.x,e.y];}
/** Connection point of `shape` facing `other`: the middle of its side nearest to it, as the connector dots attach. */
function anchor(shape:Element,other:Point):Point{return connectorHandles(shape,0).map(h=>h.anchor).reduce((a,b)=>distance(b,other)<distance(a,other)?b:a);}

/** Style, text and link fields shared by add and update (no geometry, no text content). */
function applyStyle(e:Element,s:Partial<ElementSpec>){
  if(has(s,'strokeColor'))e.strokeColor=str(s.strokeColor,'strokeColor');
  if(has(s,'backgroundColor'))e.backgroundColor=str(s.backgroundColor,'backgroundColor');
  if(has(s,'fillStyle'))e.fillStyle=oneOf(s.fillStyle,FILLS,'fillStyle');
  if(has(s,'strokeWidth'))e.strokeWidth=num(s.strokeWidth,'strokeWidth',0.1,100);
  if(has(s,'strokeStyle'))e.strokeStyle=oneOf(s.strokeStyle,STROKES,'strokeStyle');
  if(has(s,'roughness')){const r=num(s.roughness,'roughness',0,2);if(r!==e.roughness){e.roughness=r;e.seed=Math.floor(Math.random()*2147483647);}}
  if(has(s,'opacity'))e.opacity=num(s.opacity,'opacity',0,100);
  if(has(s,'angle'))e.angle=num(s.angle,'angle')*Math.PI/180;
  if(has(s,'rounded')){if(typeof s.rounded!=='boolean')fail('rounded must be a boolean');e.roundness=s.rounded?rounding(e):null;}
  if(has(s,'link')){if(s.link===null||s.link===''){delete e.link;delete e.linkTarget;}else{const l=str(s.link,'link').trim();e.link=l;e.linkTarget=parseLink(l);}}
  if(isLinear(e)&&e.type==='arrow'){if(has(s,'startArrowhead'))e.startArrowhead=head(s.startArrowhead,'startArrowhead');if(has(s,'endArrowhead'))e.endArrowhead=head(s.endArrowhead,'endArrowhead');}
}
/** Font fields of a text element (the shape's label or a text element). */
function applyFont(t:Element,s:Partial<ElementSpec>){
  if(has(s,'fontSize'))t.fontSize=num(s.fontSize,'fontSize',1,1000);
  if(has(s,'fontFamily'))t.fontFamily=fontId(s.fontFamily);
  if(has(s,'textAlign'))t.textAlign=oneOf(s.textAlign,ALIGNS,'textAlign');
  if(has(s,'verticalAlign'))t.verticalAlign=oneOf(s.verticalAlign,VALIGNS,'verticalAlign');
  if(has(s,'textColor'))t.strokeColor=str(s.textColor,'textColor');
}
function setNote(e:Element,s:Partial<ElementSpec>){
  if(has(s,'path')){const target=str(s.path,'path').trim().replace(/\\/g,'/');if(!target)fail('note path must not be empty');
    e.link=`[[${target}]]`;e.linkTarget={kind:'note',target};const data={...(e.customData??{})};delete data.markdown;data.mdProps=clone(NOTE_PROPS);e.customData=data;}
  else if(has(s,'markdown')){const markdown=str(s.markdown,'markdown');delete e.link;delete e.linkTarget;e.customData={...(e.customData??{}),markdown};if(!e.customData.mdProps)e.customData.mdProps={useObsidianDefaults:true};}
}
/** Absolute world points onto a line/arrow/freedraw (local points, normalized box). */
function setPoints(e:Element,ps:Point[]){e.angle=0;e.x=ps[0][0];e.y=ps[0][1];e.points=ps.map(p=>[p[0]-e.x,p[1]-e.y]);normalizePoints(e);}
function scalePoints(e:Element,w?:number,h?:number){if(!e.points?.length)return;const kx=w!==undefined?w/Math.max(1,e.width):1,ky=h!==undefined?h/Math.max(1,e.height):1;
  e.points=e.points.map(p=>[p[0]*kx,p[1]*ky]);normalizePoints(e);}

/** Runs `edit` as exactly one undo step; any error restores the board as it was. */
function step<T>(ed:Editor,edit:()=>T):T{
  if(ed.viewMode)fail('The board is in view mode: edits are not allowed');
  ed.finishText();ed.finishLine();if(ed.before||ed.gesture)fail('The board is busy with an edit in progress; retry shortly');
  const selected=new Set(ed.selected);ed.begin();
  try{const out=edit();ed.selected=new Set([...selected].filter(id=>ed.byId.has(id)));ed.changed();ed.commit();return out;}
  catch(error){ed.selected=selected;ed.cancel();throw error;}
}
/** Bound text and arrow label of `e`, if any. */
const boundText=(ed:Editor,e:Element)=>ed.board.elements.find(v=>v.containerId===e.id&&v.type==='text');
function arrowLabel(ed:Editor,e:Element):{text:Element;group:string}|undefined{if(!isLinear(e))return;
  for(const g of e.groupIds??[]){const members=ed.board.elements.filter(v=>v.groupIds?.includes(g));if(members.length===2){const t=members.find(v=>v!==e&&v.type==='text'&&!v.containerId);if(t)return {text:t,group:g};}}}
/** Keeps a frame below its children (it is hit like a filled box, so above them it would take their clicks). */
function frameBelow(ed:Editor,frameId:string){const els=ed.board.elements,i=els.findIndex(v=>v.id===frameId),first=els.findIndex(v=>v.frameId===frameId);
  if(i<0||first<0||i<first)return;const [f]=els.splice(i,1);els.splice(first,0,f);}
/** Places the arrow ends on the shapes they are bound to (side middles facing each other); curved and elbow arrows reroute. */
function connect(ed:Editor,e:Element,ps?:Point[]){
  const cur=(e.points??[]).map(q=>world(e,q)),from=e.startBinding?ed.byId.get(e.startBinding):undefined,to=e.endBinding?ed.byId.get(e.endBinding):undefined;
  // Without new points a curve keeps only its ends and bend point, an elbow arrow its ends.
  const w=ps??(e.bezier?(cur.length===7?[cur[0],cur[3],cur[6]]:[cur[0],cur.at(-1)!]):e.elbowed?[cur[0],cur.at(-1)!]:cur);
  if(w.length<2)fail(`Arrow ${e.id} needs points or both from and to`);const n=w.length;
  if(from)w[0]=anchor(from,n>2?w[1]:to?center(to):w[n-1]);
  if(to)w[n-1]=anchor(to,w[n-2]);
  if(e.bezier){const m=n>2?w[Math.floor(n/2)]:undefined;setPoints(e,m?[w[0],w[0],w[0],m,w[n-1],w[n-1],w[n-1]]:[w[0],w[n-1]]);}
  else if(e.elbowed)setPoints(e,[w[0],w[n-1]]);else setPoints(e,w);
  if(e.bezier||e.elbowed)ed.reroute(e);
}
function arrowType(e:Element,v:unknown){const t=oneOf(v,ARROWS,'arrowType');delete e.bezier;e.elbowed=t==='elbow';if(t==='curve'){e.bezier=true;e.roundness={type:2};}else e.roundness=null;if(e.type!=='arrow')delete e.elbowed;}

export async function addElements(ed:Editor,specs:ElementSpec[],services:McpServices):Promise<{ids:Record<string,string>;created:string[]}>{
  if(ed.viewMode)fail('The board is in view mode: edits are not allowed');
  if(!Array.isArray(specs)||!specs.length)fail('elements must be a non-empty array');
  // Validate types and refs up front (forward references inside the batch are allowed).
  const ids:Record<string,string>={},main:string[]=[];
  specs.forEach((s,i)=>{if(!s||typeof s!=='object')fail(`elements[${i}] must be an object`);if(!TYPES.includes(s.type))fail(`elements[${i}].type must be one of: ${TYPES.join(', ')}`);
    const id=uid();main.push(id);if(s.ref!==undefined){const r=str(s.ref,`elements[${i}].ref`);if(ids[r])fail(`Duplicate ref "${r}"`);ids[r]=id;}});
  // Images are copied into the app before the edit starts (async), so the undo step itself stays synchronous.
  const images=new Map<number,StoredImage>();
  for(const [i,s] of specs.entries())if(s.type==='image'){const src=str(s.source,`elements[${i}].source`).trim();if(!src)fail(`elements[${i}].source must not be empty`);images.set(i,await services.importImage(src));}
  return step(ed,()=>{
    const resolve=(v:unknown,what:string)=>{const r=str(v,what);const id=ids[r]??(ed.byId.has(r)?r:undefined);if(!id)fail(`${what}: unknown element id or ref "${r}"`);return id;};
    const created:string[]=[],els:Element[]=[],extra=new Map<string,Element[]>(),groups=new Map<string,string>(),late:(()=>void)[]=[];
    specs.forEach((s,i)=>{const at=`elements[${i}]`,id=main[i];
      const x=has(s,'x')?num(s.x,`${at}.x`):0,y=has(s,'y')?num(s.y,`${at}.y`):0;
      const size=(w:number,h:number):[number,number]=>[has(s,'width')?num(s.width,`${at}.width`,1):w,has(s,'height')?num(s.height,`${at}.height`,1):h];
      const kind:Kind=s.type==='note'?'embeddable':s.type;let e:Element={...newElement(kind,[x,y]),id};
      if(SHAPES.includes(s.type)||s.type==='frame'){[e.width,e.height]=size(160,80);if(s.type==='frame'){e.name=has(s,'name')?str(s.name,`${at}.name`):'Frame';e.backgroundColor='transparent';}}
      else if(s.type==='text'){e={...newText(str(s.text,`${at}.text`),[x,y]),id};if(has(s,'width')){e.width=num(s.width,`${at}.width`,1);e.wrapText=true;}}
      else if(s.type==='note'){[e.width,e.height]=size(560,480);if(!has(s,'path')&&!has(s,'markdown'))fail(`${at}: a note needs path or markdown`);
        if(has(s,'markdown')&&!has(s,'path')){e.strokeWidth=1;e.roundness={type:3};}setNote(e,s);}
      else if(s.type==='image'){const image=images.get(i)!;ed.board.images[image.id]=clone(image.ref);const w0=Math.max(1,image.width??image.ref.width),h0=Math.max(1,image.height??image.ref.height),k=Math.min(1,800/Math.max(w0,h0));
        let w=w0*k,h=h0*k;if(has(s,'width')&&has(s,'height')){w=num(s.width,`${at}.width`,1);h=num(s.height,`${at}.height`,1);}else if(has(s,'width')){w=num(s.width,`${at}.width`,1);h=w*h0/w0;}else if(has(s,'height')){h=num(s.height,`${at}.height`,1);w=h*w0/h0;}
        Object.assign(e,{width:w,height:h,strokeColor:'transparent',imageId:image.id,scale:[1,1]});}
      else if(s.type==='freedraw'){const ps=points(s.points,`${at}.points`,1);if(ps.length===1)ps.push([...ps[0]]);setPoints(e,ps);
        if(has(s,'pressures')){const pr=s.pressures;if(!Array.isArray(pr)||pr.length!==ps.length)fail(`${at}.pressures must have one value per point`);e.pressures=pr.map((v,j)=>num(v,`${at}.pressures[${j}]`,0,1));e.simulatePressure=false;}
        else{e.pressures=ps.map(()=>.5);e.simulatePressure=true;}e.strokeOptions={variability:'variable',streamline:.5};}
      else{// line / arrow: geometry is set once every element exists (bound ends need the shapes' final size).
        if(s.type==='arrow'){e.startArrowhead=null;e.endArrowhead='arrow';}if(has(s,'arrowType'))arrowType(e,s.arrowType);
        const ps=has(s,'points')?points(s.points,`${at}.points`):undefined,from=has(s,'from')&&s.from!==null?resolve(s.from,`${at}.from`):undefined,to=has(s,'to')&&s.to!==null?resolve(s.to,`${at}.to`):undefined;
        if(!ps&&!(from&&to))fail(`${at}: a ${s.type} needs points, or from and to`);
        e.points=[[0,0],[1,1]];
        late.push(()=>{for(const [k,b] of [['startBinding',from],['endBinding',to]] as const)if(b){const t=ed.byId.get(b)!;if(!bindable(t)||t.id===id)fail(`${at}: element "${b}" cannot be connected to`);e[k]=b;}
          connect(ed,e,ps?ps.map(p=>[...p] as Point):[center(ed.byId.get(from!)!),center(ed.byId.get(to!)!)]);
          if(has(s,'label')&&s.label!==null&&str(s.label,`${at}.label`).trim()){const t=newText(s.label!,[0,0]);t.textAlign='center';t.strokeColor=e.strokeColor;applyFont(t,s);fitText(t);
            const m=midpoint(e);t.x=m[0]-t.width/2;t.y=m[1]-t.height/2;const g=uid();e.groupIds=[...(e.groupIds??[]),g];t.groupIds=[g];
            const list=extra.get(id)??[];list.push(t);extra.set(id,list);ed.board.elements.push(t);created.push(t.id);ed.byId.set(t.id,t);}});
      }
      if(s.type!=='text'||!has(s,'textColor'))applyStyle(e,s);else applyStyle(e,{...s,strokeColor:s.textColor});
      if(s.type==='text'){applyFont(e,s);fitText(e);}
      if(SHAPES.includes(s.type)&&has(s,'text')&&str(s.text,`${at}.text`).trim()){const t=newText(s.text!,[e.x,e.y]);Object.assign(t,{containerId:id,wrapText:true,textAlign:'center',verticalAlign:'middle',strokeColor:e.strokeColor,width:e.width});applyFont(t,s);extra.set(id,[t]);}
      else if(has(s,'text')&&!SHAPES.includes(s.type)&&s.type!=='text')fail(`${at}: text is only for rectangle, ellipse, diamond and text elements (use label on arrows)`);
      if(has(s,'group')){const g=str(s.group,`${at}.group`);if(!groups.has(g))groups.set(g,uid());}
      els.push(e);});
    // Frames first (below their content), then everything else in order, each followed by its bound text.
    const order=[...els.filter(e=>e.type==='frame'),...els.filter(e=>e.type!=='frame')];
    for(const e of order){ed.board.elements.push(e,...(extra.get(e.id)??[]));created.push(e.id,...(extra.get(e.id)??[]).map(t=>t.id));}
    ed.reindex();
    for(const e of els)for(const t of extra.get(e.id)??[])ed.layoutText(t);
    for(const f of late)f();
    // Frames, groups and locks once the geometry is final.
    specs.forEach((s,i)=>{const at=`elements[${i}]`,e=ed.byId.get(main[i])!,attached=[e,...(extra.get(e.id)??[])];
      if(has(s,'frame')&&s.frame!==null){const f=resolve(s.frame,`${at}.frame`);if(ed.byId.get(f)?.type!=='frame')fail(`${at}.frame: "${s.frame}" is not a frame`);for(const v of attached)v.frameId=f;}
      if(s.type==='frame'&&has(s,'children')){if(!Array.isArray(s.children))fail(`${at}.children must be an array of ids or refs`);
        s.children.forEach((c,j)=>{const cid=resolve(c,`${at}.children[${j}]`),child=ed.byId.get(cid)!;if(child.type==='frame')fail(`${at}.children[${j}]: frames cannot be nested`);
          for(const v of [child,...ed.board.elements.filter(v=>v.containerId===cid)])v.frameId=e.id;});}});
    specs.forEach((s,i)=>{const e=ed.byId.get(main[i])!;
      if(s.type==='frame'&&!has(s,'width')&&!has(s,'height')){const kids=ed.board.elements.filter(v=>v.frameId===e.id);
        if(kids.length){const b=kids.map(bounds).reduce((a,c)=>[Math.min(a[0],c[0]),Math.min(a[1],c[1]),Math.max(a[2],c[2]),Math.max(a[3],c[3])]);
          if(!has(s,'x'))e.x=b[0]-32;if(!has(s,'y'))e.y=b[1]-32;e.width=Math.max(1,b[2]+32-e.x);e.height=Math.max(1,b[3]+32-e.y);}}
      if(e.type==='frame')frameBelow(ed,e.id);
      if(has(s,'group')){const g=groups.get(s.group!)!;for(const v of [e,...(extra.get(e.id)??[])])v.groupIds=[...(v.groupIds??[]),g];}
      if(has(s,'locked')){if(typeof s.locked!=='boolean')fail(`elements[${i}].locked must be a boolean`);if(s.locked)e.locked=true;}});
    return {ids,created};
  });
}

const UPDATE_KEYS=new Set(['id','x','y','width','height','angle','strokeColor','backgroundColor','fillStyle','strokeWidth','strokeStyle','roughness','opacity','rounded','locked','link','frame',
  'text','fontSize','fontFamily','textAlign','verticalAlign','textColor','points','pressures','from','to','arrowType','startArrowhead','endArrowhead','label','path','markdown','name']);
export function updateElements(ed:Editor,updates:UpdateSpec[]):{updated:string[]}{
  if(!Array.isArray(updates)||!updates.length)fail('updates must be a non-empty array');
  return step(ed,()=>{const updated:string[]=[],moved=new Set<string>(),refit=new Set<Element>(),wired=new Map<string,Point[]|undefined>();
    updates.forEach((u,i)=>{const at=`updates[${i}]`;if(!u||typeof u!=='object')fail(`${at} must be an object`);
      const e=ed.byId.get(str(u.id,`${at}.id`));if(!e)fail(`${at}: unknown element id "${u.id}"`);
      for(const k of Object.keys(u))if(!UPDATE_KEYS.has(k))fail(`${at}: "${k}" cannot be updated${k==='type'||k==='ref'?'':' (unknown field)'}`);
      if(e.locked&&u.locked!==false)fail(`${at}: element "${e.id}" is locked (send locked:false to unlock it)`);
      if(has(u,'locked')){if(typeof u.locked!=='boolean')fail(`${at}.locked must be a boolean`);if(u.locked)e.locked=true;else delete e.locked;}
      const before=JSON.stringify([e.x,e.y,e.width,e.height,e.angle]);
      // Geometry.
      if(has(u,'x'))e.x=num(u.x,`${at}.x`);if(has(u,'y'))e.y=num(u.y,`${at}.y`);
      const w=has(u,'width')?num(u.width,`${at}.width`,1):undefined,h=has(u,'height')?num(u.height,`${at}.height`,1):undefined;
      if(e.points&&(w!==undefined||h!==undefined)&&!has(u,'points'))scalePoints(e,w,h);
      else if(e.type==='image'&&(w===undefined)!==(h===undefined)){const r=e.height/Math.max(1,e.width);if(w!==undefined){e.width=w;e.height=w*r;}else{e.height=h!;e.width=h!/r;}}
      else{if(w!==undefined){e.width=w;if(e.type==='text'&&!e.containerId)e.wrapText=true;}if(h!==undefined)e.height=h;}
      if(e.type==='text'&&has(u,'textColor'))applyStyle(e,{...u,strokeColor:u.textColor});else applyStyle(e,u);
      if(has(u,'arrowType')){if(e.type!=='arrow')fail(`${at}: arrowType is only for arrows`);const ps=e.points??[],ends=[world(e,ps[0]),world(e,ps.at(-1)!)];
        // As Editor.changeArrowType: leaving or entering a curve/elbow keeps only the two ends.
        const reset=e.elbowed||e.bezier||u.arrowType==='elbow';arrowType(e,u.arrowType);wired.set(e.id,reset?ends:undefined);}
      if(has(u,'points')){if(!e.points)fail(`${at}: points are only for lines, arrows and freedraw`);const ps=points(u.points,`${at}.points`,e.type==='freedraw'?1:2);
        if(e.type==='freedraw'){if(ps.length===1)ps.push([...ps[0]]);setPoints(e,ps);e.pressures=has(u,'pressures')&&Array.isArray(u.pressures)&&u.pressures.length===ps.length?u.pressures.map((v,j)=>num(v,`${at}.pressures[${j}]`,0,1)):ps.map(()=>.5);e.simulatePressure=!has(u,'pressures');}
        else wired.set(e.id,ps);}
      for(const [key,k] of [['from','startBinding'],['to','endBinding']] as const)if(has(u,key)){if(!isLinear(e))fail(`${at}: ${key} is only for lines and arrows`);const v=(u as Record<string,unknown>)[key];
        if(v===null)delete e[k];else{const id=str(v,`${at}.${key}`),t=ed.byId.get(id);if(!t)fail(`${at}.${key}: unknown element id "${id}"`);if(!bindable(t)||t.id===e.id)fail(`${at}.${key}: element "${id}" cannot be connected to`);e[k]=id;}
        if(!wired.has(e.id))wired.set(e.id,undefined);}
      // Text.
      if(e.type==='text'){if(has(u,'text'))e.text=str(u.text,`${at}.text`);applyFont(e,u);}
      else if(isShape(e)&&(has(u,'text')||['fontSize','fontFamily','textAlign','verticalAlign','textColor'].some(k=>has(u,k)))){let t=boundText(ed,e);
        if(!t&&has(u,'text')&&str(u.text,`${at}.text`).trim()){t=newText('',[e.x,e.y]);Object.assign(t,{containerId:e.id,wrapText:true,textAlign:'center',verticalAlign:'middle',strokeColor:e.strokeColor,width:e.width,groupIds:clone(e.groupIds??[])});if(e.frameId)t.frameId=e.frameId;ed.board.elements.push(t);ed.byId.set(t.id,t);}
        if(t){if(has(u,'text'))t.text=str(u.text,`${at}.text`);applyFont(t,u);if(!t.text?.trim())ed.board.elements=ed.board.elements.filter(v=>v!==t);}}
      else if(has(u,'text'))fail(`${at}: text is only for rectangle, ellipse, diamond and text elements`);
      if(has(u,'label')){if(!isLinear(e))fail(`${at}: label is only for lines and arrows`);const l=arrowLabel(ed,e),v=u.label==null?'':str(u.label,`${at}.label`);
        if(!v.trim()&&l){ed.board.elements=ed.board.elements.filter(x=>x!==l.text);e.groupIds=(e.groupIds??[]).filter(g=>g!==l.group);}
        else if(v.trim()){if(l)l.text.text=v;else{const t=newText(v,[0,0]);t.textAlign='center';t.strokeColor=e.strokeColor;const g=uid();e.groupIds=[g,...(e.groupIds??[])];t.groupIds=clone(e.groupIds);if(e.frameId)t.frameId=e.frameId;ed.board.elements.push(t);ed.byId.set(t.id,t);}
          const t=arrowLabel(ed,e)!.text;applyFont(t,u);refit.add(t);}}
      if(e.type==='embeddable'&&(has(u,'path')||has(u,'markdown')))setNote(e,u);else if(has(u,'path')||has(u,'markdown'))fail(`${at}: path and markdown are only for notes`);
      if(has(u,'name')){if(e.type!=='frame')fail(`${at}: name is only for frames`);e.name=str(u.name,`${at}.name`);}
      if(has(u,'frame')){const parts=[e,...ed.board.elements.filter(v=>v.containerId===e.id)];
        if(u.frame===null)for(const v of parts)delete v.frameId;else{const f=str(u.frame,`${at}.frame`),fe=ed.byId.get(f);if(fe?.type!=='frame'||f===e.id)fail(`${at}.frame: "${f}" is not a frame`);for(const v of parts)v.frameId=f;frameBelow(ed,f);}}
      if(JSON.stringify([e.x,e.y,e.width,e.height,e.angle])!==before&&!e.points)moved.add(e.id);
      if(!updated.includes(e.id))updated.push(e.id);});
    ed.reindex();
    // Text layout (shape labels may grow their container), then the arrows bound to moved shapes follow as when dragged in the UI.
    for(const t of ed.board.elements)if(t.type==='text'&&(updated.includes(t.id)||(t.containerId&&updated.includes(t.containerId)))){
      if(t.containerId){const c=ed.byId.get(t.containerId),hb=c?.height;ed.layoutText(t);if(c&&c.height!==hb)moved.add(c.id);}else fitText(t);}
    const keep=ed.selected;ed.selected=new Set([...moved,...wired.keys()]);try{ed.updateBindings(new Set());}finally{ed.selected=keep;}
    for(const [id,ps] of wired){const e=ed.byId.get(id)!;connect(ed,e,ps);}
    for(const t of refit)fitText(t);
    // Labels stay at the middle of arrows whose path changed.
    for(const e of ed.board.elements){if(!isLinear(e))continue;const l=arrowLabel(ed,e);if(!l)continue;const b=ed.beforeById.get(e.id);
      if(b&&JSON.stringify([b.x,b.y,b.points])===JSON.stringify([e.x,e.y,e.points])&&ed.beforeById.get(l.text.id)?.text===l.text.text)continue;
      const m=midpoint(e);l.text.x=m[0]-l.text.width/2;l.text.y=m[1]-l.text.height/2;}
    return {updated};
  });
}

export function deleteElements(ed:Editor,ids:string[]):{deleted:string[]}{
  if(!Array.isArray(ids)||!ids.length)fail('ids must be a non-empty array');
  return step(ed,()=>{const gone=new Set<string>();
    ids.forEach((v,i)=>{const id=str(v,`ids[${i}]`),e=ed.byId.get(id);if(!e)fail(`Unknown element id "${id}"`);if(e.locked)fail(`Element "${id}" is locked`);gone.add(id);});
    for(const e of ed.board.elements){if(!gone.has(e.id))continue;const l=arrowLabel(ed,e);if(l)gone.add(l.text.id);}
    for(const e of ed.board.elements)if(e.containerId&&gone.has(e.containerId))gone.add(e.id);
    const deleted=ed.board.elements.filter(e=>gone.has(e.id)).map(e=>e.id);ed.board.elements=ed.board.elements.filter(e=>!gone.has(e.id));
    for(const e of ed.board.elements){if(e.startBinding&&gone.has(e.startBinding))delete e.startBinding;if(e.endBinding&&gone.has(e.endBinding))delete e.endBinding;if(e.frameId&&gone.has(e.frameId))delete e.frameId;}
    ed.reindex();return {deleted};
  });
}

/** Editor `group`/`ungroup` on `ids`, selected as a click would (whole outermost group, with bound texts). */
export function groupElements(ed:Editor,ids:string[],ungroup=false):{groupId?:string}{
  if(!Array.isArray(ids)||!ids.length)fail('ids must be a non-empty array');
  return step(ed,()=>{const sel=new Set<string>();
    ids.forEach((v,i)=>{const id=str(v,`ids[${i}]`),e=ed.byId.get(id);if(!e)fail(`Unknown element id "${id}"`);const parent=e.containerId??id,g=ed.byId.get(parent)?.groupIds?.at(-1);
      for(const x of ed.board.elements)if(x.id===parent||x.containerId===parent||(g&&x.groupIds?.includes(g)))sel.add(x.id);});
    const els=ed.board.elements.filter(e=>sel.has(e.id));
    if(ungroup){const groups=new Set(els.flatMap(e=>e.groupIds?.slice(-1)??[]));for(const e of els)if(!e.locked)e.groupIds=(e.groupIds??[]).filter(g=>!groups.has(g));return {};}
    const groupId=uid();for(const e of els)if(!e.locked)e.groupIds=[...(e.groupIds??[]),groupId];return {groupId};
  });
}
