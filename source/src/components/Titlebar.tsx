import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import logo from '../../assets/icon.png';

export function Titlebar({name,onError,onMaximized}:{name?:string;onError:(message:string)=>void;onMaximized:(value:boolean)=>void}) {
  const [maximized,setMaximized]=useState(false);
  useEffect(()=>{
    const window=getCurrentWindow();let disposed=false;let unlisten=()=>{};
    async function sync(){const value=await window.isMaximized();if(!disposed){setMaximized(value);onMaximized(value);}}
    void sync().catch(error=>onError(String(error)));
    void window.onResized(()=>void sync().catch(error=>onError(String(error)))).then(stop=>{if(disposed)stop();else unlisten=stop;});
    return()=>{disposed=true;unlisten();};
  },[onMaximized,onError]);
  const lights=useRef<HTMLDivElement>(null);
  // Alinha os círculos à grade de pixels físicos: com escala do Windows (125%/150%) a posição fracionária fazia os três parecerem de tamanhos diferentes.
  useLayoutEffect(()=>{
    let media:MediaQueryList|undefined;
    const snap=()=>{const el=lights.current;if(!el)return;el.style.transform='';const r=el.getBoundingClientRect(),d=window.devicePixelRatio||1;const fix=(v:number)=>(Math.round(v*d)-v*d)/d;el.style.transform=`translate(${fix(r.left)}px,${fix(r.top)}px)`;};
    const watch=()=>{media?.removeEventListener('change',onDpr);media=matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);media.addEventListener('change',onDpr);};
    const onDpr=()=>{snap();watch();};
    snap();watch();window.addEventListener('resize',snap);
    return()=>{window.removeEventListener('resize',snap);media?.removeEventListener('change',onDpr);};
  },[name]);
  const run=(action:()=>Promise<void>)=>void action().catch(error=>onError(String(error)));
  return <header className="titlebar">
    <div className="titlebar-drag" onMouseDown={event=>{if(event.button!==0)return;run(()=>event.detail===2?getCurrentWindow().toggleMaximize():getCurrentWindow().startDragging());}}>
      <div className="app-title"><img src={logo} width="20" height="20" alt=""/><span>Board+</span>{name&&<><span className="title-separator">/</span><span className="window-board-name">{name}</span></>}</div>
    </div>
    <div ref={lights} className="lights" aria-label="Window controls">
      <button className="l-min" title="Minimize" aria-label="Minimize" onClick={()=>run(()=>getCurrentWindow().minimize())}/>
      <button className="l-max" title={maximized?'Restore':'Maximize'} aria-label={maximized?'Restore':'Maximize'} onClick={()=>run(()=>getCurrentWindow().toggleMaximize())}/>
      <button className="l-close" title="Close" aria-label="Close" onClick={()=>run(()=>getCurrentWindow().close())}/>
    </div>
  </header>;
}
