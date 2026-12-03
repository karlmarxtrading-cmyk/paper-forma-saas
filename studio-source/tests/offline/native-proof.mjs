import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {candidateSha256,distTreeSha256} from '../../scripts/fingerprint.mjs';

export const sha = value => createHash('sha256').update(value).digest('hex');
export const readJson = async path => JSON.parse(await readFile(path,'utf8'));
export const writeJson = (path,value) => writeFile(path,JSON.stringify(value,null,2)+'\n');

export async function identity(dist) {
  const candidate=candidateSha256(),tree=distTreeSha256(dist);
  if (process.env.PF_NATIVE_PILOT==='1') return {candidateSha256:candidate,distTreeSha256:tree,runId:null,scope:'development'};
  const manifest=await readJson('dist.build-manifest.json');
  const start=await readJson(process.env.PF_ACCEPTANCE_START || 'evidence/rc15/acceptance/start.json');
  assert.equal(manifest.profile,'production');assert.equal(manifest.candidateSha256,candidate);assert.equal(manifest.distTreeSha256,tree);
  assert.equal(start.identity.candidateSha256,candidate);assert.equal(start.identity.distTreeSha256,tree);assert.ok(start.runId);
  return {candidateSha256:candidate,distTreeSha256:tree,runId:start.runId,scope:'qualification'};
}

export async function verifiedPdf(browser,page,path,tokens,timeout=90000) {
  await page.evaluate(()=>window.addEventListener('message',event=>{
    if(event.origin===location.origin && event.source===document.querySelector('iframe[title="PaperForma print"]')?.contentWindow && event.data?.type==='pf-print-result'){
      const r=event.data.result;window.pfNativeProof={html:r.flattenedHtml,status:r.status,verified:r.verification.status,pages:r.pageCount};
    }
  }));
  await page.click('#t-pages');
  await page.waitForFunction(()=>window.pfNativeProof?.verified==='pass',{timeout});
  const {html,status,pages}=await page.evaluate(()=>window.pfNativeProof);assert.equal(status,'ok');
  const target=await browser.newPage();
  try {
    await target.setContent(html,{waitUntil:'load'});await target.evaluate(()=>document.fonts.ready);
    const bytes=await target.pdf({path,preferCSSPageSize:true,printBackground:true,timeout});
    const temp=await mkdtemp(join(tmpdir(),'pf-pdf-text-'));
    let text;
    try {
      const output=join(temp,'pages.txt');
      execFileSync('pdftotext',['-layout',path,output]);
      text=await readFile(output,'utf8');
    } finally {
      await rm(temp,{recursive:true,force:true});
    }
    for(const token of tokens)assert.ok(text.includes(token),'missing physical PDF text: '+token);
    const physicalPages=text.split('\f').filter(s=>s.trim()).length;assert.equal(physicalPages,pages);
    return {sha256:sha(bytes),bytes:bytes.length,pages,physicalPages,flattenedSha256:sha(html),textSha256:sha(text)};
  } finally {await target.close();}
}

export function isolatedNetwork(browserLog,origin) {
  const requests=browserLog.requests.filter(r=>/^https?:/.test(r.url));
  return requests.length>0&&requests.every(r=>new URL(r.url).origin===origin&&['GET','HEAD'].includes(r.method)&&!r.hasBody&&!r.markerInHeaders&&!r.markerInBody&&!r.markerInHttpUrl)&&browserLog.transports.length===0;
}

export async function entryPath(dir) {
  const html=await readFile(join(dir,'index.html'),'utf8');
  const match=html.match(/<script\b[^>]*\btype="module"[^>]*\bsrc="([^"]+)"/);assert.ok(match,'production module entry');
  return match[1];
}
