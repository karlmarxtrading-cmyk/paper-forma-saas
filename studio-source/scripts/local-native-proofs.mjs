// Reopen native support artifacts and check the measured values tied to this release run.
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {join} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {generateStress} from './generate-stress.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const isHash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const positive = value => Number.isSafeInteger(value) && value > 0;
const elapsed = value => Number.isFinite(value) && value >= 0;
const empty = values => Array.isArray(values) && values.length === 0;
const same = (a,b) => isDeepStrictEqual(a,b);
const require = createRequire(import.meta.url);
function check(value, label) { if (!value) throw Error('Native qualification: '+label); }
function read(root,path) { return readFileSync(join(root,path)); }
function json(root,path) { return JSON.parse(read(root,path)); }
function trueNamed(checks,names) { return names.split(' ').every(key=>checks?.[key]===true); }

export const nativePaths={
  large: 'evidence/local15/native-large',
  mixed: 'evidence/local15/mixed-recovery',
  fallback: 'evidence/local15/primary-fallback',
};

function nativeLarge(root,dir,doc) {
  const names='productionGuard importExact editStart editMiddle editEnd selectionAndCopy imeCommit undoRedo nativePaste previewComplete progressAndCancel bundleExact freshReopen noExternalRequests'.split(' ');
  check(doc.pilot===false && names.every(k=>doc.checks?.[k]?.status==='PASS' && doc.checks[k].actual),'production native interaction cases');
  const observed=Object.fromEntries(names.map(k=>[k,doc.checks[k].actual]));
  const fixture=generateStress(590);
  check(doc.sections===590 && doc.fixtureBytes===Buffer.byteLength(fixture) && doc.fixtureSha256===hash(fixture),'large fixture identity');
  const guard=observed.productionGuard, imp=observed.importExact, paste=observed.nativePaste;
  check(guard.qa===false && guard.event?.trusted===true && guard.event.cancelable===true && guard.event.prevented===true,'production shortcut');
  function matches(text,observation) {
    const digest=hash(text);
    return observation.sha256===digest && observation.expectedSha256===digest && observation.chars===text.length;
  }
  check(matches(fixture,imp) && imp.trustedFileChange===true,'native import source');
  const pasted=fixture+'\n\nNATIVE590_PASTE';
  check(matches(pasted,paste) && paste.trustedPaste===true && same(paste.originalSelection,{start:0,end:fixture.length}),'pasted source/selection');
  const begin=pasted.slice(0,2)+'A'+pasted.slice(2);
  check(matches(begin,observed.editStart) && observed.editStart.start===3 && observed.editStart.end===3,'start edit');
  const mid=observed.editMiddle.offset, sel=observed.selectionAndCopy;
  check(Number.isSafeInteger(mid) && mid>begin.length*.35 && mid<begin.length*.65 && /Kalimat|contoh|keterbacaan/.test(begin.slice(mid-30,mid+30)),'middle edit position');
  const middle=begin.slice(0,mid)+'M'+begin.slice(mid);
  check(matches(middle,observed.editMiddle) && observed.editMiddle.start===mid+1 && sel.start===mid && sel.end===mid+1 && sel.clipboard==='M','middle edit and copy');
  const end=middle+'Z', final=end+'漢字', digest=hash(final);
  check(matches(end,observed.editEnd) && observed.editEnd.start===end.length,'end edit');
  const undo=observed.undoRedo, ime=observed.imeCommit;
  check(undo.expectedUndo===hash(middle) && undo.undoSha256===undo.expectedUndo && undo.expectedRedo===hash(end) && undo.redoSha256===undo.expectedRedo,'undo and redo');
  check(matches(final,ime) && ['compositionstart','compositionupdate'].every(type=>ime.composition.some(e=>e.type===type && e.trusted)) &&
    ime.composition.some(e=>e.type==='compositionend' && e.prevented===false) && ime.input.some(e=>e.type==='input' && e.trusted && e.inputType==='insertCompositionText'),'IME input');
  const complete=view=>view.sections===590 && view.tables===590 && view.ordered===true && view.endMarker===true;
  const cancel=observed.progressAndCancel, bundle=observed.bundleExact, fresh=observed.freshReopen, net=observed.noExternalRequests;
  check(complete(observed.previewComplete) && complete(fresh),'preview and restored document');
  check(/paginat|pass \d|page \d/i.test(cancel.progress) && /cancelled/i.test(cancel.cancel) && cancel.sourceSha256===digest && cancel.expectedSha256===digest,'cancelled print preserves the edit');
  check(bundle.path==='native-590.pfproj' && bundle.sourceSha256===digest && bundle.expectedSha256===digest &&
    fresh.sha256===digest && fresh.expectedSha256===digest,'bundle and restored source');
  const zip=read(root,dir+'/native-590.pfproj');
  check(bundle.sha256===hash(zip) && bundle.bytes===zip.length,'actual saved project');
  // Only inflate the expected public manuscript member of the declared size.
  const extracted=require('fflate').unzipSync(zip,{filter:file=>file.name==='source.md' && file.originalSize===Buffer.byteLength(final)});
  check(extracted['source.md'] && hash(extracted['source.md'])===digest,'actual source inside saved project');
  check(positive(net.requests) && empty(net.external) && empty(net.pageErrors),'native-large local requests');
}

