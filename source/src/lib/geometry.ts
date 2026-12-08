import RBush from 'rbush';
import type { Element,Point,Rect } from './types';
export const distance=(a:Point,b:Point)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
export function rotate(p:Point,c:Point,a:number):Point {const s=Math.sin(a),co=Math.cos(a),x=p[0]-c[0],y=p[1]-c[1];return [c[0]+x*co-y*s,c[1]+x*s+y*co];}
export function world(e:Element,p:Point):Point {return rotate([e.x+p[0],e.y+p[1]],[e.x+e.width/2,e.y+e.height/2],e.angle??0);}
export function local(e:Element,p:Point):Point {const q=rotate(p,[e.x+e.width/2,e.y+e.height/2],-(e.angle??0));return [q[0]-e.x,q[1]-e.y];}
export const union=(a:Rect,b:Rect):Rect=>[Math.min(a[0],b[0]),Math.min(a[1],b[1]),Math.max(a[2],b[2]),Math.max(a[3],b[3])];
export const contains=(a:Rect,b:Rect)=>a[0]<=b[0]&&a[1]<=b[1]&&a[2]>=b[2]&&a[3]>=b[3];
export function bounds(e:Element):Rect {
  const points=e.points?.length?e.points:[[0,0],[e.width,0],[e.width,e.height],[0,e.height]];
  const angle=e.angle??0,sine=Math.sin(angle),cosine=Math.cos(angle);
  const centerX=e.x+e.width/2,centerY=e.y+e.height/2;
  let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
  for(const point of points){
    const offsetX=point[0]-e.width/2,offsetY=point[1]-e.height/2;
    const pointX=centerX+offsetX*cosine-offsetY*sine;
    const pointY=centerY+offsetX*sine+offsetY*cosine;
    minX=Math.min(minX,pointX);minY=Math.min(minY,pointY);
    maxX=Math.max(maxX,pointX);maxY=Math.max(maxY,pointY);
  }
  return [minX,minY,maxX,maxY];
}
export function handles(b:Rect):Point[] {const x=(b[0]+b[2])/2,y=(b[1]+b[3])/2;return [[b[0],b[1]],[x,b[1]],[b[2],b[1]],[b[2],y],[b[2],b[3]],[x,b[3]],[b[0],b[3]],[b[0],y]];}
export function segDist(a:Point,b:Point,p:Point):number {const dx=b[0]-a[0],dy=b[1]-a[1],l=dx*dx+dy*dy,t=l<1e-10?0:Math.min(1,Math.max(0,((p[0]-a[0])*dx+(p[1]-a[1])*dy)/l));return distance([a[0]+dx*t,a[1]+dy*t],p);}
export function hit(e:Element,point:Point,tol:number):boolean {
  const p=local(e,point);
  if(e.points?.length){const ps=e.bezier?curvePoints(e.points):e.points;return ps.some((v,i,a)=>i>0&&segDist(a[i-1],v,p)<=tol+e.strokeWidth/2);}
  if(p[0]<-tol||p[1]<-tol||p[0]>e.width+tol||p[1]>e.height+tol)return false;
  const x=(p[0]-e.width/2)/Math.max(1,e.width/2+tol),y=(p[1]-e.height/2)/Math.max(1,e.height/2+tol);
  return e.type==='ellipse'?x*x+y*y<=1:e.type==='diamond'?Math.abs(x)+Math.abs(y)<=1:true;
}
export function normalizePoints(e:Element) {
  if(!e.points?.length)return;
  // Runs on every pointer move while drawing, so no per-point allocation: one pass for the bounds, and the points are only rebuilt when they shift.
  const b:Rect=[Infinity,Infinity,-Infinity,-Infinity];for(const [x,y] of e.points){if(x<b[0])b[0]=x;if(y<b[1])b[1]=y;if(x>b[2])b[2]=x;if(y>b[3])b[3]=y;}
  const w=Math.max(1,b[2]-b[0]),h=Math.max(1,b[3]-b[1]),c=world(e,[b[0]+w/2,b[1]+h/2]);
  e.x=c[0]-w/2;e.y=c[1]-h/2;e.width=w;e.height=h;if(b[0]!==0||b[1]!==0)e.points=e.points.map(p=>[p[0]-b[0],p[1]-b[1]]);
}
interface Indexed {minX:number;minY:number;maxX:number;maxY:number;e:Element;z:number}
export class SpatialIndex {
  tree=new RBush<Indexed>();
  entries=new Map<string,Indexed>();
  rebuild(elements:Element[]) {
    this.tree.clear();this.entries.clear();
    const entries=elements.map((element,index)=>this.entry(element,index));
    for(const entry of entries)this.entries.set(entry.e.id,entry);
    this.tree.load(entries);
  }
  entry(element:Element,index:number):Indexed {
    const rect=bounds(element),pad=Math.max(4,element.strokeWidth*3);
    return {minX:rect[0]-pad,minY:rect[1]-pad,maxX:rect[2]+pad,maxY:rect[3]+pad,e:element,z:index};
  }
  update(ids:ReadonlySet<string>,elements:ReadonlyMap<string,Element>){
    for(const id of ids){
      const previous=this.entries.get(id),element=elements.get(id);
      if(!previous||!element)continue;
      this.tree.remove(previous);
      const entry=this.entry(element,previous.z);
      this.entries.set(id,entry);this.tree.insert(entry);
    }
  }
  visible(b:Rect):Indexed[] {return this.tree.search({minX:b[0],minY:b[1],maxX:b[2],maxY:b[3]}).sort((a,b)=>a.z-b.z);}
  hit(p:Point,tol:number) {return this.visible([p[0]-tol,p[1]-tol,p[0]+tol,p[1]+tol]).reverse().find(x=>hit(x.e,p,tol))?.e;}
}

