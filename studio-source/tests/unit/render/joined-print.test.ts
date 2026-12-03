// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { embedJoinedPrintFonts } from '../../../src/render/joined-print';
import { base64ToBytes, sha256Hex } from '../../../src/render/util';

describe('searchable print emoji', () => {
  it('keeps actual DOM text and emits an embedded, correctly mapped font only once per grapheme', async () => {
    const t=document.createElement('template');
    const prose='Before 👩‍💻 and 👩‍💻 after.';
    t.innerHTML='<p></p>';t.content.firstElementChild!.textContent=prose;
    const {css,fonts}=await embedJoinedPrintFonts(t.content);
    expect(t.content.textContent).toBe(prose);
    expect(t.content.querySelectorAll('p > span')).toHaveLength(2);
    expect(fonts).toHaveLength(1);
    const bytes=base64ToBytes(css.match(/base64,([a-zA-Z0-9+/=]+)/)![1]);
    expect(await sha256Hex(bytes)).toBe(fonts[0].sha256);
    const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
    let sum=0;
    for(let i=0;i<bytes.length;i+=4) sum=(sum+v.getUint32(i))>>>0;
    expect(sum).toBe(0xb1b0afba);
    let cmap=0;
    for(let i=0;i<v.getUint16(4);i++){
      const p=12+i*16;
      if(v.getUint32(p)===0x636d6170)cmap=v.getUint32(p+8);
    }
    const subtables=Array.from({length:v.getUint16(cmap+2)},(_,i)=>cmap+v.getUint32(cmap+8+8*i));
    expect(subtables.map(t=>v.getUint16(t)).sort()).toEqual([12,14]);
    const table=subtables.find(t=>v.getUint16(t)===12)!;
    expect([0,1,2].map(i=>v.getUint32(table+16+12*i))).toEqual([0x200d,0x1f469,0x1f4bb]);
  });

  it('maps presentation selectors, skin tones and repeated scalars without adding characters', async()=>{
    const t=document.createElement('template');
    const text='🏳️‍🌈 👩🏽‍💻 👨‍👨‍👧‍👧';
    t.content.append(text);
    const {fonts}=await embedJoinedPrintFonts(t.content);
    expect(t.content.textContent).toBe(text);
    expect(fonts).toHaveLength(4);
    expect(t.content.querySelectorAll('span > span')).toHaveLength(2);
  });

  it('preserves joined family text, unsupported inputs, SVG and MathML', async()=>{
    const t=document.createElement('template');
    t.innerHTML='<p>👨‍👩‍👧‍👦 x‍y</p><svg><text>👩‍💻</text></svg><math><mtext>👩‍💻</mtext></math>';
    const before=t.content.textContent;
    const {fonts}=await embedJoinedPrintFonts(t.content);
    expect(t.content.textContent).toBe(before);
    expect(t.content.querySelectorAll('p span')).toHaveLength(1);
    expect(t.content.querySelector('svg span,math span')).toBeNull();
    expect(fonts).toHaveLength(1);
  });
});
