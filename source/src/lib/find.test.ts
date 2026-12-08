import { describe,it,expect } from 'vitest';
import { findMatches } from './find';
import { newElement,type Element } from './types';
const text=(t:string,x:number,y:number):Element=>({...newElement('text',[x,y]),text:t,width:80,height:25});
describe('find on canvas',()=>{
  it('matches text, note names and frames ignoring case and accents, in reading order',()=>{
    const note={...newElement('embeddable',[0,300]),link:'[[Campanha/Taverna Água Azul.md]]',linkTarget:{kind:'note' as const,target:'Campanha/Taverna Água Azul.md'},width:300,height:200};
    const els=[text('Agua fresca',400,0),text('Outro',0,0),text('ÁGUA',0,2),note,{...newElement('rectangle',[0,0]),width:10,height:10}];
    expect(findMatches(els,'agua').map(e=>e.text??'note')).toEqual(['ÁGUA','Agua fresca','note']);
    expect(findMatches(els,'  ')).toEqual([]);
    expect(findMatches(els,'taverna')).toEqual([note]);
  });
});