function readNetwork(root,dir,doc) {
  const bytes=read(root,dir+'/network.json');
  check(doc.networkSha256===hash(bytes),'network log digest');
  const net=JSON.parse(bytes), url=new URL(doc.origin);
  check(['127.0.0.1','localhost','[::1]'].includes(url.hostname) && /^https?:$/.test(url.protocol) && url.origin===doc.origin,'loopback origin');
  const requests=net.requests.filter(r=>/^https?:/.test(r.url));
  check(requests.length>0 && requests.every(r=>new URL(r.url).origin===doc.origin && ['GET','HEAD'].includes(r.method)
    && !r.hasBody && !r.markerInHeaders && !r.markerInBody && !r.markerInHttpUrl) && empty(net.transports),'native local request log');
  check(Array.isArray(net.serverRequests) && net.serverRequests.length>0,'HTTP request evidence');
  return net;
}
function artifact(root,path,measurement,pdf=false) {
  const bytes=read(root,path);
  check(positive(measurement?.bytes) && measurement.bytes===bytes.length && measurement.sha256===hash(bytes),'actual output '+path);
  if(pdf) check(positive(measurement.pages) && measurement.physicalPages===measurement.pages && isHash(measurement.textSha256) &&
    bytes.subarray(0,5).toString()==='%PDF-' && bytes.subarray(-1024).includes(Buffer.from('%%EOF')),'physical PDF '+path);
}
function mixed(root,dir,doc,net,inventory) {
  check(trueNamed(doc.checks,'indexRecovers entryRecovers versionCoherence projectStorageIntact verifiedBytes physicalPdf localOnly'),'mixed-recovery cases');
  const releases=doc.releases, current=inventory.id;
  check(releases?.current===current && releases.currentWorkerSha256===hash(read(root,'dist/sw.js')) && isHash(releases.previousWorkerSha256) && releases.previousWorkerSha256!==releases.currentWorkerSha256 && isHash(releases.previous) && releases.previous!==current &&
    same(doc.cases?.map(r=>r.fault),['index','entry']),'mixed-recovery schedule');
  for(const row of doc.cases) {
    check(row.pass===true && trueNamed(row.checks,'refusedMixedBytes verifiedBytes projectStorageIntact physicalPdf versionCoherence'),'mixed '+row.fault);
    check(row.refused?.status===503 && row.refused.fromWorker===true && isHash(row.refused.expectedASha256) &&
      isHash(row.refused.responseSha256) && row.refused.hostBSha256!==row.refused.expectedASha256 && row.refused.responseSha256!==row.refused.expectedASha256,'refused stale resource');
    check(row.worker.before.ready===true && row.worker.before.id===releases.previous && [row.worker.after,row.worker.waiting].every(w=>w.ready===true && w.id===current),'local release transition');
    check(row.cache.controlledInventory===current && row.cache.state.active==='paperforma.offline.v1.'+current &&
      row.cache.state.previous==='paperforma.offline.v1.'+releases.previous && row.cache.keyCount===inventory.entries.length &&
      same(row.cache.rows,inventory.entries),'verified installed current bytes');
    const delivered=['/index.html',releases.entryB].map(path=>({...inventory.entries.find(item=>item.path===path),status:200}));
    check(typeof releases.entryB==='string' && delivered.every(d=>isHash(d.sha256)) && same(row.cache.delivered,delivered),'verified delivered index and entry');
    check(isHash(row.beforeProjectSha256) && row.beforeProjectSha256===row.afterProjectSha256 && isHash(row.sourceSha256),'previous project preserved');
    const during=net.serverRequests.filter(r=>r.phase?.startsWith(row.fault+' B permanent'));
    check(during.length>0 && during.every(r=>r.release===current),'current host after update');
    artifact(root,dir+'/'+row.fault+'.pdf',row.pdf,true);
  }
}
function fallback(root,dir,doc,net,inventory) {
  check(trueNamed(doc.checks,'primaryWorkerFailed fallbackVisible progressObserved eventLoopMeasured responsiveWithinTestedScope cancelObserved cancelPreservedSource recoveryOutputComplete sourceExact localOnly'),'primary-fallback cases');
  const scope=doc.tested, preview=doc.preview;
  const source=generateStress(28)+'\n\nPF-FALLBACK-CURRENT-8216';
  check(doc.releaseId===inventory.id && scope.sections===28 && scope.sourceSha256===hash(source) &&
    scope.bytes===Buffer.byteLength(source) && scope.characters===source.length,'fallback fixture and release');
  check(inventory.entries.some(e=>same(e,scope.engine)) && net.serverRequests.some(r=>r.path===scope.engine.path && r.status===404) &&
    doc.mode.visible===true && /worker-load-failed/.test(doc.mode.text),'primary failure and visible fallback');
  check(scope.maximumEventLoopGapMs===1000 && scope.maximumCancelMs===2000 && preview.gapsMs.length>=5 && preview.gapsMs.every(elapsed) &&
    preview.maxGapMs===Math.max(...preview.gapsMs) && preview.maxGapMs<=1000 && elapsed(doc.cancel.actualMs) && doc.cancel.actualMs<=2000 &&
    doc.cancel.sourceUnmodified===true,'fallback responsiveness and cancellation');
  const steps=new Set(preview.progress.map(p=>p.text.match(/(?:step|tahap) (\d)\/4/)?.[1]).filter(Boolean));
  check(steps.size>=3 && elapsed(preview.revisionEdit?.requested) && elapsed(preview.revisionEdit?.applied) && preview.revisionEdit.applied>=preview.revisionEdit.requested &&
    Array.isArray(preview.frames) && preview.frames.every(f=>f.stale===false),'observed progress and current revision');
  artifact(root,dir+'/recovered.html',doc.html);
  artifact(root,dir+'/recovered.pdf',doc.pdf,true);
  const physicalBytes=read(root,dir+'/physical.json');
  check(hash(physicalBytes)===doc.physicalSha256,'fallback physical result digest');
  const physical=JSON.parse(physicalBytes), p=physical.reports?.[0];
  check(physical.oracle==='PyMuPDF' && physical.reports.length===1 && trueNamed(physical.negativeControls,'alteredSection alteredSignedCell alteredInternalWord incorrectPageCount') &&
    p.pass===true && trueNamed(p.checks,'pdfDigest pdfBytes sourceDigest physicalPages orderedMarkers orderedTableValues sentenceStartsAndEnds completeOrderedProse embeddedFonts') &&
    p.sections===28 && p.rep===1 && p.pages===doc.pdf.pages && p.pages===scope.actualPdfPages && p.bytes===doc.pdf.bytes && p.pdfSha256===doc.pdf.sha256 &&
    p.physicalParagraphs===28*6 && p.physicalParagraphs===scope.paragraphs && p.observedCells===28*8 && p.observedCells===scope.tableRows,'complete reread of fallback PDF');
}
export function verifyNativeReport(root,kind,doc,identity,runId) {
  check(typeof runId==='string' && runId.length>0 && doc.runId===runId && doc.candidateSha256===identity.candidateSha256 && doc.distTreeSha256===identity.distTreeSha256 && doc.status==='PASS','current successful native receipt');
  const dir=nativePaths[kind];
  if(kind==='large') nativeLarge(root,dir,doc);
  else {
    check(doc.scope==='qualification' && empty(doc.errors),'qualified native browser run');
    const net=readNetwork(root,dir,doc), inventory=json(root,'dist/offline-inventory.json');
    if(kind==='mixed') mixed(root,dir,doc,net,inventory);
    else if(kind==='fallback') fallback(root,dir,doc,net,inventory);
    else throw Error('Unknown native receipt');
  }
}
