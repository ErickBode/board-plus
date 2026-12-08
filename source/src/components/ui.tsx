import type { ButtonHTMLAttributes,ReactNode } from 'react';
const icons=import.meta.glob('../../assets/icons/*.svg',{query:'?raw',import:'default',eager:true}) as Record<string,string>;
export function Icon({name}:{name:string}){return <span className="icon" aria-hidden="true" dangerouslySetInnerHTML={{__html:icons[`../../assets/icons/${name}.svg`]??icons['../../assets/icons/square.svg']}}/>;}
export function IconButton({icon,title,children,...props}:ButtonHTMLAttributes<HTMLButtonElement>&{icon:string;title:string}){return <button {...props} title={title} aria-label={title} className={`icon-btn ${props.className??''}`}><Icon name={icon}/>{children}</button>;}
export function Sheet({title,close,children}:{title:string;close:()=>void;children:ReactNode}){return <div className="backdrop" onPointerDown={e=>{if(e.target===e.currentTarget)close();}}><section className="sheet" role="dialog" aria-modal="true" aria-label={title}><header><h2>{title}</h2><IconButton icon="x" title="Close" onClick={close}/></header>{children}</section></div>;}
export function Field({label,children}:{label:string;children:ReactNode}){return <label className="field"><span>{label}</span>{children}</label>;}
