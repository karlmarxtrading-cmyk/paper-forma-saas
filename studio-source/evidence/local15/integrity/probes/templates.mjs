import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp,mkdir,copyFile,writeFile,readFile,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {launch} from '../../../../tests/e2e/lib.mjs';
import {candidateSha256,distTreeSha256} from '../../../../scripts/fingerprint.mjs';

const dist=process.env.PF_INTEGRITY_DIST || 'dist';
const evidence=resolve(process.argv[2] || 'evidence/local15/integrity/templates');
await mkdir(evidence,{recursive:true});
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const manifest=dist==='dist' ? JSON.parse(await readFile('dist.build-manifest.json','utf8')) : {profile:'pilot',candidateSha256:candidateSha256(),distTreeSha256:distTreeSha256(dist)};
assert.equal(candidateSha256(),manifest.candidateSha256);
assert.equal(distTreeSha256(dist),manifest.distTreeSha256);
const started=new Date().toISOString();
const env=await launch({dir:dist,port:4977});
const report={started,command:'node evidence/local15/integrity/probes/templates.mjs',...manifest,
  browser:await env.browser.version(),system:process.platform,rows:[],
  method:'Native production studio on local HTTP. New browser storage context per case. Import .md, select template and UI/content language, edit final character by keyboard, validate live frame, save .pfproj, export standalone HTML, reopen project in a fresh context, then open the actual downloaded HTML in Chromium offline. Expected contents established from public input.'};
