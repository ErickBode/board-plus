import { useEffect,useRef,useState,type CSSProperties,type ReactNode } from 'react';
import { fontFamily,type Element,type Kind,type Tool } from '../lib/types';
import { FONT_SIZES,fontSizeButton,fontSizeFor } from '../lib/fontSizes';
import type { Editor } from '../lib/editor';
import { color,normalizeArrowhead } from '../canvas/shapes';
import { Icon,IconButton } from './ui';
import { ChoiceGroup,Dropdown } from './kit';

type Section='stroke'|'background'|'fill'|'width'|'pressure'|'style'|'sloppy'|'corners'|'arrowType'|'lineType'|'heads'|'font'|'fontSize'|'align'|'opacity';
const STROKES=['#1e1e1e','#e03131','#2f9e44','#1971c2','#f08c00'],BACKGROUNDS=['transparent','#ffc9c9','#b2f2bb','#a5d8ff','#ffec99'];
const SHAPE:Section[]=['stroke','background','fill','width','style','sloppy'],TEXT:Section[]=['font','fontSize','align'];
/** Excalidraw shows only what applies to the element; mixed selections show the sections they share. */
function sectionsFor(type:Kind):Section[]{switch(type){
  case 'arrow':return ['stroke','width','style','sloppy','arrowType','heads','opacity'];
  case 'line':return [...SHAPE,'lineType','opacity'];
  case 'rectangle':case 'diamond':return [...SHAPE,'corners','opacity'];
  case 'ellipse':return [...SHAPE,'opacity'];
  case 'freedraw':return ['stroke','background','width','pressure','opacity'];
  case 'text':return ['stroke',...TEXT,'opacity'];
  case 'image':return ['corners','opacity'];
  case 'embeddable':return [...SHAPE,'corners','opacity'];
  default:return ['opacity'];
}}
const HEADS:[string,string][]=[['','None'],['arrow','Arrow'],['bar','Bar'],['circle','Circle'],['circle_outline','Circle (outline)'],['triangle','Triangle'],['triangle_outline','Triangle (outline)'],['diamond','Diamond'],['diamond_outline','Diamond (outline)'],['cardinality_one','One'],['cardinality_many','Many'],['cardinality_one_or_many','One or many'],['cardinality_exactly_one','Exactly one'],['cardinality_zero_or_one','Zero or one'],['cardinality_zero_or_many','Zero or many']];
const FONTS:[number,string][]=[[5,'Excalifont'],[6,'Nunito'],[1,'Virgil'],[2,'Liberation Sans'],[3,'Cascadia'],[7,'Lilita One'],[8,'Comic Shanns']];
// Obsidian Excalidraw (zsviczian fork) STROKE_WIDTH: extraThin .5, thin 1, medium 2, bold 4, extraBold 8.
const WIDTHS=[.5,1,2,4,8];

