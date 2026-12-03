import assert from 'node:assert/strict';
import {readFile,readdir,writeFile,mkdir,rename} from 'node:fs/promises';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {zipSync,unzipSync,strToU8,strFromU8} from 'fflate';
const sha = bytes=>createHash('sha256').update(bytes).digest('hex');
const delay = ms=>new Promise(resolve=>setTimeout(resolve,ms));
export const markers=['PFLOCAL14-TITLE-7092','PFLOCAL14-TEXT-5831','PFLOCAL14-ASSET-2248'];
async function fileThatArrived(dir,before,ext) {
  for(let i=0;i<300;i++){const file=(await readdir(dir)).find(n=>!before.includes(n)&&n.endsWith(ext));if(file)return join(dir,file);await delay(100);}
  throw Error('No download '+ext);
}
async function publish(page,mode,enhancements=false) {
  await page.click('.ws-actions [data-action=publish]');await page.waitForSelector('#dlg-publish[open]');
  await page.click('input[name=pub-kind][value="'+mode+'"]');
  if(mode==='html-publication' && (await page.$eval('#pub-enhance',el=>el.checked))!==enhancements) await page.click('#pub-enhance');
  if(await page.$('#pub-ack'))await page.click('#pub-ack');await page.waitForFunction(()=>!document.querySelector('#pub-go').disabled);
  await page.click('#pub-go');await page.waitForSelector('#publish-result:not([hidden])',{timeout:120000});
  if(await page.$('#pub-review-ack')){await page.click('#pub-review-ack');await page.click('#publish-result .btn-primary');}
  await page.waitForSelector('#publish-result.banner-ok',{timeout:120000});
}
async function dismiss(page) {
  await page.evaluate(()=>document.querySelector('#dlg-publish').close());
}
export async function exerciseDocument({browser,page,root,out,report,phase}) {
  const {checks,details}=report;phase('offline document');await page.setViewport({width:1440,height:960});
  const [title,token,asset]=markers;
  const src=['# '+title,'','## Local equation','','The result is $x^2+1$.','','| Item | Value |','| --- | --- |','| Total | 42 |','','![Local sample]('+asset+'.png)','','```mermaid','flowchart LR','  A[Start] --> B[Finish]','```','','## Last line','',token].join('\n');
  // Public-domain synthetic one-pixel image; verify its resolved bytes via the live image element.
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ncgAAAABJRU5ErkJggg==','base64');
  const zip=join(root,'local-input.zip');
  await writeFile(zip,zipSync({'document.md':strToU8(src),[asset+'.png']:png}));
  const downloads=join(root,'downloads');await mkdir(downloads,{recursive:true});
  const client=await browser.target().createCDPSession();
  await client.send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:downloads});
  await (await page.waitForSelector('#file-open')).uploadFile(zip);
  await page.waitForFunction(t=>document.querySelector('#editor').value.includes(t),{timeout:30000},token);
  const edited=src+'\n\nOffline edit 4492.';
  await page.$eval('#editor',(e,v)=>{e.value=v;e.dispatchEvent(new Event('input',{bubbles:true}));},edited);
  await page.click('[data-tpl="EDT-01"]');
  await page.waitForFunction(()=>{const f=document.querySelector('#live-frame')?.contentDocument;
    return f?.querySelector('.pf-mermaid-ok svg')&&f.querySelector('.katex')&&f.body.textContent.includes('Offline edit 4492.');},{timeout:100000});
  const view=await page.evaluate(async()=>{
    const f=document.querySelector('#live-frame').contentDocument;await f.fonts.ready;
    return {formula:f.querySelector('.katex math')?.textContent,diagram:f.querySelector('.pf-mermaid-ok svg')?.textContent,
      fontFaces:[...f.fonts].filter(x=>x.status==='loaded').map(x=>x.family),imageWidth:f.querySelector('article img')?.naturalWidth,
      template:document.querySelector('[data-tpl][aria-checked=true]')?.dataset.tpl,text:f.querySelector('article').textContent.includes('Offline edit 4492.')};
  });
  assert.equal(view.imageWidth,1);checks.localImport=true;assert.ok(view.text);checks.edit=true;
  assert.equal(view.template,'EDT-01');assert.ok(view.fontFaces.length);checks.templateAndFonts=true;
  assert.ok(view.formula);checks.math=true;assert.match(view.diagram,/Start/);checks.mermaid=true;
  details.document={sourceSha256:sha(edited),...view};console.log('offline preview verified');
  await page.click('#t-pages');await page.waitForFunction(()=>/(?:passes|lintasan)/.test(document.querySelector('#render-state')?.textContent||'')&&!!document.querySelector('#p-pages iframe')?.contentDocument?.querySelector('.pagedjs_page'),{timeout:100000});
  const pages=await page.evaluate(()=>document.querySelector('#p-pages iframe').contentDocument.querySelectorAll('.pagedjs_page').length);
  assert.ok(pages>0);checks.pagination=true;details.document.pages=pages;
  const outputs=[];
  for(const [mode,key,ext,enhancements]of [['html-standalone','htmlExport','.html',false],['html-zip','zipExport','.zip',false],['html-publication','publicationExport','.zip',false],['html-publication','enhancedPublication','.zip',true]]){
    const before=await readdir(downloads);await publish(page,mode,enhancements);
    const file=await fileThatArrived(downloads,before,ext),bytes=await readFile(file);
    await rename(file,join(root,key+ext));
    const archive=ext==='.zip'?unzipSync(bytes):null;
    const html=archive ? strFromU8(archive[Object.keys(archive).find(n=>n.endsWith('.html'))]) :bytes.toString('utf8');
    assert.ok(html.includes(token)&&html.includes('Offline edit 4492.')&&html.includes('pf-mermaid-ok')&&html.includes('katex'));
    outputs.push({mode,enhancements,bytes:bytes.length,sha256:sha(bytes),htmlSha256:sha(html),files:archive?Object.keys(archive).length:1});
    checks[key]=true;await dismiss(page);
  }
  await page.evaluate(()=>window.addEventListener('message',e=>{
    const print=document.querySelector('iframe[title="PaperForma print"]');
    if(e.origin===location.origin && e.source===print?.contentWindow && e.data?.type==='pf-print-result')window.offlineTestPrint=e.data.result?.flattenedHtml;
  }));
  await publish(page,'print');
  const flattened=await page.evaluate(()=>window.offlineTestPrint);
  assert.ok(flattened?.includes(token));
  const printed=await browser.newPage();await printed.setContent(flattened,{waitUntil:'load'});await printed.evaluate(()=>document.fonts.ready);
  const pdfPath=join(out,'offline-synthetic.pdf'),pdf=await printed.pdf({path:pdfPath,preferCSSPageSize:true,printBackground:true});
  const extracted=execFileSync('pdftotext',['-layout',pdfPath,'-'],{encoding:'utf8'});
  assert.ok(extracted.includes(token)&&extracted.includes('Offline edit 4492.')&&extracted.includes('42'));
  details.pdf={bytes:pdf.length,sha256:sha(pdf),flattenedSha256:sha(flattened),contentChecked:true,method:'Chromium PDF from application-produced verified flattened print document'};checks.pdfOutput=true;
  await printed.close();await dismiss(page);
  const beforeBook=await readdir(downloads);await publish(page,'print-book');
  await page.click('#book-save-html');
  const bookPath=await fileThatArrived(downloads,beforeBook,'.html'),book=await readFile(bookPath,'utf8');
  assert.ok(book.includes(token)&&book.includes('Offline edit 4492.')&&book.includes('pf-mermaid-ok'));
  const bookPage=await browser.newPage();await bookPage.setContent(book,{waitUntil:'load'});await bookPage.evaluate(()=>document.fonts.ready);
  const bookPdfPath=join(out,'synthetic-book.pdf'),bookPdf=await bookPage.pdf({path:bookPdfPath,preferCSSPageSize:true,printBackground:true});
  const bookText=execFileSync('pdftotext',['-layout',bookPdfPath,'-'],{encoding:'utf8'});
  assert.ok(bookText.includes(token)&&bookText.includes('Offline edit 4492.')&&bookText.includes('42'));
  details.book={htmlSha256:sha(book),pdfSha256:sha(bookPdf),pdfBytes:bookPdf.length,contentChecked:true};
  checks.book=true;await bookPage.close();await dismiss(page);
  const before=await readdir(downloads);
  await page.click('#save-status');await page.click('#dlg-projects [data-action=save-bundle]');
  const bundle=await fileThatArrived(downloads,before,'.pfproj'),bundleBytes=await readFile(bundle),saved=unzipSync(bundleBytes);
  assert.equal(strFromU8(saved['source.md']),edited);await page.click('#dlg-projects button[value=ok]');
  const reopen=await browser.newPage();await reopen.goto(page.url().split('#')[0]+'#/workspace');
  await (await reopen.waitForSelector('#file-open')).uploadFile(bundle);
  await reopen.waitForFunction(s=>document.querySelector('#editor').value===s,{timeout:40000},edited);
  await reopen.waitForFunction(()=>!!document.querySelector('#live-frame')?.contentDocument?.querySelector('.pf-mermaid-ok svg'),{timeout:80000});
  checks.projectSaveRestore=true;details.outputs=outputs;details.projectBundle={bytes:bundleBytes.length,sha256:sha(bundleBytes),sourceSha256:sha(edited)};
  await reopen.close();console.log('offline PDF, HTML, ZIP, publication and project round-trip verified');
}

