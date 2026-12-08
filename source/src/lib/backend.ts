import { invoke } from '@tauri-apps/api/core';
export { invoke };
export function cacheName(key:string):string {
  let hash=0xcbf29ce484222325n;
  for(const byte of new TextEncoder().encode(key))hash=BigInt.asUintN(64,(hash^BigInt(byte))*0x100000001b3n);
  return hash.toString(16).padStart(16,'0');
}
export async function binary(command:string,args:Record<string,unknown>):Promise<Uint8Array> {
  const result=await invoke<ArrayBuffer | number[]>(command,args);
  return result instanceof ArrayBuffer ? new Uint8Array(result) : new Uint8Array(result);
}
export function blobURL(bytes:Uint8Array,type='image/png') {return URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>],{type}));}
export const combo=(e:KeyboardEvent)=>[e.ctrlKey?'Ctrl':null,e.shiftKey?'Shift':null,e.altKey?'Alt':null,e.code].filter(Boolean).join('+');
export const keyLabel=(key:string)=>key.replace(/Key|Digit/g,'').replace('Arrow','').replace('IntlRo','?').replace('Equal','+').replace('Minus','−').replace('Comma',',').replace('Quote',"'");

/** JSON travels as UTF-8 bytes so WebView2 does not evaluate a large object literal. */
export async function loadBoard(file:string,recent:boolean){
  const started=performance.now(),bytes=await binary('load_board_bytes',{file,recent});
  const received=performance.now(),text=new TextDecoder().decode(bytes),decoded=performance.now();
  const loaded=JSON.parse(text) as import('./types').Loaded & {serializationMs:number};
  loaded.profile={...loaded.profile,serializeMs:loaded.serializationMs,payloadBytes:bytes.length,transportMs:received-started,decodeMs:decoded-received,frontParseMs:performance.now()-decoded};
  return loaded;
}
