import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {readFileSync,writeFileSync,mkdirSync,mkdtempSync,rmSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import puppeteer from 'puppeteer-core';
import {exerciseDocument} from '../offline/workflow.mjs';
import {findChromium} from '../../scripts/browser-path.mjs';
import {startServer} from '../../scripts/serve-dist.mjs';
const out=resolve('evidence/homepage');
const result={...JSON.parse(readFileSync('dist.build-manifest.json')),cases:[]};
const sha=data=>createHash('sha256').update(data).digest('hex');
for(const [phase,dir] of [['before',process.env.PF_BASELINE_DIST],['after','dist']]){
 if(!dir)continue;
 const folder=join(out,phase),tmp=mkdtempSync(join(tmpdir(),'paperforma-doc-'));
 mkdirSync(folder,{recursive:true});
 const server=await startServer(dir,0),browser=await puppeteer.launch({executablePath:findChromium(),args:['--no-sandbox','--disable-dev-shm-usage']});
 const row={phase,browser:await browser.version(),checks:{},details:{}};
 try{const page=await browser.newPage();await page.goto('http://127.0.0.1:'+server.address().port+'/#/workspace');await page.waitForFunction(()=>document.querySelector('#src-hash')?.textContent.includes('rev'));
  await exerciseDocument({browser,page,root:tmp,out:folder,report:row,phase:()=>{}});
 }catch(e){row.error=String(e);}finally{
  for(const name of ['offline-synthetic.pdf','synthetic-book.pdf']){
   const path=join(folder,name);if(!existsSync(path))continue;
   const contents=execFileSync('pdftotext',['-layout',path,'-']);writeFileSync(path+'.txt',contents);
   (row.readback??=[]).push({name,bytesSha256:sha(readFileSync(path)),textSha256:sha(contents),pages:Number(execFileSync('pdfinfo',[path],{encoding:'utf8'}).match(/^Pages:\s+(\d+)/m)[1])});
  }
  result.cases.push(row);writeFileSync(join(out,'documents.json'),JSON.stringify(result,null,2));
  await browser.close();server.close();rmSync(tmp,{recursive:true,force:true});
 }
}
