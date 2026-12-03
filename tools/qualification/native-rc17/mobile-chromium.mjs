import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir,mkdtemp,readFile,readdir,rm,writeFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {startServer} from '../../../studio-source/scripts/serve-dist.mjs';

const core=resolve('studio-source'), out=resolve(process.env.PF_OBSERVED || 'observed/mobile-chromium');
const require=createRequire(join(core,'package.json'));
const puppeteer=require('puppeteer-core'), {unzipSync,strFromU8}=require('fflate');
const tmp=await mkdtemp(join(tmpdir(),'pf-mobile-review-')), downloads=join(tmp,'downloads');
await Promise.all([mkdir(downloads),mkdir(out,{recursive:true})]);
const server=await startServer(join(core,'dist'),0);
const base='http://127.0.0.1:'+server.address().port+'/studio/#/workspace';
const source='PaperForma Mobile 314159\n\nLocal document with café, Δ, and 271828.';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const result={method:'Desktop Chromium mobile viewport and touchscreen emulation; browser shutdown and restart using the same disk profile. Separate disk profile for file import.',candidate:JSON.parse(await readFile(join(core,'dist.build-manifest.json'))),commit:process.env.GITHUB_SHA,runId:process.env.GITHUB_RUN_ID,sourceSha256:sha(source),checks:{},status:'NOT_RUN'};
let browser;
async function open(profile){
 browser=await puppeteer.launch({executablePath:process.env.PF_CHROME,userDataDir:join(tmp,profile),args:['--no-sandbox','--disable-dev-shm-usage']});
 result.browser=await browser.version();
 const page=await browser.newPage();
 await page.setViewport({width:390,height:844,deviceScaleFactor:2,isMobile:true,hasTouch:true});
 const session=await page.createCDPSession();
 await session.send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:downloads});
 await page.goto(base);await ready(page);return page;
}
async function ready(page){await page.waitForFunction(()=>/rev \d+/.test(document.querySelector('#src-hash')?.textContent||''));}
async function verifyText(page){
 await page.waitForFunction(s=>document.querySelector('#editor')?.value===s,{timeout:45000},source);
 await page.waitForFunction(()=>document.querySelector('#live-frame')?.contentDocument?.body?.textContent.includes('271828'),{timeout:45000});
}
async function reopenProject(page){
 await page.tap('#save-status');await page.waitForSelector('#dlg-projects[open]');
 await page.tap('#proj-list li button');await verifyText(page);
}
try{
 let page=await open('same-profile');
 await page.tap('[data-mtab="left"]');await page.waitForSelector('#editor',{visible:true});
 await page.tap('#editor');await page.keyboard.type(source);await verifyText(page);result.checks.typedPreview=true;
 await page.tap('#save-status');await page.waitForSelector('#dlg-projects[open]');
 await page.tap('#opt-localsave');await page.waitForFunction(()=>document.querySelector('#save-status')?.dataset.state==='saved');
 await page.screenshot({path:join(out,'autosave.png')});result.checks.optedInAndSaved=true;
 await page.tap('#dlg-projects button[value=ok]');
 await page.tap('#src-menu-btn');await page.tap('#src-menu [data-action=save-bundle]');
 let file;
 for(let i=0;i<120;i++){file=(await readdir(downloads)).find(name=>name.endsWith('.pfproj'));if(file)break;await delay(100);}
 assert.ok(file,'Expected completed editable-project download');
 const bundle=await readFile(join(downloads,file));assert.equal(strFromU8(unzipSync(bundle)['source.md']),source);
 result.bundleSha256=sha(bundle);result.checks.projectDownload=true;await writeFile(join(out,'synthetic.pfproj'),bundle);
 await page.reload();await ready(page);await reopenProject(page);result.checks.reloadFromProjectList=true;
 await browser.close();browser=null;page=await open('same-profile');await reopenProject(page);result.checks.afterBrowserRestart=true;
 await browser.close();browser=null;page=await open('fresh-profile');
 await (await page.$('#file-open')).uploadFile(join(downloads,file));await verifyText(page);
 await page.screenshot({path:join(out,'fresh-profile-import.png')});result.checks.freshProfileFileRestore=true;result.status='PASS';
} catch(error){result.status='FAIL';result.error=String(error.stack);process.exitCode=1;}
finally{if(browser)await browser.close();server.close();await rm(tmp,{force:true,recursive:true});await writeFile(join(out,'mobile.json'),JSON.stringify(result,null,2));console.log(result.status,result.checks,result.error||'');}
