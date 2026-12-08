import rough from 'roughjs';
import type { Drawable, Options, Op } from 'roughjs/bin/core';
import { getStrokePoints } from 'perfect-freehand';
import { Graphics, GraphicsPath } from 'pixi.js';
import type { Element, Point } from '../lib/types';
import { distance, rotate } from '../lib/geometry';
const generator=rough.generator();
export function color(css:string,dark:boolean):string {
  if(!dark||!/^#[0-9a-f]{6}$/i.test(css))return css;
  const [r,g,b]=[1,3,5].map(i=>.93-.86*parseInt(css.slice(i,i+2),16)/255);
  return '#'+[-.574*r+1.430*g+.144*b,.426*r+.430*g+.144*b,.426*r+1.430*g-.856*b].map(v=>Math.round(Math.max(0,Math.min(1,v))*255).toString(16).padStart(2,'0')).join('');
}
const hexRgb=(css:string)=>{let h=css.trim().replace('#','');if(h.length===3)h=[...h].map(c=>c+c).join('');const n=/^[0-9a-f]{6}$/i.test(h)?parseInt(h,16):0xffffff;return [n>>16&255,n>>8&255,n&255];};
/** HSL lightness shifted by `by` points (color-master `lighterBy`/`darkerBy`), as #rrggbb. */
function shiftLightness([r,g,b]:number[],by:number):string{const [R,G,B]=[r/255,g/255,b/255],max=Math.max(R,G,B),min=Math.min(R,G,B),l=(max+min)/2,d=max-min;
  let h=0,s=0;if(d){s=d/(1-Math.abs(2*l-1));h=max===R?((G-B)/d)%6:max===G?(B-R)/d+2:(R-G)/d+4;h*=60;if(h<0)h+=360;}
  const L=Math.max(0,Math.min(1,l+by/100)),c=(1-Math.abs(2*L-1))*s,x=c*(1-Math.abs((h/60)%2-1)),m=L-c/2;
  const [a,b2,c2]=h<60?[c,x,0]:h<120?[x,c,0]:h<180?[0,c,x]:h<240?[0,x,c]:h<300?[x,0,c]:[c,0,x];
  return '#'+[a,b2,c2].map(v=>Math.round((v+m)*255).toString(16).padStart(2,'0')).join('');}
const isDark=([r,g,b]:number[])=>(r*299+g*587+b*114)/1000<128;
const lightness=([r,g,b]:number[])=>Math.round((Math.max(r,g,b)+Math.min(r,g,b))/2/255*100);
/** Grid colors as the Obsidian Excalidraw plugin computes them by default (`getGridColor`, dynamic color), then shown through the dark-theme
 *  filter: the canvas color 10 (bold 5) lightness points away from it, 20/10 for pure black or white. */
export function gridColors(background:string,opacity:number):{regular:string;bold:string;alpha:number}{
  const alpha=Math.max(0,Math.min(100,opacity))/100;
  const bg=hexRgb(background),dark=isDark(bg),edge=lightness(bg)===0||lightness(bg)===100,sign=dark?1:-1;
  return {regular:color(shiftLightness(bg,sign*(edge?20:10)),true),bold:color(shiftLightness(bg,sign*(edge?10:5)),true),alpha};
}
/** Inverse of `color` for the dark theme: the stored color that shows as `shown` (eyedropper). */
export function uncolor(shown:string):string {
  const m=[[-.574,1.430,.144],[.426,.430,.144],[.426,1.430,-.856]],det=m[0][0]*(m[1][1]*m[2][2]-m[1][2]*m[2][1])-m[0][1]*(m[1][0]*m[2][2]-m[1][2]*m[2][0])+m[0][2]*(m[1][0]*m[2][1]-m[1][1]*m[2][0]);
  const inv=[[m[1][1]*m[2][2]-m[1][2]*m[2][1],m[0][2]*m[2][1]-m[0][1]*m[2][2],m[0][1]*m[1][2]-m[0][2]*m[1][1]],[m[1][2]*m[2][0]-m[1][0]*m[2][2],m[0][0]*m[2][2]-m[0][2]*m[2][0],m[0][2]*m[1][0]-m[0][0]*m[1][2]],[m[1][0]*m[2][1]-m[1][1]*m[2][0],m[0][1]*m[2][0]-m[0][0]*m[2][1],m[0][0]*m[1][1]-m[0][1]*m[1][0]]].map(r=>r.map(v=>v/det));
  const out=[1,3,5].map(i=>parseInt(shown.slice(i,i+2),16)/255),mid=inv.map(r=>r[0]*out[0]+r[1]*out[1]+r[2]*out[2]);
  return '#'+mid.map(v=>Math.round(Math.max(0,Math.min(1,(.93-v)/.86))*255).toString(16).padStart(2,'0')).join('');
}
const visible=(s:string)=>!!s&&s!=='transparent'&&s!=='none';
function roughness(e:Element){const min=Math.min(e.width,e.height),max=Math.max(e.width,e.height);return (min>=20&&max>=50)||(min>=15&&e.roundness)||(['line','arrow'].includes(e.type)&&max>=50)?e.roughness:Math.min(2.5,e.roughness/(max<10?3:2));}
export function roughOptions(e:Element,dark:boolean,fill=false,continuous=false):Options {
  return {seed:e.seed,stroke:color(e.strokeColor,dark),fill:fill&&visible(e.backgroundColor)?color(e.backgroundColor,dark):undefined,
    fillStyle:e.fillStyle,strokeWidth:e.strokeWidth+(e.strokeStyle==='solid'?0:.5),fillWeight:e.strokeWidth/2,hachureGap:e.strokeWidth*4,
    roughness:roughness(e),disableMultiStroke:e.strokeStyle!=='solid',preserveVertices:continuous||e.roughness<2,...(e.type==='ellipse'?{curveFitting:1}:{})};
}
export const radius=(e:Element,x:number)=>e.roundness?(e.roundness.type===3?Math.min(x*.25,e.roundness.value??32):x*.25):0;
/** Excalidraw's rounded rectangle (quadratic corners): the same outline clips the card content and draws its stroke. */
export const roundedRect=(w:number,h:number,r:number)=>new GraphicsPath().moveTo(r,0).lineTo(w-r,0).quadraticCurveTo(w,0,w,r).lineTo(w,h-r).quadraticCurveTo(w,h,w-r,h).lineTo(r,h).quadraticCurveTo(0,h,0,h-r).lineTo(0,r).quadraticCurveTo(0,0,r,0).closePath();
export function elbowPath(route:Point[],r=16):string {
  const jog=(i:number)=>i>=2&&i+1<route.length&&distance(route[i-1],route[i])<1&&distance(route[i-2],route[i-1])>=1&&distance(route[i],route[i+1])>=1&&((route[i-1][0]-route[i-2][0])*(route[i+1][0]-route[i][0])+(route[i-1][1]-route[i-2][1])*(route[i+1][1]-route[i][1]))>0;
  const ps=route.filter((_,i)=>!jog(i)&&!jog(i+1));if(ps.length<2)return '';
  let d=`M${ps[0]}`;
  for(let i=1;i<ps.length-1;i++){const p=ps[i],a=ps[i-1],b=ps[i+1],cr=Math.min(r,distance(a,p)/2,distance(b,p)/2);
    const side=(q:Point):Point=>Math.abs(q[0]-p[0])>=Math.abs(q[1]-p[1])?[p[0]+Math.sign(q[0]-p[0])*cr,p[1]]:[p[0],p[1]+Math.sign(q[1]-p[1])*cr];
    d+=`L${side(a)}Q${p} ${side(b)}`;
  }return d+`L${ps.at(-1)}`;
}
function pathOps(ops:Op[]):GraphicsPath {const p=new GraphicsPath();for(const op of ops){const d=op.data;if(op.op==='move')p.moveTo(d[0],d[1]);else if(op.op==='lineTo')p.lineTo(d[0],d[1]);else if(op.op==='bcurveTo')p.bezierCurveTo(d[0],d[1],d[2],d[3],d[4],d[5]);}return p;}
function flatten(ops:Op[]):Point[][] {const polys:Point[][]=[];let points:Point[]=[],cur:Point=[0,0];for(const op of ops){const d=op.data;if(op.op==='move'){if(points.length)polys.push(points);cur=[d[0],d[1]];points=[cur];}else if(op.op==='lineTo'){cur=[d[0],d[1]];points.push(cur);}else if(op.op==='bcurveTo'){
      const start=cur;const len=distance(start,[d[0],d[1]])+distance([d[0],d[1]],[d[2],d[3]])+distance([d[2],d[3]],[d[4],d[5]]),steps=Math.max(4,Math.min(128,Math.ceil(len/3)));
      for(let j=1;j<=steps;j++){const t=j/steps,u=1-t;points.push([u*u*u*start[0]+3*u*u*t*d[0]+3*u*t*t*d[2]+t*t*t*d[4],u*u*u*start[1]+3*u*u*t*d[1]+3*u*t*t*d[3]+t*t*t*d[5]]);}cur=[d[4],d[5]];}}
  if(points.length)polys.push(points);return polys;
}
function dashed(ops:Op[],dash:Point):GraphicsPath {const p=new GraphicsPath();for(const poly of flatten(ops)){let on=true,left=dash[0];for(let i=1;i<poly.length;i++){let a=poly[i-1],len=distance(a,poly[i]);const b=poly[i];while(len>1e-8){const step=Math.min(len,left),t=step/len,q:Point=[a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t];if(on)p.moveTo(...a).lineTo(...q);a=q;len-=step;left-=step;if(left<1e-8){on=!on;left=on?dash[0]:dash[1];}}}}return p;}
/** `head`: false for the body; 'line' for open arrowhead strokes (dotted keeps a tighter dot, dashed goes solid); 'solid' for filled outlines. */
function draw(g:Graphics,d:Drawable,e:Element,dark:boolean,head:false|'line'|'solid'=false){for(const set of d.sets){if(set.type==='path'){
    if(!visible(d.options.stroke))continue;const dash:Point|undefined=head==='solid'?undefined:e.strokeStyle==='dotted'?[1.5,6+e.strokeWidth-(head?2:0)]:e.strokeStyle==='dashed'&&!head?[8,8+e.strokeWidth]:undefined;
    g.path(dash?dashed(set.ops,dash):pathOps(set.ops)).stroke({color:d.options.stroke,width:d.options.strokeWidth,cap:'round',join:'round'});
  }else if(d.options.fill){g.path(pathOps(set.ops));if(set.type==='fillPath')g.fill({color:d.options.fill});else g.stroke({color:d.options.fill,width:d.options.fillWeight,cap:'round',join:'round'});}}}

// Arrowheads: port of excalidraw/excalidraw master (packages/element/src/bounds.ts getArrowheadPoints & co., shape.ts getArrowheadShapes).
const CARDINALITY=['cardinality_one','cardinality_many','cardinality_one_or_many','cardinality_exactly_one','cardinality_zero_or_one','cardinality_zero_or_many'];
const ONE_OR_MANY_BAR_OFFSET=-.25,INNER_BAR_OFFSET=-.5,ZERO_CIRCLE_OFFSET=1.5,ZERO_CIRCLE_SCALE=.8,ELBOW_CORNER_RADIUS=16;
const clamp=(v:number,a:number,b:number)=>Math.min(b,Math.max(a,v)),rad=(deg:number)=>deg*Math.PI/180;
/** Legacy names Excalidraw restores on load (`normalizeArrowhead`). */
export const normalizeArrowhead=(h?:string|null)=>!h?null:h==='dot'?'circle':h.startsWith('crowfoot_')?h.replace('crowfoot_','cardinality_'):h;
function headSize(h:string){switch(h){case 'arrow':return 25;case 'diamond':case 'diamond_outline':return 12;
  case 'cardinality_many':case 'cardinality_one_or_many':case 'cardinality_zero_or_many':return 15;
  case 'cardinality_one':case 'cardinality_exactly_one':case 'cardinality_zero_or_one':return 20;default:return 15;}}
function headAngle(h:string,size=headSize(h)){if(h==='bar')return 90;if(h==='arrow')return 20+10*clamp((25-size)/(25-10),0,1);return 25;}
type Corner={length:number;prevLength:number;turn:number};
function headCorner(e:Element,end:boolean):Corner|null{const ps=e.points??[],[tip,corner,prev]=end?[ps.at(-1),ps.at(-2),ps.at(-3)]:[ps[0],ps[1],ps[2]];if(!tip||!corner||!prev)return null;
  let length=distance(tip,corner),prevLength=distance(corner,prev);if(!length||!prevLength)return null;
  if(e.elbowed){const rounding=Math.min(ELBOW_CORNER_RADIUS,length/2,prevLength/2)/2;length-=rounding;prevLength-=rounding;}
  const turn=Math.acos(clamp(((tip[0]-corner[0])*(corner[0]-prev[0])+(tip[1]-corner[1])*(corner[1]-prev[1]))/(length*prevLength),-1,1));return {length,prevLength,turn};}
function sidesClearSize({length,turn}:Corner,sideAngle:number,clearance:number){const a=rad(sideAngle);return turn<=a?Infinity:(length*Math.sin(turn)-clearance)/Math.sin(turn-a);}
function markerScale(marker:string,{length,turn}:Corner,sw:number){
  const bar=(offset:number)=>{const a=rad(headAngle('cardinality_one'));return length/(headSize('cardinality_one')*(offset+Math.cos(a)+Math.sin(a)*Math.tan(turn/2)));};
  const crow=()=>length/headSize('cardinality_many'),circle=()=>(length-(sw-2)*ZERO_CIRCLE_SCALE/2-sw)/(headSize('circle_outline')*(ZERO_CIRCLE_OFFSET+ZERO_CIRCLE_SCALE/2));
  switch(marker){case 'cardinality_one':return Math.min(1,bar(0));case 'cardinality_many':return Math.min(1,crow());case 'cardinality_one_or_many':return Math.min(1,crow(),bar(ONE_OR_MANY_BAR_OFFSET));
    case 'cardinality_exactly_one':return Math.min(1,bar(INNER_BAR_OFFSET),bar(0));case 'cardinality_zero_or_one':return Math.min(1,circle(),bar(INNER_BAR_OFFSET));default:return Math.min(1,crow(),circle());}}
/** Size an arrowhead (or a part of a composite marker) may grow to when the last segment is too short for it. */
function sizeBeyondLastSegment(e:Element,end:boolean,part:string){const c=headCorner(e,end);if(!c)return 0;const maxSize=(c.length+c.prevLength)/2,curved=!!e.roundness&&!e.elbowed;
  const marker=normalizeArrowhead(end?e.endArrowhead:e.startArrowhead);
  if(marker&&CARDINALITY.includes(marker))return curved?0:headSize(part)*markerScale(marker,c,e.strokeWidth);
  if(part==='circle'||part==='circle_outline')return maxSize;if(curved)return 0;
  switch(part){case 'bar':return Math.min(maxSize,c.length/Math.tan(c.turn/2));case 'diamond':case 'diamond_outline':return c.length/2;
    case 'triangle':case 'triangle_outline':return Math.min(maxSize,sidesClearSize(c,headAngle(part),0));
    case 'arrow':{const legible=headSize(part)/2;return Math.min(legible,maxSize,sidesClearSize(c,headAngle(part,legible),e.strokeWidth),sidesClearSize(c,headAngle(part,0),e.strokeWidth));}
    default:return 0;}}
function arrowPoints(e:Element,d:Drawable,end:boolean,part:string,offset=0):number[]|undefined{
  const ops=d.sets.find(s=>s.type==='path')?.ops;if(!ops||ops.length<2)return;const i=end?ops.length-1:1,op=ops[i];if(op.op!=='bcurveTo')return;
  const prev=ops[i-1],p0:Point=prev.op==='bcurveTo'?[prev.data[4],prev.data[5]]:prev.op==='move'?[prev.data[0],prev.data[1]]:[0,0];
  const p1:Point=[op.data[0],op.data[1]],p2:Point=[op.data[2],op.data[3]],p3:Point=[op.data[4],op.data[5]];
  const at=(t:number,k:number)=>(1-t)**3*p3[k]+3*t*(1-t)**2*p2[k]+3*t*t*(1-t)*p1[k]+p0[k]*t**3;
  const [x2,y2]=end?p3:p0;let x1=at(.3,0),y1=at(.3,1);
  // Curved connector: point the head along the curve's tangent at the tip (its nearest control point), not a chord that skews it on tight bends.
  if(e.bezier){const c=end?p2:p1;if(Math.hypot(c[0]-x2,c[1]-y2)>1)[x1,y1]=c;}const dist=Math.hypot(x2-x1,y2-y1);if(!dist)return;const nx=(x2-x1)/dist,ny=(y2-y1)/dist,size=headSize(part);
  const ps=e.points??[],c=end?ps.at(-1):ps[0],pp=ps.length>1?(end?ps.at(-2):ps[1]):[0,0] as Point,length=c&&pp?Math.hypot(c[0]-pp[0],c[1]-pp[1]):0;
  let min=Math.min(size,length*(part==='diamond'||part==='diamond_outline'?.25:.5));if(min<size)min=Math.min(size,Math.max(min,sizeBeyondLastSegment(e,end,part)));
  const tx=x2-nx*min*offset,ty=y2-ny*min*offset,xs=tx-nx*min,ys=ty-ny*min;
  if(part==='circle'||part==='circle_outline')return [tx,ty,Math.hypot(ys-ty,xs-tx)+e.strokeWidth-2];
  const angle=headAngle(part,min);
  if(part==='cardinality_many'||part==='cardinality_one_or_many'){const a=rotate([tx,ty],[xs,ys],-rad(angle)),b=rotate([tx,ty],[xs,ys],rad(angle));return [xs,ys,...a,...b];}
  const a=rotate([xs,ys],[tx,ty],-rad(angle)),b=rotate([xs,ys],[tx,ty],rad(angle));
  if(part==='diamond'||part==='diamond_outline'){const p=end?ps.at(-2)??[0,0]:ps[1]??[0,0],o=end?rotate([tx-min*2,ty],[tx,ty],Math.atan2(ty-p[1],tx-p[0])):rotate([tx+min*2,ty],[tx,ty],Math.atan2(p[1]-ty,p[0]-tx));return [tx,ty,...a,...o,...b];}
  return [tx,ty,...a,...b];
}
/** rough.js jitters its own solid fill apart from the outline; Excalidraw fills along the outline stroke instead. */
function fillOutline(outline:Drawable,fill:string):Drawable{const ops=outline.sets.flatMap(s=>s.ops).map((op,i)=>i>0&&op.op==='move'?{...op,op:'lineTo' as const}:op);
  return {...outline,options:{...outline.options,fill},sets:[{type:'fillPath',ops},...outline.sets]};}
function arrowhead(g:Graphics,e:Element,d:Drawable,end:boolean,raw:string,dark:boolean,background:string){
  const head=normalizeArrowhead(raw);if(!head)return;const options=roughOptions(e,dark),stroke=options.stroke!,bg=color(background,dark);
  const line:Options={...options,roughness:Math.min(1,options.roughness||0)};
  const lines=(ps:number[]|undefined)=>{if(!ps)return;draw(g,generator.line(ps[2],ps[3],ps[0],ps[1],line),e,dark,'line');draw(g,generator.line(ps[4],ps[5],ps[0],ps[1],line),e,dark,'line');};
  const one=(ps:number[]|undefined)=>{if(ps)draw(g,generator.line(ps[2],ps[3],ps[4],ps[5],line),e,dark,'line');};
  const circle=(ps:number[]|undefined,fill:string,scale=1)=>{if(ps)draw(g,fillOutline(generator.circle(ps[0],ps[1],ps[2]*scale,{...options,stroke,roughness:Math.min(.5,options.roughness||0),disableMultiStroke:true}),fill),e,dark,'solid');};
  const polygon=(ps:number[]|undefined,fill:string)=>{if(!ps)return;const pts:Point[]=[];for(let i=0;i<ps.length;i+=2)pts.push([ps[i],ps[i+1]]);
    draw(g,fillOutline(generator.polygon(pts,{...options,roughness:Math.min(1,options.roughness||0),disableMultiStroke:true,preserveVertices:true}),fill),e,dark,'solid');};
  const pts=(part:string,offset=0)=>arrowPoints(e,d,end,part,offset);
  switch(head){
    case 'circle':case 'circle_outline':return circle(pts(head),head==='circle_outline'?bg:stroke);
    case 'triangle':case 'triangle_outline':return polygon(pts(head),head==='triangle_outline'?bg:stroke);
    case 'diamond':case 'diamond_outline':return polygon(pts(head),head==='diamond_outline'?bg:stroke);
    case 'cardinality_one':return one(pts('cardinality_one'));
    case 'cardinality_many':return lines(pts('cardinality_many'));
    case 'cardinality_one_or_many':lines(pts('cardinality_many'));return one(pts('cardinality_one',ONE_OR_MANY_BAR_OFFSET));
    case 'cardinality_exactly_one':one(pts('cardinality_one',INNER_BAR_OFFSET));return one(pts('cardinality_one'));
    case 'cardinality_zero_or_one':circle(pts('circle_outline',ZERO_CIRCLE_OFFSET),bg,ZERO_CIRCLE_SCALE);return one(pts('cardinality_one',INNER_BAR_OFFSET));
    case 'cardinality_zero_or_many':lines(pts('cardinality_many'));return circle(pts('circle_outline',ZERO_CIRCLE_OFFSET),bg,ZERO_CIRCLE_SCALE);
    default:return lines(pts(head));
  }
}
export function shape(e:Element,dark:boolean,background:string):Graphics {
  const g=new Graphics(),w=e.width,h=e.height,o=roughOptions(e,dark,visible(e.backgroundColor),!!e.roundness);let d:Drawable|undefined;
  switch(e.type){
    case 'rectangle':{const r=radius(e,Math.min(w,h));d=r?generator.path(`M${r} 0L${w-r} 0Q${w} 0 ${w} ${r}L${w} ${h-r}Q${w} ${h} ${w-r} ${h}L${r} ${h}Q0 ${h} 0 ${h-r}L0 ${r}Q0 0 ${r} 0`,o):generator.rectangle(0,0,w,h,o);break;}
    case 'ellipse':d=generator.ellipse(w/2,h/2,w,h,o);break;
    case 'diamond':{const tx=Math.floor(w/2)+1,ry=Math.floor(h/2)+1,vr=radius(e,tx),hr=radius(e,ry);d=e.roundness?generator.path(`M${tx+vr} ${hr}L${w-vr} ${ry-hr}C${w} ${ry} ${w} ${ry} ${w-vr} ${ry+hr}L${tx+vr} ${h-hr}C${tx} ${h} ${tx} ${h} ${tx-vr} ${h-hr}L${vr} ${ry+hr}C0 ${ry} 0 ${ry} ${vr} ${ry-hr}L${tx-vr} ${hr}C${tx} 0 ${tx} 0 ${tx+vr} ${hr}`,o):generator.polygon([[tx,0],[w,ry],[tx,h],[0,ry]],o);break;}
    case 'arrow':case 'line':{const ps=e.points??[];if(ps.length<2)break;const loop=e.type==='line'&&ps.length>=3&&distance(ps[0],ps.at(-1)!)<=8;const opts=roughOptions(e,dark,loop,e.elbowed);d=e.elbowed?generator.path(elbowPath(ps),opts):e.bezier&&(ps.length===4||ps.length===7)?generator.path(`M${ps[0]}C${ps[1]} ${ps[2]} ${ps[3]}${ps.length===7?`C${ps[4]} ${ps[5]} ${ps[6]}`:''}`,opts):e.roundness?generator.curve(ps,opts):opts.fill?generator.polygon(ps,opts):generator.linearPath(ps,opts);break;}
    case 'freedraw':{const ps=e.points??[[0,0]],simulate=e.simulatePressure??true;if(ps.length>=3&&distance(ps[0],ps.at(-1)!)<=8&&visible(e.backgroundColor)){const fill=generator.curve(ps,o);fill.sets=fill.sets.filter(s=>s.type!=='path');draw(g,fill,e,dark);}
      const streamline=e.strokeOptions?.streamline??.5;
      if(e.strokeOptions?.variability==='constant'){const line=constantLine(ps,streamline),r=e.strokeWidth*1.4,c=color(e.strokeColor,dark);
        if(line.length===1)g.circle(line[0][0],line[0][1],r).fill(c);else{g.moveTo(line[0][0],line[0][1]);for(const q of line.slice(1))g.lineTo(q[0],q[1]);g.stroke({width:r*2,color:c,cap:'round',join:'round'});}break;}
      // The perfect-freehand outline crosses itself on fast scribbles and the GPU triangulation fills such polygons wrongly,
      // so the same stroke is drawn as its sweep: a disc per stroke point plus the band between neighbours (Excalidraw fills the outline nonzero, same area).
      const sweep=freedrawSweep(simulate?ps:ps.map((p,i)=>[...p,e.pressures?.[i]??.5]),simulate,e.strokeWidth*4.25,streamline);
      // Discs only where the stroke ends or turns (> ~15°); along gentle curves the bands already meet without a visible notch.
      for(let i=0;i<sweep.length;i++){const [x,y,r]=sweep[i];if(i===0||i===sweep.length-1||turns(sweep,i))g.circle(x,y,r);if(i){const [ax,ay,ra]=sweep[i-1],d=Math.hypot(x-ax,y-ay);if(d>1e-6){const nx=-(y-ay)/d,ny=(x-ax)/d;g.poly([ax+nx*ra,ay+ny*ra,x+nx*r,y+ny*r,x-nx*r,y-ny*r,ax-nx*ra,ay-ny*ra]);}}}
      if(sweep.length)g.fill(color(e.strokeColor,dark));break;}
    case 'frame':g.roundRect(0,0,w,h,8).stroke({color:dark?'#555555':'#bbbbbb',width:1});break;
  }
  if(d){draw(g,d,e,dark);if(e.type==='arrow'){if(e.startArrowhead)arrowhead(g,e,d,false,e.startArrowhead,dark,background);if(e.endArrowhead)arrowhead(g,e,d,true,e.endArrowhead,dark,background);}}
  return g;
}

/** Excalidraw's constant-width pen (laser-pointer outline, size strokeWidth*1.4 as radius): each point eases toward the input by 1-streamline. */
export function constantLine(points:Point[],streamline:number):Point[]{const out:Point[]=[];let prev:Point|undefined;
  for(const q of points){if(prev&&prev[0]===q[0]&&prev[1]===q[1])continue;prev=q;const last=out.at(-1);out.push(last?[last[0]+(q[0]-last[0])*(1-streamline),last[1]+(q[1]-last[1])*(1-streamline)]:[q[0],q[1]]);}
  return out.length?out:[[0,0]];}

/** Centres and radii perfect-freehand's getStrokeOutlinePoints offsets (Excalidraw pen: thinning .6, smoothing .5, sine easing, no taper). */
export function freedrawSweep(points:number[][],simulate:boolean,size:number,streamline:number):[number,number,number][]{
  const pts=getStrokePoints(points,{size,streamline,last:true});if(!pts.length||size<=0)return [];
  const thinning=.6,easing=(t:number)=>Math.sin(t*Math.PI/2),radius=(p:number)=>Math.max(.01,size*easing(.5-thinning*(.5-p)));
  const simulated=(prev:number,dist:number)=>{const sp=Math.min(1,dist/size);return Math.min(1,prev+(Math.min(1,1-sp)-prev)*(sp*.275));};
  let prev=pts.slice(0,10).reduce((acc,p)=>{const v=simulate?simulated(acc,p.distance):p.pressure;return (acc+v)/2;},pts[0].pressure);
  const total=pts.at(-1)!.runningLength,out:[number,number,number][]=[];let dir=pts[0].vector,sharpRun=false;
  for(let i=0;i<pts.length;i++){const p=pts[i],last=i===pts.length-1;if(!last&&total-p.runningLength<3)continue;
    const pressure=simulate?simulated(prev,p.distance):p.pressure;out.push([p.point[0],p.point[1],radius(pressure)]);
    const next=(last?p:pts[i+1]).vector,turn=last?1:p.vector[0]*next[0]+p.vector[1]*next[1],sharp=(p.vector[0]*dir[0]+p.vector[1]*dir[1]<0&&!sharpRun)||turn<0;
    if(sharp){sharpRun=turn<0;continue;}sharpRun=false;if(last)continue;prev=pressure;dir=p.vector;}
  return out;}
export function turns(s:[number,number,number][],i:number):boolean{const [ax,ay]=s[i-1],[x,y]=s[i],[bx,by]=s[i+1],ux=x-ax,uy=y-ay,vx=bx-x,vy=by-y,l=Math.hypot(ux,uy)*Math.hypot(vx,vy);return l<1e-9||(ux*vx+uy*vy)/l<.966;}
