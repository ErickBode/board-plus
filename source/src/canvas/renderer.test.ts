import { describe,it,expect,vi,afterEach } from 'vitest';
import { Container } from 'pixi.js';
import { BoardRenderer,arrowLabels,labelGap } from './renderer';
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

describe('arrow labels',()=>{
  it('finds grouped and bound labels of lines and arrows only',()=>{
    const arrow=newElement('arrow',[0,0]),label=newElement('text',[40,-10]),line=newElement('line',[0,100]),bound=newElement('text',[0,90]),box=newElement('rectangle',[0,200]),boxText=newElement('text',[0,200]);
    arrow.groupIds=['g'];label.groupIds=['g'];label.text='go';bound.containerId=line.id;box.groupIds=['h'];boxText.groupIds=['h'];
    const map=arrowLabels([arrow,label,line,bound,box,boxText]);
    expect(map.get(arrow.id)).toBe(label);expect(map.get(line.id)).toBe(bound);expect(map.has(box.id)).toBe(false);
  });
  it('ignores groups with more members',()=>{
    const arrow=newElement('arrow',[0,0]),a=newElement('text',[0,0]),b=newElement('text',[0,0]);for(const e of [arrow,a,b])e.groupIds=['g'];
    expect(arrowLabels([arrow,a,b]).size).toBe(0);
  });
  it('maps the padded label box into the line node space',()=>{
    const arrow=newElement('arrow',[100,100]),label=newElement('text',[140,90]);arrow.width=200;arrow.height=0;label.width=20;label.height=20;
    expect(labelGap(arrow,label,5)).toEqual([35,-15,65,-15,65,15,35,15]);
  });
});
