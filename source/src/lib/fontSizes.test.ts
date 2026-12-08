import { describe,it,expect } from 'vitest';
import { fontSizeFor,fontSizeButton } from './fontSizes';
describe('Obsidian Excalidraw font size buttons',()=>{
  it('apply the plain, zoomed and Fibonacci sizes',()=>{
    expect([12,16,20,28,36].map(v=>fontSizeFor(v,.24))).toEqual([12,16,20,28,36]);
    expect(fontSizeFor(20,.24,true)).toBe(101.25);
    expect(fontSizeFor(20,.24,false,true)).toBe(26);
    expect(fontSizeFor(16,3,true,true)).toBe(6.14);
  });
  it('mark the button a size came from',()=>{
    expect(fontSizeButton(12)).toBe(12);expect(fontSizeButton(101.25)).toBe(20);expect(fontSizeButton(26)).toBe(20);expect(fontSizeButton(17)).toBeUndefined();
  });
});
