import { Texture, BufferImageSource } from 'pixi.js';
import { binary } from '../lib/backend';
interface Cached {texture:Texture;bytes:number;used:number}
interface Task {key:string;file:string;id:string;level:number;needed:()=>boolean;done:()=>void}
/** Bounded CPU/GPU cache. Only visible requests enter the three decoding lanes. */
export class ImageTextures {
  cache=new Map<string,Cached>();pending=new Set<string>();failed=new Set<string>();queue:Task[]=[];
  active=0;bytes=0;disposed=false;limit=384*1024*1024;onError=(message:string)=>{};
  owns(texture:Texture){for(const c of this.cache.values())if(c.texture===texture)return true;return false;}
  get(key:string){const c=this.cache.get(key);if(c)c.used=performance.now();return c?.texture;}
  request(key:string,file:string,id:string,level:number,needed:()=>boolean,done:()=>void){
    if(this.disposed||this.cache.has(key)||this.pending.has(key)||this.failed.has(key))return;
    this.pending.add(key);this.queue.push({key,file,id,level,needed,done});this.pump();
  }
  pump(){while(!this.disposed&&this.active<3&&this.queue.length){const task=this.queue.shift()!;
    if(!task.needed()){this.pending.delete(task.key);continue;}this.active++;
    binary('image_level',{file:task.file,id:task.id,level:task.level}).then(bytes=>{
      if(this.disposed)return;const view=new DataView(bytes.buffer,bytes.byteOffset,8),width=view.getUint32(0,true),height=view.getUint32(4,true);
      if(bytes.length!==width*height*4+8)throw Error('Imagem RGBA incompleta');
      const source=new BufferImageSource({resource:bytes.subarray(8),width,height,format:'rgba8unorm',alphaMode:'premultiplied-alpha',scaleMode:'linear',autoGenerateMipmaps:false});
      this.cache.set(task.key,{texture:new Texture({source}),bytes:bytes.length-8,used:performance.now()});this.bytes+=bytes.length-8;task.done();
    }).catch(e=>{this.failed.add(task.key);this.onError(String(e));task.done();}).finally(()=>{this.active--;this.pending.delete(task.key);this.pump();});
  }}
  trim(protectedKeys:Set<string>){if(this.bytes<=this.limit)return;const entries=[...this.cache].sort((a,b)=>a[1].used-b[1].used);for(const [key,c] of entries){if(protectedKeys.has(key))continue;this.cache.delete(key);this.bytes-=c.bytes;c.texture.destroy(true);if(this.bytes<=this.limit)break;}}
  dispose(){this.disposed=true;this.queue=[];for(const c of this.cache.values())c.texture.destroy(true);this.cache.clear();this.bytes=0;}
}
