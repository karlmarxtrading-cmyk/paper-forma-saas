// Run from the project root on a production build. Inspect actual CSS bounds,
// pointer hit testing, anchored navigation and first/last sheets after resize.
import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {launch} from './lib.mjs';

const folder=process.env.PF_VIEWER_OUTPUT || 'evidence/rc15-work/viewer-scale';
await mkdir(folder,{recursive:true});
const env=await launch({dir:process.env.PF_VIEWER_DIST || 'dist',port:4979});
const source='# Scale and navigation\n\n[Go to the final section](#finish)\n\n' +
  Array.from({length:90},(_,i)=>'Paper '+(i+1)+'. '+('Longer paragraph with ordinary words. '.repeat(10))).join('\n\n') +
  '\n\n## Finish\n\nLAST-VIEWER-SENTINEL';
const result={browser:await env.browser.version(),rows:[]};
try{
  const page=await env.browser.newPage();await page.setViewport({width:1440,height:960});
  await page.goto(env.base+'/#/workspace');await page.waitForSelector('#editor',{visible:true});
  await page.$eval('#editor',(ed,src)=>{ed.value=src;ed.dispatchEvent(new Event('input',{bubbles:true}));},source);
  await page.waitForFunction(()=>document.querySelector('#live-frame')?.contentDocument?.querySelector('article')?.textContent.includes('LAST-VIEWER-SENTINEL'),{polling:100});
  // Hide the panel at verified completion (as when switching editor tabs).
  // The resize observer must still fit it after its first visible layout.
  await page.evaluate(()=>window.addEventListener('message',e=>{
    const frame=document.querySelector('#p-pages iframe');
    if(e.origin!==location.origin || e.source!==frame?.contentWindow || e.data?.type!=='pf-print-result')return;
    const hidden=document.createElement('style');
    hidden.id='viewer-test-hidden-panel';
    hidden.textContent='#p-pages{display:none!important}';
    document.head.appendChild(hidden);
  },true));
  await page.click('#t-checks');await page.click('#p-checks .layout-btn');
  await page.waitForFunction(()=>document.querySelector('#p-pages iframe')?.getAttribute('aria-hidden')===null&&document.querySelector('#p-pages iframe')?.tabIndex===0,{polling:100,timeout:120000});
  const iframe=await page.$('#p-pages iframe'),viewer=await iframe.contentFrame();
  result.initiallyHidden=await iframe.evaluate(e=>e.clientWidth===0&&!!document.getElementById('viewer-test-hidden-panel'));
  assert.equal(result.initiallyHidden,true);
  await page.$eval('#viewer-test-hidden-panel',node=>node.remove());
  for(const width of [1100,520,320,240,200]){
    await iframe.evaluate((e,w)=>{e.style.width=w+'px';},width);
    await viewer.waitForFunction(()=>{
      const page=document.querySelector('.pagedjs_page'),fit=Math.min(1,Math.max(.3,(frameElement.clientWidth-32)/page.offsetWidth));
      return Math.abs(page.getBoundingClientRect().width / page.offsetWidth-fit)<0.001;
    },{polling:50,timeout:5000});
    const row=await viewer.evaluate(async()=>{
      const pages=[...document.querySelectorAll('.pagedjs_page')],first=pages[0],last=pages.at(-1);
      const animate=()=>new Promise(resolve=>requestAnimationFrame(resolve));
      const link=[...document.querySelectorAll('a[href]')].find(a=>a.textContent.includes('Go to the final section'));
      link.scrollIntoView({block:'center',inline:'center'});await animate();
      const b=link.getClientRects()[0];const hit=document.elementFromPoint(b.left+2,b.top+b.height/2)?.closest('a')===link;
      link.focus();link.click();await animate();
      const target=document.getElementById(link.hash.slice(1)),r=target.getBoundingClientRect();
      const targetVisible=r.top<innerHeight+2&&r.bottom>=-2;
      last.scrollIntoView({block:'end',inline:'center'});await animate();
      const final=last.getBoundingClientRect(),x=Math.max(1,Math.min(innerWidth-1,final.left+final.width/2)),y=Math.max(1,Math.min(innerHeight-1,final.top+final.height/2));
      return {width:innerWidth,scale:first.getBoundingClientRect().width/first.offsetWidth,expected:Math.min(1,Math.max(.3,(frameElement.clientWidth-32)/first.offsetWidth)),
        scrollHeight:document.scrollingElement.scrollHeight,overflow:document.scrollingElement.scrollWidth-innerWidth,count:pages.length,hit,
        targetHash:location.hash===link.hash,targetVisible,hitLast:document.elementFromPoint(x,y)?.closest('.pagedjs_page')===last,
        lastText:last.textContent.includes('LAST-VIEWER-SENTINEL')};
    });
    result.rows.push(row);
    assert.ok([row.hit,row.targetHash,row.targetVisible,row.hitLast,row.lastText].every(Boolean),JSON.stringify(row));
    assert.ok(Math.abs(row.scale-row.expected)<.001);assert.ok(row.count>=2);
    if(width>=240)assert.equal(row.overflow,0);
    else assert.ok(row.overflow<=Math.ceil(794*.3)-200+1);
  }
  result.status='PASS';
}finally{await env.close();await writeFile(join(folder,'result.json'),JSON.stringify(result,null,2)+'\n');}
