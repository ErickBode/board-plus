/** Browser-style history of visited places: a board file, or null for Home. Walked with the mouse back/forward buttons. */
export class NavHistory {
  back:(string|null)[]=[];forward:(string|null)[]=[];
  /** Records a move `from` → `to`; `via` says it came from `take` (back/forward), which keeps the other stack instead of clearing it. */
  visited(from:string|null,to:string|null,via?:'back'|'forward'){if(from===to||from?.startsWith('__')||to?.startsWith('__'))return;
    if(via==='back')this.forward.push(from);else{this.back.push(from);if(via!=='forward')this.forward=[];}if(this.back.length>100)this.back.shift();}
  /** The place to go back/forward to (undefined when there is none). */
  take(via:'back'|'forward'):string|null|undefined{return (via==='back'?this.back:this.forward).pop();}
}
/** Home places in the history: null is All boards, HOME alone is No folder, HOME + name a folder (board files never start with HOME). */
const HOME='';
export const homePlace=(folder:string|null|undefined):string|null=>folder===undefined?null:HOME+(folder??'');
export const homeFolderOf=(place:string|null):string|null|undefined=>place===null?undefined:place===HOME?null:place.slice(1);
export const isHomePlace=(place:string|null):boolean=>place===null||place.startsWith(HOME);
