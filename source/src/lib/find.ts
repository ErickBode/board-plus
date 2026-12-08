import type { Element } from './types';
const fold=(s:string)=>s.normalize('NFD').replace(/[̀-ͯ]/g,'').toLowerCase();
/** What the canvas search reads: text, the name of an embedded note, a frame's name. */
export function searchable(e:Element):string{
  if(e.type==='text')return e.text??'';
  if(e.type==='embeddable'&&e.link)return (e.linkTarget?.target??e.link).replace(/^\[\[|\]\]$/g,'').split(/[\/]/).at(-1)!.replace(/\.md$/i,'');
  return e.type==='frame'?e.name??'':'';
}
/** Elements matching `query` (case and accents ignored), in reading order: top to bottom, then left to right. */
export function findMatches(elements:Element[],query:string):Element[]{const q=fold(query.trim());if(!q)return [];
  return elements.filter(e=>fold(searchable(e)).includes(q)).sort((a,b)=>Math.abs(a.y-b.y)>Math.max(8,Math.min(a.height,b.height)/2)?a.y-b.y:a.x-b.x);}
