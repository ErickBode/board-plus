import { describe,it,expect } from 'vitest';
import { summarize,prepareDrag } from './benchmark';
import { Editor } from '../lib/editor';
import { newElement,type Board } from '../lib/types';
import { wikimarkdown } from './notes-markdown';
import { cacheName } from '../lib/backend';

describe('snapshot cache identity',()=>{
  it('uses the same 64-bit FNV as the Rust backend',()=>{
    expect(cacheName('')).toBe('cbf29ce484222325');
    expect(cacheName('hello')).toBe('a430d84680aabd0b');
    expect(cacheName('Título')).toMatch(/^[a-f0-9]{16}$/);
  });
});

describe('drag measurements',()=>{
  it('moves a locked-board clone without modifying the original',()=>{
    const shape=newElement('rectangle',[10,20]);
    shape.locked=true;
    const original={elements:[shape],images:{}} as Board;
    const editor=new Editor(structuredClone(original));
    prepareDrag(editor);
    editor.moved([30,40],{shift:false,alt:false},6);
    expect(editor.board.elements[0].x).toBe(40);
    expect(editor.board.elements[0].y).toBe(60);
    expect(original.elements[0]).toMatchObject({x:10,y:20,locked:true});
  });
});

describe('frame measurements',()=>{
  it('separates presented intervals from CPU submission time',()=>{
    const result=summarize([10,10,20,10],[1,2,3,2]);
    expect(result.frames).toBe(4);
    expect(result.fps).toBe(80);
    expect(result.averageMs).toBe(12.5);
    expect(result.p95Ms).toBe(20);
    expect(result.cpuAverageMs).toBe(2);
    expect(result.cpuP95Ms).toBe(3);
  });
  it('rejects empty measurements rather than publishing invalid FPS',()=>{
    expect(()=>summarize([],[])).toThrow('sem quadros');
  });
});

describe('Obsidian inline markdown',()=>{
  it('preserves aliases, headings and image widths',()=>{
    const html=wikimarkdown('[[Folder/Note#Heading|Alias]] ![[Map.png|300]]');
    expect(html).toContain('href="wiki:Folder%2FNote%23Heading"');
    expect(html).toContain('>Alias</a>');
    expect(html).toContain('data-wiki="Map.png"');
    expect(html).toContain('width="300"');
  });
  it('does not turn code examples into active links',()=>{
    const markdown='\u0060[[Code]]\u0060\n\u0060\u0060\u0060md\n[[Block]]\n\u0060\u0060\u0060';
    expect(wikimarkdown(markdown)).toBe(markdown);
  });
  it('escapes HTML in aliases and image targets',()=>{
    const html=wikimarkdown('[[Note|<script>alert(1)</script>]] ![[x" onerror="bad]]');
    expect(html).not.toContain('<script>');
    expect(html).toContain('x&quot;');
  });
});
