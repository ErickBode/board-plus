import {describe,it,expect,vi} from 'vitest';
import {createThumbnailCache} from './thumbnail-cache';
describe('shared home thumbnails',()=>{
  it('updates recent, library and late observers with one request',async()=>{
    let resolve!:(value:string)=>void;
    const load=vi.fn(()=>new Promise<string>(done=>{resolve=done;}));
    const cache=createThumbnailCache(load),recent=vi.fn(),library=vi.fn();
    cache.subscribe('board',recent);cache.subscribe('board',library);
    await Promise.resolve();resolve('blob:preview');await vi.waitFor(()=>expect(library).toHaveBeenCalledWith('blob:preview'));
    expect(recent).toHaveBeenCalledWith('blob:preview');expect(load).toHaveBeenCalledTimes(1);
    const late=vi.fn();cache.subscribe('board',late);expect(late).toHaveBeenCalledWith('blob:preview');
  });
  it('keeps generation alive when one duplicate card unmounts',async()=>{
    let needed!:()=>boolean;let resolve!:(value:string)=>void;
    const cache=createThumbnailCache((_key,check)=>{needed=check;return new Promise<string>(done=>{resolve=done;});});
    const removed=vi.fn(),remaining=vi.fn();const unsubscribe=cache.subscribe('board',removed);cache.subscribe('board',remaining);unsubscribe();
    await Promise.resolve();expect(needed()).toBe(true);resolve('preview');await vi.waitFor(()=>expect(remaining).toHaveBeenCalledWith('preview'));expect(removed).not.toHaveBeenCalled();
  });
  it('settles failures and permits regeneration on the next visit',async()=>{
    const load=vi.fn().mockRejectedValueOnce(Error('corrupt')).mockResolvedValue('fixed');
    const cache=createThumbnailCache<string>(load),first=vi.fn();cache.subscribe('board',first);
    await vi.waitFor(()=>expect(first).toHaveBeenCalledWith(undefined));const next=vi.fn();cache.subscribe('board',next);
    await vi.waitFor(()=>expect(next).toHaveBeenCalledWith('fixed'));expect(load).toHaveBeenCalledTimes(2);
  });
});
