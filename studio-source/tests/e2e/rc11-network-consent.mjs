/** Production regression for older project grants and document-supplied resources.
 * Aborts any unexpected HTTP(S) request. All reference URLs are inert fixture names. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { unzipSync } from 'fflate';
import { launch } from './lib.mjs';
import { candidateSha256, distTreeSha256 } from '../../scripts/fingerprint.mjs';

const dist = process.env.PF_NETWORK_DIST || 'dist';
const candidate = candidateSha256();
const tree = distTreeSha256(dist);
if (dist === 'dist') {
  const manifest = JSON.parse(await readFile('dist.build-manifest.json','utf8'));
  assert.equal(manifest.profile,'production');
  assert.equal(manifest.candidateSha256,candidate);
  assert.equal(manifest.distTreeSha256,tree);
}
const inventory = JSON.parse(await readFile(join(dist,'offline-inventory.json'),'utf8'));
const paths = new Set(['/', '/sw.js', '/offline-inventory.json', ...inventory.entries.map(row=>row.path)]);
const dir = await mkdtemp(join(tmpdir(), 'pf-local-resources-'));
const env = await launch({dir:dist,port:Number(process.env.PF_RESOURCE_PORT || 4488)});
const browser = await env.browser.createBrowserContext({downloadBehavior:{policy:'allow',downloadPath:dir}});
const audit = {external:[], unexpectedSameOrigin:[], httpRequests:0, releasePaths:new Set()};
const subcases = [];
let phase = 'startup';
env.server.on('request', req=>{
  audit.httpRequests++;
  audit.releasePaths.add(req.url);
  if (!paths.has(req.url) || !['GET','HEAD'].includes(req.method)) audit.unexpectedSameOrigin.push({phase,method:req.method,path:req.url});
});
async function page() {
  const tab = await browser.newPage();
  await tab.setRequestInterception(true);
  tab.on('request', request=>{
    const url = new URL(request.url());
    if (!['http:','https:'].includes(url.protocol) || url.origin === env.base) return void request.continue();
    audit.external.push({phase,url:url.href,kind:request.resourceType()});
    return void request.abort();
  });
  return tab;
}
const record = (name,observations) => {
  subcases.push({name,pass:true,observations});
  console.log('PASS',name);
};
async function upload(tab,path) {
  await (await tab.waitForSelector('#file-open')).uploadFile(resolve(path));
}
async function checkApplication(tab) {
  const response=await tab.goto(env.base+'/#/workspace');
  const header=response.headers()['content-security-policy'];
  assert.ok(header.includes("connect-src 'self'"));
  assert.ok(!/\bhttps?:|\*/i.test(header));
  assert.equal(await tab.$('#opt-external,#pub-online'),null);
  return {header,consentControls:0};
}
async function figures(tab,withCopy) {
  await tab.waitForFunction(copy=>{
    const doc=document.querySelector('#live-frame')?.contentDocument;
    const figures=[...doc?.querySelectorAll('article figure[data-pf-mermaid]') || []];
    const ordinary=doc?.querySelector('article img[data-asset-id]');
    return figures.length===3 && figures[0].querySelector('svg')?.textContent.includes('Local finish') &&
      (copy ? figures[1].querySelector('image') && ordinary?.naturalWidth>0 :
        figures[1].querySelector('.pf-mermaid-source') && doc.querySelector('article .pf-img-external')) &&
      figures[2].querySelector('.pf-mermaid-source');
  },{timeout:65_000},withCopy);
  return tab.evaluate(()=>{
    const doc=document.querySelector('#live-frame').contentDocument;
    const rows=[...doc.querySelectorAll('article figure[data-pf-mermaid]')];
    const drawing=rows[1].querySelector('image');
    return {
      diagramRaster: drawing ? [...drawing.attributes].find(a=>a.localName==='href')?.value.slice(0,24) : null,
      diagramFallback:rows[1].querySelector('pre')?.textContent || null,
      cssFallback:rows[2].querySelector('pre')?.textContent,
      externalLink:doc.querySelector('article a[href^="https://docs.example"]')?.getAttribute('href'),
      originalReference:doc.querySelector('.pf-img-external')?.getAttribute('data-src') || doc.querySelector('article img[data-src-path]')?.getAttribute('data-src-path'),
      screenshareCsp: doc.querySelector('meta[http-equiv="Content-Security-Policy"]')?.content
    };
  });
}
async function supplyCopy(tab,reference) {
  const before=await tab.$eval('#editor',editor=>editor.value);
  const row=await tab.waitForFunction(ref=>[...document.querySelectorAll('#asset-list li')].find(li=>
    li.querySelector('.path')?.textContent === ref && li.querySelector('button')),{},reference);
  const chooser=tab.waitForFileChooser();
  await row.asElement().$eval('button', button=>button.click());
  await (await chooser).accept([resolve('fixtures/korpus/assets/chart.png')]);
  return before;
}
async function startPublish(tab,kind) {
  if (await tab.$('#dlg-publish[open]')) await tab.click('#pub-close');
  await tab.click('[data-action=publish]');
  await tab.waitForSelector('#dlg-publish[open]');
  await tab.click('input[value="'+kind+'"]');
  if (await tab.$('#pub-ack')) await tab.click('#pub-ack');
  await tab.click('#pub-go');
}
async function htmlExport(tab,kind) {
  const previous=new Set(await readdir(dir));
  await startPublish(tab,kind);
  await tab.waitForSelector('#publish-result:not([hidden])',{timeout:65_000});
  if (await tab.$('#pub-review-ack')) {
    await tab.click('#pub-review-ack');
    await tab.click('#publish-result .btn-primary');
  }
  let filename;
  for (let i=0;i<150 && !filename;i++) {
    filename=(await readdir(dir)).find(f=>!previous.has(f) && f.endsWith(kind==='html-standalone'?'.html':'.zip'));
    if (!filename) await delay(200);
  }
  assert.ok(filename,await tab.$eval('#publish-result',x=>x.textContent));
  const bytes=await readFile(join(dir,filename));
  const hash=createHash('sha256').update(bytes).digest('hex');
  assert.ok((await tab.$eval('#publish-result',x=>x.textContent)).includes(hash));
  let index=join(dir,filename), offlineManifest;
  if (kind!=='html-standalone') {
    const files=unzipSync(bytes);
    offlineManifest=JSON.parse(Buffer.from(files['manifest.json']).toString());
    assert.equal(offlineManifest.network,'none');
    assert.equal(offlineManifest.variant,'offline');
    const folder=join(dir,kind);
    for (const [path,data] of Object.entries(files)) {
      assert.ok(!path.startsWith('/') && !path.split('/').includes('..'));
      const target=join(folder,path);
      await mkdir(dirname(target),{recursive:true});
      await writeFile(target,data);
    }
    index=join(folder,'index.html');
  }
  const output=await page();
  try {
    await output.goto(pathToFileURL(index).href);
    await output.waitForFunction(()=>document.querySelector('article img')?.naturalWidth>0,{timeout:15_000});
    const result=await output.evaluate(()=>{
      const doc=document.querySelector('article');
      const images=[...doc.querySelectorAll('img,image')].flatMap(el=>[...el.attributes].filter(a=>['src','href'].includes(a.localName)).map(a=>a.value));
      return {validDiagrams:doc.querySelectorAll('.pf-mermaid-ok').length,
        localImages:images.filter(s=>/^(data:image\/|assets\/)/.test(s)).length,images:images.length,
        unresolvedCss:doc.querySelector('.pf-mermaid-source')?.textContent.includes('themeCSS'),
        link:doc.querySelector('a[href^="https://docs.example"]')?.getAttribute('href'),
        end:doc.textContent.trimEnd().endsWith('END OF DIAGRAM TEST'),
        csp:document.querySelector('meta[http-equiv="Content-Security-Policy"]').content};
    });
    assert.ok(result.end && result.unresolvedCss && result.validDiagrams===2 && result.images>=2 && result.images===result.localImages);
    assert.equal(result.link,'https://docs.example.invalid/guide');
    assert.ok(!/\bhttps?:|\*/i.test(result.csp));
    return {sha256:hash,bytes:bytes.length,variant:offlineManifest?.variant,...result};
  } finally {await output.close();}
}
async function print(tab,kind) {
  await startPublish(tab,kind);
  await tab.waitForSelector(kind==='print-book'?'#book-html-hash':'#publish-result .print-state',{timeout:70_000});
  const result=await tab.$eval(kind==='print-book'?'#pf-book-print':'iframe[title="PaperForma print"]',frame=>{
    const doc=frame.contentDocument;
    const area=doc.querySelector('.pagedjs_pages') || doc.querySelector('article');
    const images=[...area.querySelectorAll('img,image')].flatMap(el=>[...el.attributes].filter(a=>['href','src'].includes(a.localName)).map(a=>a.value));
    return {validDiagrams:area.querySelectorAll('.pf-mermaid-ok svg').length,images:images.length,
      embedded:images.every(s=>s.startsWith('data:image/')),end:area.textContent.includes('END OF DIAGRAM TEST'),
      unresolvedCss:[...area.querySelectorAll('.pf-mermaid-source')].some(x=>x.textContent.includes('themeCSS'))};
  });
  assert.ok(result.validDiagrams>=2 && result.images>=2 && result.embedded && result.end && result.unresolvedCss);
  return result;
}

