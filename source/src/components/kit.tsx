import { useEffect,useLayoutEffect,useRef,useState,type RefObject,type ButtonHTMLAttributes,type CSSProperties,type MouseEvent,type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from './ui';

export function Count({children}:{children:ReactNode}) {
  return <span className="count">{children}</span>;
}
export function NavItem({icon,label,count,selected=false,...props}:ButtonHTMLAttributes<HTMLButtonElement>&{icon:string;label:string;count?:number;selected?:boolean}) {
  return <button {...props} className={`side-action ${selected?'selected':''}`} title={label} aria-current={selected?'page':undefined}><Icon name={icon}/><span className="nav-label">{label}</span>{count!==undefined&&<Count>{count}</Count>}</button>;
}
export function SectionHeading({title,count}:{title:string;count:number}) {
  return <div className="section-heading"><h2>{title}</h2><Count>{count}</Count></div>;
}
export function StatusTag({children}:{children:ReactNode}) {
  return <span className="status-tag">{children}</span>;
}
export function EmptyState({icon,title,children}:{icon:string;title:string;children?:ReactNode}) {
  return <div className="library-empty"><Icon name={icon}/><h2>{title}</h2>{children&&<p>{children}</p>}</div>;
}

export interface MenuItem {label:string;onSelect:()=>void;danger?:boolean;selected?:boolean;disabled?:boolean;style?:CSSProperties}
/** One anchored portal for all library menus and dropdowns, independent of clipping/zoom. */
export function Dropdown({title,label,labelStyle,icon,items,disabled=false}:{title:string;label?:string;labelStyle?:CSSProperties;icon?:string;items:MenuItem[];disabled?:boolean}) {
  const [open,setOpen]=useState(false),[position,setPosition]=useState({left:0,top:0});
  const trigger=useRef<HTMLButtonElement>(null),menu=useRef<HTMLDivElement>(null);
  const close=(focus=false)=>{setOpen(false);if(focus)trigger.current?.focus();};
  useLayoutEffect(()=>{
    if(!open)return;
    const place=()=>{const anchor=trigger.current?.getBoundingClientRect(),box=menu.current?.getBoundingClientRect();if(!anchor||!box)return;
      setPosition({left:Math.max(8,Math.min(anchor.right-box.width,innerWidth-box.width-8)),top:Math.max(44,Math.min(anchor.bottom+6,innerHeight-box.height-8))});};
    place();menu.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
    window.addEventListener('resize',place);window.addEventListener('scroll',place,true);
    return()=>{window.removeEventListener('resize',place);window.removeEventListener('scroll',place,true);};
  },[open]);
  useEffect(()=>{
    if(!open)return;
    const outside=(e:PointerEvent)=>{if(!menu.current?.contains(e.target as Node)&&!trigger.current?.contains(e.target as Node))close();};
    const key=(e:KeyboardEvent)=>{
      if(e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();close(true);return;}
      if(e.key==='Tab'){close();return;}
      if(!['ArrowDown','ArrowUp','Home','End'].includes(e.key))return;
      e.preventDefault();e.stopImmediatePropagation();
      const buttons=[...menu.current!.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')],index=buttons.indexOf(document.activeElement as HTMLButtonElement);
      buttons[e.key==='Home'?0:e.key==='End'?buttons.length-1:(index+(e.key==='ArrowDown'?1:-1)+buttons.length)%buttons.length]?.focus();
    };
    document.addEventListener('pointerdown',outside,true);window.addEventListener('keydown',key,true);
    return()=>{document.removeEventListener('pointerdown',outside,true);window.removeEventListener('keydown',key,true);};
  },[open]);
  return <><button ref={trigger} className={label?'kit-dropdown':'icon-btn'} title={title} aria-label={title} aria-haspopup="menu" aria-expanded={open} disabled={disabled} onClick={()=>setOpen(!open)} onKeyDown={e=>{if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();setOpen(true);}}}>{icon&&<Icon name={icon}/ >}{label&&<><span style={labelStyle}>{label}</span><Icon name="chevron-down"/></>}</button>{open&&createPortal(<div ref={menu} className="kit-menu" role="menu" aria-label={title} style={position}>{items.map((item,index)=><button key={index} role="menuitem" disabled={item.disabled} className={`${item.danger?'danger':''} ${item.selected?'chosen':''}`} onClick={()=>{close(true);item.onSelect();}}><span style={item.style}>{item.label}</span>{item.selected&&<Icon name="check"/>}</button>)}</div>,document.body)}</>;
}

export type MenuEntry =
  | {kind:'separator'}
  | {kind:'custom';id:string;content:ReactNode}
  | {kind?:'item';label:string;icon?:string;shortcut?:string;onSelect?:()=>void;checked?:boolean;danger?:boolean;disabled?:boolean;submenu?:MenuEntry[]};
/** Icon trigger with a rich menu (icons, shortcuts, separators, submenus), always kept inside the window. */
export function MenuButton({icon,title,entries}:{icon:string;title:string;entries:MenuEntry[]}) {
  const [open,setOpen]=useState(false),trigger=useRef<HTMLButtonElement>(null),layer=useRef<HTMLDivElement>(null);
  const close=(focus=false)=>{setOpen(false);if(focus)trigger.current?.focus();};
  useMenuLayer(open,layer,trigger,close);
  return <><button ref={trigger} className={`icon-btn ${open?'active':''}`} title={title} aria-label={title} aria-haspopup="menu" aria-expanded={open} onClick={()=>setOpen(!open)}><Icon name={icon}/></button>
    {open&&createPortal(<div ref={layer} className="kit-menu-layer"><MenuList entries={entries} label={title} anchor={()=>trigger.current?.getBoundingClientRect()} close={close} back={()=>close(true)}/></div>,document.body)}</>;
}
/** Rich menu opened at a point (right click); closes on Esc, on a pick or on a press outside it. */
export function ContextMenu({x,y,label,entries,onClose}:{x:number;y:number;label:string;entries:MenuEntry[];onClose:()=>void}) {
  const layer=useRef<HTMLDivElement>(null);
  useMenuLayer(true,layer,undefined,onClose);
  return createPortal(<div ref={layer} className="kit-menu-layer" onContextMenu={e=>e.preventDefault()}><MenuList entries={entries} label={label} anchor={()=>new DOMRect(x,y-6,0,0)} close={onClose} back={onClose}/></div>,document.body);
}
/** Outside press closes; Esc/arrows/Home/End drive the open (sub)menu, as in the ☰ menu. */
function useMenuLayer(open:boolean,layer:RefObject<HTMLDivElement|null>,trigger:RefObject<HTMLButtonElement|null>|undefined,close:()=>void) {
  useEffect(()=>{
    if(!open)return;
    const outside=(e:PointerEvent)=>{if(!layer.current?.contains(e.target as Node)&&!trigger?.current?.contains(e.target as Node))close();};
    const key=(e:KeyboardEvent)=>{
      const lists=[...layer.current?.querySelectorAll<HTMLDivElement>('.kit-menu')??[]],list=lists.find(l=>l.contains(document.activeElement))??lists.at(-1);if(!list)return;
      if(e.key==='Escape'||(e.key==='ArrowLeft'&&list!==lists[0])){e.preventDefault();e.stopImmediatePropagation();list.dispatchEvent(new CustomEvent('menu-back'));return;}
      if(e.key==='Tab'){close();return;}
      if(!['ArrowDown','ArrowUp','Home','End'].includes(e.key))return;
      e.preventDefault();e.stopImmediatePropagation();
      const buttons=[...list.querySelectorAll<HTMLButtonElement>(':scope>button:not(:disabled),:scope>.kit-menu-custom button:not(:disabled)')],index=buttons.indexOf(document.activeElement as HTMLButtonElement);
      buttons[e.key==='Home'?0:e.key==='End'?buttons.length-1:(index+(e.key==='ArrowDown'?1:-1)+buttons.length)%buttons.length]?.focus();
    };
    document.addEventListener('pointerdown',outside,true);window.addEventListener('keydown',key,true);
    return()=>{document.removeEventListener('pointerdown',outside,true);window.removeEventListener('keydown',key,true);};
  },[open]);
}
function MenuList({entries,label,anchor,close,back,submenu=false}:{entries:MenuEntry[];label:string;anchor:()=>DOMRect|undefined;close:(focus?:boolean)=>void;back:()=>void;submenu?:boolean}) {
  const ref=useRef<HTMLDivElement>(null),items=useRef<Record<number,HTMLButtonElement|null>>({});
  const [position,setPosition]=useState({left:-9999,top:-9999}),[sub,setSub]=useState<number>();
  useLayoutEffect(()=>{
    const place=()=>{const a=anchor(),box=ref.current?.getBoundingClientRect();if(!a||!box)return;
      const left=submenu?(a.right+4+box.width<=innerWidth-8?a.right+4:a.left-4-box.width):a.left,top=submenu?a.top-5:a.bottom+6+box.height>innerHeight-8&&a.top-6-box.height>=8?a.top-6-box.height:a.bottom+6;
      setPosition({left:Math.max(8,Math.min(left,innerWidth-box.width-8)),top:Math.max(8,Math.min(top,innerHeight-box.height-8))});};
    place();if(!submenu)ref.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
    window.addEventListener('resize',place);return()=>window.removeEventListener('resize',place);
  },[]);
  useEffect(()=>{const el=ref.current;if(!el)return;const handler=()=>back();el.addEventListener('menu-back',handler);return()=>el.removeEventListener('menu-back',handler);},[back]);
  const openSub=(index:number,focus:boolean)=>{setSub(index);if(focus)requestAnimationFrame(()=>ref.current?.parentElement?.querySelector<HTMLButtonElement>(`[data-parent="${index}"] button:not(:disabled)`)?.focus());};
  const subEntry=sub===undefined?undefined:entries[sub];
  return <><div ref={ref} className="kit-menu rich" role="menu" aria-label={label} style={position}>{entries.map((entry,index)=>{
    if(entry.kind==='separator')return <div key={index} className="kit-menu-separator" role="separator"/>;
    if(entry.kind==='custom')return <div key={entry.id} className="kit-menu-custom" onPointerEnter={()=>setSub(undefined)}>{entry.content}</div>;
    const hasSub=!!entry.submenu?.length;
    return <button key={index} ref={el=>{items.current[index]=el;}} role="menuitem" aria-haspopup={hasSub?'menu':undefined} aria-expanded={hasSub?sub===index:undefined} disabled={entry.disabled} className={`${entry.danger?'danger':''} ${hasSub&&sub===index?'open':''}`}
      onPointerEnter={()=>setSub(hasSub?index:undefined)}
      onKeyDown={e=>{if(hasSub&&(e.key==='ArrowRight'||e.key==='Enter'||e.key===' ')){e.preventDefault();e.stopPropagation();openSub(index,true);}}}
      onClick={()=>{if(hasSub){openSub(index,false);return;}close(true);entry.onSelect?.();}}>
      <span className="kit-menu-icon">{entry.checked?<Icon name="check"/>:entry.icon&&<Icon name={entry.icon}/>}</span><span className="kit-menu-label">{entry.label}</span>
      {hasSub?<Icon name="chevron-right"/>:entry.shortcut&&<kbd>{entry.shortcut}</kbd>}</button>;
  })}</div>
  {subEntry&&subEntry.kind!=='separator'&&subEntry.kind!=='custom'&&subEntry.submenu&&<div data-parent={sub} style={{display:'contents'}}><MenuList entries={subEntry.submenu} label={subEntry.label} submenu anchor={()=>items.current[sub!]?.getBoundingClientRect()} close={close} back={()=>{setSub(undefined);items.current[sub!]?.focus();}}/></div>}</>;
}
export interface Choice<T extends string|number> {value:T;title:string;icon?:string;text?:string}
/** Row of same-size icon (or short text) buttons; one option active. */
export function ChoiceGroup<T extends string|number>({label,options,value,onChange}:{label:string;options:Choice<T>[];value:T|undefined;onChange:(value:T,event:MouseEvent)=>void}) {
  return <div className="choice-group" role="radiogroup" aria-label={label}>{options.map(o=><button key={String(o.value)} type="button" role="radio" aria-checked={o.value===value} title={o.title} aria-label={o.title} className={`icon-btn ${o.value===value?'active':''}`} onClick={event=>onChange(o.value,event)}>{o.icon?<Icon name={o.icon}/>:<span className="choice-text">{o.text}</span>}</button>)}</div>;
}
