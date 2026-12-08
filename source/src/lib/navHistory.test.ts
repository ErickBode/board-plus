import { describe,it,expect } from 'vitest';
import { NavHistory,homePlace,homeFolderOf,isHomePlace } from './navHistory';
describe('mouse back/forward history',()=>{
  it('walks back and forward like a browser, and a new visit drops the forward places',()=>{
    const h=new NavHistory();h.visited(null,'a.board');h.visited('a.board','b.board');
    let to=h.take('back');expect(to).toBe('a.board');h.visited('b.board',to!,'back');
    to=h.take('back');expect(to).toBeNull();h.visited('a.board',null,'back');expect(h.take('back')).toBeUndefined();
    to=h.take('forward');expect(to).toBe('a.board');h.visited(null,to!,'forward');
    h.visited('a.board','c.board');expect(h.take('forward')).toBeUndefined();expect(h.take('back')).toBe('a.board');
  });
  it('goes back through the Home folders before the board opened from them',()=>{
    const h=new NavHistory(),games=homePlace('Games');h.visited(homePlace(undefined),games);h.visited(games,'a.board');
    const back=h.take('back');expect(back).toBe(games);expect(isHomePlace(back!)).toBe(true);expect(homeFolderOf(back!)).toBe('Games');h.visited('a.board',back!,'back');
    const all=h.take('back');expect(all).toBeNull();expect(homeFolderOf(all!)).toBeUndefined();
    expect(homeFolderOf(homePlace(null))).toBeNull();expect(isHomePlace('Games.board')).toBe(false);
  });
});
