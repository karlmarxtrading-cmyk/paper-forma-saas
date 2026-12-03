import assert from 'node:assert/strict';
import {cp,readFile,writeFile,rename,symlink} from 'node:fs/promises';
import {join} from 'node:path';
import {generateStress} from '../../scripts/generate-stress.mjs';
import {writeOfflineRelease} from '../../scripts/offline/release.mjs';

export async function switchRelease(webRoot,path) {
  const next=webRoot+'.next';await symlink(path,next,'dir');await rename(next,webRoot);
}
const ask = (page,cmd='pf-offline-verify',which='active') => page.evaluate(async (op,target)=>{
  const reg=await navigator.serviceWorker.getRegistration('/studio/');
  if(!reg?.[target])return null;
  return await new Promise((resolve,reject)=>{
    const channel=new MessageChannel(),timer=setTimeout(()=>reject(new Error('Worker response timed out')),30000);
    channel.port1.onmessage=event=>{clearTimeout(timer);channel.port1.close();resolve(event.data);};reg[target].postMessage(op,[channel.port2]);
  });
},cmd,which);
export async function install(page) {
  await page.waitForSelector('[data-offline-panel] [data-offline-action=installAction]',{visible:true});
  await page.click('[data-offline-panel] [data-offline-action=installAction]');
  await page.waitForFunction(()=>['ready','reopen','incomplete','denied','quota'].includes(document.querySelector('[data-offline-panel]').dataset.offlineState),{timeout:90000});
  return page.$eval('[data-offline-panel]',el=>el.dataset.offlineState);
}