const isLinear=(e:Element)=>e.type==='line'||e.type==='arrow';
/** Excalidraw `hasBoundingBox`: one 2-point line/arrow, or any elbow arrow, is edited through its points only (no box, resize or rotation). */
export function hasBoundingBox(elements:Element[]):boolean{if(elements.length!==1)return elements.length>1;const e=elements[0];if(e.elbowed||e.bezier)return false;return !isLinear(e)||(e.points?.length??0)>2;}
/** Point handles drawn on a selected line/arrow: every point, except the inner corners of an elbow arrow. */
export function pointHandles(e:Element):{p:Point;i:number}[]{const ps=e.points??[];if(!isLinear(e))return [];return ps.flatMap((q,i)=>(e.elbowed||e.bezier)&&i>0&&i<ps.length-1?[]:[{p:world(e,q),i}]);}
/** Segment midpoints (Excalidraw `getEditorMidPoints`): elbow arrows on every segment at least 5 screen px long; other lines only with 2 points. */
export function midHandles(e:Element,zoom:number):{p:Point;i:number}[]{const ps=e.points??[];if(e.bezier){const m=curveMid(e);return m?[{p:world(e,m),i:-1}]:[];}
  if(!isLinear(e)||ps.length<2||(!e.elbowed&&ps.length!==2))return [];
  const out:{p:Point;i:number}[]=[];for(let i=0;i<ps.length-1;i++){const a=world(e,ps[i]),b=world(e,ps[i+1]),len=distance(a,b)*zoom;if(len<(e.elbowed?5:40))continue;out.push({p:[(a[0]+b[0])/2,(a[1]+b[1])/2],i});}return out;}
/** Side of `shape` the point leaves from, as a unit heading (an elbow arrow starts/ends perpendicular to the bound side). */
export function sideHeading(shape:Element,p:Point):Point{const q=local(shape,p),d=[q[0],shape.width-q[0],q[1],shape.height-q[1]],i=d.indexOf(Math.min(...d));return ([[-1,0],[1,0],[0,-1],[0,1]] as Point[])[i];}
/** Orthogonal route between the two ends of an elbow arrow. Unbound ends head along the dominant axis toward each other (Excalidraw's
 * `vectorToHeading`), so the bend sits halfway (Z shape); a bound end leaves perpendicular to its side. Obstacle avoidance is not modelled. */
export function routeElbow(e:Element,heads:[Point|undefined,Point|undefined]=[undefined,undefined]){
  const ps=e.points;if(!ps||ps.length<2)return;const s=world(e,ps[0]),t=world(e,ps.at(-1)!),dx=t[0]-s[0],dy=t[1]-s[1],horizontal=Math.abs(dx)>=Math.abs(dy);
  const hs=heads[0]??(horizontal?[Math.sign(dx)||1,0]:[0,Math.sign(dy)||1]),he=heads[1]??(horizontal?[-(Math.sign(dx)||1),0]:[0,-(Math.sign(dy)||1)]);
  let route:Point[];
  if(hs[0]&&he[0]){const mx=(s[0]+t[0])/2;route=[s,[mx,s[1]],[mx,t[1]],t];}
  else if(hs[1]&&he[1]){const my=(s[1]+t[1])/2;route=[s,[s[0],my],[t[0],my],t];}
  else route=hs[0]?[s,[t[0],s[1]],t]:[s,[s[0],t[1]],t];
  // Drop repeated and collinear points (an aligned arrow is a single segment).
  const clean:Point[]=[];for(const p of route){if(clean.length&&distance(clean.at(-1)!,p)<.5)continue;if(clean.length>1){const a=clean.at(-2)!,b=clean.at(-1)!;if((Math.abs(a[0]-b[0])<.5&&Math.abs(b[0]-p[0])<.5)||(Math.abs(a[1]-b[1])<.5&&Math.abs(b[1]-p[1])<.5))clean.pop();}clean.push(p);}
  if(clean.length<2)clean.push(t);
  e.angle=0;e.x=s[0];e.y=s[1];e.points=clean.map(p=>[p[0]-s[0],p[1]-s[1]]);normalizePoints(e);
}
/** Screen distance (px) of the connector dots from the selected element's sides. */
export const CONNECTOR_GAP=16;
/** Elements an arrow end can attach to (Excalidraw's bindable kinds): anything but lines, arrows, pen strokes and text inside a container. */
export function bindable(e:Element):boolean{return !isLinear(e)&&e.type!=='freedraw'&&!e.containerId;}
/** Connector dots of a selected element (Miro-style): one outside the middle of each side (top, right, bottom, left), `gap` world units away.
 *  `anchor` is that side's middle, where a new arrow starts. */
