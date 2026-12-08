import { describe,it,expect } from 'vitest';
import { Editor } from './editor';
import { addElements,updateElements,deleteElements,groupElements,type McpServices } from './mcp';
import { clone,type Board,type Element,type Point } from './types';
import { world } from './geometry';
const board=():Board=>({schemaVersion:1,name:'Test',camera:{x:0,y:0,zoom:1},background:'#fff',images:{},elements:[]});
const services:McpServices={importImage:async source=>({id:'img1',ref:{path:'images/a.png',hash:'h',link:source,width:2000,height:1000}})};
const get=(ed:Editor,id:string)=>ed.byId.get(id)!;
const ends=(e:Element):Point[]=>[world(e,e.points![0]),world(e,e.points!.at(-1)!)].map(p=>[Math.round(p[0]),Math.round(p[1])] as Point);
async function twoBoxes(ed:Editor,arrow:Record<string,unknown>={}){
  return addElements(ed,[{ref:'a',type:'rectangle',x:0,y:0},{ref:'b',type:'rectangle',x:400,y:0},{ref:'c',type:'arrow',from:'a',to:'b',...arrow}],services);}
describe('MCP board edits',()=>{
  it('creates every element type in one undo step',async()=>{
    const ed=new Editor(board());
    const {ids,created}=await addElements(ed,[
      {ref:'r',type:'rectangle',x:0,y:0,backgroundColor:'#ffc9c9',rounded:true,angle:90},{ref:'e',type:'ellipse',x:200,y:0,width:100,height:100},{ref:'d',type:'diamond',x:400,y:0},
      {ref:'t',type:'text',x:0,y:200,text:'Hello\nworld',fontFamily:'Nunito',textColor:'#e03131'},{ref:'w',type:'text',x:0,y:300,text:'wrapped',width:300},
      {ref:'l',type:'line',points:[[0,400],[100,450],[200,400]],strokeStyle:'dashed'},{ref:'f',type:'freedraw',points:[[0,500],[10,510],[20,505]]},
      {ref:'n',type:'note',x:600,y:0,path:'Notes/Idea.md'},{ref:'m',type:'note',x:600,y:600,markdown:'# Inline'},
      {ref:'i',type:'image',x:0,y:700,source:'C:/pics/a.png'},{ref:'fr',type:'frame',name:'Area',children:['r','e']},
      {ref:'u',type:'rectangle',x:900,y:900,link:'https://example.com'},
    ],services);
    expect(ed.past).toHaveLength(1);expect(created).toHaveLength(12);
    const r=get(ed,ids.r);expect(r).toMatchObject({type:'rectangle',width:160,height:80,backgroundColor:'#ffc9c9',roundness:{type:3},roughness:1,strokeWidth:2,frameId:ids.fr});expect(r.angle).toBeCloseTo(Math.PI/2);
    expect(get(ed,ids.t)).toMatchObject({type:'text',text:'Hello\nworld',fontFamily:6,strokeColor:'#e03131',x:0,y:200,height:50,wrapText:false});
    expect(get(ed,ids.w)).toMatchObject({width:300,wrapText:true});
    expect(get(ed,ids.l)).toMatchObject({type:'line',x:0,y:400,width:200,height:50,strokeStyle:'dashed'});expect(get(ed,ids.l).points).toEqual([[0,0],[100,50],[200,0]]);
    expect(get(ed,ids.f)).toMatchObject({type:'freedraw',simulatePressure:true,pressures:[.5,.5,.5]});
    expect(get(ed,ids.n)).toMatchObject({type:'embeddable',width:560,height:480,link:'[[Notes/Idea.md]]',linkTarget:{kind:'note',target:'Notes/Idea.md'},customData:{mdProps:{useObsidianDefaults:true}}});
    expect(get(ed,ids.m).customData?.markdown).toBe('# Inline');
    expect(get(ed,ids.i)).toMatchObject({type:'image',width:800,height:400,imageId:'img1',strokeColor:'transparent',scale:[1,1]});expect(ed.board.images.img1.path).toBe('images/a.png');
    expect(get(ed,ids.u)).toMatchObject({link:'https://example.com',linkTarget:{kind:'url',target:'https://example.com'}});
    // The frame wraps its children and sits below them.
    const fr=get(ed,ids.fr),idx=(id:string)=>ed.board.elements.findIndex(e=>e.id===id);expect(fr.name).toBe('Area');expect(idx(ids.fr)).toBeLessThan(idx(ids.r));expect(fr.width).toBeGreaterThan(300);
    ed.undo();expect(ed.board.elements).toHaveLength(0);expect(ed.board.images).toEqual({});
  });
  it('labels a shape with bound text and grows it to fit',async()=>{
    const ed=new Editor(board());const {ids,created}=await addElements(ed,[{ref:'r',type:'rectangle',x:0,y:0,width:160,height:40,text:'one\ntwo\nthree',fontSize:20}],services);
    const t=ed.board.elements.find(e=>e.containerId===ids.r)!;expect(created).toEqual([ids.r,t.id]);
    expect(t).toMatchObject({text:'one\ntwo\nthree',textAlign:'center',verticalAlign:'middle',wrapText:true});expect(get(ed,ids.r).height).toBeGreaterThanOrEqual(t.height+10);
  });
  it('binds a straight arrow by refs to the facing sides, with a grouped label',async()=>{
    const ed=new Editor(board());const {ids,created}=await twoBoxes(ed,{label:'calls'});const a=get(ed,ids.c);
    expect([a.startBinding,a.endBinding]).toEqual([ids.a,ids.b]);expect(ends(a)).toEqual([[160,40],[400,40]]);expect(a.endArrowhead).toBe('arrow');
    const label=ed.board.elements.find(e=>e.text==='calls')!;expect(created).toContain(label.id);expect(label.groupIds).toEqual(a.groupIds);
    expect(label.x+label.width/2).toBeCloseTo(280);expect(label.y+label.height/2).toBeCloseTo(40);
  });
  it('reroutes curved and elbow arrows',async()=>{
    const ed=new Editor(board());const {ids}=await addElements(ed,[{ref:'a',type:'rectangle',x:0,y:0},{ref:'b',type:'rectangle',x:400,y:300},
      {ref:'c',type:'arrow',from:'a',to:'b',arrowType:'curve'},{ref:'e',type:'arrow',from:'a',to:'b',arrowType:'elbow'}],services);
    const c=get(ed,ids.c),e=get(ed,ids.e);expect(c.bezier).toBe(true);expect(c.points).toHaveLength(4);expect(e.elbowed).toBe(true);expect(e.points!.length).toBeGreaterThan(2);
    expect(ends(c)).toEqual([[160,40],[400,340]]);expect(ends(e)[0]).toEqual([160,40]);
  });
  it('moves bound arrow ends (and the label) when a shape moves',async()=>{
    const ed=new Editor(board());const {ids}=await twoBoxes(ed,{label:'x'});const before=ed.past.length;
    expect(updateElements(ed,[{id:ids.b,x:400,y:200}])).toEqual({updated:[ids.b]});expect(ed.past).toHaveLength(before+1);
    const a=get(ed,ids.c);expect(ends(a)).toEqual([[160,40],[400,240]]);const label=ed.board.elements.find(e=>e.text==='x')!;expect(label.y+label.height/2).toBeCloseTo(140);
    updateElements(ed,[{id:ids.c,arrowType:'curve'}]);expect(get(ed,ids.c).points).toHaveLength(4);
    updateElements(ed,[{id:ids.a,y:-100}]);expect(ends(get(ed,ids.c))[0]).toEqual([160,-60]);
    updateElements(ed,[{id:ids.c,to:null}]);expect(get(ed,ids.c).endBinding).toBeUndefined();
  });
  it('updates text, style and frames',async()=>{
    const ed=new Editor(board());const {ids}=await addElements(ed,[{ref:'r',type:'rectangle',x:0,y:0},{ref:'t',type:'text',x:0,y:200,text:'a'},{ref:'f',type:'frame',x:-50,y:-50,width:500,height:500}],services);
    updateElements(ed,[{id:ids.r,text:'Label',strokeColor:'#1971c2',width:300},{id:ids.t,text:'longer text',fontSize:40},{id:ids.r,frame:ids.f}]);
    const t=ed.board.elements.find(e=>e.containerId===ids.r)!;expect(t.text).toBe('Label');expect(t.width).toBe(290);expect(get(ed,ids.r).strokeColor).toBe('#1971c2');
    expect(get(ed,ids.t)).toMatchObject({text:'longer text',fontSize:40,height:50});expect(get(ed,ids.r).frameId).toBe(ids.f);expect(t.frameId).toBe(ids.f);
    updateElements(ed,[{id:ids.r,frame:null}]);expect(get(ed,ids.r).frameId).toBeUndefined();
  });
  it('deletes elements with bound texts and labels and clears dangling references',async()=>{
    const ed=new Editor(board());const {ids}=await twoBoxes(ed,{label:'go'});updateElements(ed,[{id:ids.a,text:'A'}]);
    const {ids:f}=await addElements(ed,[{ref:'f',type:'frame',children:[ids.b]}],services);
    const {deleted}=deleteElements(ed,[ids.a,f.f]);expect(deleted).toHaveLength(3);expect(ed.board.elements.some(e=>e.containerId===ids.a)).toBe(false);
    expect(get(ed,ids.c).startBinding).toBeUndefined();expect(get(ed,ids.c).endBinding).toBe(ids.b);expect(get(ed,ids.b).frameId).toBeUndefined();
    deleteElements(ed,[ids.c]);expect(ed.board.elements.map(e=>e.id)).toEqual([ids.b]);
  });
  it('groups and ungroups like the editor',async()=>{
    const ed=new Editor(board());const {ids}=await addElements(ed,[{ref:'a',type:'rectangle',x:0,y:0,text:'A'},{ref:'b',type:'ellipse',x:300,y:0},{ref:'c',type:'diamond',x:600,y:0,group:'g'},{ref:'d',type:'diamond',x:900,y:0,group:'g'}],services);
    expect(get(ed,ids.c).groupIds).toEqual(get(ed,ids.d).groupIds);expect(get(ed,ids.c).groupIds).toHaveLength(1);
    const {groupId}=groupElements(ed,[ids.a,ids.b]);expect(get(ed,ids.a).groupIds).toEqual([groupId]);expect(ed.board.elements.find(e=>e.containerId===ids.a)!.groupIds).toEqual([groupId]);
    groupElements(ed,[ids.a],true);expect(get(ed,ids.a).groupIds).toEqual([]);expect(get(ed,ids.b).groupIds).toEqual([]);
    ed.undo();expect(get(ed,ids.b).groupIds).toEqual([groupId]);
  });
  it('rejects invalid input and leaves the board untouched',async()=>{
    const ed=new Editor(board());const {ids}=await twoBoxes(ed);const saved=clone(ed.board),steps=ed.past.length;
    await expect(addElements(ed,[{type:'rectangle',x:0,y:0},{type:'arrow',from:ids.a,to:'nope'}],services)).rejects.toThrow(/unknown element id or ref "nope"/);
    await expect(addElements(ed,[{type:'blob' as never}],services)).rejects.toThrow(/type must be one of/);
    expect(()=>updateElements(ed,[{id:ids.a,x:500},{id:'missing',x:1}])).toThrow(/unknown element id "missing"/);
    expect(()=>updateElements(ed,[{id:ids.a,fillStyle:'plaid'}])).toThrow(/fillStyle/);
    expect(()=>deleteElements(ed,[ids.a,'missing'])).toThrow(/Unknown element id/);
    updateElements(ed,[{id:ids.b,locked:true}]);const locked=clone(ed.board);
    expect(()=>deleteElements(ed,[ids.b])).toThrow(/locked/);expect(()=>updateElements(ed,[{id:ids.b,x:9}])).toThrow(/locked/);
    expect(ed.board).toEqual(locked);ed.undo();expect(ed.board).toEqual(saved);expect(ed.past).toHaveLength(steps);
    updateElements(ed,[{id:ids.b,locked:true}]);updateElements(ed,[{id:ids.b,locked:false,x:450}]);expect(get(ed,ids.b)).toMatchObject({x:450});expect(get(ed,ids.b).locked).toBeUndefined();
    ed.viewMode=true;expect(()=>deleteElements(ed,[ids.a])).toThrow(/view mode/);
  });
});
