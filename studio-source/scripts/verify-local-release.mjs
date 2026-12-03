// PF-LOCAL-1.0 extends the existing 24-gate verifier. Receipt files are evidence,
// not build inputs. Recalculate identity and validate the raw checks on each run.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readCapacityEvidence, verifyCapacityClaim } from './local-capacity.mjs';
import { nativePaths, verifyNativeReport } from './local-native-proofs.mjs';
import { verifyRehearsal } from './rehearsal-proof.mjs';
import { homepageGates } from './homepage-gates.mjs';
import { allGates } from './verify-all-gates.mjs';
import { candidateSha256, distTreeSha256, root } from './fingerprint.mjs';

const folder='evidence/local15';
const routes={
  offline: folder+'/offline/results.json',
  resources: folder+'/resources/results.json',
  storage: folder+'/storage/results.json',
  desktop: folder+'/interaction/results.json',
  regressions: folder+'/integrity/results.json',
  distribution: folder+'/distribution.json',
  claims: folder+'/claims.json',
  capacity: folder+'/capacity.json',
  printing: 'evidence/rc15/local-print-capacity/LOC-08.json',
};
const rules=[
  ['LOC-01','offline','localImport edit math mermaid pagination htmlExport zipExport projectSaveRestore pdfOutput noProjectEgress',['G03','G05','U01','U05']],
  ['LOC-02','offline','networkAllowlist noProjectEgress allTargetsObserved',[]],
  ['LOC-03','resources','',[]],
  ['LOC-04','offline','inventoryHashes installVerified offlineReload coldRestart firstVisitOffline localImport edit templateAndFonts math mermaid pagination htmlExport zipExport publicationExport projectSaveRestore pdfOutput cacheRepair',[]],
  ['LOC-05','regressions','doc01 doc02 sec01 sanitizer zipImport budget negativeControls nativeOutput',['G04','G05','G06','G07','G08','G11']],
  ['LOC-06','storage','legacyToken readAndMigrate committedSave twoTabConflict recoveryCopy backup restore quota sourceAfterFailure',[]],
  ['LOC-07','capacity','formalCapacity fullExtended pdfReadback progress cancel recovery',['G09','G10','U02','U03','U04','U06']],
  ['LOC-08','printing','',['G12','G13','G14','G07','G08','U01']],
  ['LOC-09','distribution','cleanBuild staticHeaders noBackend noPrivateKeys cacheUpdate cacheRollback',['G01','G02','G15','G16']],
  ['LOC-10',null,'',[]],
  ['LOC-11',null,'',[]],
  ['LOC-12','claims','activeDocs commands linkedEvidence honestScope historicalSeparated',[]],
];
const resourceCases=['local-csp-and-controls','unresolved-diagram-and-image','user-supplied-local-copy','html-standalone','html-zip','html-publication','print','print-book','legacy-project','request-observation'];
const shortcutKeys={1:'F12',2:'Control+Shift+KeyI',3:'Control+Shift+KeyJ',4:'Control+Shift+KeyC',5:'Control+KeyU',6:'Control+KeyS',10:'Control+KeyP',11:'Control+KeyA'};
const shortcutSurfaces=['shell','editor','title form','read-only preview','paste modal field','rebuilt read-only preview','paginated viewer'];
const nativeCases={
  "IG-01": [
    "one capturing handler per protected event across repeated loads",
    "new document owns guards and old frame listeners are gone"
  ],
  "IG-02": [],
  "IG-03": [],
  "IG-04": [
    "plain Ctrl+C copies exact selected source",
    "copy recovery text",
    "official copy-code control in offline publication"
  ],
  "IG-05": [],
  "IG-06": [
    "official project bundle save",
    "official standalone download contains source and no studio guard"
  ],
  "IG-07": [
    "shell",
    "editor native menu",
    "form native menu",
    "read-only preview",
    "cut and paste preserve bytes",
    "paste modal native menu",
    "old srcdoc listener released",
    "paginated viewer"
  ],
  "IG-08": [
    "file picker path preserves complete source",
    "protected preview link drag",
    "protected shell link drag",
    "slider remains adjustable with pointer drag",
    "drop outside official overlay cancels navigation and preserves manuscript"
  ],
  "IG-09": [
    "user editing and project undo/redo",
    "IME intermediate and committed source",
    "read-only double-click selection",
    "protected shell text",
    "browser Find shortcut remains available to browser",
    "paginated text selection",
    "recovery text selects its own contents",
    "keyboard tab navigation remains operable"
  ],
  "IG-10": [
    "verified PDF has document content",
    "official print button invokes prepared document",
    "browser printing the shell gives only instructions"
  ],
  "IG-11": [
    "Ctrl+A selects only active editor",
    "search/replace active search field",
    "nested contenteditable selection and typing"
  ]
};
const largeWorkerRoute=folder+'/offline-large/results.json';
const largeWorkerChecks='productionIdentity installationComplete originStopped freshInstalledProcess parallelHasParallelCapableDevice parallelExactSource parallelDeliveredIndependentContent nestedSourceModelFromRealWorker sourceModelMatchesIndependentFixture offlineStandaloneExport serialHasParallelCapableDevice serialExactSource serialDeliveredIndependentContent realSerialFallback equivalentOutputs nestedNetworkTargetObserved offlineStaticResponse networkAllowlist observedDocumentTargets noProjectEgress unchangedBuild';
const proofCommands={
  offline:'node tests/offline/run.mjs && node tests/offline/large-worker.mjs && node tests/offline/mixed-recovery.mjs && node tests/offline/primary-fallback.mjs',
  resources:'node tests/e2e/rc11-network-consent.mjs',
  storage:'node tests/local14/storage.mjs',
  regressions:'bash evidence/local15/integrity/probes/run.sh',
  printing:'python docs/verification-tools/verify-capacity-and-print.py',
  capacity:'python docs/verification-tools/verify-capacity-and-print.py && python evidence/local15/recount.py capacity && node tests/local15/native-large-input.mjs',
  distribution:'python evidence/local15/recount.py distribution',
  claims:'python docs/verification-tools/verify-active-docs.py && python evidence/local15/recount.py claims',
};
const interactions=['F12','Inspector','Console','Pilih elemen inspector','Lihat sumber','Simpan halaman',
  'Menu konteks','Seret dan jatuhkan','Seleksi teks','Cetak','Pilih semua'];
