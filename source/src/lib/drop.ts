/** Address of an image dragged from a web page: the <img> in the dragged HTML, else the dragged link (http(s) or a data: image). */
export function imageAddress(html:string,uriList:string):string|undefined{
  const src=/<img\b[^>]*?\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(html),raw=src?(src[1]??src[2]??src[3]).trim().replace(/&amp;/g,'&'):undefined;
  const url=raw||uriList.split(/\r?\n/).map(v=>v.trim()).find(v=>v&&!v.startsWith('#'));
  return url&&/^(https?:|data:image\/)/i.test(url)?url:undefined;
}
/** Bytes of a data: URL (base64 or percent-encoded). */
export function dataBytes(url:string):ArrayBuffer{const comma=url.indexOf(','),meta=url.slice(0,comma),body=url.slice(comma+1);
  const bytes=/;base64$/i.test(meta)?Uint8Array.from(atob(body),c=>c.charCodeAt(0)):new TextEncoder().encode(decodeURIComponent(body));
  return bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength) as ArrayBuffer;}
