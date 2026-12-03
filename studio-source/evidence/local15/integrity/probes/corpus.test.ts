import {readFileSync,writeFileSync} from 'node:fs';
import {afterAll,expect,it} from 'vitest';
import {htmlToMarkdown} from '../../../../src/core/clipboard';
import {checkRenderIntegrity} from '../../../../src/core/integrity';
import {renderBody} from '../../../../src/core/render';
import {exportHtml} from '../../../../src/render/exports';
import {buildPrintPayload} from '../../../../src/render/print-payload';
import {composeBook} from '../../../../src/render/flow-book';
import {nodeFontSource,realDoc} from '../../../../tests/unit/render/helpers';

const data=JSON.parse(readFileSync('evidence/local15/integrity/probes/corpus.json','utf8'));
const cases=[], negative=[];
const parse=(s:string)=>new DOMParser().parseFromString(s,'text/html');
const pre=(s:string)=>[...parse(s).querySelectorAll('pre')].map(el=>el.textContent);
for (const row of data.cases) it(row.id,async()=>{
  let actual:Record<string,string[]>;
  if ('input' in row) {
    expect(pre(row.input)).toEqual(row.expected);
    const converted=htmlToMarkdown(row.input);
    if (!converted.ok) throw Error(converted.message);
    const doc=await realDoc(converted.markdown,'EDU-01',{cover:false,toc:false});
    const standalone=await exportHtml({...doc,profile:'standalone',fontSource:nodeFontSource});
    const payload=await buildPrintPayload(doc.snapshot,doc.body,{fontSource:nodeFontSource});
    actual={preview:pre(doc.body.html),standalone:pre(standalone.html!),print:pre(payload.bodyInner),book:pre(await composeBook(payload))};
  } else {
    const body=await renderBody(row.source,{assets:[],template:'EDU-01',allowExternalImages:false});
    actual={preview:pre(body.html)};
  }
  const pass=Object.values(actual).every(values=>JSON.stringify(values)===JSON.stringify(row.expected));
  cases.push({id:row.id,expected:row.expected,actual,pass});
  expect(pass).toBe(true);
});
it('detects benign whitespace, content and order drift against the unchanged source',async()=>{
  const source='First.\n\n```text\n\nLine A\n\nLine B  \n```\n\n```text\nEND\n```';
  const body=await renderBody(source,{assets:[],template:'EDU-01',allowExternalImages:false});
  expect(checkRenderIntegrity(source,body).ok).toBe(true);
  for(const mode of ['leading LF removed','trailing spaces removed','changed text','swapped blocks']){
    const dom=parse(body.html);
    const [left,right]=[...dom.querySelectorAll('pre code')];
    const original=left.textContent;
    if(mode==='leading LF removed') left.textContent=original.replace(/^\n/,'');
    if(mode==='trailing spaces removed') left.textContent=original.trimEnd();
    if(mode==='changed text') left.textContent=original.replace('A','Q');
    if(mode==='swapped blocks') {left.textContent=right.textContent;right.textContent=original;}
    const verify=checkRenderIntegrity(source,dom.body);
    negative.push({mode,ok:verify.ok,issues:verify.issues.map(i=>i.code)});
    expect(verify.ok).toBe(false);
    expect(verify.issues.map(i=>i.code)).toContain('INTEGRITY_CODE_CHANGED');
  }
});
afterAll(()=>writeFileSync(process.env.PF_INTEGRITY_CORPUS || 'evidence/local15/integrity/corpus-results.json',JSON.stringify({provenance:data.provenance,cases,negative},null,2)+'\n'));