try {
  const editor=await page();
  record('local-csp-and-controls',await checkApplication(editor));
  phase='unresolved-diagram-and-image';
  await upload(editor,'fixtures/local14/resources/local-diagrams.md');
  const noCopy=await figures(editor,false);
  assert.ok(noCopy.diagramFallback.includes('mermaid.png') && noCopy.cssFallback.includes('themeCSS'));
  assert.equal(noCopy.originalReference,'https://paperforma-audit.invalid/mermaid.png');
  assert.equal(noCopy.externalLink,'https://docs.example.invalid/guide');
  assert.ok(!/\bhttps?:|\*/i.test(noCopy.screenshareCsp));
  record(phase,noCopy);
  phase='user-supplied-local-copy';
  const source=await supplyCopy(editor,'https://paperforma-audit.invalid/mermaid.png');
  const withCopy=await figures(editor,true);
  assert.ok(withCopy.diagramRaster.startsWith('data:image/png;base64,'));
  assert.equal(await editor.$eval('#editor',el=>el.value),source);
  record(phase,{...withCopy,sourcePreserved:true});
  for (const kind of ['html-standalone','html-zip','html-publication','print','print-book']) {
    phase=kind;
    record(kind, kind.startsWith('html') ? await htmlExport(editor,kind) : await print(editor,kind));
  }
  await editor.close();
  phase='legacy-project';
  const legacy=await page();
  await checkApplication(legacy);
  await upload(legacy,'fixtures/rc11/network/from-sender.pfproj');
  await legacy.waitForFunction(()=>document.querySelector('#editor')?.value.includes('bundle.png') &&
    document.querySelector('#live-frame')?.contentDocument?.querySelector('article .pf-img-external'));
  const legacyUrl=await legacy.$eval('#live-frame',frame=>frame.contentDocument.querySelector('.pf-img-external').getAttribute('data-src'));
  assert.equal(legacyUrl,'https://paperforma-audit.invalid/bundle.png');
  const before=await supplyCopy(legacy,legacyUrl);
  await legacy.waitForFunction(()=>document.querySelector('#live-frame')?.contentDocument?.querySelector('article img[data-asset-id]')?.naturalWidth>0);
  assert.equal(await legacy.$eval('#editor',el=>el.value),before);
  record(phase,{originalReference:legacyUrl,legacyGrantIgnored:true,localCopyVisible:true,sourcePreserved:true});
  assert.deepEqual(audit.external,[]);
  assert.deepEqual(audit.unexpectedSameOrigin,[]);
  assert.ok(audit.httpRequests>0);
  record('request-observation',{sameOriginHttpRequests:audit.httpRequests,releasePaths:audit.releasePaths.size});
  if (dist==='dist') assert.equal(candidateSha256(),candidate);
  const report={candidateSha256:candidate,distTreeSha256:tree,manifestChecked:dist==='dist',browser:await env.browser.version(),pass:true,
    subcases,requests:{external:audit.external,unexpectedSameOrigin:audit.unexpectedSameOrigin,sameOriginHttpRequests:audit.httpRequests,releasePaths:audit.releasePaths.size}};
  const reportPath=process.env.PF_NETWORK_REPORT || 'evidence/local15/resources/results.json';
  await mkdir(dirname(reportPath),{recursive:true});
  await writeFile(reportPath,JSON.stringify(report,null,2)+'\n');
} catch(error) {
  console.error('Failed phase',phase,'requests',JSON.stringify({external:audit.external,unexpectedSameOrigin:audit.unexpectedSameOrigin}));
  throw error;
} finally {
  await browser.close(); await env.close(); await rm(dir,{recursive:true,force:true});
}