// Exercise a real older sender's portable bundle in an online context before
// service-worker installation. The application must not attempt the remote image.
export async function legacyOnline(browser,base,report) {
  const ctx=await browser.createBrowserContext(), page=await ctx.newPage();
  try{
    await page.goto(base+'/#/workspace');
    const file=join(process.cwd(),'fixtures/rc11/network/from-sender.pfproj');
    const archive=unzipSync(await readFile(file));
    const settings=JSON.parse(strFromU8(archive['project.json'])).settings;
    assert.equal(settings.allowExternalImages,true);
    await (await page.waitForSelector('#file-open')).uploadFile(file);
    await page.waitForFunction(()=>document.querySelector('#editor').value.includes('paperforma-audit.invalid/bundle.png'));
    await page.waitForFunction(()=>document.querySelector('#live-frame')?.contentDocument?.body?.textContent.includes('Audit tracking image'));
    const refs=await page.evaluate(()=>[...document.querySelector('#live-frame').contentDocument.querySelectorAll('img[src]')].map(img=>img.getAttribute('src')).filter(x=>/^https?:/i.test(x)));
    assert.deepEqual(refs,[]);
    report.details.legacyNetwork={originalConsent:true,sourceUrlPreserved:true,liveRemoteImageSrcs:refs,registeredWorker:await page.evaluate(async()=>Boolean(await navigator.serviceWorker.getRegistration('/')))};
  }finally{await ctx.close();}
}
