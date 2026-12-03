import assert from 'node:assert/strict';
import {readFile,writeFile,mkdir,readdir,mkdtemp,rm} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {tmpdir} from 'node:os';
import {join,resolve,basename} from 'node:path';
import {pathToFileURL} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {launch,setSource} from '../../../../tests/e2e/lib.mjs';
import {candidateSha256,distTreeSha256} from '../../../../scripts/fingerprint.mjs';

const dist=process.env.PF_INTEGRITY_DIST || 'dist';
const output=resolve(process.argv[2] || 'evidence/local15/integrity/safe-image');
await mkdir(output,{recursive:true});
const download=await mkdtemp(join(tmpdir(),'pf-rc13-safe-image-'));
const source='# Small embedded rasters\n\n![Seven](seven.svg)\n\n![Eight](eight.svg)';
const hash=v=>createHash('sha256').update(v).digest('hex');
const rasters=[];
for(const [size,name,attribute] of [[7,'seven','href'],[8,'eight','xlink:href']]){
  const bytes=await readFile(`fixtures/rc12/raster/${size}px.png`);
  const uri='data:image/png;base64,'+bytes.toString('base64');
  const svg=`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${size}" height="1"><image ${attribute}="${uri}" width="${size}" height="1"/></svg>`;
  const path=join(output,name+'.svg');
  await writeFile(path,svg);
  rasters.push({size,name,attribute,path,uri,svgSha256:hash(svg),pngSha256:hash(bytes),rgba:[55,size*9,120,255]});
}
async function downloadFile(extension){
  for(let n=0;n<100;n++){
    const file=(await readdir(download)).find(f=>f.endsWith(extension));
    if(file)return join(download,file);
    await delay(100);
  }
  throw Error('Missing export '+extension);
}
async function project(page){
  await page.setViewport({width:1440,height:1000});
  await page.goto(env.base+'/#/workspace');
  await page.waitForSelector('#editor',{visible:true});
  await page.waitForFunction(()=>document.querySelector('#src-hash')?.textContent?.includes('rev'));
}
async function images(root){
  const imgs=[...root.querySelectorAll('article img')];
  return Promise.all(imgs.map(async im=>{
    await im.decode();
    const xml=atob(im.src.split(',')[1]), el=new DOMParser().parseFromString(xml,'image/svg+xml').querySelector('image');
    const href=el.getAttribute('href')||el.getAttributeNS('http://www.w3.org/1999/xlink','href');
    const canvas=document.createElement('canvas');
    canvas.width=im.naturalWidth;canvas.height=im.naturalHeight;
    const cx=canvas.getContext('2d');cx.drawImage(im,0,0);
    return {width:im.naturalWidth,height:im.naturalHeight,href,rgba:[...cx.getImageData(0,0,1,1).data],alt:im.alt};
  }));
}
const expected=rasters.map(r=>({width:r.size,height:1,href:r.uri,rgba:r.rgba,alt:r.size===7?'Seven':'Eight'}));
async function fromPreview(page){
  await page.waitForFunction(()=>document.querySelector('#live-frame')?.contentDocument?.querySelectorAll('article img[src^="data:image/svg"]').length===2);
  const frame=await (await page.$('#live-frame')).contentFrame();
  return frame.$eval('body',images);
}
const env=await launch({dir:dist,port:4903});
const log={started:new Date().toISOString(),candidate:candidateSha256(),dist:distTreeSha256(dist),browser:await env.browser.version(),fixture:rasters.map(({size,name,attribute,svgSha256,pngSha256})=>({size,name,attribute,svgSha256,pngSha256})),source,results:{}};
let current;
try {
  current=await env.browser.createBrowserContext({downloadBehavior:{policy:'allow',downloadPath:download}});
  const first=await current.newPage();await project(first);
  await (await first.$('#file-assets')).uploadFile(...rasters.map(r=>r.path));
  await first.waitForFunction(()=>document.querySelectorAll('#asset-list img').length===2);
  await setSource(first,source);
  log.results.uploadPreview=await fromPreview(first);assert.deepEqual(log.results.uploadPreview,expected);
  await first.click('#src-menu-btn');await first.click('#src-menu [data-action=save-bundle]');
  const bundle=await downloadFile('.pfproj'), bytes=await readFile(bundle);log.project={bytes:bytes.length,sha256:hash(bytes)};
  await writeFile(join(output,'public-project.pfproj'),bytes);
  await current.close();
  current=await env.browser.createBrowserContext({downloadBehavior:{policy:'allow',downloadPath:download}});
  const second=await current.newPage();await project(second);
  await (await second.$('#file-open')).uploadFile(bundle);
  log.results.projectReopen=await fromPreview(second);assert.deepEqual(log.results.projectReopen,expected);
  assert.equal(await second.$eval('#editor',e=>e.value),source);
  await second.click('[data-action=publish]');await second.click('input[value=html-standalone]');
  if(await second.$('#pub-ack'))await second.click('#pub-ack');
  await second.waitForFunction(()=>!document.querySelector('#pub-go').disabled);
  await second.click('#pub-go');await second.waitForSelector('#publish-result:not([hidden])');
  if(await second.$('#pub-review-ack')){await second.click('#pub-review-ack');await second.click('#publish-result .btn-primary');}
  await second.waitForSelector('#publish-result.banner-ok');
  const file=await downloadFile('.html'), html=await readFile(file);log.html={bytes:html.length,sha256:hash(html)};
  await writeFile(join(output,'standalone.html'),html);
  const offline=await current.newPage();await offline.setOfflineMode(true);
  await offline.goto(pathToFileURL(file).href);
  log.results.offlineStandalone=await offline.$eval('body',images);assert.deepEqual(log.results.offlineStandalone,expected);
  log.status='PASS';
}catch(e){log.status='FAIL';log.reason=String(e.stack||e);console.error(log.reason);process.exitCode=1;}
finally{await env.close();await rm(download,{recursive:true,force:true});log.finished=new Date().toISOString();await writeFile(join(output,'result.json'),JSON.stringify(log,null,2)+'\n');}
console.log(log.status,Object.keys(log.results));
