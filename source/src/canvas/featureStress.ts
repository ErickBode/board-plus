import type { BoardRenderer } from './renderer';
import type { Editor, Mods } from '../lib/editor';
import type { Point, Tool } from '../lib/types';
import { invoke } from '../lib/backend';
import { bounds, handles, union } from '../lib/geometry';
import { summarize } from './benchmark';

/** `--bench-features`: drives the real editor and renderer through every drawing/editing feature at input speed
 *  (no mouse), recording frame times, JS heap and errors per phase, then writes the result and exits. */
const nextFrame=()=>new Promise<number>(resolve=>requestAnimationFrame(resolve));
const heapMB=()=>((performance as unknown as {memory?:{usedJSHeapSize:number}}).memory?.usedJSHeapSize??0)/1048576;

interface PhaseResult {name:string;ops:number;seconds:number;elements:number;heapStartMB:number;heapEndMB:number;heapPeakMB:number;errors:string[];frames?:ReturnType<typeof summarize>}

export async function runFeatureStress(renderer:BoardRenderer,ed:Editor,file:string):Promise<string>{
  let seed=7;const rnd=()=>(seed=(seed*1103515245+12345)%2147483648)/2147483648;
  const free:Mods={shift:false,alt:false},alt:Mods={shift:false,alt:true},shift:Mods={shift:true,alt:false};
  const all=ed.board.elements.map(bounds).reduce((a,b)=>union(a,b),[0,0,1600,1000]);
  const cx=(all[0]+all[2])/2,cy=(all[1]+all[3])/2,span=Math.min(1800,Math.max(800,(all[2]-all[0])/3));
  const at=():Point=>[cx+(rnd()-.5)*span,cy+(rnd()-.5)*span*.6];
  renderer.camera={x:cx-renderer.width/(2*.5),y:cy-renderer.height/(2*.5),zoom:.5};renderer.invalidate();
  const tol=()=>6/renderer.camera.zoom;
  const results:PhaseResult[]=[];
  const phase=async(name:string,ops:number,step:(i:number)=>void,perFrame=1)=>{
    const frame:number[]=[],cpu:number[]=[],errors:string[]=[];let peak=heapMB();const start=performance.now(),heapStart=peak;let last=await nextFrame();
    for(let i=0;i<ops;i++){
      try{step(i);}catch(error){if(errors.length<5)errors.push(String((error as Error)?.stack??error).slice(0,400));ed.cancel();}
      if((i+1)%perFrame===0||i===ops-1){const t=await nextFrame();frame.push(t-last);cpu.push(renderer.lastStats.cpuMs);last=t;peak=Math.max(peak,heapMB());}
    }
    for(let i=0;i<30;i++)await nextFrame();
    results.push({name,ops,seconds:(performance.now()-start)/1000,elements:ed.board.elements.length,heapStartMB:heapStart,heapEndMB:heapMB(),heapPeakMB:peak,errors,frames:frame.length?summarize(frame,cpu):undefined});
  };
  const recent=(n:number)=>ed.board.elements.filter(e=>!e.containerId&&!e.locked).slice(-n);
  const pick=(n:number)=>{const pool=recent(200);ed.selected=new Set();for(let k=0;k<n&&pool.length;k++)ed.selectId(pool[Math.floor(rnd()*pool.length)].id);ed.onChange();};
  const drag=(tool:Tool,a:Point,b:Point,steps=3,mods=free)=>{ed.press(a,tool,mods,tol());for(let s=1;s<=steps;s++)ed.moved([a[0]+(b[0]-a[0])*s/steps,a[1]+(b[1]-a[1])*s/steps],mods,tol());ed.release(b,tol());};

  // Pen: fast scribbles with sharp reversals (the self-crossing outline case) at ~15 input events per frame.
  let stroke:Point|undefined,left=0;
  await phase('pen: 80 fast scribbles x150 points',80*150,i=>{
    if(!left){ed.setVariability(rnd()<.3?'constant':'variable');stroke=at();ed.press(stroke,'pencil',free,tol());left=150;}
    stroke=[stroke![0]+(rnd()-.5)*160,stroke![1]+(rnd()-.5)*160];ed.moved(stroke,free,tol(),rnd()<.5?undefined:rnd());
    if(!--left)ed.release(stroke,tol());
  },15);
  // One very long uninterrupted stroke (the out-of-memory report: scribbling without releasing).
  await phase('pen: one stroke x6000 points',6000,i=>{
    if(i===0){stroke=at();ed.press(stroke,'pencil',free,tol());}
    stroke=[cx+Math.sin(i*.9)*300+(i%7)*4,cy+Math.cos(i*1.53)*260];ed.moved(stroke,free,tol());
    if(i===5999)ed.release(stroke,tol());
  },20);
  await phase('shapes: 300 drags (rect/ellipse/diamond/arrow/line)',300,i=>{
    const tool=(['rectangle','ellipse','diamond','arrow','line'] as Tool[])[i%5],a=at();drag(tool,a,[a[0]+40+rnd()*200,a[1]+30+rnd()*150]);
  });
  await phase('text: 60 texts typed 3 chars/frame',60*14,i=>{
    const k=i%14,n=Math.floor(i/14),value=`Stress text ${String(n).padStart(2,'0')}`;
    if(k===0){ed.press(at(),'text',free,tol());}
    ed.textChanged(value.slice(0,k+1));
    if(k===13)ed.finishText(n%2===0);
  },3);
  await phase('labels: text inside 40 shapes',40,()=>{
    const s=recent(300).find(e=>['rectangle','ellipse','diamond'].includes(e.type)&&!ed.board.elements.some(v=>v.containerId===e.id));
    if(!s)return;ed.editText(s.id);ed.textChanged('Label '+s.id.slice(0,4));ed.finishText(true);
  });
  await phase('selection: 300 move/resize/rotate/align/group/style ops',300,i=>{
    pick(2+Math.floor(rnd()*6));const b=ed.selectionBounds();if(!b)return;const c:Point=[(b[0]+b[2])/2,(b[1]+b[3])/2];
    switch(i%15){
      case 0:drag('select',c,[c[0]+rnd()*120-60,c[1]+rnd()*120-60],4);break;
      case 1:{const h=handles(b)[4];drag('select',h,[h[0]+40,h[1]+30],3,i%2?shift:free);break;}
      case 2:drag('select',[c[0],b[1]-tol()*5],[c[0]+80,b[1]+20],3);break;
      case 3:ed.align((['left','hcenter','right','top','vcenter','bottom'] as const)[Math.floor(rnd()*6)]);break;
      case 4:ed.distribute(rnd()<.5?0:1);break;
      case 5:ed.group();break;
      case 6:ed.group(true);break;
      case 7:ed.flip(rnd()<.5?0:1);break;
      case 8:ed.order(rnd()<.5,rnd()<.5);break;
      case 9:ed.copyStyles();pick(3);ed.pasteStyles();break;
      case 10:ed.duplicate();break;
      case 11:ed.nudge([5,-5]);break;
      case 12:ed.toggleLock();ed.toggleLock();break;
      case 13:ed.applyStyle({strokeColor:['#e03131','#2f9e44','#1971c2'][i%3],opacity:[100,60][i%2]});break;
      case 14:ed.changeSloppiness(i%3);break;
    }
  });
  await phase('lasso: 100 loops',100,()=>{
    const o=at(),r=120+rnd()*200;ed.press([o[0]+r,o[1]],'lasso',free,tol());
    for(let a=1;a<=24;a++)ed.moved([o[0]+Math.cos(a/24*Math.PI*2)*r,o[1]+Math.sin(a/24*Math.PI*2)*r],free,tol());ed.release([o[0]+r,o[1]],tol());
  });
  await phase('images: crop, flip, resize',60,i=>{
    const images=ed.board.elements.filter(e=>e.type==='image'&&!e.locked);if(!images.length)return;const e=images[i%images.length];
    ed.selected=new Set([e.id]);
    if(i%3===0){ed.startCrop(e.id);const h=ed.cropHandles(e)[4];drag('select',h,[h[0]-e.width*.2,h[1]-e.height*.2],3);ed.finishCrop();}
    else if(i%3===1)ed.flip(i%2 as 0|1);
    else{const b=ed.selectionBounds()!;const h=handles(b)[4];drag('select',h,[h[0]+30,h[1]+20],3);}
  });
  await phase('eraser: 120 sweeps (Alt restores every 4th)',120,i=>{
    const a=at(),b:Point=[a[0]+(rnd()-.5)*500,a[1]+(rnd()-.5)*300];ed.press(a,'eraser',free,tol());
    for(let s=1;s<=30;s++)ed.moved([a[0]+(b[0]-a[0])*s/30,a[1]+(b[1]-a[1])*s/30],i%4===3&&s>15?alt:free,tol());ed.release(b,tol());
  });
  const snapshot=()=>JSON.stringify(ed.board.elements);
  let undoRedoOk=false;
  await phase('undo 100 / redo 100',200,i=>{
    if(i===0)(window as unknown as {__before?:string}).__before=snapshot();
    if(i<100)ed.undo();else ed.redo();
    if(i===199)undoRedoOk=snapshot()===(window as unknown as {__before?:string}).__before;
  });
  await phase('copy/paste the whole board, then undo',3,i=>{
    if(i===0){ed.selectAll();ed.paste(ed.copy(),[all[2]+200,all[1]]);}
    if(i===2)ed.undo();
  });
  await phase('navigation: pan/zoom 600 frames',600,i=>{
    const p=i/600,zoom=.1*(40**Math.sin(p*Math.PI)),angle=p*Math.PI*6;
    renderer.camera={x:cx+Math.cos(angle)*span-renderer.width/(2*zoom),y:cy+Math.sin(angle)*span*.6-renderer.height/(2*zoom),zoom};renderer.invalidate();
  });
  const path=await invoke<string>('write_measurement',{name:'features-stress-'+Date.now(),data:{file,viewport:[renderer.width,renderer.height],dpr:renderer.dpr,undoRedoOk,
    elementsAtEnd:ed.board.elements.length,results}});
  await invoke('finish_automation');return path;
}
