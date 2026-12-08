import { describe,it,expect } from 'vitest';
import { color,uncolor,gridColors } from './shapes';
const rgb=(h:string)=>[1,3,5].map(i=>parseInt(h.slice(i,i+2),16));
describe('eyedropper colors',()=>{
  it('stores the color that shows as the picked one in the dark theme',()=>{
    // Fully saturated colors cannot show in the dark theme (as in Excalidraw); the nearest one is used.
    for(const shown of ['#336699','#808080','#e8e8e8','#204020','#40a040']){const back=rgb(color(uncolor(shown),true)),want=rgb(shown);
      for(let i=0;i<3;i++)expect(Math.abs(back[i]-want[i])).toBeLessThanOrEqual(2);}
    const kept=rgb(uncolor(color('#1971c2',true)));rgb('#1971c2').forEach((v,i)=>expect(Math.abs(kept[i]-v)).toBeLessThanOrEqual(1));
  });
});
import { constantLine } from './shapes';
describe('constant pen line',()=>{
  it('eases each point halfway toward the input and drops repeated points',()=>{
    expect(constantLine([[0,0],[10,0],[10,0],[20,0]],.5)).toEqual([[0,0],[5,0],[12.5,0]]);
    expect(constantLine([],.5)).toEqual([[0,0]]);
  });
});
import { freedrawSweep,turns } from './shapes';
import { getStroke } from 'perfect-freehand';
describe('pen stroke sweep',()=>{
  it('covers the same area as the perfect-freehand outline on a fast zigzag, without one self-crossing polygon',()=>{
    const pts=[[0,0],[80,10],[0,20],[80,30],[0,40],[80,50],[5,60]];const size=2*4.25,opts={size,thinning:.6,smoothing:.5,streamline:.5,easing:(t:number)=>Math.sin(t*Math.PI/2),simulatePressure:true,last:true};
    const sweep=freedrawSweep(pts,true,size,.5),outline=getStroke(pts,opts);
    expect(sweep.length).toBeGreaterThan(3);
    // every outline vertex lies on the boundary of the sweep (within a pixel): same stroke, same width
    const inside=(p:number[])=>sweep.some(([x,y,r],i)=>{const disc=i===0||i===sweep.length-1||turns(sweep,i);if(disc&&Math.hypot(p[0]-x,p[1]-y)<=r+1)return true;if(!i)return false;const [ax,ay,ra]=sweep[i-1],dx=x-ax,dy=y-ay,l=dx*dx+dy*dy||1,t=Math.max(0,Math.min(1,((p[0]-ax)*dx+(p[1]-ay)*dy)/l));return Math.hypot(p[0]-(ax+dx*t),p[1]-(ay+dy*t))<=ra+(r-ra)*t+1;});
    expect(outline.filter(p=>!inside(p))).toEqual([]);
  });
});
import { Container,Graphics } from 'pixi.js';
import { destroyNode,gridLayers } from './renderer';
describe('node teardown',()=>{
  it('destroys the graphics contexts a node owns (Pixi keeps them when destroying with options)',()=>{
    const container=new Container(),inner=new Container(),a=new Graphics().circle(0,0,5).fill(0xffffff),b=new Graphics().rect(0,0,5,5).fill(0xffffff);
    inner.addChild(b);container.addChild(a,inner);const ca=a.context,cb=b.context;
    destroyNode({container});expect(ca.destroyed).toBe(true);expect(cb.destroyed).toBe(true);
  });
});
describe('grid',()=>{
  it('colors like the Excalidraw plugin default (follows the canvas), with the opacity',()=>{
    expect(gridColors('#ffffff',50)).toEqual({regular:color('#cccccc',true),bold:color('#e6e6e6',true),alpha:.5});
    expect(gridColors('#f8f9fa',100).alpha).toBe(1);
  });
  it('never vanishes when zoomed out: bold lines always, getting sparser past 10%',()=>{
    expect(gridLayers(20,5,1)).toEqual([{every:1,bold:false,skip:5},{every:5,bold:true}]);
    expect(gridLayers(20,5,.1)).toEqual([{every:5,bold:true}]);
    expect(gridLayers(20,5,.09)).toEqual([{every:25,bold:true}]);
    expect(gridLayers(20,5,.01)).toEqual([{every:125,bold:true}]);
    expect(gridLayers(20,1,1)).toEqual([{every:1,bold:false,skip:undefined}]);
    expect(gridLayers(20,1,.2)).toEqual([{every:5,bold:false}]);
    expect(gridLayers(20,5,.6,16)).toEqual([{every:5,bold:true}]);
  });
});
