import puppeteer from 'puppeteer-core';
import {writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
const [url,output]=process.argv.slice(2);
const browser=await puppeteer.launch({browser:'firefox',executablePath:process.env.PF_FIREFOX,headless:true,defaultViewport:null,args:['--width','1280','--height','900']});
try{
 await browser.installExtension(fileURLToPath(new URL('./firefox-zoom',import.meta.url)));
 const tab=await browser.newPage(); const rows=[];
 for(const path of ['/','/en']){
  await tab.goto(url+path);
  for(const f of [1,1.25,1.5,1.75,2,4]){
   await tab.evaluate(f=>{const h=document.documentElement;h.removeAttribute('data-applied-zoom');h.dataset.testZoom=String(f);document.dispatchEvent(new Event('pf-test-zoom'));},f);
   await tab.waitForFunction(()=>document.documentElement.dataset.appliedZoom);
   await tab.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
   rows.push(await tab.evaluate(()=>({lang:document.documentElement.lang,actual:Number(document.documentElement.dataset.appliedZoom),width:innerWidth,scroll:document.documentElement.scrollWidth,body:getComputedStyle(document.body).fontSize})));
   if(f===4)await tab.screenshot({path:output.replace('.json','-'+(path==='/'?'id':'en')+'.png')});
  }
 }
 writeFileSync(output,JSON.stringify({browser:await browser.version(),rows},null,2));
}finally{await browser.close();}
