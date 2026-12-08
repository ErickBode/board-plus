import { describe,it,expect } from 'vitest';
import { imageAddress,dataBytes } from './drop';
describe('images dragged from a browser',()=>{
  it('takes the dragged <img> address, else an http(s) or data link',()=>{
    expect(imageAddress('<meta charset="utf-8"><img alt="x" src="https://a.com/p.png?w=1&amp;h=2">','https://a.com/page')).toBe('https://a.com/p.png?w=1&h=2');
    expect(imageAddress('',"# comment\r\nhttps://a.com/i.jpg\r\n")).toBe('https://a.com/i.jpg');
    expect(imageAddress("<img src='data:image/png;base64,AA=='>",'')).toBe('data:image/png;base64,AA==');
    expect(imageAddress('<b>text</b>','file:///C:/x.png')).toBeUndefined();
    expect(imageAddress('','')).toBeUndefined();
  });
  it('decodes data URLs',()=>{
    expect([...new Uint8Array(dataBytes('data:image/png;base64,iVBORw=='))]).toEqual([0x89,0x50,0x4e,0x47]);
    expect(new TextDecoder().decode(dataBytes('data:image/svg+xml,%3Csvg%2F%3E'))).toBe('<svg/>');
  });
});
