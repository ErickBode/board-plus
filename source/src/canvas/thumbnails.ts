import type { Board,Entry,Loaded,Media,Rect } from '../lib/types';
import { invoke } from '../lib/backend';
import { BoardRenderer } from './renderer';
import { Notes } from './notes';
type Job={entry:Entry;done:(blob?:Blob)=>void;needed:()=>boolean};
const queue:Job[]=[];let running=false;
export function requestThumbnail(entry:Entry,needed:()=>boolean):Promise<Blob|undefined>{return new Promise(resolve=>{queue.push({entry,needed,done:resolve});void pump();});}
async function pump(){if(running)return;running=true;
  try{while(queue.length){const job=queue.shift()!;if(!job.needed()){job.done();continue;}
    // Board interaction takes priority over background home thumbnails.
    if(document.querySelector('.board-surface')){job.done();for(const queued of queue)queued.done();queue.length=0;break;}
    const host=document.createElement('div');host.style.cssText='position:fixed;left:-100000px;top:0;width:464px;height:290px;pointer-events:none';document.body.append(host);
    const renderer=new BoardRenderer();renderer.dpr=1;renderer.showGrid=false;let notes:Notes|undefined;
    try{const loaded=await invoke<Loaded>('load_board',{file:job.entry.file,recent:false});if(!job.needed())continue;
      await Promise.all(['Excalifont','Nunito','JetBrains Mono NL'].map(f=>document.fonts.load(`20px "${f}"`)));await renderer.init(host,464,290);
      renderer.setBoard(job.entry.file,loaded.board,loaded.media);notes=new Notes(renderer,host);renderer.fit(undefined,4,0);renderer.invalidate();
      const start=performance.now();while(performance.now()-start<15000){await new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()));if(!job.needed()||document.querySelector('.board-surface'))break;if(!renderer.textures.pending.size&&!notes.running&&!notes.queue.length&&performance.now()-start>100)break;}
      if(!job.needed()||document.querySelector('.board-surface'))continue;const blob=await renderer.capture();
      await invoke('save_thumbnail',{file:job.entry.file,png:[...new Uint8Array(await blob.arrayBuffer())],expected:loaded.fingerprint});job.done(blob);
    }catch{/* Invalid boards or unavailable source assets must not block the home screen. */}
    finally{notes?.dispose();renderer.dispose();host.remove();job.done();}
  }}finally{running=false;}
}
/** Offscreen PNG of `rect` (scene units) at `scale`, dark theme and board background, without UI or grid (copy as PNG). */
export async function renderScene(file:string,board:Board,media:Record<string,Media>,rect:Rect,scale:number):Promise<Blob>{
  const width=Math.max(1,Math.ceil((rect[2]-rect[0])*scale)),height=Math.max(1,Math.ceil((rect[3]-rect[1])*scale));
  const host=document.createElement('div');host.style.cssText=`position:fixed;left:-100000px;top:0;width:${width}px;height:${height}px;pointer-events:none`;document.body.append(host);
  const renderer=new BoardRenderer();renderer.dpr=1;renderer.showGrid=false;let notes:Notes|undefined;
  try{await renderer.init(host,width,height);renderer.setBoard(file,board,media);notes=new Notes(renderer,host);renderer.camera={x:rect[0],y:rect[1],zoom:scale};renderer.invalidate();
    const start=performance.now();while(performance.now()-start<15000){await new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()));renderer.invalidate();if(!renderer.textures.pending.size&&!notes.running&&!notes.queue.length&&performance.now()-start>150)break;}
    return await renderer.capture(false);
  }finally{notes?.dispose();renderer.dispose();host.remove();}
}