export async function lifecycle({browser,dir,root,webRoot,base,inventory,report,phase}) {
  const {checks,details}=report;phase('install recovery/update');
  const page=await browser.newPage(); await page.goto(base+'/');
  const getID=async p=>(await ask(p))?.id;
  const original=await getID(page);assert.equal(original,inventory.id);
  const b=join(root,'release-b');await cp(dir,b,{recursive:true});
  for(const file of ['index.html','print.html']){
    const path=join(b,file);await writeFile(path,(await readFile(path,'utf8')).replace('</head>','<meta name="release-probe" content="B"></head>'));
  }
  const next=await writeOfflineRelease(b,inventory.version);
  assert.notEqual(next.id,original);
  const probe=next.entries.find(e=>e.path.endsWith('.woff2'));const probePath=join(b,probe.path.slice(8)), valid=await readFile(probePath);
  await writeFile(probePath,Buffer.from('incomplete synthetic release'));
  await switchRelease(webRoot,b);
  // The page and its print frame remain under A throughout failed install and successful waiting B.
  const second=await browser.newPage(); await second.goto(base+'/#/workspace');
  await second.evaluate(()=>{const frame=document.createElement('iframe');frame.id='pinned-print-probe';frame.src='/studio/print.html';document.body.append(frame);});
  await second.waitForFunction(()=>document.querySelector('#pinned-print-probe').contentDocument.readyState==='complete' && document.querySelector('#pinned-print-probe').contentWindow.location.pathname==='/studio/print.html');
  const update=async p=>p.evaluate(async()=>{
    const r=await navigator.serviceWorker.getRegistration('/studio/');
    // The browser may have begun the same static update when a print subframe opened.
    return new Promise((resolve,reject)=>{
      let worker;
      const cleanup=()=>{clearTimeout(timer);r.removeEventListener('updatefound',observe);worker?.removeEventListener('statechange',observe);};
      const observe=()=>{
        if(r.installing && r.installing!==worker){worker?.removeEventListener('statechange',observe);worker=r.installing;worker.addEventListener('statechange',observe);}
        const state=r.waiting?.state || worker?.state;
        if(['installed','redundant','activated'].includes(state)){cleanup();resolve(state);}
      };
      const timer=setTimeout(()=>{cleanup();reject(new Error('No terminal update state'));},90000);
      r.addEventListener('updatefound',observe);observe();
      r.update().then(observe,error=>{cleanup();reject(error);});
    });
  });
  const failed=await update(page); const remained=await ask(page);
  const partial=await page.evaluate(id=>caches.has('paperforma.studio.offline.v1.'+id),next.id);
  assert.equal(failed,'redundant');assert.ok(remained.ready && remained.id===original && !partial);checks.failedInstallAtomic=true;
  await switchRelease(webRoot,dir);
  await second.setViewport({width:1440,height:960});
  await second.$eval('#editor',(el,source)=>{el.value=source;el.dispatchEvent(new Event('input',{bubbles:true}));},generateStress(40));
  await second.waitForFunction(()=>document.querySelector('#live-frame')?.contentDocument?.body?.textContent.includes('END_SECTION_0040'),{timeout:60000});
  await second.click('#t-pages');
  await second.waitForFunction(()=>!!document.querySelector('#p-pages iframe') && !/(?:passes|lintasan)/.test(document.querySelector('#render-state').textContent));
  const printingAtStart=await second.$eval('#render-state',el=>el.textContent);
  await writeFile(probePath,valid);await switchRelease(webRoot,b);
  assert.equal(await update(page),'installed');
  await second.waitForFunction(()=>/(?:passes|lintasan)/.test(document.querySelector('#render-state').textContent),{timeout:150000});
  const printJob=await second.evaluate(()=>{const d=document.querySelector('#p-pages iframe').contentDocument;return {pages:d.querySelectorAll('.pagedjs_page').length,finalMarker:d.body.textContent.includes('END_SECTION_0040'),releaseB:!!d.querySelector('meta[name=release-probe]')};});
  assert.ok(printJob.pages>30&&printJob.finalMarker&&!printJob.releaseB);
  assert.equal((await ask(page,'pf-offline-verify','waiting')).id,next.id);
  assert.equal(await getID(second),original);
  const oldPrint=await second.evaluate(()=>document.querySelector('#pinned-print-probe').contentDocument.querySelector('meta[name=release-probe]')?.content??null);assert.equal(oldPrint,null);
  await second.evaluate(()=>{document.querySelector('#pinned-print-probe').src='/studio/print.html';});
  await second.waitForFunction(()=>document.querySelector('#pinned-print-probe').contentWindow.location.pathname==='/studio/print.html');
  assert.equal(await second.evaluate(()=>document.querySelector('#pinned-print-probe').contentDocument.querySelector('meta[name=release-probe]')?.content??null),null);
  // Keep a live studio client while the first tab closes. Only the last client's close promotes B.
  await page.close();assert.equal((await ask(second)).id,original);assert.equal((await ask(second,'pf-offline-verify','waiting')).id,next.id);
  await second.close();await new Promise(resolve=>setTimeout(resolve,500));
  const updated=await browser.newPage();await updated.goto(base+'/'); await updated.waitForSelector('meta[name=release-probe]');
  assert.equal(await getID(updated),next.id);checks.updateWaits=true;
  await switchRelease(webRoot,dir);
  assert.equal(await update(updated),'installed');assert.equal((await ask(updated,'pf-offline-verify','waiting')).id,original);
  await updated.close();await new Promise(resolve=>setTimeout(resolve,500));
  const restored=await browser.newPage();await restored.goto(base+'/');assert.equal(await restored.$('meta[name=release-probe]'),null);assert.equal(await getID(restored),original);
  checks.rollback=true;
  // Fault injection uses only this test profile's release cache, never project storage.
  const projectSeed='offline-lifecycle-synthetic';
  await restored.evaluate(async seed=>{const name='pf-offline-test-project';await new Promise((resolve,reject)=>{const r=indexedDB.open(name,1);r.onupgradeneeded=()=>r.result.createObjectStore('project');r.onsuccess=()=>{const db=r.result,tx=db.transaction('project','readwrite');tx.objectStore('project').put(seed,'source');tx.oncomplete=()=>{db.close();resolve();};tx.onerror=()=>reject(tx.error);};r.onerror=()=>reject(r.error);});},projectSeed);
  await restored.evaluate(async({id,path})=>{const c=await caches.open('paperforma.studio.offline.v1.'+id);await c.put(path,new Response('damaged bytes'));}, {id:original,path:probe.path});
  assert.equal((await ask(restored)).ready,false);
  await writeFile(probePath,Buffer.from('mismatched network asset'));
  await switchRelease(webRoot,b);
  const refused=await restored.evaluate(async path=>{const response=await fetch(path);return {status:response.status,body:await response.text()};},probe.path);
  assert.equal(refused.status,503);assert.ok(!refused.body.includes('mismatched network asset'));
  await restored.waitForFunction(()=>document.querySelector('[data-offline-panel]').dataset.offlineState==='incomplete',{timeout:12000});
  await switchRelease(webRoot,dir);await writeFile(probePath,valid);
  assert.equal((await ask(restored,'pf-offline-repair')).ready,true);
  await restored.evaluate(async id=>caches.delete('paperforma.studio.offline.v1.'+id),original);
  assert.equal((await ask(restored)).ready,false);assert.equal((await ask(restored,'pf-offline-repair')).ready,true);
  const intact=await restored.evaluate(async()=>new Promise(resolve=>{const r=indexedDB.open('pf-offline-test-project');r.onsuccess=()=>{const db=r.result,q=db.transaction('project').objectStore('project').get('source');q.onsuccess=()=>{db.close();resolve(q.result);};};}));
  assert.equal(intact,projectSeed);checks.cacheRepair=true;
  details.lifecycle={original,syntheticUpdate:next.id,failedInstallState:failed,partialCacheSurvived:partial,oldPrintProbe:oldPrint,printingAtStart,printJob,rollbackVerified:true,projectStoreSurvived:true,corruptAssetHttpStatus:refused.status};
  await restored.close();

  const context=await browser.createBrowserContext(), quota=await context.newPage();await quota.goto(base+'/');
  const cdp=await quota.createCDPSession();await cdp.send('Storage.overrideQuotaForOrigin',{origin:new URL(base).origin,quotaSize:65536});
  const quotaState=await install(quota);
  const remains=await quota.evaluate(async()=>({ready:!!(await navigator.serviceWorker.getRegistration('/studio/'))?.active,caches:await caches.keys()}));
  assert.ok(!remains.ready);assert.ok(['quota','incomplete'].includes(quotaState));assert.ok(!remains.caches.includes('paperforma.studio.offline.v1.'+original));
  checks.quota=true;details.quota={limitBytes:65536,state:quotaState,...remains};
  await context.close();

  const isolated=await browser.newPage();await isolated.goto(base+'/');
  await isolated.evaluate(()=>{const frame=document.createElement('iframe');frame.id='opaque-cache-test';frame.sandbox='allow-scripts';frame.srcdoc='<p>Storage permission control</p>';document.body.append(frame);});
  const opaque=await (await isolated.waitForSelector('#opaque-cache-test')).contentFrame();
  const denial=await opaque.evaluate(async()=>{try{await caches.open('app-denied');return 'allowed';}catch(error){return error.name;}});
  assert.equal(denial,'SecurityError');checks.storageDenied=true;details.storageDenied={source:'browser denies Cache Storage in a sandboxed opaque origin',error:denial};await isolated.close();
}
