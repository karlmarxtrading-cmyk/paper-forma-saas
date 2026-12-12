import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
const origin=new URL(process.env.APP_URL);
assert.equal(origin.hostname,'127.0.0.1');
assert.equal(process.env.PF_LEGACY_MODE,'no-db');
const responses=[];
for(const path of ['/','/login','/studio/','/studio/print.html','/workspace/access','/workspace/premium']){
    const result=await fetch(new URL(path,origin),{redirect:'manual'});
    const bytes=await result.text();
    if(path==='/')assert.equal(result.status,200);
    if(path === '/studio/print.html'){assert.equal(result.status,200);assert.match(bytes,/data-pf-viewer/);assert.equal(result.headers.has('set-cookie'),false);}
    if(path==='/studio/' || path.startsWith('/workspace/')){
        assert.ok(result.status>=400 || [301,302,303,307,308].includes(result.status));
        assert.ok(!bytes.includes('id="editor"'));
        assert.match(result.headers.get('cache-control'),/no-store/);
    }
    responses.push({path,status:result.status,bytes:Buffer.byteLength(bytes),cache:result.headers.get('cache-control')});
}
await writeFile(join(process.env.PF_JOURNEY_OUTPUT,'db-outage.json'),JSON.stringify(responses,null,2));
console.log('PASS',responses.length);