export function connectorHandles(e:Element,gap:number):{anchor:Point;p:Point}[]{const w=e.width,h=e.height;
  return ([[w/2,0,0,-1],[w,h/2,1,0],[w/2,h,0,1],[0,h/2,-1,0]] as const).map(([x,y,dx,dy])=>({anchor:world(e,[x,y]),p:world(e,[x+dx*gap,y+dy*gap])}));}
/** Points along a cubic Bézier given as its control polygon [start, control, control, end]. */
export function bezierPoints([a,b,c,d]:Point[],steps=24):Point[]{const out:Point[]=[];for(let i=0;i<=steps;i++){const t=i/steps,u=1-t;
  out.push([u*u*u*a[0]+3*u*u*t*b[0]+3*u*t*t*c[0]+t*t*t*d[0],u*u*u*a[1]+3*u*u*t*b[1]+3*u*t*t*c[1]+t*t*t*d[1]]);}return out;}
/** Outward unit normal of side `side` (top, right, bottom, left, as `connectorHandles`) of a possibly rotated element. */
export function sideNormal(e:Element,side:number):Point{const n=([[0,-1],[1,0],[0,1],[-1,0]] as Point[])[side];return rotate(n,[0,0],e.angle??0);}
/** Side of `e` nearest to the world point `p` (index as `connectorHandles`). */
export function nearestSide(e:Element,p:Point):number{const q=local(e,p),d=[q[1],e.width-q[0],e.height-q[1],q[0]];return d.indexOf(Math.min(...d));}
/** Miro-style curved connector: a cubic Bézier stored as its control polygon. Each attached end leaves perpendicular to its side (`heads`,
 *  outward unit normals); the handles reach about half the distance, so the curve bends by itself to wherever the other end lands. */
export function routeCurve(e:Element,heads:[Point|undefined,Point|undefined]=[undefined,undefined]){
  const ps=e.points;if(!ps||ps.length<2)return;const s=world(e,ps[0]),t=world(e,ps.at(-1)!),m=ps.length===7?world(e,ps[3]):undefined;
  const handle=(p:Point,h:Point|undefined,k:number):Point=>h?[p[0]+h[0]*k,p[1]+h[1]*k]:[...p];let route:Point[];
  if(!m){const k=Math.max(20,distance(s,t)*.45);route=[s,handle(s,heads[0],k),handle(t,heads[1],k),t];}
  else{
    // Bent (its middle point dragged): two Béziers that meet smoothly at the dragged point, heading from the start handle toward the end one.
    const d1=distance(s,m),d2=distance(m,t),c1=handle(s,heads[0],Math.max(20,d1*.5)),c2=handle(t,heads[1],Math.max(20,d2*.5));
    let dx=c2[0]-c1[0],dy=c2[1]-c1[1],len=Math.hypot(dx,dy);if(len<1e-6){dx=t[0]-s[0];dy=t[1]-s[1];len=Math.hypot(dx,dy)||1;}dx/=len;dy/=len;
    route=[s,c1,[m[0]-dx*d1*.35,m[1]-dy*d1*.35],m,[m[0]+dx*d2*.35,m[1]+dy*d2*.35],c2,t];}
  e.angle=0;e.x=s[0];e.y=s[1];e.points=route.map(p=>[p[0]-s[0],p[1]-s[1]]);normalizePoints(e);
}
/** A curved connector's path points: one Bézier (4 control points) or two joined at the dragged middle point (7). */
export function curvePoints(ps:Point[]):Point[]{return ps.length===7?[...bezierPoints(ps.slice(0,4)),...bezierPoints(ps.slice(3)).slice(1)]:ps.length===4?bezierPoints(ps):ps;}
/** Middle of a curved connector (local): the dragged bend point, or the curve's halfway point. */
export function curveMid(e:Element):Point|undefined{const ps=e.points??[];if(ps.length===7)return ps[3];if(ps.length!==4)return;
  const [a,b,c,d]=ps;return [(a[0]+3*b[0]+3*c[0]+d[0])/8,(a[1]+3*b[1]+3*c[1]+d[1])/8];}
/** Screen distance (px, each axis) of the rotation handle from the selection's bottom-left corner, where Miro puts it. */
export const ROTATION_OFFSET=22;
/** Rotation handle of the selection box `b` at `zoom`: a circular arrow outside its bottom-left corner. */
export function rotationHandle(b:Rect,zoom:number):Point{return [b[0]-ROTATION_OFFSET/zoom,b[3]+ROTATION_OFFSET/zoom];}