const headlines=['Mesin lokal','Request dan kerahasiaan isi','Resource dokumen','Instalasi dan restart offline',
  'Integritas dokumen dan masukan','Penyimpanan dan pemulihan','Kapasitas dan performa',
  'Perangkat dan cetak native','Distribusi statis','Penjualan manual','Lisensi offline','Ketepatan klaim dan bukti'];
const requiredIds=new Set(rules.filter(r=>!['LOC-10','LOC-11'].includes(r[0])).map(r=>r[0]));
const statuses=['PASS','FAIL','BLOCKED','NOT_RUN','NOT_APPLICABLE'];
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const load=path=>JSON.parse(readFileSync(resolve(root,path),'utf8'));
function must(value,message){if(!value)throw Error(message);}
function checkProof(proof,identity,path){
  must(proof && proof.candidateSha256===identity.candidateSha256 && proof.distTreeSha256===identity.distTreeSha256,'Identitas bukti tidak cocok: '+path);
}
function readProof(path,identity){
  const data=load(path);checkProof(data,identity,path);return data;
}
export function joinOutcomes(parts) {
  if(!parts.length) return 'NOT_RUN';
  for(const part of parts) must(statuses.includes(part),'Status tidak diketahui');
  return ['FAIL','BLOCKED','NOT_RUN','PASS','NOT_APPLICABLE'].find(s=>parts.includes(s));
}
export function trueChecks(proof,names){
  return names.split(' ').filter(Boolean).map(name=>({name,status:proof.checks?.[name]===true?'PASS':proof.checks?.[name]===false?'FAIL':'NOT_RUN'}));
}
function numericProofs(doc){
  for(const item of doc.support||[]){
    must(item.path && /^(evidence|fixtures|tests|examples)\//.test(item.path) && !item.path.split('/').includes('..'),'Path bukti tidak sah');
    const buf=readFileSync(resolve(root,item.path));
    must(sha(buf)===item.sha256,'Bukti pendukung telah berubah: '+item.path);
  }
}
function assess(id,key,names,legacyDeps,identity,legacy,runId){
  const path=routes[key];
  const parts=legacyDeps.map(g=>({name:g,status:legacy.find(r=>r.id===g)?.status||'NOT_RUN'}));
  let environment='Periksa receipt gerbang terkait',reason;
  if (['LOC-10','LOC-11'].includes(id)){
    reason=id==='LOC-10'?'Operasi penjualan belum dipilih. Data pembayaran tetap di kontrak pemilik di luar editor.':'Lisensi dan periode akses belum dipilih. Seluruh mesin dapat dipakai secara lokal.';
    return {status:'NOT_APPLICABLE',parts,reason,environment:'Ruang lingkup produk'};
  }
  if(path){
    if(!existsSync(resolve(root,path))) {
      const partial=key==='capacity' && ['performance/capacity.json','performance/capacity-extended.json','local-print-capacity/LOC-07.json']
        .some(file=>existsSync(resolve(root,'evidence/rc15',file)));
      parts.push({name:partial?'Ringkasan kapasitas belum tersedia untuk pengukuran yang sudah tercatat':path,status:partial?'FAIL':'NOT_RUN'});
    }
    else try {
      const proof=readProof(path,identity);numericProofs(proof);
      environment=proof.browser||proof.environment||'Linux · Node '+process.version;
      if(key==='capacity'){
        const measured=readCapacityEvidence(root,identity,runId);
        const checks=verifyCapacityClaim(proof,measured,identity,runId);
        parts.push(...trueChecks({checks},names));
        for(const rep of measured.failedRepetitions) parts.push({name:rep.series+' '+rep.sections+'/'+rep.rep+' '+rep.failed.join(', '),status:'FAIL'});
      }else if(key==='printing'){
        const books=proof.physicalBookPdfs;
        parts.push({name:'Enam PDF buku yang dibaca kembali',status:Array.isArray(books)&&books.length===6&&books.every(b=>b.status==='PASS' && Array.isArray(b.differences) && b.differences.length===0 && /^[0-9a-f]{64}$/.test(b.pdfSha256))?'PASS':'FAIL'});
        parts.push({name:'Pemeriksaan cetak dan target',status:['PASS','FAIL','BLOCKED','NOT_RUN'].includes(proof.status)?proof.status:'FAIL'});
      }else if(key==='resources'){
        for(const name of resourceCases){
          const match=proof.subcases?.filter(x=>x.name===name);
          parts.push({name,status:!match?.length?'NOT_RUN':match.length===1&&match[0].pass===true?'PASS':'FAIL'});
        }
        const traffic=proof.requests;
        parts.push({name:'Observasi jaringan',status:[traffic?.external,traffic?.unexpectedSameOrigin].every(v=>Array.isArray(v)&&v.length===0)?'PASS':'FAIL'});
        parts.push({name:'hasil keseluruhan resource',status:proof.pass===true?'PASS':'FAIL'});
      }else {
        parts.push(...trueChecks(proof,names));
        if(['regressions','capacity','claims','distribution'].includes(key))
          must(proof.support?.length>0,'Rujukan bukti mentah tidak tersedia');
      }
    }catch(error){parts.push({name:error.message,status:'FAIL'});}
  }
  const evidence=[...(path?[path]:[]),...legacyDeps.map(n=>'evidence/rc15/acceptance/receipts/'+n+'.json')];
  if(key==='offline'){
    evidence.push(largeWorkerRoute);
    if(!existsSync(resolve(root,largeWorkerRoute)))parts.push({name:largeWorkerRoute,status:'NOT_RUN'});
    else try{
      const large=readProof(largeWorkerRoute,identity);
      numericProofs({support:[
        {path:folder+'/offline-large/network.json',sha256:large.details?.network?.rawSha256},
        {path:folder+'/offline-large/offline-large.html',sha256:large.details?.export?.sha256},
      ]});
      parts.push(...trueChecks(large,largeWorkerChecks).map(part=>({...part,name:'Worker dokumen besar · '+part.name})));
      parts.push({name:'Dokumen besar dalam sesi luring',status:large.status==='PASS'?'PASS':'FAIL'});
    }catch(error){parts.push({name:error.message,status:'FAIL'});}
  }
  const supplemental=key==='offline'?['mixed','fallback']:key==='capacity'?['large']:[];
  for(const kind of supplemental) {
    const nativePath=nativePaths[kind]+'/results.json';
    evidence.push(nativePath);
    if(!existsSync(resolve(root,nativePath))) parts.push({name:nativePath,status:'NOT_RUN'});
    else try {
      verifyNativeReport(root,kind,readProof(nativePath,identity),identity,runId);
      parts.push({name:nativePath,status:'PASS'});
    }catch(error){parts.push({name:error.message,status:'FAIL'});}
  }
  return {status:joinOutcomes(parts.map(x=>x.status)),parts,evidence,environment};
}
export function interactionResult(row) {
  if(!row || !Array.isArray(row.subcases)||!row.subcases.length)return 'NOT_RUN';
  const statuses=row.subcases.map(v=>v.status);
  if(statuses.includes('FAILED')||row.status==='FAIL')return 'FAIL';
  if(row.id){
    const key=shortcutKeys[Number(row.id.slice(-2))];
    const required=[...(nativeCases[row.id]||[]),...(key?shortcutSurfaces.map(surface=>surface+' '+key):[])];
    if(required.some(name=>!row.subcases.some(c=>c.name===name&&c.method&&Object.hasOwn(c,'actual'))))return 'NOT_RUN';
  }
  if(statuses.some(v=>!['IMPLEMENTED_AND_VERIFIED','BROWSER_RESERVED_OR_NOT_CANCELABLE'].includes(v)))return 'NOT_RUN';
  return row.status==='PASS'&&statuses.includes('IMPLEMENTED_AND_VERIFIED')?'PASS':'NOT_RUN';
}
export function localRelease(legacy) {
  const identity={version:load('package.json').version,candidateSha256:candidateSha256(),distTreeSha256:distTreeSha256()};
  checkProof(load('dist.build-manifest.json'),identity,'dist.build-manifest.json');
  const expectedIds=[...Array.from({length:16},(_,i)=>'G'+String(i+1).padStart(2,'0')),...Array.from({length:8},(_,i)=>'U'+String(i+1).padStart(2,'0'))];
  const legacyMatched=Boolean(legacy?.identity && legacy.identity.candidateSha256===identity.candidateSha256 && legacy.identity.distTreeSha256===identity.distTreeSha256 && legacy.runId && legacy.gates?.length===24 && expectedIds.every(id=>legacy.gates.some(g=>g.id===id && statuses.includes(g.status))));
  const gates=legacyMatched?legacy.gates:expectedIds.map(id=>({id,status:'FAIL',reason:'Putaran lama tidak cocok dengan kandidat atau tidak lengkap.'}));
  const rows=rules.map(([id,key,names,deps],i)=>({
    id,requirement:headlines[i],required:requiredIds.has(id),...identity,command:proofCommands[key]||'npm run verify:release',...assess(id,key,names,deps,identity,gates,legacy?.runId)
  }));
  let ig,err;
  if(existsSync(resolve(root,routes.desktop)))try{ig=readProof(routes.desktop,identity,routes.desktop);numericProofs(ig);}catch(e){err=e.message;}
  for(const [k,title] of interactions.entries()){
    const id='IG-'+String(k+1).padStart(2,'0');
    const row=Array.isArray(ig?.rows)?ig.rows.find(r=>r.id===id):ig?.rows?.[id];
    rows.push({id,requirement:title,required:true,...identity,status:err?'FAIL':interactionResult(row),reason:err,command:ig?.command||'node tests/local14/interaction-firefox.mjs && node tests/local14/interaction-production.mjs',environment:[ig?.browser,ig?.firefox].filter(Boolean).join(' · ')||'Browser produksi',parts:row?.subcases||[],evidence:[routes.desktop]});
  }
  for(const row of rows){
    row.expected=row.required?'Semua subkasus wajib memenuhi kontrak pada kandidat yang sama.':'Keputusan ruang lingkup tercatat.';
    row.actual=row.reason||row.parts.filter(x=>!['PASS','IMPLEMENTED_AND_VERIFIED','BROWSER_RESERVED_OR_NOT_CANCELABLE'].includes(x.status)).map(x=>x.name||x.id||x.status).join(', ')||row.status;
  }
  const allPassed=legacyMatched&&legacy.decision==='PRODUCTION_READY'&&gates.every(g=>g.status==='PASS')&&rows.every(r=>r.required?r.status==='PASS':r.status==='NOT_APPLICABLE'||r.status==='PASS');
  const passed24=legacyMatched && gates.every(g=>g.status==='PASS');
  const report={profile:'PF-LOCAL-1.0',interaction:'PF-INTERAKSI-1.0',identity,runId:legacy?.runId,legacy:gates,rows,eligibleForRehearsal:allPassed,qualification:allPassed?'PASSED_LOCAL_AND_LEGACY':'NO_GO'};
  let rehearsal={status:'NOT_RUN',reason:'Menunggu seluruh gerbang dan deployment rehearsal Pages.'};
  if(allPassed && existsSync(resolve(root,folder,'rehearsal/pages-deployment.json'))){
    try {
      const metadata=load(folder+'/rehearsal/pages-deployment.json');
      rehearsal=verifyRehearsal(root,report,process.env.PAPERFORMA_REHEARSAL_BRANCH || metadata.branch);
    } catch(error) {rehearsal={status:'FAIL',reason:error.message};}
  }
  const archive = process.env.PAPERFORMA_FINAL_ZIP;
  const archiveVerified = !!archive && spawnSync('python3',['scripts/verify-homepage-archive.py',archive],{cwd:root}).status === 0;
  const homepage=homepageGates(root,identity,rows,gates,rehearsal,archiveVerified);
  return {...report,homepage,followOn:{A07:{status:passed24?'PASS':'BLOCKED',runId:legacy?.runId,legacyResult:'evidence/rc15/acceptance/all-gates.json'},A08:rehearsal},decision:allPassed&&homepage.every(g=>g.status==='PASS')&&rehearsal.status==='PASS'?'PRODUCTION_READY':'NO_GO'};
}
export function saveLocalReport(report){
  mkdirSync(resolve(root,folder),{recursive:true});const temp=resolve(root,folder,'release.'+process.pid+'.tmp');
  writeFileSync(temp,JSON.stringify(report,null,2)+'\n');renameSync(temp,resolve(root,folder,'release.json'));
}
if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const result=localRelease(allGates(root));saveLocalReport(result);
  console.log(JSON.stringify({decision:result.decision,qualification:result.qualification,identity:result.identity,legacy:result.legacy.map(x=>[x.id,x.status]),local:result.rows.map(x=>[x.id,x.status]),homepage:result.homepage.map(x=>[x.id,x.status])},null,2));
  process.exitCode=result.decision==='PRODUCTION_READY'?0:1;
}
