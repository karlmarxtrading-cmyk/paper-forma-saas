/** Searchable outline emoji for print backends that derive ToUnicode from a font's scalar cmap. */
import { unzlibSync } from 'fflate';
import type { FontManifestEntry } from './fonts';
import { encodedBatches, encodedIndex } from './joined-print.generated';
import { base64ToBytes, bytesToBase64, sha256Hex } from './util';

const unpack = <T>(s: string): T => JSON.parse(new TextDecoder().decode(unzlibSync(base64ToBytes(s)))) as T;
const index = unpack<Record<string, number | [number, number, number]>>(encodedIndex);

function tableChecksum(view: DataView, offset: number, length: number): number {
  let sum = 0;
  for (let n = offset; n < offset + length; n += 4) sum = (sum + view.getUint32(n)) >>> 0;
  return sum;
}

/** Bind the precompiled GSUB slots to this segment's real Unicode scalars.
 * Only cmap and the two standard sfnt checksums depend on document content.
 */
function bindCmap(template: string, chars: string[]): Uint8Array {
  const bytes = base64ToBytes(template);
  const v = new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  let cmapRecord=0,head=0;
  for (let i=0;i<v.getUint16(4);i++) {
    const record=12+i*16;
    const tag=v.getUint32(record);
    if (tag===0x636d6170) cmapRecord=record; // cmap
    if (tag===0x68656164) head=v.getUint32(record+8); // head
  }
  if (!cmapRecord || !head) throw new Error('Invalid print font template');
  const cmap=v.getUint32(cmapRecord+8);
  let format12=0,format14=0;
  for(let j=0;j<v.getUint16(cmap+2);j++){
    const table=cmap+v.getUint32(cmap+8+j*8);
    if(v.getUint16(table)===12)format12=table;
    if(v.getUint16(table)===14)format14=table;
  }
  const uv=format14+v.getUint32(format14+13);
  if (v.getUint16(format12)!==12 || v.getUint32(format12+12)!==chars.length) throw new Error('Invalid print font character map');
  const mapped=chars.map((c,i)=>({point:c.codePointAt(0)!,glyph:v.getUint32(format12+16+12*i+8)}));
  mapped.sort((a,b)=>a.point-b.point).forEach(({point,glyph},i)=>{
    const at=format12+16+i*12;
    const uvAt=uv+4+i*4;v.setUint8(uvAt,point>>>16);v.setUint16(uvAt+1,point&0xffff);
    v.setUint32(at,point); v.setUint32(at+4,point); v.setUint32(at+8,glyph);
  });
  v.setUint32(cmapRecord+4,tableChecksum(v,cmap,v.getUint32(cmapRecord+12)));
  v.setUint32(head+8,0);
  v.setUint32(head+8,(0xb1b0afba-tableChecksum(v,0,bytes.byteLength))>>>0);
  return bytes;
}

export async function embedJoinedPrintFonts(root: DocumentFragment, signal?: AbortSignal): Promise<{ css:string; fonts:FontManifestEntry[] }> {
  const doc=root.ownerDocument;
  const walker=doc.createTreeWalker(root,4); // SHOW_TEXT
  const nodes:Text[]=[];
  for (let n=walker.nextNode();n;n=walker.nextNode()) {
    if (n.nodeValue?.includes('\u200d') && !n.parentElement?.closest('math,svg,.katex,style,script')) nodes.push(n as Text);
  }
  const segmenter=new Intl.Segmenter(undefined,{granularity:'grapheme'});
  const batches=new Map<number,string[]>(), faces=new Map<string,Promise<FontManifestEntry>>(), rules:string[]=[];
  let lastYield=performance.now();
  for (const node of nodes) {
    const original=node.data;
    const graphemes=segmenter.segment(original);
    const replacement=doc.createDocumentFragment();
    let previous=0;
    for (let join=original.indexOf('\u200d');join>=0;) {
      const {index:at,segment:sequence}=graphemes.containing(join)!;
      const stop=at+sequence.length;
      join=original.indexOf('\u200d',stop);
      const template=index[sequence];
      if (template===undefined) continue;
      replacement.append(original.slice(previous,at));
      const cluster=doc.createElement('span');
      cluster.style.whiteSpace='nowrap';
      const points=[...sequence];
      const key=points.map(c=>c.codePointAt(0)!.toString(16)).join('-');
      const parts: Array<[number,string[]]> = typeof template==='number'
        ? [[template,points]]
        : [[template[1],points.slice(0,template[0])], [template[2],points.slice(template[0])]];
      for (const [position,[id,group]] of parts.entries()) {
        const family='PFJoined-'+key+(parts.length>1?'-'+position:'');
        if (!faces.has(family)) {
          const batch=Math.floor(id/16);
          if (!batches.has(batch)) batches.set(batch,unpack<string[]>(encodedBatches[batch]!));
          const font=bindCmap(batches.get(batch)![id%16]!,[...new Set(group)]);
          rules.push(`@font-face{font-family:"${family}";font-style:normal;font-weight:400;src:url(data:font/ttf;base64,${bytesToBase64(font)}) format("truetype")}`);
          const applyFace=`.${family}{font-family:"${family}";font-style:normal;font-weight:400}`;
          // Individual runs remain in the selected native face on other engines.
          // Splitting repeated scalars needs both halves of our outline everywhere.
          rules.push(parts.length===1?`@supports (-moz-appearance:none){${applyFace}}`:applyFace);
          faces.set(family,sha256Hex(font).then(sha256=>({family,style:'normal',weight:400,subset:'joined-emoji',
            file:family+'.ttf',bytes:font.byteLength,sha256,license:'OFL-1.1',pkg:'@fontsource/noto-emoji',version:'5.3.2'})));
        }
        const run=parts.length===1?cluster:doc.createElement('span');
        run.className=family;
        run.textContent=group.join('');
        if (run!==cluster) cluster.append(run);
      }
      replacement.append(cluster);
      previous=stop;
      if (performance.now()-lastYield>24) {
        await new Promise<void>(r=>setTimeout(r,0));
        signal?.throwIfAborted();lastYield=performance.now();
      }
    }
    if (previous) {replacement.append(original.slice(previous));node.replaceWith(replacement);}
  }
  return {css:rules.join('\n'),fonts:await Promise.all(faces.values())};
}
