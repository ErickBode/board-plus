/** Folders are paths: `RPG/Sunken Keep/Renew` is a subfolder of `RPG/Sunken Keep`. */
export const parentOf=(path:string):string|null=>{const i=path.lastIndexOf('/');return i<0?null:path.slice(0,i);};
export const leafOf=(path:string)=>path.slice(path.lastIndexOf('/')+1);
/** `folder` is `root` or one of its subfolders. */
export const within=(folder:string|null|undefined,root:string)=>!!folder&&(folder===root||folder.startsWith(root+'/'));
/** Path as shown to the user. */
export const showPath=(path:string)=>path.split('/').join(' › ');
export const childPath=(parent:string|null,name:string)=>parent?`${parent}/${name.trim()}`:name.trim();
/** The path a folder gets when dropped into `into` (null: top level); undefined when the move is not possible. */
export function moveTarget(folder:string,into:string|null):string|undefined{
  if(into!==null&&within(into,folder))return;
  const target=childPath(into,leafOf(folder));return target===folder?undefined:target;
}
export interface FolderRow {path:string;name:string;depth:number;children:boolean}
/** Visible rows of the folder tree, alphabetical on each level; children only under expanded folders. */
export function folderRows(folders:string[],expanded:(path:string)=>boolean):FolderRow[]{
  const all=new Set<string>();for(const f of folders){let p:string|null=f;while(p){all.add(p);p=parentOf(p);}}
  const kids=new Map<string|null,string[]>();for(const f of all){const k=parentOf(f);kids.set(k,[...(kids.get(k)??[]),f]);}
  const rows:FolderRow[]=[],order=(a:string,b:string)=>leafOf(a).localeCompare(leafOf(b),undefined,{sensitivity:'base',numeric:true});
  const walk=(parent:string|null,depth:number)=>{for(const path of (kids.get(parent)??[]).sort(order)){const children=kids.has(path);rows.push({path,name:leafOf(path),depth,children});if(children&&expanded(path))walk(path,depth+1);}};
  walk(null,0);return rows;
}