export type ColorKey='strokeColor'|'backgroundColor';
export function Properties({ed,tool,zoom,picking,onPick}:{ed:Editor;tool:Tool;zoom:number;picking?:ColorKey;onPick?:(key:ColorKey)=>void}){
  const chosen=ed.board.elements.filter(e=>ed.selected.has(e.id)),bound=ed.board.elements.filter(e=>e.containerId&&ed.selected.has(e.containerId));
  const kinds:Kind[]=chosen.length?[...new Set(chosen.map(e=>e.type))]:[tool==='pencil'?'freedraw':tool as Kind];
  const withText=(type:Kind,el?:Element)=>{const s=sectionsFor(type);return el&&bound.some(b=>b.containerId===el.id)?[...s,...TEXT]:s;};
  const lists=chosen.length?chosen.map(e=>withText(e.type,e)):kinds.map(k=>sectionsFor(k));
  const show=new Set<Section>(lists.reduce((a,b)=>a.filter(s=>b.includes(s))));
  const pool=chosen.length?[...chosen,...bound]:[];
  const value=<K extends keyof Element>(key:K,fallback?:Element[K]):Element[K]=>{const owner=pool.find(e=>e[key]!==undefined);if(owner)return owner[key];return ed.defaults[key]!==undefined?ed.defaults[key]:fallback as Element[K];};
  const set=(p:Partial<Element>)=>ed.applyStyle(p);
  const background=String(value('backgroundColor','transparent')),round=!!value('roundness'),elbowed=!!value('elbowed');
  const swatches=(key:'strokeColor'|'backgroundColor',palette:string[],label:string)=>{const current=String(value(key,palette[0]));
    return <div className="swatches">{palette.map(c=><button key={c} type="button" title={c==='transparent'?'Transparent':c} aria-label={c==='transparent'?'Transparent':c} className={`swatch ${current===c?'active':''} ${c==='transparent'?'transparent':''}`} style={c==='transparent'?undefined:{background:color(c,true)}} onClick={()=>set({[key]:c})}/>)}
      <span className="swatch-divider"/><label className={`swatch custom ${palette.includes(current)?'':'active'}`} title={`${label}: custom color`} style={{background:current==='transparent'?undefined:color(current,true)}}><input type="color" aria-label={`${label}: custom color`} value={/^#[0-9a-f]{6}$/i.test(current)?current:'#ffffff'} onChange={v=>set({[key]:v.target.value})}/></label></div>;};
  // Excalidraw eyedropper: picks the stroke or background color from the canvas (I; Alt+click for the background).
  const picker=(key:ColorKey,label:string)=>onPick&&<button type="button" className={`eyedropper ${picking===key?'active':''}`} title={`${label}: pick from canvas`} aria-label={`${label}: pick from canvas`} onClick={()=>onPick(key)}><Icon name="color-picker"/></button>;
  const section=(id:Section,title:string,body:ReactNode)=>show.has(id)&&<section key={id} className={id==='stroke'||id==='background'?'color':undefined}><h5>{title}{id==='stroke'?picker('strokeColor','Stroke'):id==='background'?picker('backgroundColor','Background'):null}</h5>{body}</section>;
  const opacity=Number(value('opacity',100));
  const grouped=chosen.some(e=>e.groupIds?.length),locked=chosen.length>0&&chosen.every(e=>e.locked);
  // Excalidraw hides layers and actions while an element is being drawn or its text typed.
  const busy=ed.gesture?.type==='draw'||!!ed.linear||!!ed.text;
  const variability=chosen.find(e=>e.type==='freedraw')?.strokeOptions?.variability??(chosen.length?'variable':ed.variability);
  return <aside className="properties island" aria-label="Properties">
    {section('stroke','Stroke',swatches('strokeColor',STROKES,'Stroke'))}
    {section('background','Background',swatches('backgroundColor',BACKGROUNDS,'Background'))}
    {background!=='transparent'&&section('fill','Fill',<ChoiceGroup label="Fill" value={String(value('fillStyle','solid'))} onChange={v=>set({fillStyle:v})} options={[{value:'hachure',icon:'fill-hachure',title:'Hachure'},{value:'cross-hatch',icon:'fill-cross',title:'Cross-hatch'},{value:'solid',icon:'fill-solid',title:'Solid'}]}/>)}
    {section('width','Stroke width',<ChoiceGroup label="Stroke width" value={Number(value('strokeWidth',2))} onChange={v=>set({strokeWidth:v})} options={WIDTHS.map((w,i)=>({value:w,icon:`stroke-w${i+1}`,title:['Extra thin','Thin','Medium','Bold','Extra bold'][i]}))}/>)}
    {section('pressure','Pressure',<ChoiceGroup label="Pressure" value={variability} onChange={v=>ed.setVariability(v)} options={[{value:'constant' as const,icon:'pressure-constant',title:'Constant'},{value:'variable' as const,icon:'pressure-variable',title:'Variable'}]}/>)}
    {section('style','Stroke style',<ChoiceGroup label="Stroke style" value={String(value('strokeStyle','solid'))} onChange={v=>set({strokeStyle:v})} options={[{value:'solid',icon:'stroke-solid',title:'Solid'},{value:'dashed',icon:'stroke-dashed',title:'Dashed'},{value:'dotted',icon:'stroke-dotted',title:'Dotted'}]}/>)}
    {section('sloppy','Sloppiness',<ChoiceGroup label="Sloppiness" value={Math.min(2,Math.round(Number(value('roughness',1))))} onChange={v=>ed.changeSloppiness(v)} options={[{value:0,icon:'sloppy-0',title:'Architect'},{value:1,icon:'sloppy-1',title:'Artist'},{value:2,icon:'sloppy-2',title:'Cartoonist'}]}/>)}
    {section('corners','Edges',<ChoiceGroup label="Edges" value={round?'round':'sharp'} onChange={v=>set({roundness:v==='round'?{type:3}:null})} options={[{value:'sharp',icon:'corners-sharp',title:'Sharp'},{value:'round',icon:'corners-round',title:'Round'}]}/>)}
    {section('arrowType','Arrow type',<ChoiceGroup label="Arrow type" value={elbowed?'elbow':round?'curve':'straight'} onChange={v=>ed.changeArrowType(v)} options={[{value:'straight' as const,icon:'arrow-straight',title:'Sharp'},{value:'curve' as const,icon:'arrow-curve',title:'Curved'},{value:'elbow' as const,icon:'arrow-elbow',title:'Elbow'}]}/>)}
    {section('lineType','Line type',<ChoiceGroup label="Line type" value={round?'curve':'straight'} onChange={v=>set({roundness:v==='curve'?{type:2}:null})} options={[{value:'straight',icon:'corners-sharp',title:'Sharp'},{value:'curve',icon:'corners-round',title:'Curved'}]}/>)}
    {section('heads','Arrowheads',<div className="heads">{(['startArrowhead','endArrowhead'] as const).map((key,i)=>{const current=normalizeArrowhead(value(key,i?'arrow':null) as string|null)??'';
      return <HeadPicker key={key} start={!i} value={current} onChange={v=>set({[key]:v||null})}/>;})}</div>)}
    {section('font','Font family',<Dropdown title="Font family" label={FONTS.find(f=>f[0]===Number(value('fontFamily',5)))?.[1]??'Excalifont'} labelStyle={{fontFamily:`'${fontFamily(Number(value('fontFamily',5)))}'`}} items={FONTS.map(([v,l])=>({label:l,style:{fontFamily:`'${fontFamily(v)}'`,fontSize:15},selected:v===Number(value('fontFamily',5)),onSelect:()=>set({fontFamily:v})}))}/>)}
    {section('fontSize','Font size',<ChoiceGroup label="Font size" value={fontSizeButton(Number(value('fontSize',20)))} onChange={(v,event)=>set({fontSize:fontSizeFor(v,zoom,event.shiftKey,event.altKey)})} options={FONT_SIZES.map((v,i)=>({value:v,text:['XS','S','M','L','XL'][i],title:`${['Extra small','Small','Medium','Large','Very large'][i]}
Shift: zoomed, Alt: Fibonacci`}))}/>)}
    {section('align','Text align',<ChoiceGroup label="Text align" value={String(value('textAlign','left'))} onChange={v=>set({textAlign:v})} options={[{value:'left',icon:'align-left',title:'Left'},{value:'center',icon:'align-center',title:'Center'},{value:'right',icon:'align-right',title:'Right'}]}/>)}
    {section('opacity','Opacity',<div className="opacity"><input type="range" min={0} max={100} step={10} aria-label="Opacity" value={opacity} style={{'--fill':`${opacity}%`} as CSSProperties} onChange={v=>set({opacity:Number(v.target.value)})}/>{opacity>15&&<span className="zero">0</span>}<span style={{left:`calc(7px + (100% - 14px) * ${opacity/100})`}}>{opacity}</span></div>)}
    {chosen.length>0&&!busy&&<><section><h5>Layers</h5><div className="choice-group"><IconButton icon="layer-back" title="Send to back" onClick={()=>ed.order(false)}/><IconButton icon="arrow-down" title="Send backward" onClick={()=>ed.order(false,true)}/><IconButton icon="arrow-up" title="Bring forward" onClick={()=>ed.order(true,true)}/><IconButton icon="layer-front" title="Bring to front" onClick={()=>ed.order(true)}/></div></section>
      {ed.alignable&&<section><h5>Align</h5><div className="choice-group"><IconButton icon="obj-align-left" title="Align left" onClick={()=>ed.align('left')}/><IconButton icon="obj-align-hcenter" title="Center horizontally" onClick={()=>ed.align('hcenter')}/><IconButton icon="obj-align-right" title="Align right" onClick={()=>ed.align('right')}/><IconButton icon="distribute-h" title="Distribute horizontally" disabled={!ed.distributable} onClick={()=>ed.distribute(0)}/></div>
        <div className="choice-group"><IconButton icon="obj-align-top" title="Align top" onClick={()=>ed.align('top')}/><IconButton icon="obj-align-vcenter" title="Center vertically" onClick={()=>ed.align('vcenter')}/><IconButton icon="obj-align-bottom" title="Align bottom" onClick={()=>ed.align('bottom')}/><IconButton icon="distribute-v" title="Distribute vertically" disabled={!ed.distributable} onClick={()=>ed.distribute(1)}/></div></section>}
      <section><h5>Actions</h5><div className="choice-group"><IconButton icon="copy" title="Duplicate" onClick={()=>ed.duplicate()}/><IconButton icon="trash" title="Delete" onClick={()=>ed.delete()}/><IconButton icon={locked?'lock':'lock-open'} title={locked?'Unlock':'Lock'} className={locked?'active':''} onClick={()=>ed.toggleLock()}/>{chosen.length>1&&<IconButton icon="group" title="Group" onClick={()=>ed.group()}/>}{grouped&&<IconButton icon="ungroup" title="Ungroup" onClick={()=>ed.group(true)}/>}</div></section></>}
  </aside>;
}

/** Arrowhead glyphs for the picker, drawn pointing right (the start picker mirrors them). Tip at x=36 of a 40×24 box. */
function HeadIcon({head,start}:{head:string;start:boolean}){
  const many='M28 12L36 5M28 12L36 19',line=(to:number,from=4)=>`M${from} 12H${to}`;
  const parts:Record<string,ReactNode>={
    '':<path d={line(36)}/>,arrow:<path d={`${line(35)}M28 6L36 12L28 18`}/>,bar:<path d={`${line(36)}M36 5V19`}/>,
    circle:<><path d={line(28)}/><circle cx={32} cy={12} r={4} fill="currentColor"/></>,circle_outline:<><path d={line(28)}/><circle cx={32} cy={12} r={4}/></>,
    triangle:<><path d={line(28)}/><path d="M28 6L36 12L28 18Z" fill="currentColor"/></>,triangle_outline:<><path d={line(28)}/><path d="M28 6L36 12L28 18Z"/></>,
    diamond:<><path d={line(22)}/><path d="M36 12L29 7.5L22 12L29 16.5Z" fill="currentColor"/></>,diamond_outline:<><path d={line(22)}/><path d="M36 12L29 7.5L22 12L29 16.5Z"/></>,
    cardinality_one:<path d={`${line(36)}M32 5V19`}/>,cardinality_many:<path d={`${line(36)}${many}`}/>,cardinality_one_or_many:<path d={`${line(36)}${many}M25 5V19`}/>,
    cardinality_exactly_one:<path d={`${line(36)}M29 5V19M33 5V19`}/>,cardinality_zero_or_one:<><path d={`${line(18)}${line(36,26)}M32 5V19`}/><circle cx={22} cy={12} r={4}/></>,
    cardinality_zero_or_many:<><path d={`${line(15)}${line(36,23)}${many}`}/><circle cx={19} cy={12} r={4}/></>,
  };
  return <svg viewBox="0 0 40 24" width={30} height={18} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" style={start?{transform:'scaleX(-1)'}:undefined} aria-hidden="true">{parts[head]??parts['']}</svg>;
}
/** Excalidraw's arrowhead picker: one button per end showing the current head; it opens a grid of all heads. */
function HeadPicker({start,value,onChange}:{start:boolean;value:string;onChange:(v:string)=>void}){
  const [open,setOpen]=useState(false),[at,setAt]=useState({left:0,top:0}),button=useRef<HTMLButtonElement>(null),grid=useRef<HTMLDivElement>(null);
  useEffect(()=>{if(!open)return;const r=button.current?.getBoundingClientRect();if(r)setAt({left:r.left,top:r.bottom+6});
    const down=(e:PointerEvent)=>{if(!grid.current?.contains(e.target as Node)&&!button.current?.contains(e.target as Node))setOpen(false);};
    const key=(e:KeyboardEvent)=>{if(e.key==='Escape'){e.stopPropagation();setOpen(false);button.current?.focus();}};
    window.addEventListener('pointerdown',down,true);window.addEventListener('keydown',key,true);return()=>{window.removeEventListener('pointerdown',down,true);window.removeEventListener('keydown',key,true);};},[open]);
  const label=start?'Start arrowhead':'End arrowhead',name=HEADS.find(h=>h[0]===value)?.[1]??'None';
  return <><button ref={button} type="button" className={`head-button ${open?'active':''}`} title={`${label}: ${name}`} aria-label={`${label}: ${name}`} aria-haspopup="menu" aria-expanded={open} onClick={()=>setOpen(!open)}><HeadIcon head={value} start={start}/></button>
    {open&&<div ref={grid} className="head-picker island" role="menu" aria-label={label} style={{left:at.left,top:at.top}}>{HEADS.map(([v,l])=><button key={v||'none'} type="button" role="menuitemradio" aria-checked={v===value} title={l} aria-label={l} className={v===value?'active':''} onClick={()=>{onChange(v);setOpen(false);}}><HeadIcon head={v} start={start}/></button>)}</div>}</>;
}
