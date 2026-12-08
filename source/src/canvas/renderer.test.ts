import { describe,it,expect,vi,afterEach } from 'vitest';
import { Container } from 'pixi.js';
import { BoardRenderer } from './renderer';
import { newElement,type Board } from '../lib/types';

describe('incremental renderer synchronization',()=>{
  afterEach(()=>vi.unstubAllGlobals());
  it('keeps unsent geometry dirty when several moves share a frame',()=>{
    vi.stubGlobal('devicePixelRatio',1);
    vi.stubGlobal('requestAnimationFrame',()=>0);
    vi.stubGlobal('cancelAnimationFrame',()=>{});
    const first=newElement('rectangle',[0,0]),second=newElement('rectangle',[200,0]);
    const board={elements:[first,second],images:{},camera:{x:0,y:0,zoom:1}} as Board;
    const renderer=new BoardRenderer();renderer.setBoard('test.board',board,{});
    renderer.revision=0;
    for(const element of board.elements)renderer.nodes.set(element.id,{
      container:new Container(),signature:'initial',e:element,lastSeen:0,revision:0,
    });
    first.width=300;renderer.sync(board,1,new Set([first.id]));
    second.height=200;renderer.sync(board,2,new Set([second.id]));
    expect(renderer.nodes.get(first.id)?.revision).toBe(0);
    expect(renderer.nodes.get(second.id)?.revision).toBe(1);
    expect(renderer.index.entries.get(first.id)?.maxX).toBeGreaterThanOrEqual(300);
    expect(renderer.index.entries.get(second.id)?.maxY).toBeGreaterThanOrEqual(200);
    renderer.dispose();
  });
});
