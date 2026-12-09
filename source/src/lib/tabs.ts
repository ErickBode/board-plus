/** Tab list after showing `file`: an open tab is kept; otherwise it takes the place of `current` ('replace') or opens after it ('new'). */
export function placeTab(list:readonly string[],file:string,current:string|undefined,target:'replace'|'new'):string[]{
  if(list.includes(file))return [...list];const i=current?list.indexOf(current):-1;
  if(i<0)return [...list,file];
  return target==='replace'?list.map(f=>f===current?file:f):[...list.slice(0,i+1),file,...list.slice(i+1)];}
/** Tab shown by Ctrl+Tab (`step` 1) or Ctrl+Shift+Tab (-1); from Home (no current tab), the last tab shown. */
export function cycleTab(list:readonly string[],current:string|undefined,last:string|undefined,step:number):string|undefined{
  if(!list.length)return undefined;const i=current?list.indexOf(current):-1;
  if(i<0)return last&&list.includes(last)?last:list[0];
  return list[(i+step+list.length)%list.length];}
/** Tab shown after closing the one at `index`: the next one, or the previous when it was the last. */
export const afterClose=(list:readonly string[],index:number)=>list[Math.min(index,list.length-1)];
