import { describe,it,expect } from 'vitest';
import { bounds,world,union,SpatialIndex } from './geometry';
import { newElement,type Point,type Rect } from './types';

describe('geometry bounds',()=>{
  it('updates only changed entries while preserving z-order and hit tests',()=>{
    const first=newElement('rectangle',[0,0]),second=newElement('rectangle',[0,0]);
    first.width=second.width=100;first.height=second.height=100;
    const index=new SpatialIndex();index.rebuild([first,second]);
    const unchanged=index.entries.get(first.id);
    expect(index.hit([20,20],1)?.id).toBe(second.id);
    second.x=300;
    index.update(new Set([second.id]),new Map([[second.id,second]]));
    expect(index.entries.get(first.id)).toBe(unchanged);
    expect(index.hit([20,20],1)?.id).toBe(first.id);
    expect(index.hit([320,20],1)?.id).toBe(second.id);
    expect(index.entries.get(second.id)?.z).toBe(1);
  });
  it('matches transformed corners and imported points for every rotation',()=>{
    for(const angle of [0,.3,Math.PI/2,Math.PI,-.7]){
      for(const points of [undefined,[],[[0,0],[-250,30],[10,-80],[200,100]] as Point[]]){
        const element=newElement('rectangle',[137,-218]);
        Object.assign(element,{width:200,height:100,angle,points});
        const vertices=points?.length?points:[[0,0],[200,0],[200,100],[0,100]] as Point[];
        const expected=vertices.map(point=>world(element,point))
          .map(([pointX,pointY]):Rect=>[pointX,pointY,pointX,pointY]).reduce(union);
        bounds(element).forEach((value,index)=>expect(value).toBeCloseTo(expected[index],9));
      }
    }
  });
  it('recomputes after in-place geometry changes',()=>{
    const element=newElement('line',[0,0]);
    element.points=[[0,0],[100,50]];
    expect(bounds(element)).toEqual([0,0,100,50]);
    element.points[1]=[-80,150];
    element.x=20;
    expect(bounds(element)).toEqual([-60,0,20,150]);
  });
});
