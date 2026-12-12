// Fingerprint the Laravel code and baked portal assets executed by the browser harness.
import {createHash} from 'node:crypto';
import {readFile,readdir,stat} from 'node:fs/promises';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'../../..');
const inputs=['app','bootstrap/app.php','bootstrap/providers.php','bootstrap/studio-public.json','bootstrap/studio-shell-headers.json','public/sw.js','composer.lock','config','database/migrations','lang','package-lock.json','public/index.php','public/portal','resources','routes'];
export async function observedPortal(){
    const files=[];
    async function add(relative){
        const path=join(root,relative);
        if((await stat(path)).isFile()){ files.push(relative);return; }
        for(const child of await readdir(path)){await add(relative+'/'+child);}
    }
    for(const item of inputs)await add(item);
    const agg=createHash('sha256');
    for(const file of files.sort()){
        const bytes=await readFile(join(root,file));
        agg.update(file+'\0'+createHash('sha256').update(bytes).digest('hex')+'\n');
    }
    return {algorithm:'sorted relative path + NUL + lowercase hex SHA-256 + LF',inputs,count:files.length,sha256:agg.digest('hex')};
}
if(process.argv[1]===fileURLToPath(import.meta.url))console.log(JSON.stringify(await observedPortal(),null,2));
