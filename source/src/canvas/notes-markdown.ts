import { marked } from 'marked';
import DOMPurify from 'dompurify';

const icons=import.meta.glob('../../assets/icons/*.svg',{query:'?raw',import:'default',eager:true}) as Record<string,string>;
const svgURL=(name:string)=>`url("data:image/svg+xml,${encodeURIComponent(icons[`../../assets/icons/${name}.svg`]??'')}")`;
/** Callout colour and icon per kind, as in the native note theme. */
function calloutStyle(kind:string):[string,string]{
  const table:[string[],string,string][]=[[['abstract','summary','tldr'],'#89dceb','clipboard-list'],[['info'],'#89b4fa','info-circle'],[['todo'],'#89b4fa','circle-check'],[['tip','hint','important'],'#89dceb','flame'],[['success','check','done'],'#a6e3a1','check'],[['question','help','faq'],'#f9e2af','help-circle'],[['warning','caution','attention'],'#fab387','alert-triangle'],[['failure','fail','missing'],'#f38ba8','x'],[['danger','error'],'#f38ba8','bolt'],[['bug'],'#f38ba8','bug'],[['example'],'#b4befe','list'],[['quote','cite'],'#9e9e9e','quote']];
  const k=kind.toLowerCase(),hit=table.find(([kinds])=>kinds.includes(k));return hit?[hit[1],hit[2]]:['#89b4fa','pencil'];
}
export const escape=(s:string)=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
export function wikimarkdown(md:string):string {
  return md.split(/(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]*`)/g).map(part=>part.startsWith('`')||part.startsWith('~~~')?part:part.replace(/!\[\[([^\]]+)\]\]/g,(_,raw:string)=>{const [target,...options]=raw.split('|'),size=options.at(-1),dimensions=size?.match(/^(\d+)(?:x(\d+))?$/),alias=options.length>1||!dimensions?options[0]:undefined;return `<img data-wiki="${escape(target)}" alt="${escape(alias??target)}"${dimensions?` width="${dimensions[1]}"${dimensions[2]?` height="${dimensions[2]}"`:''}`:''}>`;})
    .replace(/\[\[([^\]]+)\]\]/g,(_,raw:string)=>{const [target,label]=raw.split('|');return `<a href="wiki:${encodeURIComponent(target)}">${escape(label??target.split('#').at(-1)??target)}</a>`;})).join('');
}
export function noteHTML(md:string):string {
  const clean=DOMPurify.sanitize(marked.parse(wikimarkdown(md),{async:false}) as string,{ADD_ATTR:['data-wiki'],ALLOWED_URI_REGEXP:/^(?:(?:https?|obsidian|wiki):|[^a-z]|[a-z+.-]+(?:[^a-z+.-:]|$))/i});
  const template=document.createElement('template');template.innerHTML=clean;
  for(const block of template.content.querySelectorAll('blockquote')){
    const first=block.firstElementChild;if(first?.tagName!=='P')continue;
    const lines=first.innerHTML.split(/<br\s*\/?>|\n/i);
    const match=lines[0].match(/^\[!([\w-]+)\]([+-])?[ \t]*(.*)$/);if(!match)continue;
    const [,kind,fold,title]=match;
    const text=lines.slice(1).join('\n');
    if(text)first.innerHTML=text;else first.remove();
    const [tint,icon]=calloutStyle(kind);
    const box=document.createElement(fold?'details':'div');box.className='callout';box.style.setProperty('--callout',tint);box.style.setProperty('--callout-icon',svgURL(icon));if(fold){box.style.setProperty('--chevron-open',svgURL('chevron-down'));box.style.setProperty('--chevron-closed',svgURL('chevron-right'));}if(fold==='+')box.setAttribute('open','');
    const heading=document.createElement(fold?'summary':'div');heading.className='callout-title';heading.innerHTML=title||kind.charAt(0).toUpperCase()+kind.slice(1);const body=document.createElement('div');body.className='callout-content';body.append(...block.childNodes);box.append(heading,body);block.replaceWith(box);
  }
  return template.innerHTML;
}
