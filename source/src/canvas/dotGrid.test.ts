import { describe,it,expect } from 'vitest';
import { dotLevels } from './dotGrid';
describe('dot grid levels',()=>{
  it('crossfades a finer level in as the dots spread apart',()=>{
    expect(dotLevels(20,5,1)).toEqual({gap:20,grow:5,fade:1,bold:false});
    expect(dotLevels(20,5,.5).fade).toBe(0);expect(dotLevels(20,5,.75).fade).toBeCloseTo(.5);
    expect(dotLevels(20,5,.49)).toMatchObject({gap:100,fade:1,bold:true});
    expect(dotLevels(20,1,.1)).toMatchObject({gap:100,grow:5,bold:false});
  });
});
