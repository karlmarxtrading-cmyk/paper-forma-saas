import {mkdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {launch,page} from '../../../tests/e2e/lib.mjs';
import {candidateSha256,distTreeSha256} from '../../../scripts/fingerprint.mjs';

const screenshotDir=process.env.PF_REVIEW_IMAGES;
if (screenshotDir) mkdirSync(screenshotDir,{recursive:true});
const src='# PaperForma\n\nFungsi kuadrat $f(x)=x^2+1$.\n\n| x | f(x) |\n|---|---|\n| 2 | 5 |\n\n## Penutup';
const env=await launch({dir:'dist',port:4397});
const observed=[];
try {
  for(const [width,height,lang] of [[390,844,'id'],[1366,900,'en']]) {
    const p=await page(env,{width,height,lang});
    await p.goto(env.base+'/#/workspace');
    await p.waitForSelector('#editor');
    if(width===390)await p.click('[data-mtab=left]');
    await p.waitForSelector('#editor',{visible:true});
    await p.$eval('#editor',(el,input)=>{el.value=input;el.dispatchEvent(new Event('input',{bubbles:true}));},src);
    if(width===390)await p.click('[data-mtab=center]');
    await p.waitForFunction(()=>document.querySelector('#live-frame')?.contentDocument?.body?.textContent.includes('Penutup'),{polling:100,timeout:30000});
    if(screenshotDir)await p.screenshot({path:join(screenshotDir,'doc-'+width+'.png')});
    const rec=await p.evaluate(()=>({width:innerWidth,height:innerHeight,scrollWidth:document.documentElement.scrollWidth,docLang:document.querySelector('#live-frame').contentDocument.documentElement.lang,uiLang:document.documentElement.lang}));
    await p.click('#t-pages');
    await p.waitForFunction(()=>document.querySelector('#p-pages iframe')?.contentDocument?.querySelector('.pagedjs_page'),{polling:100,timeout:30000});
    await p.waitForFunction(()=>{const b=document.querySelector('#p-pages iframe')?.getBoundingClientRect();return b?.width>100&&b?.height>100;},{polling:120,timeout:30000});
    await p.waitForFunction(()=>document.querySelector('#p-pages iframe')?.contentDocument?.querySelector('style[data-pf-viewport]') && /(?:lintasan|passes)/.test(document.querySelector('#render-state')?.textContent||''),{polling:100,timeout:30000});
    if(screenshotDir)await p.screenshot({path:join(screenshotDir,'pages-'+width+'.png')});
    Object.assign(rec,await p.evaluate(()=>{
      const frame=document.querySelector('#p-pages iframe');
      return {status:document.querySelector('#render-state').textContent, paperWidth:Math.round(frame.contentDocument.querySelector('.pagedjs_page').getBoundingClientRect().width), pages:frame.contentDocument.querySelectorAll('.pagedjs_page').length,
        frameWidth:Math.round(frame.getBoundingClientRect().width),
        paneWidth:document.querySelector('#p-pages').clientWidth,
        finalHeading:frame.contentDocument.body.textContent.includes('Penutup')};
    }));
    observed.push(rec);await p.close();
  }
  const out={candidateSha256:candidateSha256(),distTreeSha256:distTreeSha256(),engine:await env.browser.version(),observed,pass:observed.every(r=>r.width===r.scrollWidth && r.pages>0 && r.finalHeading && r.frameWidth<=r.paneWidth && r.paperWidth<=r.paneWidth && r.paperWidth>200)};
  writeFileSync('evidence/local15/responsive/measurements.json',JSON.stringify(out,null,2)+'\n');
  console.log(JSON.stringify(out));if(!out.pass)process.exitCode=1;
}finally{await env.close();}
