import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {webcrypto} from 'node:crypto';
import vm from 'node:vm';
import {execFileSync} from 'node:child_process';
import {fileURLToPath, pathToFileURL} from 'node:url';
const verifier = fileURLToPath(new URL('./original_dist.py', import.meta.url));
const path = execFileSync(process.env.PYTHON || 'python3', [verifier, ...process.argv.slice(2)], {encoding: 'utf8'}).trim();
const root = pathToFileURL(path + '/');
const code = await readFile(new URL('sw.js',root),'utf8');
const origin='https://fixture.invalid';
const listeners={}, stores=new Map(), denied=[];
const caches={
  async open(name){
    if(!stores.has(name)){
      const map=new Map();
      stores.set(name,{match:async key=>map.get(key)?.clone(),put:async(key,response)=>map.set(key,response.clone())});
    }
    return stores.get(name);
  },
  async delete(name){return stores.delete(name);},
  async match(key,options){return stores.get(options.cacheName)?.match(key);}
};
let guard=true,requests=0;
async function fetchAsset(url,options){
  requests++;
  const path=new URL(url).pathname.slice(1);
  if(guard && options.credentials==='omit'){denied.push(path);return new Response(null,{status:403});}
  return new Response(await readFile(new URL(path,root)));
}
const self={location:new URL(origin),clients:{matchAll:async()=>[]},addEventListener:(name,fn)=>listeners[name]=fn};
vm.runInNewContext(code,{self,URL,Response,crypto:webcrypto,caches,fetch:fetchAsset});
const lifecycle=type=>new Promise((resolve,reject)=>listeners[type]({waitUntil:p=>p.then(resolve,reject)}));
await assert.rejects(lifecycle('install'),/ASSET_MISMATCH/);
assert.ok(denied.length);
guard=false;
await lifecycle('install');
await lifecycle('activate');
guard=true;
const before=requests;
const response=await new Promise(resolve=>listeners.fetch({request:new Request(origin+'/index.html'),respondWith:resolve}));
assert.equal(response.status,200);
assert.deepEqual(Buffer.from(await response.arrayBuffer()),await readFile(new URL('index.html',root)));
assert.equal(requests,before);
console.log(JSON.stringify({runtime:process.version,fixture:'original service worker in VM with simulated CacheStorage and HTTP',strict_install:'ASSET_MISMATCH',anonymous_files_denied:denied.length,baseline_install:'completed',cached_index_http_status:response.status,network_calls_for_cached_index:requests-before}));
