import {checkStudioInteraction} from '../contract/studio-interaction.mjs';
import {sampleAssetTiming} from '../contract/asset-timing.mjs';
// Real Laravel handlers and Studio controls. Run local-journey.py for disposable fixtures.
import assert from 'node:assert/strict';
import {staffFlow} from './staff-flow.mjs';
import {observedPortal} from './runtime-identity.mjs';
import {isStagingRecipient} from './staging-recipient.mjs';
import {candidateSha256,distTreeSha256} from '../../../studio-source/scripts/fingerprint.mjs';
import {createHash, randomBytes, randomUUID} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {copyFile, mkdir, readFile, readdir, writeFile} from 'node:fs/promises';

const here=dirname(fileURLToPath(import.meta.url));
const app=resolve(here,'../../..'), studio=join(app,'studio-source');
const require=createRequire(join(studio,'package.json'));
const puppeteer=require('puppeteer-core');
const {unzipSync,strFromU8}=require('fflate');
const base=new URL(process.env.APP_URL).origin;
const local=process.env.PF_SMOKE_SCOPE==='loopback';
const output=resolve(process.env.PF_JOURNEY_OUTPUT);
const runId=randomUUID();
if(local) {
    assert.equal(new URL(base).hostname,'127.0.0.1');
    assert.ok(process.env.PF_DISPOSABLE_JOURNEY_DB);
} else {
    assert.equal(base,'https://ai-to-html.laravel.cloud');
    assert.equal(process.env.PF_SMOKE_SCOPE,'approved-staging');
    assert.ok(/^[a-f0-9]{40}$/.test(process.env.PF_APPROVED_COMMIT||''));
    assert.ok(process.env.PF_DEPLOYMENT_ID);
}
const seeded=local?'verified-'+runId+'@example.test':null;
const email=local?'registered-'+runId+'@example.test':process.env.PF_SMOKE_SYNTHETIC_EMAIL;
if(!local)assert.ok(isStagingRecipient(email),'Use a fresh synthetic paperforma.invalid address with the configured staging mail sandbox.');
const password='Pf!'+randomBytes(22).toString('hex')+'Z4';
const hash=b=>createHash('sha256').update(b).digest('hex');
const build=JSON.parse(await readFile(join(studio,'dist.build-manifest.json')));
const catalog=JSON.parse(await readFile(join(app,'bootstrap/studio-public.json')));
assert.equal(build.version,JSON.parse(await readFile(join(studio,'package.json'))).version);
assert.equal(catalog.version,build.version);
assert.equal(build.candidateSha256,candidateSha256(),'Rebuild Studio from current source first');
assert.equal(build.distTreeSha256,distTreeSha256(),'Studio distribution differs from its manifest');
const dl=join(output,'downloads');
await mkdir(dl,{recursive:true});
assert.ok(local,'Use this fixture runner only on loopback');
const results={
    schema:1,runId,portal:await observedPortal(),scope:local?'loopback':'staging',origin:base,commit:process.env.PF_APPROVED_COMMIT||null,
    deploymentId:process.env.PF_DEPLOYMENT_ID||null,startedAt:new Date().toISOString(),build,
    browser:null,steps:[],http:[],errors:[],screenshots:{},exports:{},status:'NOT_RUN',
};
const firefox=process.env.PF_JOURNEY_BROWSER==='firefox';
const browser=await puppeteer.launch(firefox
    ? {browser:'firefox',executablePath:process.env.PF_FIREFOX,headless:true,acceptInsecureCerts:local}
    : {executablePath:process.env.PF_CHROME,headless:true,
        args:['--no-sandbox','--disable-dev-shm-usage',...(local ? ['--allow-insecure-localhost'] : [])]});
