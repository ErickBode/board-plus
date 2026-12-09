import { describe,expect,it } from 'vitest';
import { placeTab,cycleTab,afterClose } from './tabs';
describe('tabs',()=>{
  it('keeps an open tab and replaces or inserts after the current one',()=>{
    expect(placeTab(['a','b'],'b','a','replace')).toEqual(['a','b']);
    expect(placeTab(['a','b','c'],'x','b','replace')).toEqual(['a','x','c']);
    expect(placeTab(['a','b','c'],'x','b','new')).toEqual(['a','b','x','c']);
    expect(placeTab(['a'],'x',undefined,'replace')).toEqual(['a','x']);
    expect(placeTab([],'x','gone','replace')).toEqual(['x']);
  });
  it('cycles with wrap-around and returns from Home to the last tab',()=>{
    expect(cycleTab(['a','b','c'],'c',undefined,1)).toBe('a');
    expect(cycleTab(['a','b','c'],'a',undefined,-1)).toBe('c');
    expect(cycleTab(['a','b','c'],undefined,'b',1)).toBe('b');
    expect(cycleTab(['a','b'],undefined,'gone',-1)).toBe('a');
    expect(cycleTab([],undefined,undefined,1)).toBeUndefined();
  });
  it('shows the neighbour after closing a tab',()=>{
    expect(afterClose(['a','c'],1)).toBe('c');
    expect(afterClose(['a','b'],2)).toBe('b');
    expect(afterClose([],0)).toBeUndefined();
  });
});
