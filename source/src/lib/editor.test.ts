import { describe,it,expect } from 'vitest';
import { Editor } from './editor';
import { newElement,clone,type Board,type Point } from './types';
import { world } from './geometry';
const board=():Board=>({schemaVersion:1,name:'Test',camera:{x:0,y:0,zoom:1},background:'#fff',images:{},elements:[]});
const mods={shift:false,alt:false};
function rectangle(ed:Editor,p:Point,q:Point){ed.press(p,'rectangle',mods,1);ed.moved(q,mods,1);ed.release(q,1);return ed.board.elements.at(-1)!;}
describe('existing editor behavior',()=>{
  it('inserts persistent note embeds as one undoable edit at the drop point',()=>{
    const editor=new Editor(board());const targets=['Notes/Vault.md','C:/External/Note.md'];
    editor.insertNotes(targets,[125,250]);
    const saved=JSON.parse(JSON.stringify(editor.board));
    expect(saved.elements.map((e:typeof editor.board.elements[number])=>e.linkTarget?.target)).toEqual(targets);
    expect(saved.elements[0]).toMatchObject({type:'embeddable',x:125,y:250,width:560,height:480,customData:{mdProps:{useObsidianDefaults:true}}});
    editor.undo();expect(editor.board.elements).toHaveLength(0);editor.redo();expect(editor.board.elements).toHaveLength(2);
  });
  it('updates the drag selection and attached connector indexes incrementally',()=>{
    const editor=new Editor(board());
    const shape=rectangle(editor,[0,0],[100,100]);
    const arrow=newElement('arrow',[100,50]);
    arrow.points=[[0,0],[100,0]];arrow.startBinding=shape.id;
    editor.board.elements.push(arrow);editor.reindex();
    editor.selected=new Set([shape.id]);editor.begin();
    editor.gesture={type:'move',start:[0,0]};
    let updated:ReadonlySet<string>|undefined;
    editor.onChange=ids=>{updated=ids;};
    editor.moved([300,200],mods,1);
    expect(updated).toEqual(new Set([shape.id,arrow.id]));
    expect(editor.index.hit([350,250],1)?.id).toBe(shape.id);
    expect(editor.index.entries.get(arrow.id)?.maxY).toBeGreaterThanOrEqual(250);
    editor.release([300,200],1);editor.undo();
    expect(editor.index.hit([50,50],1)?.id).toBe(shape.id);
    expect(editor.board.elements.find(element=>element.id===arrow.id)?.points?.[0]).toEqual([0,0]);
  });
  it('records one undo step per gesture and restores the entire document',()=>{const ed=new Editor(board());rectangle(ed,[0,0],[100,80]);const drawn=clone(ed.board);expect(ed.past).toHaveLength(1);ed.undo();expect(ed.board.elements).toHaveLength(0);ed.redo();expect(ed.board.elements).toEqual(drawn.elements);});
  it('keeps negative imported points unchanged while dragging',()=>{const b=board(),e=newElement('arrow',[100,100]);e.width=200;e.height=100;e.points=[[0,0],[-100,20],[-200,100]];b.elements=[e];const ed=new Editor(b);ed.selected=new Set([e.id]);ed.press(world(e,[-50,10]),'select',mods,1);ed.moved([80,130],mods,1);expect(e.points).toEqual([[0,0],[-100,20],[-200,100]]);});
  it('moves attached arrows and restores bindings on undo',()=>{const ed=new Editor(board()),a=rectangle(ed,[0,0],[100,100]),arrow=newElement('arrow',[100,50]);arrow.width=100;arrow.height=1;arrow.points=[[0,0],[100,0]];arrow.startBinding=a.id;ed.board.elements.push(arrow);ed.reindex();ed.selected=new Set([a.id]);ed.nudge([30,20]);expect(arrow.points![0]).toEqual([30,20]);ed.undo();expect(ed.board.elements.find(e=>e.id===arrow.id)?.points?.[0]).toEqual([0,0]);});
  it('remaps clipboard groups, containers and bindings without losing unknown fields',()=>{const b=board(),a=newElement('rectangle',[10,10]),text=newElement('text',[20,20]),arrow=newElement('arrow',[30,30]);a.groupIds=['g'];a.futureStyle={version:3};text.containerId=a.id;text.text='Bound';arrow.points=[[0,0],[40,0]];arrow.startBinding=a.id;arrow.groupIds=['g'];b.elements=[a,text,arrow];const ed=new Editor(b);ed.selectAll();const raw=ed.copy();ed.paste(raw,[300,400]);const pasted=ed.board.elements.slice(3);expect(pasted[0].x).toBe(300);expect(pasted[0].y).toBe(400);expect(pasted[0].futureStyle).toEqual({version:3});expect(pasted[1].containerId).toBe(pasted[0].id);expect(pasted[2].startBinding).toBe(pasted[0].id);expect(pasted[0].groupIds).toEqual(pasted[2].groupIds);expect(pasted[0].groupIds).not.toEqual(['g']);});
  it('preserves locked elements when a group is moved, deleted or erased',()=>{const ed=new Editor(board()),a=rectangle(ed,[0,0],[100,100]),b=rectangle(ed,[200,0],[300,100]);a.groupIds=b.groupIds=['g'];b.locked=true;ed.selected=new Set([a.id,b.id]);ed.nudge([10,0]);expect(a.x).toBe(10);expect(b.x).toBe(200);ed.delete();expect(ed.board.elements.map(e=>e.id)).toEqual([b.id]);ed.press([250,50],'eraser',mods,2);ed.release([250,50],2);expect(ed.board.elements).toHaveLength(1);});
  it('supports center/proportional resize and snapped rotation',()=>{const ed=new Editor(board()),a=rectangle(ed,[100,100],[200,200]);ed.selected=new Set([a.id]);ed.press([200,200],'select',mods,1);ed.moved([250,230],{shift:true,alt:true},1);ed.release([250,230],1);expect(a.width).toBeCloseTo(a.height);expect(a.x+a.width/2).toBeCloseTo(150);expect(a.y+a.height/2).toBeCloseTo(150);ed.undo();expect(ed.board.elements[0].width).toBe(100);});
  it('uses the topmost spatially indexed hit and respects group membership',()=>{const ed=new Editor(board()),a=rectangle(ed,[0,0],[100,100]),b=rectangle(ed,[0,0],[100,100]);a.groupIds=b.groupIds=['g'];expect(ed.hit([50,50],1)?.id).toBe(b.id);ed.selected.clear();ed.press([50,50],'select',mods,1);expect([...ed.selected].sort()).toEqual([a.id,b.id].sort());});
  it('rolls a new seed per selected element on every sloppiness change, as one undo step',()=>{
    const editor=new Editor(board());const a=rectangle(editor,[0,0],[100,100]),b=rectangle(editor,[200,0],[300,100]);
    editor.selected=new Set([a.id,b.id]);const before=[a.seed,b.seed],defaultSeed=editor.defaults.seed;
    editor.changeSloppiness(2);
    expect([a.roughness,b.roughness]).toEqual([2,2]);expect(a.seed).not.toBe(before[0]);expect(b.seed).not.toBe(before[1]);expect(a.seed).not.toBe(b.seed);
    const rolled=a.seed;editor.changeSloppiness(2);expect(a.seed).not.toBe(rolled);
    expect(editor.defaults.seed).toBe(defaultSeed);
    editor.undo();expect(editor.board.elements.find(e=>e.id===a.id)!.seed).toBe(rolled);
  });
});
describe('arrows like Excalidraw',()=>{
  const arrow=(ed:Editor,p:Point,q:Point)=>{ed.press(p,'arrow',mods,1);ed.moved(q,mods,1);ed.release(q,1);return ed.board.elements.at(-1)!;};
  const pts=(e:ReturnType<typeof arrow>)=>e.points!.map(q=>world(e,q).map(v=>Math.round(v)));
  it('routes an elbow arrow as a Z with the bend halfway, and resets to two points when leaving elbow',()=>{
    const ed=new Editor(board());const e=arrow(ed,[0,0],[400,200]);
    ed.changeArrowType('elbow');
    expect(e.elbowed).toBe(true);expect(e.roundness).toBeNull();expect(pts(e)).toEqual([[0,0],[200,0],[200,200],[400,200]]);
    ed.changeArrowType('curve');
    expect(e.elbowed).toBe(false);expect(e.roundness).toEqual({type:2});expect(pts(e)).toEqual([[0,0],[400,200]]);
    ed.undo();expect(ed.board.elements[0].elbowed).toBe(true);
  });
  it('bends a 2-point arrow by dragging its midpoint, without a bounding box to resize',()=>{
    const ed=new Editor(board());const e=arrow(ed,[0,0],[200,0]);ed.selected=new Set([e.id]);
    ed.press([100,0],'select',mods,1);ed.moved([100,80],mods,1);ed.release([100,80],1);
    expect(pts(e)).toEqual([[0,0],[100,80],[200,0]]);
  });
  it('reroutes an elbow arrow when an end is dragged',()=>{
    const ed=new Editor(board());const e=arrow(ed,[0,0],[400,200]);ed.changeArrowType('elbow');ed.selected=new Set([e.id]);
    ed.press([400,200],'select',mods,1);ed.moved([300,400],mods,1);ed.release([300,400],1);
    expect(pts(e)).toEqual([[0,0],[0,200],[300,200],[300,400]]);
  });
  it('drags a boxed selection from anywhere inside its box',()=>{
    const ed=new Editor(board());ed.press([0,0],'arrow',mods,1);ed.moved([200,0],mods,1);ed.release([200,0],1);
    const e=ed.board.elements[0];e.points=[[0,0],[100,100],[200,0]];ed.selected=new Set([e.id]);ed.reindex();
    ed.press([100,20],'select',mods,1);ed.moved([130,40],mods,1);ed.release([130,40],1);
    expect([e.x,e.y]).toEqual([30,20]);expect(ed.selected.has(e.id)).toBe(true);
  });
  it('shows Excalidraw hover cursors',()=>{
    const ed=new Editor(board());const r=rectangle(ed,[0,0],[100,100]);ed.selected=new Set([r.id]);
    expect(ed.cursorAt([50,50],1)).toBe('move');expect(ed.cursorAt([100,100],1)).toBe('nwse-resize');expect(ed.cursorAt([50,0],1)).toBe('ns-resize');
    expect(ed.cursorAt([100,0],1)).toBe('nesw-resize');expect(ed.cursorAt([0,50],1)).toBe('ew-resize');expect(ed.cursorAt([-22/6,100+22/6],1)).toBe('grab');expect(ed.cursorAt([300,300],1)).toBe('');
  });
  it('draws an attached arrow from a connector dot of the selected element',()=>{
    const ed=new Editor(board());const r=rectangle(ed,[0,0],[100,100]),t=rectangle(ed,[300,0],[400,100]);ed.selected=new Set([r.id]);
    const dot:Point=[100+16/6,50];expect(ed.cursorAt(dot,1)).toBe('crosshair');
    ed.press(dot,'select',mods,1);ed.moved([320,50],mods,1);ed.release([320,50],1);
    const a=ed.board.elements.at(-1)!;expect(a.type).toBe('arrow');expect(a.bezier).toBe(true);expect(pts(a)).toEqual([[100,50],[190,50],[210,50],[300,50]]);
    expect([a.startBinding,a.endBinding]).toEqual([r.id,t.id]);expect([...ed.selected]).toEqual([a.id]);
    ed.undo();expect(ed.board.elements).toHaveLength(2);
  });
  it('curves a connector into the side of the target facing it, and follows the target when it moves',()=>{
    const ed=new Editor(board());const r=rectangle(ed,[0,0],[100,100]),t=rectangle(ed,[300,300],[400,400]);ed.selected=new Set([r.id]);
    ed.press([50,100+16/6],'select',mods,1);ed.moved([350,350],mods,1);expect(ed.connectHint).toEqual({id:t.id,side:3});ed.release([350,350],1);
    const a=ed.board.elements.at(-1)!;expect(ed.connectHint).toBeUndefined();expect(pts(a)).toEqual([[50,100],[50,259],[141,350],[300,350]]);
    expect(ed.hit([115,285],2)?.id).toBe(a.id);expect(ed.hit([140,200],2)).toBeUndefined();
    ed.selected=new Set([t.id]);ed.press([350,350],'select',mods,1);ed.moved([350,450],mods,1);ed.release([350,450],1);
    expect(pts(a).at(-1)).toEqual([300,450]);expect(pts(a)[2][0]).toBeLessThan(300);
    ed.selected=new Set([a.id]);ed.changeArrowType('straight');expect(a.bezier).toBeUndefined();expect(pts(a)).toEqual([[50,100],[300,450]]);
  });
  it('bends a curved connector through its dragged middle point, kept when an end moves',()=>{
    const ed=new Editor(board());const r=rectangle(ed,[0,0],[100,100]),t=rectangle(ed,[300,0],[400,100]);ed.selected=new Set([r.id]);
    ed.press([100+16/6,50],'select',mods,1);ed.moved([320,50],mods,1);ed.release([320,50],1);
    const a=ed.board.elements.at(-1)!;expect([...ed.selected]).toEqual([a.id]);expect(ed.cursorAt([200,50],1)).toBe('pointer');
    ed.press([200,50],'select',mods,1);ed.moved([200,-60],mods,1);ed.release([200,-60],1);
    expect(a.points).toHaveLength(7);expect(pts(a)[3]).toEqual([200,-60]);expect(ed.hit([200,-60],1)?.id).toBe(a.id);expect(ed.hit([200,50],1)?.id).not.toBe(a.id);
    ed.selected=new Set([t.id]);ed.press([350,50],'select',mods,1);ed.moved([350,150],mods,1);ed.release([350,150],1);
    expect(pts(a)[3]).toEqual([200,-60]);expect(pts(a).at(-1)).toEqual([300,150]);
    ed.undo();expect(pts(ed.board.elements.at(-1)!).at(-1)).toEqual([300,50]);
  });
  it('snaps the dragged end of a free arrow to the connection point of the side under the pointer',()=>{
    const ed=new Editor(board());const r=rectangle(ed,[300,0],[400,100]);
    ed.press([0,50],'arrow',mods,1);ed.moved([100,60],mods,1);ed.release([100,60],1);const a=ed.board.elements.at(-1)!;expect(a.endBinding).toBeUndefined();
    ed.selected=new Set([a.id]);ed.press([100,60],'select',mods,1);ed.moved([305,40],mods,1);expect(ed.connectHint).toEqual({id:r.id,side:3});ed.release([305,40],1);
    expect(pts(a)).toEqual([[0,50],[300,50]]);expect(a.endBinding).toBe(r.id);expect(ed.connectHint).toBeUndefined();
  });
  it('snaps a new arrow drawn onto an element to the connection point of that side',()=>{
    const ed=new Editor(board());const r=rectangle(ed,[300,0],[400,100]);
    ed.press([0,50],'arrow',mods,1);ed.moved([350,95],mods,1);expect(ed.connectHint).toEqual({id:r.id,side:2});ed.release([350,95],1);
    const a=ed.board.elements.at(-1)!;expect(pts(a)).toEqual([[0,50],[350,100]]);expect(a.endBinding).toBe(r.id);
  });
  it('moves the first and last segments of an elbow arrow, keeping its ends on the bound sides',()=>{
    const ed=new Editor(board());const r=rectangle(ed,[0,0],[100,100]),t=rectangle(ed,[300,300],[400,400]);
    const a=newElement('arrow',[100,50]);a.elbowed=true;a.points=[[0,0],[250,0],[250,250]];a.startBinding=r.id;a.endBinding=t.id;ed.board.elements.push(a);ed.reindex();ed.selected=new Set([a.id]);
    ed.press([225,50],'select',mods,1);ed.moved([225,150],mods,1);ed.release([225,150],1);
    expect(pts(a)).toEqual([[100,50],[140,50],[140,150],[350,150],[350,300]]);expect([a.startBinding,a.endBinding]).toEqual([r.id,t.id]);
    ed.press([350,225],'select',mods,1);ed.moved([380,225],mods,1);ed.release([380,225],1);
    expect(pts(a).slice(2)).toEqual([[140,150],[380,150],[380,260],[350,260],[350,300]]);expect([a.startBinding,a.endBinding]).toEqual([r.id,t.id]);
  });
  it('keeps the bindings of an arrow when one of its middle points moves',()=>{
    const ed=new Editor(board());const r=rectangle(ed,[0,0],[100,100]),t=rectangle(ed,[300,0],[400,100]);
    ed.press([50,50],'arrow',mods,1);ed.moved([350,50],mods,1);ed.release([350,50],1);const a=ed.board.elements.at(-1)!;expect([a.startBinding,a.endBinding]).toEqual([r.id,t.id]);
    ed.selected=new Set([a.id]);const m=pts(a);const mid:Point=[(m[0][0]+m[1][0])/2,(m[0][1]+m[1][1])/2];
    ed.press(mid,'select',mods,1);ed.moved([mid[0],mid[1]+80],mods,1);ed.release([mid[0],mid[1]+80],1);
    expect(pts(a)).toHaveLength(3);expect([a.startBinding,a.endBinding]).toEqual([r.id,t.id]);
  });
  it('removes a middle point of a straight arrow on a double click on it',()=>{
    const ed=new Editor(board());const a=newElement('arrow',[0,0]);a.points=[[0,0],[100,50],[200,0]];ed.board.elements.push(a);ed.reindex();ed.selected=new Set([a.id]);
    ed.press([100,50],'select',mods,1,true);expect(pts(a)).toEqual([[0,0],[200,0]]);ed.undo();expect(ed.board.elements[0].points).toHaveLength(3);
  });
  it('removes an elbow bend on a double click on its segment dot and never adds a free point',()=>{
    const ed=new Editor(board());const a=newElement('arrow',[0,0]);a.elbowed=true;a.points=[[0,0],[100,0],[100,100],[200,100],[200,200]];ed.board.elements.push(a);ed.reindex();ed.selected=new Set([a.id]);
    ed.press([150,100],'select',mods,1,true);expect(pts(a)).toEqual([[0,0],[100,0],[100,200],[200,200]]);
    ed.press([100,170],'select',mods,1,true);expect(pts(a)).toEqual([[0,0],[100,0],[100,200],[200,200]]);
    ed.press([100,100],'select',mods,1,true);expect(pts(a)).toEqual([[0,0],[200,0],[200,200]]);
  });
  it('leaves the board unchanged on a click on a connector dot',()=>{
    const ed=new Editor(board());const r=rectangle(ed,[0,0],[100,100]);ed.selected=new Set([r.id]);const undo=ed.past.length;
    ed.press([50,100+16/6],'select',mods,1);ed.release([50,100+16/6],1);
    expect(ed.board.elements).toHaveLength(1);expect([...ed.selected]).toEqual([r.id]);expect(ed.past.length).toBe(undo);
  });
  it('binds arrow ends to images like Excalidraw',()=>{
    const ed=new Editor(board());const img=newElement('image',[200,0]);img.width=img.height=100;ed.board.elements.push(img);ed.reindex();
    expect(arrow(ed,[0,50],[250,50]).endBinding).toBe(img.id);
  });
  it('rotates from the circular handle outside the bottom-left corner, like Miro',()=>{
    const ed=new Editor(board());const r=rectangle(ed,[0,0],[100,100]);ed.selected=new Set([r.id]);const h:Point=[-22/6,100+22/6];
    ed.press(h,'select',mods,1);ed.moved([50,150],mods,1);ed.release([50,150],1);expect(r.angle).toBeCloseTo(-Math.PI/4);expect([r.width,r.height]).toEqual([100,100]);
  });
  it('slides an inner elbow segment sideways',()=>{
    const ed=new Editor(board());const e=arrow(ed,[0,0],[400,200]);ed.changeArrowType('elbow');ed.selected=new Set([e.id]);
    ed.press([200,100],'select',mods,1);ed.moved([260,100],mods,1);ed.release([260,100],1);
    expect(pts(e)).toEqual([[0,0],[260,0],[260,200],[400,200]]);
  });
});
describe('canvas menu features',()=>{
  it('snaps creating, moving and resizing to the grid, and keeps the grid out of undo',()=>{
    const ed=new Editor({...board(),gridModeEnabled:true});ed.snapToGrid=true;
    const a=rectangle(ed,[3,4],[57,62]);
    expect([a.x,a.y,a.width,a.height]).toEqual([0,0,60,60]);
    ed.selected=new Set([a.id]);ed.press([30,30],'select',mods,1);ed.moved([43,38],mods,1);
    expect([a.x,a.y]).toEqual([20,0]);
    ed.moved([47,44],{...mods,ctrl:true},1);expect([a.x,a.y]).toEqual([17,14]);ed.release([47,44],1);
    ed.press([77,74],'select',mods,1);ed.moved([103,97],mods,1);ed.release([103,97],1);
    expect([a.x+a.width,a.y+a.height]).toEqual([100,100]);
    ed.setGrid(false);ed.undo();expect(ed.board.gridModeEnabled).toBeFalsy();expect(JSON.parse(JSON.stringify(ed.board)).gridModeEnabled).toBeUndefined();
    ed.setGrid(true);expect(ed.gridSize).toBe(20);ed.board.gridSize=10;expect(ed.gridPoint([14,16])).toEqual([10,20]);
  });
  it('snaps a moved or resized selection to the edges and centers of other elements and shows guides',()=>{
    const ed=new Editor(board());ed.snapObjects=true;
    const a=rectangle(ed,[0,0],[100,100]),b=rectangle(ed,[300,200],[400,300]);
    ed.selected=new Set([b.id]);ed.press([350,250],'select',mods,6);ed.moved([156,148],mods,6);
    expect([b.x,b.y]).toEqual([100,100]);
    expect(ed.guides.some(g=>g.a[0]===100&&g.b[0]===100)).toBe(true);
    expect(ed.guides.some(g=>g.a[1]===100&&g.b[1]===100)).toBe(true);
    ed.moved([180,180],mods,6);expect([b.x,b.y]).toEqual([130,130]);expect(ed.guides).toEqual([]);
    ed.release([180,180],1);expect(ed.guides).toEqual([]);
    ed.selected=new Set([a.id]);ed.press([100,100],'select',mods,1);ed.moved([128,96],mods,6);
    expect(a.x+a.width).toBe(130);expect(ed.guides.some(g=>g.a[0]===130)).toBe(true);ed.release([128,96],1);
    ed.snapObjects=false;ed.selected=new Set([b.id]);ed.press([150,150],'select',mods,1);ed.moved([125,121],mods,6);
    expect([b.x,b.y]).toEqual([105,101]);ed.release([125,121],1);
  });
  it('blocks selection and every edit in view mode',()=>{
    const ed=new Editor(board()),a=rectangle(ed,[0,0],[100,100]),before=JSON.stringify(ed.board);ed.selected.clear();
    ed.viewMode=true;
    ed.press([50,50],'select',mods,1);ed.moved([90,90],mods,1);ed.release([90,90],1);
    ed.press([200,200],'rectangle',mods,1);ed.moved([300,300],mods,1);ed.release([300,300],1);
    ed.selectAll();expect(ed.selected.size).toBe(0);
    ed.selected=new Set([a.id]);ed.delete();ed.nudge([5,5]);ed.applyStyle({strokeColor:'#f00'});ed.paste('text',[0,0]);ed.undo();
    ed.insertNotes(['Note.md'],[0,0]);ed.insertImages([{id:'x',ref:{path:'app:images/x.png',hash:'x',width:10,height:10}}],[0,0]);
    expect(JSON.stringify(ed.board)).toBe(before);
    ed.viewMode=false;ed.nudge([5,5]);expect(a.x).toBe(5);
  });
  it('inserts images centered at the point with a file table entry, capped size and one undo step',()=>{
    const ed=new Editor(board()),ref={path:'app:images/abc.png',hash:'abc',width:400,height:200};
    ed.insertImages([{id:'abc',ref},{id:'big',ref:{...ref,path:'app:images/big.png',width:2000,height:1000}}],[100,100],500);
    const [small,big]=ed.board.elements;
    expect(small).toMatchObject({type:'image',imageId:'abc',x:-100,y:0,width:400,height:200,scale:[1,1]});
    expect([big.width,big.height]).toEqual([500,250]);
    expect(ed.board.images.abc).toEqual(ref);expect([...ed.selected]).toEqual([small.id,big.id]);
    ed.undo();expect(ed.board.elements).toHaveLength(0);expect(ed.board.images.abc).toBeUndefined();
    const svg=new Editor(board());svg.insertImages([{id:'s',ref:{...ref,width:200,height:200},width:100,height:100}],[0,0]);
    expect([svg.board.elements[0].width,svg.board.elements[0].x]).toEqual([100,-50]);
  });
  it('keeps a lone image proportional when resizing unless Shift is held',()=>{
    const ed=new Editor(board());ed.insertImages([{id:'i',ref:{path:'app:images/i.png',hash:'i',width:200,height:100}}],[100,50]);
    const img=ed.board.elements[0];expect([img.x,img.y]).toEqual([0,0]);
    ed.press([200,100],'select',mods,1);ed.moved([300,120],mods,1);ed.release([300,120],1);
    expect([img.x,img.y,img.width,img.height]).toEqual([0,0,300,150]);
    ed.press([300,75],'select',mods,1);ed.moved([150,75],mods,1);ed.release([150,75],1);
    expect([img.x,img.y,img.width,img.height]).toEqual([0,37.5,150,75]);
    ed.press([150,112.5],'select',mods,1);ed.moved([200,200],{...mods,shift:true},1);ed.release([200,200],1);
    expect([img.width,img.height]).toEqual([200,162.5]);
    const r=rectangle(ed,[400,0],[500,50]);ed.selected=new Set([r.id]);
    ed.press([500,50],'select',mods,1);ed.moved([600,60],mods,1);ed.release([600,60],1);
    expect([r.width,r.height]).toEqual([200,60]);
  });
  it('copies styles and pastes them by object kind, also into another board',()=>{
    const ed=new Editor(board()),a=rectangle(ed,[0,0],[100,100]),b=rectangle(ed,[200,0],[300,100]);
    ed.selected=new Set([a.id]);ed.applyStyle({strokeColor:'#e03131',backgroundColor:'#ffc9c9',strokeWidth:4,opacity:60});
    ed.editText(a.id);ed.textChanged('hi');ed.finishText(true);const label=ed.board.elements.find(e=>e.containerId===a.id)!;label.fontSize=36;
    ed.copyStyles(a.id);expect(ed.canPasteStyles).toBe(true);
    const other=new Editor(board()),c=rectangle(other,[0,0],[50,50]);other.paste('note',[0,200]);const t=other.board.elements.at(-1)!;
    other.insertImages([{id:'i',ref:{path:'app:images/i.png',hash:'i',width:10,height:10}}],[300,300]);const img=other.board.elements.at(-1)!;
    other.selected=new Set([c.id,t.id,img.id]);other.pasteStyles();
    expect(c).toMatchObject({strokeColor:'#e03131',backgroundColor:'#ffc9c9',strokeWidth:4,opacity:60});
    expect(t).toMatchObject({strokeColor:'#e03131',opacity:60,fontSize:36});expect(t.backgroundColor).not.toBe('#ffc9c9');
    expect(img).toMatchObject({opacity:60,strokeColor:'transparent'});
    other.undo();expect(other.board.elements[0].strokeColor).not.toBe('#e03131');
    ed.selected=new Set([b.id]);ed.pasteStyles();expect(ed.byId.get(b.id)).toMatchObject({strokeWidth:4});
  });
  it('aligns and distributes units (groups move as one, bound text follows)',()=>{
    const ed=new Editor(board()),a=rectangle(ed,[0,0],[100,100]),b=rectangle(ed,[300,40],[340,80]),c=rectangle(ed,[120,200],[160,260]);
    ed.editText(b.id);ed.textChanged('b');ed.finishText();const label=ed.board.elements.find(e=>e.containerId===b.id)!;const dx=label.x-b.x;
    ed.selected=new Set([a.id]);expect(ed.alignable).toBe(false);
    ed.selected=new Set([a.id,b.id,c.id]);ed.align('left');
    expect([a.x,b.x,c.x]).toEqual([0,0,0]);expect(ed.byId.get(label.id)!.x-b.x).toBeCloseTo(dx);
    ed.align('bottom');expect([a.y+a.height,b.y+b.height,c.y+c.height]).toEqual([260,260,260]);
    ed.undo();ed.undo();const [a2,b2,c2]=[a.id,b.id,c.id].map(id=>ed.byId.get(id)!);expect(b2.x).toBe(300);
    ed.selected=new Set([a2.id,b2.id,c2.id]);ed.distribute(0);
    const xs=[a2,c2,b2].map(e=>[e.x,e.x+e.width]);expect(xs[1][0]-xs[0][1]).toBeCloseTo(xs[2][0]-xs[1][1]);expect([xs[0][0],xs[2][1]]).toEqual([0,340]);
    const g=new Editor(board()),p=rectangle(g,[0,0],[50,50]),q=rectangle(g,[100,100],[150,150]),r=rectangle(g,[300,0],[320,20]);
    g.selected=new Set([p.id,q.id]);g.group();g.selected=new Set([p.id,q.id,r.id]);g.align('top');
    expect([p.y,q.y,r.y]).toEqual([0,100,0]);
  });
  it('lasso selects what the path encloses or crosses, and drags a selection it starts on',()=>{
    const ed=new Editor(board()),a=rectangle(ed,[0,0],[40,40]),b=rectangle(ed,[100,0],[140,40]),c=rectangle(ed,[300,300],[340,340]);ed.selected.clear();
    const path:[number,number][]=[[-10,-10],[60,-10],[60,60],[-10,60],[-10,-5]];
    ed.press(path[0],'lasso',mods,1);for(const q of path.slice(1))ed.moved(q,mods,1);
    expect(ed.lassoPath?.length).toBe(5);ed.release(path.at(-1)!,1);expect([...ed.selected]).toEqual([a.id]);expect(ed.lassoPath).toBeUndefined();
    ed.press([90,20],'lasso',mods,1);ed.moved([120,20],mods,1);ed.moved([120,60],mods,1);ed.moved([90,60],mods,1);ed.release([90,60],1);
    expect([...ed.selected]).toEqual([b.id]);
    ed.press([120,20],'lasso',mods,1);ed.moved([150,30],mods,1);ed.release([150,30],1);expect(b.x).toBe(130);expect(c.x).toBe(300);
  });
  it('crops an image by its handles and by sliding it, inside the image, flipped too, with undo',()=>{
    const ed=new Editor(board());ed.insertImages([{id:'i',ref:{path:'app:images/i.png',hash:'i',width:400,height:200}}],[100,50],Infinity);
    let img=ed.board.elements[0];expect([img.x,img.y,img.width,img.height]).toEqual([-100,-50,400,200]);
    ed.editText(img.id);expect(ed.cropping).toBe(img.id);
    const drag=(from:[number,number],to:[number,number])=>{ed.press(from,'select',mods,1);ed.moved(to,mods,1);ed.release(to,1);};
    drag([-100,50],[0,50]);expect(img.crop).toMatchObject({x:100,y:0,width:300,height:200,naturalWidth:400});expect([img.x,img.width]).toEqual([0,300]);
    drag([150,50],[250,50]);expect(img.crop).toMatchObject({x:0,width:300});expect([img.x,img.width]).toEqual([0,300]);
    drag([150,50],[650,50]);expect(img.crop!.x).toBe(0);
    drag([300,-50],[500,-200]);expect(img.crop).toBeUndefined();expect([img.x,img.y,img.width,img.height]).toEqual([0,-50,400,200]);
    ed.undo();img=ed.board.elements[0];expect(img.crop).toMatchObject({x:0,width:300});
    ed.press([1000,1000],'select',mods,1);ed.release([1000,1000],1);expect(ed.cropping).toBeUndefined();
    ed.selected=new Set([img.id]);ed.flip(0);img=ed.board.elements[0];ed.startCrop(img.id);
    drag([300,50],[200,50]);expect(img.crop).toMatchObject({x:100,width:200});expect([img.x,img.width]).toEqual([0,200]);
    drag([100,50],[600,50]);expect(img.crop).toMatchObject({x:200,width:200});
  });
  it('flips the selection across its center: images and lines mirror, text only moves, one undo step',()=>{
    const ed=new Editor(board());ed.insertImages([{id:'i',ref:{path:'app:images/i.png',hash:'i',width:100,height:100}}],[50,50]);
    const img=ed.board.elements[0];
    ed.press([300,0],'line',mods,1);ed.moved([400,50],mods,1);ed.release([400,50],1);const line=ed.board.elements.at(-1)!;
    ed.paste('hi',[0,200]);const text=ed.board.elements.at(-1)!;const tx=text.x;
    ed.selected=new Set([img.id]);ed.flip(0);
    expect(img.scale).toEqual([-1,1]);expect(img.x).toBe(0);
    ed.flip(1);expect(img.scale).toEqual([-1,-1]);
    ed.selected=new Set([img.id,line.id,text.id]);const b=ed.selectionBounds()!;
    const before=world(line,line.points![1]);ed.flip(0);
    expect(world(line,line.points![1])[0]).toBeCloseTo(b[0]+b[2]-before[0]);
    expect(img.x).toBeCloseTo(b[0]+b[2]-100);expect(img.scale).toEqual([1,-1]);
    expect(text.x).toBeCloseTo(b[0]+b[2]-tx-text.width);expect(text.text).toBe('hi');
    ed.undo();expect(ed.board.elements[0].scale).toEqual([-1,-1]);
  });
});
describe('selection while creating',()=>{
  it('outlines a new shape only after release and never outlines pen strokes or typed text',()=>{
    const ed=new Editor(board());
    ed.press([0,0],'rectangle',mods,1);ed.moved([80,60],mods,1);
    expect(ed.selected.size).toBe(1);expect(ed.shownSelection.size).toBe(0);
    ed.release([80,60],1);const shape=ed.board.elements[0];
    expect([...ed.shownSelection]).toEqual([shape.id]);
    ed.press([200,0],'pencil',mods,1);ed.moved([240,30],mods,1);expect(ed.shownSelection.size).toBe(0);
    ed.release([240,30],1);expect(ed.board.elements[1].type).toBe('freedraw');expect(ed.selected.size).toBe(0);
    ed.press([0,200],'text',mods,1);expect(ed.text).toBeTruthy();expect(ed.shownSelection.size).toBe(0);
  });
  it('follows Excalidraw tool lock: unlocked goes back to selection with the shape selected, locked keeps the tool and selects nothing, the pen always stays',()=>{
    const ed=new Editor(board());
    ed.press([100,0],'ellipse',mods,1);ed.moved([150,50],mods,1);expect(ed.release([150,50],1)).toBe(true);expect(ed.selected.size).toBe(1);
    ed.press([0,300],'pencil',mods,1);ed.moved([40,330],mods,1);expect(ed.release([40,330],1)).toBe(false);
    ed.lockedTool=true;ed.press([0,0],'ellipse',mods,1);ed.moved([50,50],mods,1);expect(ed.release([50,50],1)).toBe(false);expect(ed.selected.size).toBe(0);
  });
  it('selects a confirmed text only when confirmed from the keyboard, and sizes new text to its content',()=>{
    const ed=new Editor(board());
    ed.press([0,0],'text',mods,1);ed.textChanged('hi');const t=ed.board.elements[0];expect(t.wrapText).toBe(false);ed.finishText(true);expect([...ed.selected]).toEqual([t.id]);
    ed.editText(t.id);ed.finishText();expect(ed.selected.size).toBe(0);
    ed.press([0,100],'text',mods,1);ed.finishText(true);expect(ed.board.elements).toHaveLength(1);expect(ed.selected.size).toBe(0);
  });
});
describe('eraser and pen pressure (Excalidraw)',()=>{
  it('fades what the eraser crosses, restores with Alt and deletes only on release, with groups and bound text',()=>{
    const ed=new Editor(board()),a=rectangle(ed,[0,0],[100,100]),b=rectangle(ed,[200,0],[300,100]),c=rectangle(ed,[400,0],[500,100]);
    ed.selected=new Set([b.id,c.id]);ed.group();ed.editText(a.id);ed.textChanged('label');ed.finishText();
    const label=ed.board.elements.find(e=>e.containerId===a.id)!;
    ed.press([50,-20],'eraser',mods,1);ed.moved([50,50],mods,1);
    expect(ed.board.elements).toHaveLength(4);expect([...ed.erasing!].sort()).toEqual([a.id,label.id].sort());expect(ed.eraserTrail).toHaveLength(2);
    ed.moved([250,50],mods,1);expect(ed.erasing!.has(b.id)&&ed.erasing!.has(c.id)).toBe(true);
    ed.moved([250,60],{shift:false,alt:true},1);expect(ed.erasing!.has(b.id)||ed.erasing!.has(c.id)).toBe(false);
    ed.release([250,60],1);expect(ed.board.elements.map(e=>e.id).sort()).toEqual([b.id,c.id].sort());expect(ed.erasing).toBeUndefined();
    ed.undo();expect(ed.board.elements).toHaveLength(4);
    ed.press([450,50],'eraser',mods,1);ed.release([450,50],1);expect(ed.board.elements).toHaveLength(2);
  });
  it('stores the pressure option on new pen strokes and changes it on selected ones',()=>{
    const ed=new Editor(board());
    ed.press([0,0],'pencil',mods,1);ed.moved([30,30],mods,1);ed.release([30,30],1);const s=ed.board.elements[0];
    expect(s.strokeOptions?.variability).toBe('variable');
    ed.setVariability('constant');expect(s.strokeOptions?.variability).toBe('variable');
    ed.press([0,100],'pencil',mods,1);ed.moved([30,130],mods,1);ed.release([30,130],1);expect(ed.board.elements[1].strokeOptions?.variability).toBe('constant');
    ed.selected=new Set([s.id]);ed.setVariability('constant');expect(s.strokeOptions).toEqual({variability:'constant',streamline:.5});
  });
});
describe('history with shared snapshots',()=>{
  it('keeps every step intact through edits, undo and redo, and shares unchanged elements',()=>{
    const ed=new Editor(board());const states:string[]=[];const json=()=>JSON.stringify(ed.board.elements);
    states.push(json());rectangle(ed,[0,0],[50,50]);states.push(json());
    ed.press([0,100],'pencil',mods,1);for(let i=1;i<40;i++)ed.moved([i*3,100+(i%5)*7],mods,1);ed.release([120,130],1);states.push(json());
    const pen=ed.board.elements[1];expect(pen.x).toBeLessThanOrEqual(0);expect(Math.min(...pen.points!.map(p=>p[1]))).toBe(0);
    ed.selected=new Set([ed.board.elements[0].id]);ed.nudge([10,0]);states.push(json());
    ed.press([20,20],'select',mods,1);ed.moved([60,80],mods,1);ed.release([60,80],1);states.push(json());
    ed.applyStyle({strokeColor:'#e03131'});states.push(json());
    // the frozen pen copy is shared by the snapshots taken after it was drawn
    expect(ed.past.at(-1)!.elements[1]).toBe(ed.past.at(-2)!.elements[1]);
    for(let i=states.length-2;i>=0;i--){ed.undo();expect(json()).toBe(states[i]);for(const e of ed.board.elements)expect(ed.byId.get(e.id)).toBe(e);expect(ed.index.entries.size).toBe(ed.board.elements.length);}
    for(let i=1;i<states.length;i++){ed.redo();expect(json()).toBe(states[i]);}
    // editing after undo must not leak into stored snapshots
    ed.undo();ed.undo();ed.board.elements[0].x+=999;ed.changed();ed.redo();expect(json()).toBe(states[states.length-2]);
  });
  it('a gesture that changes nothing adds no step, and cancel restores the board',()=>{
    const ed=new Editor(board());const x0=rectangle(ed,[0,0],[50,50]).x;const steps=ed.past.length;
    ed.press([25,25],'select',mods,1);ed.release([25,25],1);expect(ed.past.length).toBe(steps);
    ed.press([25,25],'select',mods,1);ed.moved([80,80],mods,1);ed.cancel();expect(ed.board.elements[0].x).toBe(x0);
    ed.board.elements[0].y+=5;expect(ed.past.at(-1)!.elements.length).toBe(0);
  });
});
describe('lasso',()=>{
  it('picks what the path crosses or encloses, not what is only inside its bounds',()=>{
    const ed=new Editor(board());const a=rectangle(ed,[0,0],[40,40]),b=rectangle(ed,[200,0],[240,40]),c=rectangle(ed,[100,200],[140,240]);ed.selected.clear();
    const loop:Point[]=[[-20,-20],[80,-20],[80,80],[-20,80],[-20,-10]];ed.press(loop[0],'lasso',mods,1);for(const p of loop.slice(1))ed.moved(p,mods,1);
    expect([...ed.selected]).toEqual([a.id]);
    for(const p of [[220,-30],[200,20],[220,60],[90,60],[90,300]] as Point[])ed.moved(p,mods,1);ed.release([90,300],1);
    expect(ed.selected.has(b.id)).toBe(true);expect(ed.selected.has(c.id)).toBe(false);
  });
});
describe('snap to grid',()=>{
  it('snaps only when the grid shows and snapping is on',()=>{
    const ed=new Editor({...board(),gridModeEnabled:true});expect(rectangle(ed,[3,3],[47,52]).x).toBe(3);
    ed.snapToGrid=true;const r=rectangle(ed,[3,3],[47,52]);expect([r.x,r.y,r.width,r.height]).toEqual([0,0,40,60]);
    ed.setGrid(false);expect(rectangle(ed,[3,3],[47,52]).x).toBe(3);
  });
});