async function pageFor(context) {
    const page=await context.newPage();
    await page.setViewport({width:1420,height:940});
    page.setDefaultTimeout(16000);
    page.on('pageerror',e=>results.errors.push(String(e.message).slice(0,250)));
    page.on('response',r=>{
        if(r.url().startsWith(base+'/')&&['/','/en','/login','/register','/logout','/account','/dashboard','/admin','/launch','/workspace/enter','/workspace/premium','/workspace/access','/studio/'].includes(new URL(r.url()).pathname)){
            results.http.push({ttfbMs:firefox ? null : r.timing()?.receiveHeadersStart ?? null,origin:r.request().headers()['origin'] || null,method:r.request().method(),path:new URL(r.url()).pathname,status:r.status()});
        }
    });
    return page;
}
function fixture(action,email,extra={}) {
    assert.ok(local);
    const ret=spawnSync('php',[join(here,'local-fixture.php')],{cwd:app,input:JSON.stringify({action,email,password,...extra}),encoding:'utf8'});
    if(ret.status!==0)throw Error('Disposable account fixture failed: '+(ret.stderr||'').split('\n')[0].slice(0,240));
    return JSON.parse(ret.stdout);
}
function observed(name,details={}) {results.steps.push({name,at:new Date().toISOString(),...details});}
async function screenshot(page,name) {
    const data=await page.screenshot({path:join(output,name+'.png')});
    results.screenshots[name+'.png']=hash(data);
}
async function navigate(page,click) {
    // A failed login can redirect to the same URL. Wait for a new document rather
    // than relying on a URL change or a particular engine's navigation event.
    const id=randomUUID();await page.evaluate(value=>{window.__pfJourneyDocument=value;},id);
    await click();
    await page.waitForFunction(value=>window.__pfJourneyDocument!==value && document.readyState!=='loading',{timeout:24000},id);
}
async function link(page,path) {
    const handle=await page.evaluateHandle(path=>{
        const links=[...document.querySelectorAll('a[href]')].filter(a=>a.getClientRects().length&&new URL(a.href).pathname===path);
        return links[0]||null;
    },path);
    assert.ok(handle.asElement(),'Visible link '+path+' on '+new URL(page.url()).pathname);
    await navigate(page,()=>handle.asElement().click());await handle.dispose();
}
async function submit(page,path) {
    const button=await page.evaluateHandle(path=>{
        const form=[...document.forms].find(f=>new URL(f.action).pathname===path);
        return form?.querySelector('button[type=submit],input[type=submit]') || form?.querySelector('button:not([type])') || null;
    },path);
    assert.ok(button.asElement(),'Submit control for '+path+' on '+new URL(page.url()).pathname);
    await navigate(page,()=>button.asElement().click());await button.dispose();
}
async function postUser(page,path,values){
    await page.waitForSelector('input[name=email]',{visible:true});
    for(const [key,value] of Object.entries(values)){
        const selector='input[name="'+key+'"]';await page.click(selector);await page.keyboard.down('Control');await page.keyboard.press('a');await page.keyboard.up('Control');await page.keyboard.press('Backspace');await page.type(selector,value);
        assert.ok(await page.$eval(selector,(input,expected)=>input.value===expected && input.validity.valid,value),'Input did not accept fixture for '+key);
    }
    await submit(page,path);
}
async function go(page,path) {
    const res=await page.goto(base+path,{waitUntil:'domcontentloaded'});return res?.status();
}
async function account(page) {
    const loc=new URL(page.url());
    assert.ok(['/account','/dashboard'].includes(loc.pathname),'Unexpected post-auth path '+loc.pathname);
    assert.equal(loc.origin,base);
    await page.waitForSelector('form[action$="/logout"]');
}
async function workspace(page,entry) {
    await page.click('a[href$="/workspace/premium#/workspace"]');
    // The mobile workspace opens on Preview. Select Source just as a phone user does.
    if(page.viewport()?.width===320){
        const source='button[data-mtab="left"]';
        await page.waitForSelector(source,{visible:true});
        await page.click(source);
    }
    await page.waitForSelector('#editor',{visible:true});
    assert.equal(new URL(page.url()).pathname,'/workspace/premium');
    const load=await page.evaluate(()=>{
        const entries=performance.getEntriesByType('resource').filter(e=>e.name.startsWith(location.origin+'/studio/'));
        const nav=performance.getEntriesByType('navigation')[0];
        return {resources:entries.length,transferredBytes:entries.reduce((n,e)=>n+e.transferSize,0),
            decodedBytes:entries.reduce((n,e)=>n+e.decodedBodySize,0),navigationTTFBMs:nav.responseStart-nav.requestStart,
            jsHeapBytes:performance.memory?.usedJSHeapSize ?? null,viewport:[innerWidth,innerHeight]};
    });
    observed(entry,load);
}
async function logout(page){
    await submit(page,'/logout');await go(page,'/account');
    assert.equal(new URL(page.url()).pathname,'/login');
}
async function downloaded(ext){
    for(let i=0;i<180;i++){
        const name=(await readdir(dl)).find(n=>n.endsWith(ext));
        if(name)return join(dl,name);
        await new Promise(r=>setTimeout(r,200));
    }
    throw Error('Missing browser download '+ext);
}
async function exerciseDocument(page,ctx){
    const marker='PFS-'+runId;
    const source='# PaperForma\n\n'+marker+'\n\n$x^2 + y^2 = z^2$\n\n| A | B |\n|---|---|\n| Data | -37 |';
    const reqs=[];
    const listen=r=>{if((r.method()!=='GET' && (!firefox && (r.postData()||'').includes(marker)))||r.url().includes(marker))results.errors.push('Document marker appeared in a request');if(r.url().startsWith('http'))reqs.push({origin:new URL(r.url()).origin,path:new URL(r.url()).pathname,method:r.method()});};
    page.on('request',listen);
    await page.type('#editor',source);
    const ready=()=>page.waitForFunction(m=>document.querySelector('#live-frame')?.contentDocument?.querySelector('article')?.textContent.includes(m),{timeout:60000},marker);
    await ready();observed('preview',{marker});
    await page.click('#save-status');await page.waitForSelector('#dlg-projects[open]');await page.click('#opt-localsave');
    await page.waitForFunction(()=>document.querySelector('#save-status').dataset.state==='saved');
    await page.keyboard.press('Escape');await screenshot(page,'studio');
    await page.keyboard.down('Control');await page.keyboard.press('s');await page.keyboard.up('Control');
    const project=await downloaded('.pfproj');
    assert.equal(strFromU8(unzipSync(await readFile(project))['source.md']),source);
    await copyFile(project,join(output,'normalized.pfproj'));
    await page.reload();await page.waitForSelector('#save-status',{visible:true});await page.click('#save-status');
    await page.waitForSelector('#proj-list li button');await page.click('#proj-list li button');await ready();
    assert.equal(await page.$eval('#editor',e=>e.value),source);
    observed('autosaveReload',{sourceSha256:hash(source)});
    await page.click('.ws-actions [data-action=publish]');await page.click('input[name=pub-kind][value=html-standalone]');
    if(await page.$('#pub-ack'))await page.click('#pub-ack');
    await page.click('#pub-go');await page.waitForSelector('#publish-result:not([hidden])',{timeout:90000});
    if(await page.$('#pub-review-ack')){await page.click('#pub-review-ack');await page.click('#publish-result .btn-primary');}
    const html=await downloaded('.html');await copyFile(html,join(output,'normalized.html'));const exported=await readFile(html);
    const inspect=await ctx.newPage();
    assert.ok(await inspect.evaluate((bytes,m)=>{
        const article=new DOMParser().parseFromString(bytes,'text/html').querySelector('article');
        return article && article.textContent.includes(m) && !!article.querySelector('.katex') && !!article.querySelector('table') && article.textContent.includes('-37');
    },exported.toString('utf8'),marker));
    await inspect.close();
    const fresh=await browser.createBrowserContext();const imported=await pageFor(fresh);await go(imported,'/login');await postUser(imported,'/login',{email:seeded,password});await workspace(imported,'restoreLogin');
    await imported.waitForSelector('#file-open');await (await imported.$('#file-open')).uploadFile(project);
    await imported.waitForFunction(src=>document.querySelector('#editor')?.value===src,{timeout:60000},source);
    await screenshot(imported,'restored');
    if (process.env.PF_PRIOR_JOURNEY) {
        const prior = JSON.parse(await readFile(join(process.env.PF_PRIOR_JOURNEY,'journey.json')));
        assert.equal(prior.scope,'loopback');assert.equal(prior.status,'PASS');
        assert.notEqual(prior.origin,base);assert.equal(new URL(prior.origin).hostname,'127.0.0.1');
        const file = join(process.env.PF_PRIOR_JOURNEY,'normalized.pfproj');
        assert.equal(hash(await readFile(file)),prior.exports.projectSha256);
        const other = await browser.createBrowserContext();
        try {
            const receiver = await pageFor(other);
            await go(receiver,'/login');await postUser(receiver,'/login',{email:seeded,password});
            await workspace(receiver,'migrationLogin');
            await (await receiver.$('#file-open')).uploadFile(file);
            const oldSource=strFromU8(unzipSync(await readFile(file))['source.md']);
            await receiver.waitForFunction(s=>document.querySelector('#editor')?.value===s,{timeout:60000},oldSource);
            observed('explicitOriginMigration',{from:prior.origin,to:base,projectSha256:prior.exports.projectSha256,sourceSha256:hash(oldSource)});
        } finally { await other.close(); }
    }
    await fresh.close();
    results.documentRequests=reqs;
    assert.ok(reqs.every(r=>r.method==='GET'&&r.origin===base&&(r.path.startsWith('/studio/')||['/workspace/premium','/favicon.ico','/workspace/access','/portal/paid-session.js','/portal/interaction-guard-v2.js','/portal/studio-access.css'].includes(r.path))),'Unexpected network request while editing');
    results.documentRequests=reqs;page.off('request',listen);
    results.exports={marker,sourceSha256:hash(source),projectSha256:hash(await readFile(project)),htmlSha256:hash(exported)};
    observed('htmlExport',{article:true,math:true,table:true});observed('freshProjectRestore',{sourceSha256:hash(source)});
}

