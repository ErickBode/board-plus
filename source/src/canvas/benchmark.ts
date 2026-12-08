import type { BoardRenderer } from './renderer';
import { Editor } from '../lib/editor';
import type { Notes } from './notes';
import type { Point } from '../lib/types';
import { invoke } from '../lib/backend';
import { bounds } from '../lib/geometry';

interface Opening {openedAt?:number;loadedAt?:number;profile?:Record<string,number>}
interface Phase {name:string;from:number;to:number;frames:number}
const nextFrame=()=>new Promise<number>(resolve=>requestAnimationFrame(resolve));

export function prepareDrag(editor:Editor){
  const element=editor.board.elements.find(element=>['rectangle','ellipse','diamond'].includes(element.type));
  if(!element)throw Error('No element available to measure dragging');
  element.locked=false;
  editor.selected=new Set([element.id]);
  editor.begin();
  editor.gesture={type:'move',start:[0,0]};
  return element;
}

export function summarize(frame:number[],cpu:number[]){
  if(!frame.length||!cpu.length)throw Error('Benchmark sem quadros medidos');
  const sorted=[...frame].sort((left,right)=>left-right);
  const cpus=[...cpu].sort((left,right)=>left-right);
  const averageMs=frame.reduce((sum,value)=>sum+value,0)/frame.length;
  return {
    frames:frame.length,fps:1000/averageMs,averageMs,
    p95Ms:sorted[Math.min(sorted.length-1,Math.floor(sorted.length*.95))],
    maxMs:sorted.at(-1),
    cpuAverageMs:cpu.reduce((sum,value)=>sum+value,0)/cpu.length,
    cpuP95Ms:cpus[Math.min(cpus.length-1,Math.floor(cpus.length*.95))],
  };
}