const code='\n\treturn 42;  \n\n';
function projection(first,last) {
  const art=document.querySelector('article.pf-doc');
  const sections=[...art.querySelectorAll('[data-block-id]')];
  return {lang:document.documentElement.lang,template:art.dataset.template,
    first:sections[0]?.textContent.includes(first),last:sections.at(-1)?.textContent.includes(last),
    math:[...art.querySelectorAll('.pf-math annotation')].map(el=>el.textContent),
    table:[...art.querySelectorAll('table tr')].map(r=>[...r.cells].map(c=>c.textContent.trim())),
    pre:[...art.querySelectorAll('pre')].map(el=>el.textContent)};
}
async function live(p,tuple) {
  await p.waitForFunction(({template,lang,first,last})=>{
    const d=document.querySelector('#live-frame')?.contentDocument;
    const art=d?.querySelector('article.pf-doc');
    return d?.documentElement?.lang===lang && art?.dataset.template===template && art.textContent.includes(first) && art.textContent.includes(last);
  },{timeout:30000,polling:100},tuple);
  const frame=await (await p.$('#live-frame')).contentFrame();
  return frame.evaluate(projection,tuple.first,tuple.last);
}
async function downloaded(dir,suffix) {
  for(let i=0;i<120;i++){
    const file=(await readdir(dir)).find(n=>n.endsWith(suffix));
    if(file) return join(dir,file);
    await delay(150);
  }
  throw Error('Download did not complete: '+suffix);
}
try {
 for(const lang of ['id','en']) for(const template of ['EDU-01','BUS-01','EDT-01','CON-01']){
  const row={lang,template,errors:[]};report.rows.push(row);
  const dir=await mkdtemp(join(tmpdir(),'pf13-template-'));
  const ctx=await env.browser.createBrowserContext({downloadBehavior:{policy:'allow',downloadPath:dir}});
  let fresh, p;
  try {
    const first='BEGIN-'+template+'-'+lang,last='END-'+template+'-'+lang+'!';
    const source=['# '+first,'','Formula $x^2 + 1$.','','| Field | Value |','| --- | ---: |','| Sample | 42 |','','```text',code,'```','',last.slice(0,-1)].join('\n');
    const finalSource=source+'!';
    const expected={lang,template,first:true,last:true,math:['x^2 + 1'],table:[['Field','Value'],['Sample','42']],pre:[code]};
    const tuple={first,last,template,lang};
    row.expected=expected;row.inputSha256=sha(source);row.editedSha256=sha(finalSource);
    const input=join(dir,'matrix.md');await writeFile(input,source);
    p=await ctx.newPage();p.on('pageerror',e=>row.errors.push(String(e)));
    await p.setViewport({width:1440,height:960});await p.goto(env.base+'/#/workspace');
    await p.waitForSelector('#editor',{visible:true});
    row.stage='ui-language';await p.select('#pref-lang-w',lang);
    assert.equal(await p.$eval('[data-i18n="ws.open"]',e=>e.textContent),lang==='id'?'Buka berkas':'Open file');
    assert.equal(await p.$eval('html',e=>e.lang),lang);
    row.stage='import';await (await p.$('#file-open')).uploadFile(input);
    await p.waitForFunction(s=>document.querySelector('#editor').value===s,{},source);
    await p.click('#t-settings');await p.click('.goal[data-tpl="'+template+'"]');await p.select('#s-lang',lang);
    row.stage='edit';await p.focus('#editor');await p.keyboard.down('Control');await p.keyboard.press('End');await p.keyboard.up('Control');await p.keyboard.type('!');
    assert.equal(await p.$eval('#editor',e=>e.value),finalSource);
    row.stage='preview';row.live=await live(p,tuple);assert.deepEqual(row.live,expected);
    row.stage='save-project';await p.click('#src-menu-btn');await p.click('#src-menu [data-action=save-bundle]');
    const bundle=await downloaded(dir,'.pfproj');row.bundleSha256=sha(await readFile(bundle));
    row.stage='publish';await p.click('[data-action=publish]');await p.click('#dlg-publish input[value=html-standalone]');
    if(await p.$('#pub-ack'))await p.click('#pub-ack');
    await p.waitForFunction(()=>!document.querySelector('#pub-go').disabled);await p.click('#pub-go');
    await p.waitForSelector('#publish-result:not([hidden])');
    if(await p.$('#pub-review-ack')){await p.click('#pub-review-ack');await p.click('#publish-result .btn-primary');}
    await p.waitForSelector('#publish-result.banner-ok');
    const file=await downloaded(dir,'.html'), bytes=await readFile(file);
    row.htmlBytes=bytes.length;row.htmlSha256=sha(bytes);
    assert.ok((await p.$eval('#publish-result',e=>e.textContent)).includes(row.htmlSha256));
    await p.close();
    row.stage='new-context';fresh=await env.browser.createBrowserContext();
    const q=await fresh.newPage();q.on('pageerror',e=>row.errors.push(String(e)));
    await q.setViewport({width:1440,height:960});await q.goto(env.base+'/#/workspace');
    await q.waitForSelector('#editor',{visible:true});
    assert.equal(await q.$eval('#editor',e=>e.value),'');
    await (await q.$('#file-open')).uploadFile(bundle);
    await q.waitForFunction(s=>document.querySelector('#editor').value===s,{},finalSource);
    row.stage='reopened-preview';row.reopened=await live(q,tuple);assert.deepEqual(row.reopened,expected);
    row.stage='offline-file';
    const archived=join(evidence,'outputs',template+'-'+lang);
    await mkdir(archived,{recursive:true});
    await copyFile(file,join(archived,'standalone.html'));
    await copyFile(bundle,join(archived,'project.pfproj'));
    await writeFile(join(archived,'original.md'),source);
    await q.close();
    const offline=await fresh.newPage();
    row.offlineNetworkRequests=[];
    offline.on('request',r=>{if(/^https?:/.test(r.url())) row.offlineNetworkRequests.push(r.url())});
    await offline.setOfflineMode(true);await offline.goto(pathToFileURL(file).href,{waitUntil:'load'});
    row.offline=await offline.evaluate(projection,first,last);
    assert.deepEqual(row.offline,expected);assert.deepEqual(row.offlineNetworkRequests,[]);
    assert.deepEqual(row.errors,[]);row.status='PASS';
  } catch(e){row.status='FAIL';row.error=String(e.stack||e);process.exitCode=1;
     if(p&&!p.isClosed())row.diagnostic=await p.evaluate(()=>({editor:document.querySelector('#editor')?.value,live:(document.querySelector('#live-frame')?.contentDocument?.body?.innerText||'').slice(-900),liveLang:document.querySelector('#live-frame')?.contentDocument?.documentElement?.lang,template:document.querySelector('#live-frame')?.contentDocument?.querySelector('article')?.dataset.template,notifications:document.querySelector('#notices')?.innerText,publish:document.querySelector('#publish-result')?.innerText}));}
  finally{await ctx.close();await fresh?.close();await rm(dir,{recursive:true,force:true});}
  console.log(lang,template,row.status,row.error??'');
  await writeFile(join(evidence,'results.json'),JSON.stringify(report,null,2)+'\n');
  if(row.status==='FAIL')break;
 }
} finally {await env.close();report.finished=new Date().toISOString();await writeFile(join(evidence,'results.json'),JSON.stringify(report,null,2)+'\n');}