let mainPage;
try {
    results.browser=await browser.version();
    const ctx=await browser.createBrowserContext({downloadBehavior:{policy:'allow',downloadPath:dl}});
    const p=await pageFor(ctx);mainPage=p;
    for(const [lang,home] of [['id','/'],['en','/en']]) {
        assert.equal(await go(p,home),200);await go(p,'/studio/');assert.equal(new URL(p.url()).pathname,'/login');observed('guestDenied-'+lang);
        assert.equal(await go(p,home),200);await link(p,'/login');
        const login=await p.evaluate(()=>({
            lang:document.documentElement.lang,heading:document.querySelector('h1,h2,[data-flux-heading]')?.textContent.trim(),
            fields:[...document.querySelectorAll('form input:not([type=hidden])')].map(x=>x.name),
            links:[...document.querySelectorAll('a[href]')].map(a=>new URL(a.href).pathname),text:document.body.innerText,
        }));
        assert.equal(login.lang,lang);assert.ok(login.fields.includes('email')&&login.fields.includes('password'));
        assert.ok(login.links.includes('/forgot-password')&&login.links.includes('/register'));
        assert.ok(!/passkey|continue with email/i.test(login.text));assert.match(login.text,lang==='id'?/kata sandi/i:/password/i);
        await screenshot(p,'login-'+lang);
        observed('loginForm-'+lang,{lang,heading:login.heading,fields:login.fields});
    }
    // Exercise the language control on a partially completed form; no credentials are submitted.
    await p.type('input[name=email]',email);await p.type('input[name=password]',password);
    await p.click('a[data-auth-language]');
    await p.waitForFunction(()=>document.documentElement.lang==='id' && /kata sandi/i.test(document.body.innerText));
    assert.equal(await p.$eval('input[name=email]',e=>e.value),email);
    assert.ok(await p.$eval('input[name=password]',(e,expected)=>e.value===expected,password));
    observed('languageSwitchKeepsForm',{locale:'id',emailPreserved:true,passwordPreserved:true});
    await go(p,'/');await link(p,'/register');await postUser(p,'/register',{name:'PaperForma QA',email,password,password_confirmation:password});
    await account(p);observed('registrationLanding',{path:new URL(p.url()).pathname});
    if(local){const row=fixture('read',email);assert.equal(row.verified,false);assert.equal(row.passwordIntact,true);assert.equal(row.premium,false);observed('unverifiedDatabase',row);}
    await screenshot(p,'registered');
    await go(p,'/studio/');assert.equal(new URL(p.url()).pathname,'/premium');observed('freeDenied');
    await go(p,'/account');await logout(p);observed('logoutEndsSession',{path:new URL(p.url()).pathname});
    await postUser(p,'/login',{email,password:password+'-wrong'});
    assert.equal(new URL(p.url()).pathname,'/login');let errorText=await p.$eval('body',b=>b.innerText);
    assert.match(errorText,/kredensial|tidak cocok|tidak valid|salah|do not match|incorrect/i);
    observed('wrongPasswordRejected');
    await postUser(p,'/login',{email,password});await account(p);
    if(local)assert.equal(fixture('read',email).verified,false);
    observed('loginAgain',{path:new URL(p.url()).pathname});await go(p,'/account');await logout(p);
    if(local) {
        const seededFacts=fixture('seed',seeded,{premium:true});
        assert.equal(seededFacts.adapterEnabled,process.env.PF_LEGACY_MODE==='enabled');
        await postUser(p,'/login',{email:seeded,password});await account(p);observed('verifiedLogin',{...seededFacts});
        await go(p,'/account');assert.equal(await p.$$eval('a[href$="/workspace/premium#/workspace"]',links=>links.length),1);
        await workspace(p,'premiumStudio');
        observed('studioInteraction',await checkStudioInteraction(p,firefox));
        if (!firefox) observed('staticAssetColdRepeatLoad',await sampleAssetTiming(p));
        await exerciseDocument(p,ctx);const code=await p.evaluate(async()=>(await fetch('/admin',{cache:'no-store'})).status);assert.equal(code,403);observed('ordinaryVerifiedAdminDenied',{status:code});
        const anon=await browser.createBrowserContext();const q=await pageFor(anon);await go(q,'/login');
        const csrf=await q.evaluate(async()=>{const response=await fetch('/login',{method:'POST',headers:{'Accept':'application/json','Content-Type':'application/x-www-form-urlencoded'},body:'email=unused%40example.test&password=invalid'});return response.status;});
        assert.equal(csrf,419);observed('csrfMissingToken',{status:csrf});
        await anon.close();
        // Different Premium logins in the same browser profile must not share the new autosaves.
        const second='second-'+runId+'@example.test';
        fixture('seed',second,{premium:true});
        const next=await pageFor(ctx);
        await go(next,'/account');await logout(next);
        // No focus, visibility or history event on the original window.
        await p.waitForFunction(() => {
            const lock = document.querySelector('#pf-access-dialog:modal');
            return lock?.querySelector('button:last-child')?.hidden;
        }, {polling: 100, timeout: 6000});
        observed('logoutLocksOtherStudioWindow');
        await postUser(next,'/login',{email:second,password});
        await go(next,'/account');await workspace(next,'secondAccount');
        await next.click('#save-status');await next.waitForSelector('#dlg-projects[open]');
        assert.equal(await next.$eval('#opt-localsave',el=>el.checked),false);
        await next.click('#opt-localsave');
        await next.waitForSelector('#proj-list li');
        assert.equal(await next.$$('#proj-list li button').then(nodes=>nodes.length),0);
        await p.bringToFront();
        await p.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true})));
        await p.waitForSelector('#pf-access-dialog[open]');
        assert.ok(await p.$eval('#pf-access-dialog button:last-child',el=>el.hidden));
        await next.bringToFront();
        await go(next,'/account');await logout(next);
        const free='free-'+runId+'@example.test';
        fixture('seed',free);
        await postUser(next,'/login',{email:free,password});
        const check=p.waitForResponse(r=>new URL(r.url()).pathname==='/workspace/access' && r.status()===403);
        await p.bringToFront();
        await p.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true})));
        await check;
        await p.waitForFunction(()=>document.querySelector('#pf-access-dialog[open] button:last-child')?.hidden);
        await next.bringToFront();
        await go(next,'/account');await logout(next);
        await postUser(next,'/login',{email:seeded,password});
        await p.bringToFront();
        await p.evaluate(()=>document.querySelector('#pf-access-dialog[open] button')?.click());
        await p.waitForSelector('#pf-access-dialog[open]',{hidden:true});
        assert.equal(hash(await p.$eval('#editor',el=>el.value)),results.exports.sourceSha256);
        observed('originalAccountResumesSameDraft');
        await next.close();
        observed('separateAccountStorageAndRestoredTab');
    }
    if(process.env.PF_LEGACY_MODE==='staff') await staffFlow({browser,pageFor,go,postUser,submit,workspace,fixture,observed,screenshot,base,password,runId});
    const inventory=[];
    for(const [name,entry] of Object.entries(catalog.files)){
        const response=await fetch(base+'/studio/'+name,{redirect:'error'});const bytes=Buffer.from(await response.arrayBuffer());
        assert.equal(response.status,200,name);
        assert.equal(hash(bytes),entry,name);
        assert.equal(response.headers.has('set-cookie'),false,name);
        const mime=response.headers.get('content-type') || '';
        const ext=name.split('.').at(-1);
        const allowed={js:/javascript/,css:/text\/css/,html:/text\/html/,svg:/image\/svg/,woff2:/woff2|octet-stream/,txt:/text\/plain/};
        assert.match(mime,allowed[ext],name);
        inventory.push({name,url:response.url,status:response.status,sha256:hash(bytes),bytes:bytes.length,mime:response.headers.get('content-type')});
    }
    await writeFile(join(output,'http-assets.json'),JSON.stringify(inventory,null,2)+'\n');
    observed('servedRelease',{files:inventory.length});assert.deepEqual(results.errors,[]);
    assert.equal((await observedPortal()).sha256,results.portal.sha256,'Portal changed during run');
    assert.equal(candidateSha256(),build.candidateSha256,'Studio source changed during run');
    assert.equal(distTreeSha256(),build.distTreeSha256,'Studio distribution changed during run');
    results.status='PASS';await ctx.close();
} catch(e){
    results.status='FAIL';results.error=String(e.stack||e).replaceAll(password,'[redacted]');process.exitCode=1;
    if(mainPage && !mainPage.isClosed()){
        try{
            results.lastForm=await mainPage.evaluate(()=>({path:location.pathname,fields:[...document.forms].flatMap(form=>[...form.elements].filter(el=>el.name && el.type!=='hidden').map(el=>({name:el.name,type:el.type,disabled:el.disabled,valid:el.validity?.valid}))),buttons:[...document.querySelectorAll('form button')].map(b=>({type:b.type,text:b.innerText.trim(),disabled:b.disabled}))}));
            await screenshot(mainPage,'failure');
        }catch { /* Preserve the original failed step if the browser closed. */ }
    }
}
finally{
    results.finishedAt=new Date().toISOString();
    await browser.close();await writeFile(join(output,'journey.json'),JSON.stringify(results,null,2)+'\n');
    console.log(results.status,results.steps.map(s=>s.name).join(', '),results.error||'');
}
