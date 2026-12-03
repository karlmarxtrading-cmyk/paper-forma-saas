import {createHash} from 'node:crypto';
import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {platform,release} from 'node:os';
import puppeteer from 'puppeteer-core';
import {startServer} from '../../scripts/serve-dist.mjs';
import {findChromium} from '../../scripts/browser-path.mjs';
import {treeHash} from '../../scripts/fingerprint.mjs';

const out=resolve('evidence/homepage'), baseline=process.env.PF_BASELINE_DIST;
const shotDir=join(out,'screens'); mkdirSync(shotDir,{recursive:true});
const hash=data=>createHash('sha256').update(data).digest('hex');
const identity=JSON.parse(readFileSync('dist.build-manifest.json'));
const report={...identity,os:platform()+' '+release(),observedAt:new Date().toISOString(),rows:[],screens:[],zoom:[],spacing:[],resize:[],keyboard:[],themes:[],actions:[],axe:[],errors:[]};
const save=()=>writeFileSync(join(out,'observations.json'),JSON.stringify(report,null,2));
const browser=await puppeteer.launch({executablePath:findChromium(),headless:true,defaultViewport:null,args:['--no-sandbox','--disable-dev-shm-usage','--window-size=1280,900']});
report.browser=await browser.version();
const servers=[];
async function serve(dir){const server=await startServer(dir,0);servers.push(server);return 'http://127.0.0.1:'+server.address().port;}
async function ready(p,url){await p.goto(url);await p.waitForFunction(()=>document.querySelector('.hero-sub')?.textContent.length>5 && document.querySelector('[data-offline-action]'));await p.evaluate(()=>document.fonts.ready);}
async function prefs(p,l,t){await p.select('#pref-lang-l',l);await p.select('#pref-theme-l',t);await p.waitForFunction(lang=>document.documentElement.lang===lang,{},l);}
async function cards(p){await p.$eval('#formats',e=>e.scrollIntoView());await p.waitForSelector('.fmt-card');await p.evaluate(()=>window.scrollTo(0,0));}
function observe(){
  const visible=e=>e.getClientRects().length&&!e.closest('[hidden],.sr-only');
  const controls=[...document.querySelectorAll('#view-landing :is(a,button,select)')].filter(visible);
  const byRole={h1:'#hero-title',h2:'#view-landing h2',h3:'#view-landing h3',lead:'.hero-sub',body:'.io-list li,.steps-list p,.privacy dd',navigation:'.site-nav .btn-quiet',cta:'.hero-actions .btn-primary',label:'.prefs select',hint:'.landing .hint',caption:'.hero-proof figcaption',meta:'.fmt-card .meta',foot:'.site-footer',action:'.fmt-card button,[data-offline-action]',brand:'.site-header .brand'};
  const rgb=s=>s.match(/[\d.]+/g)?.map(Number);
  function back(e){for(let n=e;n;n=n.parentElement){const c=rgb(getComputedStyle(n).backgroundColor);if(c&&c.length>=3&&(c.length===3||c[3]===1))return c;}return [255,255,255];}
  function ratio(a,b){const lum=c=>c.slice(0,3).map(v=>v/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4).reduce((s,v,i)=>s+v*[.2126,.7152,.0722][i],0);const x=lum(a),y=lum(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05);}
  const roles={};
  for(const [role,sel] of Object.entries(byRole))roles[role]=[...document.querySelectorAll('#view-landing :is('+sel+')')].filter(visible).map(e=>{const s=getComputedStyle(e);return {text:e.textContent.trim().slice(0,55),size:parseFloat(s.fontSize),line:s.lineHeight,weight:s.fontWeight,font:s.fontFamily,color:s.color,background:back(e),contrast:ratio(rgb(s.color),back(e))};});
  const width=document.documentElement.clientWidth;
  const boxes=controls.map(e=>{const r=e.getBoundingClientRect(),s=getComputedStyle(e);return {name:e.getAttribute('aria-label')||e.textContent.trim(),x:r.x,y:r.y,w:r.width,h:r.height,outline:s.outlineStyle,edge:e.matches('.btn-secondary,select')?ratio(rgb(s.borderTopColor),back(e)):null};});
  const collisions=boxes.flatMap((a,i)=>boxes.slice(i+1).filter(b=>Math.min(a.x+a.w,b.x+b.w)-Math.max(a.x,b.x)>1&&Math.min(a.y+a.h,b.y+b.h)-Math.max(a.y,b.y)>1).map(b=>[a.name,b.name]));
  const clipped=[];
  for(const e of document.querySelectorAll('#view-landing *')){if(!visible(e)||e.matches('iframe,svg,svg *,option')||e.classList.contains('sr-only'))continue;
    const bounds=e.getBoundingClientRect();if(bounds.x< -1||bounds.right>width+1 || e.clientWidth&&e.scrollWidth>e.clientWidth+2 && getComputedStyle(e).display!=='inline')clipped.push(e.tagName+'.'+e.className);
  }
  return {lang:document.documentElement.lang,theme:document.documentElement.dataset.theme,width,root:parseFloat(getComputedStyle(document.documentElement).fontSize),scroll:document.documentElement.scrollWidth,clipped,collisions,roles,boxes,headings:[...document.querySelectorAll('#view-landing :is(h1,h2,h3)')].map(e=>[e.tagName,e.textContent]),spacingValues:(()=>{const s=getComputedStyle(document.querySelector('.hero-sub'));return {letter:s.letterSpacing,word:s.wordSpacing,line:s.lineHeight,paragraph:s.marginBottom,size:s.fontSize};})(),dpr:devicePixelRatio};
}
async function snap(p,name,section){await p.$eval(section,e=>e.scrollIntoView({block:'start'}));await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));const data=await p.screenshot({path:join(shotDir,name+'.png')});report.screens.push({name,section,sha256:hash(data)});}
async function attempt(label,fn){try{await fn();}catch(e){report.errors.push({label,error:String(e)});}save();}
try{
 const url=await serve('dist');
 for(const [phase,site] of [...(baseline?[['before',await serve(baseline)]]:[]),['after',url]]){
  if(phase==='before')report.baselineDist=treeHash(['dist'],resolve(baseline,'..')).sha256;
  const p=await browser.newPage();await ready(p,site);
  for(const width of (phase==='before'?[390,1440]:[320,360,390,430,768,1024,1280,1440])){
   await p.setViewport({width,height:900});
   for(const lang of ['id','en'])for(const theme of ['light','dark']){
    await prefs(p,lang,theme);await cards(p);report.rows.push({phase,...await p.evaluate(observe)});
    if((width===390||width===1440)&&((lang==='id'&&theme==='light')||(lang==='en'&&theme==='dark'))){
     for(const [label,selector] of [['hero','.hero'],['formats','#formats'],['footer','.site-footer']])await snap(p,[phase,width,lang,theme,label].join('-'),selector);
    }
   }save();
  }
  await p.close();
 }
 const p=await browser.newPage();p.on('dialog',d=>d.accept());await p.setViewport({width:1280,height:900});await ready(p,url);await cards(p);
 for(const lang of ['id','en'])for(const t of ['light','dark']){
  await prefs(p,lang,t);
  await attempt('spacing',async()=>{await p.setViewport({width:320,height:850});const tag=await p.addStyleTag({content:'#view-landing *{line-height:1.5!important;letter-spacing:.12em!important;word-spacing:.16em!important}#view-landing p{margin-bottom:2em!important}'});
   report.spacing.push(await p.evaluate(observe));await tag.evaluate(e=>e.remove());});
  await attempt('font preference',async()=>{await p.setViewport({width:1280,height:900});const c=await p.createCDPSession();await c.send('Page.setFontSizes',{fontSizes:{standard:32}});report.resize.push(await p.evaluate(observe));await c.send('Page.setFontSizes',{fontSizes:{standard:16}});await c.detach();});
 }
 await attempt('Firefox native tab zoom',async()=>{
  const firefox=await puppeteer.launch({browser:'firefox',executablePath:process.env.PF_FIREFOX,headless:true,defaultViewport:null,args:['--width','1280','--height','900']});
  try{
   await firefox.installExtension(resolve('tests/homepage/firefox-zoom'));
   const tab=await firefox.newPage();await ready(tab,url);await cards(tab);report.zoomBrowser=await firefox.version();
   for(const factor of [1,1.25,1.5,1.75,2,4]){
    await tab.evaluate(f=>{const h=document.documentElement;h.removeAttribute('data-applied-zoom');h.dataset.testZoom=String(f);document.dispatchEvent(new Event('pf-test-zoom'));},factor);
    await tab.waitForFunction(()=>document.documentElement.dataset.appliedZoom);
    await tab.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    report.zoom.push({requested:factor,actual:Number(await tab.$eval('html',e=>e.dataset.appliedZoom)),...await tab.evaluate(observe)});
    if(factor===4)await snap(tab,'firefox-native-400','h1');
   }
  }finally{await firefox.close();}
 });
 for(const system of ['dark','light']){await p.emulateMediaFeatures([{name:'prefers-color-scheme',value:system}]);await prefs(p,'en','system');await ready(p,url);report.themes.push({system,lang:await p.$eval('html',e=>e.lang),actual:await p.$eval('html',e=>e.dataset.theme),pref:await p.$eval('#pref-theme-l',e=>e.value)});}
 await p.setViewport({width:1280,height:900});await cards(p);
 for(const lang of ['id','en']){await prefs(p,lang,'light');const guide=await p.$eval('.site-nav a[data-i18n]',e=>e.href);const g=await browser.newPage();await g.goto(guide);report.actions.push({action:'guide',lang,actual:await g.$eval('html',e=>e.lang),h1:await g.$eval('h1',e=>e.textContent)});await g.close();}
 await attempt('keyboard',async()=>{await ready(p,url);await cards(p);await p.evaluate(()=>{document.activeElement.blur();scrollTo(0,0);});await p.keyboard.press('Tab');report.keyboard.push({key:'Tab',active:await p.evaluate(()=>document.activeElement.className)});await p.keyboard.press('Enter');report.keyboard.push({key:'skip',active:await p.evaluate(()=>document.activeElement.id)});
  for(const selector of ['.hero-actions [data-action=open-workspace]','#view-workspace .brand']){await p.focus(selector);await p.keyboard.press('Enter');await p.waitForFunction(()=>document.activeElement.id==='doc-title'||document.activeElement.id==='hero-title');report.keyboard.push({key:selector,active:await p.evaluate(()=>document.activeElement.id)});}
 });
 for(const theme of ['light','dark'])await attempt('axe '+theme,async()=>{await ready(p,url);await prefs(p,'en',theme);await cards(p);await p.evaluate(readFileSync('node_modules/axe-core/axe.min.js','utf8'));const result=await p.evaluate(()=>axe.run('#view-landing',{iframes:false,runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21aa','wcag22aa']}}));report.axe.push({theme,violations:result.violations.map(v=>({id:v.id,nodes:v.nodes.map(n=>n.target)})),incomplete:result.incomplete.map(v=>v.id)});});
 await attempt('homepage and studio guard', async()=>{await ready(p,url);const detect=()=>{const e=new KeyboardEvent('keydown',{key:'p',ctrlKey:true,bubbles:true,cancelable:true});document.body.dispatchEvent(e);return e.defaultPrevented;};report.homeGuard=await p.evaluate(detect);await p.click('.hero-actions [data-action=open-workspace]');report.studioGuard=await p.evaluate(detect);});
 await attempt('selection and copy',async()=>{
  await ready(p,url);report.reading=await p.evaluate(()=>{const title=document.querySelector('#hero-title'),range=document.createRange();range.selectNodeContents(title);const selection=getSelection();selection.removeAllRanges();selection.addRange(range);const menu=new MouseEvent('contextmenu',{bubbles:true,cancelable:true});return {selectable:getComputedStyle(title).userSelect!=='none'&&String(selection)===title.textContent,context:title.dispatchEvent(menu),text:title.textContent};});
  const ctx=browser.defaultBrowserContext();await ctx.overridePermissions(url,['clipboard-read','clipboard-write']);await p.keyboard.down('Control');await p.keyboard.press('c');await p.keyboard.up('Control');report.reading.copied=(await p.evaluate(()=>navigator.clipboard.readText()))===report.reading.text;
  await p.click('.hero-actions [data-action=open-workspace]');report.reading.studioEditor=await p.$eval('#editor',e=>getComputedStyle(e).userSelect!=='none'&&e.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true})));});
 await attempt('tab sequence',async()=>{await ready(p,url);await cards(p);await p.evaluate(()=>{document.activeElement.blur();scrollTo(0,0);});report.tabOrder=[];
  for(let i=0;i<120;i++){await p.keyboard.press('Tab');const item=await p.evaluate(()=>{const e=document.activeElement;if(!e?.matches('#view-landing :is(button,a,select)'))return null;const r=e.getBoundingClientRect(),s=getComputedStyle(e);
    return {text:e.id||e.ariaLabel||e.textContent,visible:r.bottom>0&&r.top<innerHeight&&e.contains(document.elementFromPoint(r.x+r.width/2,Math.max(0,Math.min(innerHeight-1,r.y+r.height/2)))),focus:e.matches(':focus-visible')&&s.outlineStyle!=='none'};});if(item)report.tabOrder.push(item);if(await p.evaluate(()=>document.activeElement.matches('.site-footer a')))break;}
 });
 for(const t of ['light','dark'])await attempt('control states '+t,async()=>{await prefs(p,'en',t);report.contrastStates??=[];const target='.hero-actions .btn-primary';
  await p.focus(target);await p.keyboard.press('Tab');await p.keyboard.down('Shift');await p.keyboard.press('Tab');await p.keyboard.up('Shift');
  for(const state of ['focus','hover']){if(state==='hover')await p.hover(target);
   const sample=await p.$eval(target,(e,state)=>{const s=getComputedStyle(e);let bg=s.backgroundColor,fg=s.color;if(state==='focus'){fg=s.outlineColor;bg=getComputedStyle(document.body).backgroundColor;}
    function lum(color){const v=color.match(/[0-9.]+/g).slice(0,3).map(Number).map(x=>x/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4);return v[0]*.2126+v[1]*.7152+v[2]*.0722;}
    const a=lum(bg),b=lum(fg);return {fg,bg,ratio:(Math.max(a,b)+.05)/(Math.min(a,b)+.05),outline:s.outlineStyle};},state);report.contrastStates.push({theme:t,state,...sample});}
 });
 for(const action of ['sample','template'])await attempt(action,async()=>{await ready(p,url);await cards(p);await p.click(action==='sample'?'.hero-actions [data-action=sample]':'.fmt-card button');await p.waitForSelector('#view-workspace:not([hidden])');report.actions.push({action,route:await p.evaluate(()=>location.hash),sourceLength:await p.$eval('#editor',e=>e.value.length)});});
 await p.close();
}finally{save();await browser.close();for(const s of servers)s.close();}