export async function runBenchmark(renderer:BoardRenderer,editor:Editor,notes:Notes,args:string[],file:string,opening:Opening={}):Promise<string>{
  const rendererReadyMs=performance.now();
  const centers=editor.board.elements.map(element=>{
    const rect=bounds(element);return [(rect[0]+rect[2])/2,(rect[1]+rect[3])/2];
  });
  const middle=Math.floor(centers.length/2);
  const center:Point=[0,1].map(axis=>centers.map(point=>point[axis]).sort((left,right)=>left-right)[middle]??0) as Point;
  const editing=args.includes('--bench-edit'),scrolling=args.includes('--bench-scroll');
  const phases:Phase[]=args.includes('--bench-open')?[]:editing?[{name:'drag selection 100%',from:1,to:1,frames:2400}]:scrolling?
    [{name:'rolagem nota 100%',from:1,to:1,frames:2400}]:[
      ...[.16,.25,.5,1,2,4].map(zoom=>({name:'pan '+zoom*100+'%',from:zoom,to:zoom,frames:240})),
      {name:'zoom 16%→400%',from:.16,to:4,frames:360},
      {name:'zoom 400%→16%',from:4,to:.16,frames:360},
    ];
  const measurementEditor=new Editor(structuredClone(editor.board));
  let scrollElement:HTMLElement|undefined,scrollRange=0,scrollId:string|undefined;
  const setCamera=(zoom:number,offset:Point=[0,0])=>{
    renderer.camera={x:center[0]+offset[0]-renderer.width/(2*zoom),y:center[1]+offset[1]-renderer.height/(2*zoom),zoom};
    renderer.invalidate();
  };
  setCamera(phases[0]?.from??.16);
  await nextFrame();
  const firstFrameMs=performance.now();
  const waitReady=async()=>{
    const started=performance.now();
    while(!renderer.disposed&&performance.now()-started<30000){
      await nextFrame();
      if(!renderer.textures.pending.size&&!notes.running&&!notes.queue.length)return true;
    }
    return false;
  };
  const initialAssetsReady=await waitReady();
  const assetsReadyMs=performance.now();
  if(editing){
    const element=prepareDrag(measurementEditor);
    center[0]=element.x+element.width/2;center[1]=element.y+element.height/2;
    measurementEditor.onChange=changedIds=>{
      renderer.selected=measurementEditor.selected;
      renderer.sync(measurementEditor.board,measurementEditor.revision+editor.revision+1,changedIds);
    };
  }
  if(scrolling){
    for(const element of editor.board.elements.filter(element=>element.type==='embeddable')){
      const card=notes.get(element.id);
      await notes.hydrate(element,card);
      const node=notes.make(element,card);
      notes.rasterHost.replaceChildren(node.outer);
      const range=node.outer.scrollHeight-node.outer.clientHeight;
      if(range>scrollRange){scrollRange=range;scrollId=element.id;}
      node.outer.remove();
    }
    const element=editor.board.elements.find(element=>element.id===scrollId);
    if(!element)throw Error('No scrollable note available to measure');
    center[0]=element.x+element.width/2;center[1]=element.y+element.height/2;
    setCamera(1);await waitReady();
    notes.activate(element);
    scrollElement=notes.active?.outer;
    if(!scrollElement||notes.active?.id!==scrollId)throw Error('The benchmark note is not interactive');
    scrollRange=scrollElement.scrollHeight-scrollElement.clientHeight;
  }
  const results=[];
  try{
    for(const phase of phases){
      const frame:number[]=[],cpu:number[]=[];
      let drawn=0,last=0;
      setCamera(phase.from);
      await waitReady();
      await new Promise<void>((resolve,reject)=>{
        renderer.frameHook=()=>{
          try{
            const stamp=performance.now();
            if(last){frame.push(stamp-last);cpu.push(renderer.lastStats.cpuMs);}
            if(drawn===phase.frames){renderer.frameHook=undefined;resolve();return false;}
            last=stamp;
            const progress=drawn/phase.frames,zoom=phase.from*(phase.to/phase.from)**progress;
            const angle=progress*Math.PI*4,radius=300/(zoom*renderer.dpr);
            setCamera(zoom,editing||scrolling?[0,0]:[Math.cos(angle)*radius,Math.sin(angle)*radius]);
            if(editing){
              const phaseTime=stamp/1000*2;
              measurementEditor.moved([Math.sin(phaseTime)*150,Math.cos(phaseTime*.7)*90],{shift:false,alt:false},6);
            }
            if(scrollElement)scrollElement.scrollTop=scrollRange*(.5-.5*Math.cos(stamp/1000*2));
            drawn++;return true;
          }catch(error){renderer.frameHook=undefined;reject(error);return false;}
        };
        renderer.invalidate();
      });
      results.push({name:phase.name,...summarize(frame,cpu)});
    }
  }finally{
    renderer.frameHook=undefined;notes.deactivate();
    renderer.selected=editor.selected;renderer.sync(editor.board,editor.revision);
  }
  const path=await invoke<string>('write_measurement',{
    name:'webgl-'+(editing?'edit':scrolling?'scroll':'navigation')+'-'+Date.now(),
    data:{file,viewport:[renderer.width,renderer.height],dpr:renderer.dpr,
      opening:{timeOrigin:performance.timeOrigin,profile:opening.profile,sceneMs:renderer.firstDrawMs,sceneBuildMs:renderer.sceneBuildMs,sceneRenderMs:renderer.sceneRenderMs,scenePresentedAt:renderer.firstDrawAt,notes:notes.profile,navigationToRendererMs:rendererReadyMs,boardLoadMs:(opening.loadedAt??rendererReadyMs)-(opening.openedAt??0),
        boardToRendererMs:rendererReadyMs-(opening.openedAt??0),firstFrameMs,assetsReadyMs,initialAssetsReady},
      presentation:'requestAnimationFrame',renderer:'WebGL',scrollId,scrollRange,
      anchor:center,resources:{imagesCached:renderer.textures.cache.size,imagesFailed:renderer.textures.failed.size,
        notesCached:[...notes.cards.values()].filter(card=>card.texture).length,
        noteErrors:[...notes.cards.values()].flatMap(card=>card.error?[card.error]:[])},results},
  });
  await invoke('finish_automation');return path;
}
