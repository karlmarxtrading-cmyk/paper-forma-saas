// Start a loopback reproduction, install an older scoped worker, and update it in place.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
const require=createRequire(new URL('../../../studio-source/package.json',import.meta.url));
const {launch}=require('puppeteer-core');
const output=process.argv[2];
const retirement=await readFile(new URL('../../../resources/js/retire-root-worker.js',import.meta.url));
let old=true;
const server=createServer((req,res)=>{
    if(req.url.endsWith('sw.js')){
        res.writeHead(200,{'Content-Type':'text/javascript','Cache-Control':'no-store'});
        res.end(old ? "self.addEventListener('install',e=>e.waitUntil(self.skipWaiting()));self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));" : retirement);
    } else {res.writeHead(200,{'Content-Type':'text/html'});res.end('<title>Isolated upgrade fixture</title>');}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const base='http://127.0.0.1:'+server.address().port;
const browser=await launch({executablePath:process.env.PF_CHROME,args:['--no-sandbox','--disable-dev-shm-usage']});
try{
    const page=await browser.newPage();await page.goto(base+'/');
    await page.evaluate(async()=>{
        for(const scope of ['/','/studio/']){
            const r=await navigator.serviceWorker.register(scope+'sw.js',{scope});
            const active=r.installing||r.waiting||r.active;
            if(active.state!=='activated')await new Promise(resolve=>active.addEventListener('statechange',()=>{if(active.state==='activated')resolve();}));
        }
        for(const name of ['paperforma.studio.offline.v1.fixture','paperforma.studio.offline.state.v1','paperforma-release-legacy','unrelated']){
            await (await caches.open(name)).put('/evidence',new Response(name));
        }
        await new Promise((resolve,reject)=>{
            const open=indexedDB.open('local-project-fixture',1);
            open.onupgradeneeded=()=>open.result.createObjectStore('project');
            open.onsuccess=()=>{const tx=open.result.transaction('project','readwrite');tx.objectStore('project').put('preserved draft','draft');tx.oncomplete=()=>{open.result.close();resolve();};};
            open.onerror=()=>reject(open.error);
        });
    });
    old=false;
    await page.evaluate(async()=>{for(const r of await navigator.serviceWorker.getRegistrations())await r.update();});
    await page.waitForFunction(async()=>(await navigator.serviceWorker.getRegistrations()).length===0 && (await caches.keys()).length===1);
    const evidence=await page.evaluate(async()=>({remainingCaches:await caches.keys(),registrations:(await navigator.serviceWorker.getRegistrations()).length,
        savedDraft:await new Promise(resolve=>{const req=indexedDB.open('local-project-fixture');req.onsuccess=()=>{
            const read=req.result.transaction('project').objectStore('project').get('draft');read.onsuccess=()=>resolve(read.result);};})}));
    assert.deepEqual(evidence,{remainingCaches:['unrelated'],registrations:0,savedDraft:'preserved draft'});
    await mkdir(output,{recursive:true});await writeFile(output+'/worker-upgrade.json',JSON.stringify({status:'PASS',browser:await browser.version(),fixture:'two simulated legacy registrations with populated caches',...evidence},null,2));
}finally{await browser.close();server.close();}
