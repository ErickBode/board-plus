import { describe,expect,it } from 'vitest';
import { folderRows,moveTarget,parentOf,showPath,within } from './folders';

describe('folder paths',()=>{
  it('builds an alphabetical tree and hides collapsed children',()=>{
    const folders=['RPG/Sunken Keep/Renew','Games','RPG','RPG/Sunken Keep/Original','Codex','RPG/Arquivos'];
    const open=new Set(['RPG']);
    expect(folderRows(folders,p=>open.has(p)).map(r=>`${r.depth}:${r.name}:${r.children}`)).toEqual(['0:Codex:false','0:Games:false','0:RPG:true','1:Arquivos:false','1:Sunken Keep:true']);
    open.add('RPG/Sunken Keep');
    expect(folderRows(folders,p=>open.has(p)).map(r=>r.path).slice(-2)).toEqual(['RPG/Sunken Keep/Original','RPG/Sunken Keep/Renew']);
  });
  it('adds missing parents',()=>{expect(folderRows(['A/B'],()=>true).map(r=>r.path)).toEqual(['A','A/B']);});
  it('knows subfolders and moves',()=>{
    expect(within('RPG/Keep','RPG')).toBe(true);expect(within('RPGs','RPG')).toBe(false);expect(within(null,'RPG')).toBe(false);
    expect(parentOf('A/B/C')).toBe('A/B');expect(parentOf('A')).toBeNull();expect(showPath('A/B')).toBe('A › B');
    expect(moveTarget('Sunken Keep','RPG')).toBe('RPG/Sunken Keep');
    expect(moveTarget('RPG/Sunken Keep',null)).toBe('Sunken Keep');
    expect(moveTarget('RPG','RPG/Sunken Keep')).toBeUndefined();
    expect(moveTarget('RPG/X','RPG')).toBeUndefined();
  });
});
