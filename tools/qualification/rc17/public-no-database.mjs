// A public Studio must remain usable when Laravel cannot open its account DB.
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {readFile,writeFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {observedPortal} from './runtime-identity.mjs';
import {candidateSha256,distTreeSha256} from '../../../studio-source/scripts/fingerprint.mjs';
const app=resolve(dirname(fileURLToPath(import.meta.url)),'../../..');
assert.equal(process.env.DB_HOST,'127.0.0.1');assert.equal(process.env.DB_PORT,'1');
const origin=process.env.APP_URL;assert.equal(new URL(origin).hostname,'127.0.0.1');
const puppeteer=createRequire(join(app,'studio-source/package.json'))('puppeteer-core');
const browser=await puppeteer.launch({executablePath:process.env.PF_CHROME,args:['--no-sandbox','--disable-dev-shm-usage','--allow-insecure-localhost']});
const result={runId:randomUUID(),startedAt:new Date().toISOString(),origin,portal:await observedPortal(),build:JSON.parse(await readFile(join(app,'studio-source/dist.build-manifest.json'))),checks:[],served:[],errors:[],browser:await browser.version(),status:'NOT_RUN'};
const out=process.env.PF_JOURNEY_OUTPUT;
try {
    for(const [lang,path] of [['id','/'],['en','/en']]){
        const context=await browser.createBrowserContext();
        const page=await context.newPage();await page.setViewport({width:1420,height:950});
        page.on('pageerror',e=>result.errors.push(e.message));
        const home=await page.goto(origin+path);assert.equal(home.status(),200);
        assert.equal(await page.$eval('html',h=>h.lang),lang);
        const link=await page.waitForSelector('main a[href$="/studio/#/workspace"]',{visible:true});await link.click();
        await page.waitForSelector('#editor',{visible:true});
        const text='Public offline account DB '+lang+' '+result.runId;
        await page.type('#editor',text);
        await page.waitForFunction(value=>document.querySelector('#live-frame')?.contentDocument?.querySelector('article')?.textContent.includes(value),{timeout:60000},text);
        assert.equal(page.url(),origin+'/studio/#/workspace');
        await page.click('#save-status');await page.waitForSelector('#dlg-projects[open]');await page.click('#opt-localsave');
        await page.waitForFunction(()=>document.querySelector('#save-status').dataset.state==='saved');
        await page.keyboard.press('Escape');await page.reload();await page.waitForSelector('#save-status',{visible:true});
        await page.click('#save-status');await page.waitForSelector('#proj-list li button');await page.click('#proj-list li button');
        await page.waitForFunction(value=>document.querySelector('#editor')?.value===value && document.querySelector('#live-frame')?.contentDocument?.querySelector('article')?.textContent.includes(value),{timeout:60000},text);
        const screenshot=await page.screenshot({path:join(out,lang+'-recovered.png')});
        result.checks.push({lang,guestHomepage:home.status(),typedPreview:true,autosaveReload:true,sourceSha256:createHash('sha256').update(text).digest('hex'),screenshotSha256:createHash('sha256').update(screenshot).digest('hex'),workspace:page.url()});
        await context.close();
    }
    assert.equal(candidateSha256(),result.build.candidateSha256);assert.equal(distTreeSha256(),result.build.distTreeSha256);
    const catalog=JSON.parse(await readFile(join(app,'studio-source/http-manifest.json')));
    for(const [name,expected] of Object.entries(catalog.files)){
        const url=origin+'/studio/'+name;const res=await fetch(url,{redirect:'error'});
        const body=Buffer.from(await res.arrayBuffer());const sha256=createHash('sha256').update(body).digest('hex');
        assert.equal(res.status,200);assert.equal(res.headers.get('set-cookie'),null);assert.equal(sha256,expected.sha256);
        result.served.push({name,status:res.status,sha256});
    }
    assert.equal((await observedPortal()).sha256,result.portal.sha256);
    assert.deepEqual(result.errors,[]);result.status='PASS';
}catch(error){result.status='FAIL';result.error=String(error.stack);process.exitCode=1;}
finally{result.finishedAt=new Date().toISOString();await browser.close();await writeFile(join(out,'public-no-database.json'),JSON.stringify(result,null,2)+'\n');console.log(result.status,result.served.length);}
