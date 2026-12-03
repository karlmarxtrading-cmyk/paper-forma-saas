// Exercise the application's explicit storage-denied path with a synthetic browser fault.
import {createRequire} from 'node:module';
import {mkdir, readFile, writeFile, readdir} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
const core=resolve('studio-source');const req=createRequire(core+'/package.json');
const {unzipSync,strFromU8}=req('fflate');const puppeteer=req('puppeteer-core');const out=resolve('../evidence/storage-denial');await mkdir(out,{recursive:true});
const folder=join(out,'observed-'+Date.now());await mkdir(folder);
const browser=await puppeteer.launch({executablePath:process.env.PF_CHROME,args:['--no-sandbox','--disable-dev-shm-usage']});
const report={kind:'Injected IndexedDB SecurityError in a fresh Chromium context',build:JSON.parse(await readFile(core+'/dist.build-manifest.json')),status:'NOT_RUN',checks:{}};
try {
 const ctx=await browser.createBrowserContext({downloadBehavior:{policy:'allow',downloadPath:folder}});
 const p=await ctx.newPage();await p.setViewport({width:1440,height:950});
 await p.evaluateOnNewDocument(()=>{Object.defineProperty(IDBFactory.prototype,'open',{value(){throw new DOMException('Synthetic storage permission denial','SecurityError');}})});
 await p.goto(process.env.APP_URL+'/studio/#/workspace');await p.waitForFunction(()=>/rev \d+/.test(document.querySelector('#src-hash')?.textContent||''));
 const text='Synthetic device-storage denial: project 314159';
 await p.type('#editor',text);
 await p.click('#save-status');await p.waitForSelector('#dlg-projects[open]');await p.click('#opt-localsave');
 await p.waitForFunction(()=>document.querySelector('#save-status').dataset.state==='unavailable' || /tidak tersedia|unavailable|not available/.test(document.querySelector('#storage-state').textContent.toLowerCase()));
 const observed=await p.evaluate(()=>({saveState:document.querySelector('#save-status').dataset.state,storageMessage:document.querySelector('#storage-state').textContent,enabled:document.querySelector('#opt-localsave').checked,source:document.querySelector('#editor').value}));
 assert.equal(observed.enabled,false);assert.notEqual(observed.saveState,'saved');assert.equal(observed.source,text);
 await p.screenshot({path:join(out,'unavailable.png')});report.observed=observed;await p.keyboard.press('Escape');
 await p.click('#src-menu-btn');await p.click('#src-menu [data-action=save-bundle]');
 let name;
 for(let i=0;i<100;i++){name=(await readdir(folder)).find(n=>n.endsWith('.pfproj'));if(name)break;await new Promise(r=>setTimeout(r,120));}
 assert.ok(name);const bytes=await readFile(join(folder,name));assert.equal(strFromU8(unzipSync(bytes)['source.md']),text);
 report.checks={truthfulStatus:true,sourceIntact:true,editableBackup:true};report.backupSha256=createHash('sha256').update(bytes).digest('hex');report.browser=await browser.version();report.status='PASS';
} catch(e){report.status='FAIL';report.error=String(e.stack);process.exitCode=1;}finally{await browser.close();await writeFile(join(out,'result.json'),JSON.stringify(report,null,2));console.log(report.status,Object.keys(report.checks));}
