// Matriks performa (perintah lanjutan §9): ±10/50/100/200/500/1000 halaman A4, pengukuran berulang (median, min–maks, p95
// bila n ≥ 5). Diukur pada build QA statis di Chrome headless kontainer Linux — BUKAN perangkat referensi pengguna.
// Run against a built production + QA candidate with an active acceptance start. Reports are saved under the current release's performance folder.
import { constants, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { examples, acceptance as acceptancePath } from '../../scripts/release-paths.mjs';
import { protocol,atomic,bind,environment,outputDir,fileHash } from '../bench/performance-binding.mjs';
import { performance } from 'node:perf_hooks';
import { launch, page, openStudio, waitReady, setSource } from './lib.mjs';
import { generateStress } from '../../scripts/generate-stress.mjs';
import { candidateSha256, distTreeSha256 } from '../../scripts/fingerprint.mjs';
import { performanceRunPass } from '../../scripts/result-gates.mjs';

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const SIZES = arg('--sizes', '6,30,59,118,295,590').split(',').map(Number);
const REPS = Number(arg('--reps', '5'));
const acceptance=process.argv.includes('--acceptance');
const policy=protocol.capacity;
const extendedSizes = [6, 30, 59, 118, 295, 590];
const extended = !acceptance && JSON.stringify(SIZES) === JSON.stringify(extendedSizes) && REPS === 5;
const dest = join(outputDir, acceptance ? 'capacity.json' : extended ? 'capacity-extended.json' : 'capacity-diagnostic.json');
const pdfDir = mkdtempSync(join(tmpdir(), 'paperforma-capacity-'));
const hash = value => createHash('sha256').update(value).digest('hex');
const bindings = () => ({candidate:bind(process.cwd()),qa:bind(process.cwd(),'qa'),protocol:fileHash('tests/bench/performance-protocol.json')});
const start = JSON.parse(readFileSync(join(acceptancePath, 'start.json'), 'utf8'));
const before = bindings();
if (start.identity.candidateSha256 !== before.candidate.candidateSha256 ||
    start.identity.distTreeSha256 !== before.candidate.distTreeSha256) throw Error('Build identity differs from acceptance run');
mkdirSync(outputDir,{recursive:true});

const stat = (xs) => {
  const v = xs.filter((x) => typeof x === 'number').sort((a, b) => a - b); if (!v.length) return null;
  const q = (p) => v[Math.min(v.length - 1, Math.ceil(p * v.length) - 1)];
  return { n: v.length, median: v.length % 2 ? v[(v.length - 1) / 2] : Math.round((v[v.length / 2 - 1] + v[v.length / 2]) / 2), min: v[0], max: v[v.length - 1], ...(v.length >= 5 ? { p95: q(0.95) } : {}) };
};
const env = await launch({ dir: 'dist-qa', port: 4370 });
const rows = [];
const receipt={schema:2,runId:start.runId,mode:acceptance?'G10':extended?'extended':'diagnostic',protocol:policy,before,environment:environment(),rows,status:'RUNNING',started:new Date().toISOString()};
receipt.environment.browser=await env.browser.version();
const save=()=>atomic(dest,receipt);
try {
  for (const sections of SIZES) {
    const src = generateStress(sections);
    writeFileSync(join(pdfDir, sections + '.md'), src);
    const sourceSha256 = hash(src);
    const runs = [];
    const row={sections,runs};rows.push(row);
    let p=await page(env,{lang:'id'}), cdp=await p.createCDPSession(), recoveryContext;
    await openStudio(p,env.base);
    for (let r = 0; r < REPS; r++) {
      const failedPrevious = runs.at(-1)?.error;
      if (failedPrevious) {
        // The failed scheduled attempt remains in the record. Restart the
        // following scheduled repetition with a new empty context rather than
        // counting stale ready state or an unfinished prior job as a new run.
        await p.close().catch(() => {});
        if (recoveryContext) await recoveryContext.close().catch(() => {});
        recoveryContext = await env.browser.createBrowserContext();
        p = await page({...env, browser:recoveryContext}, {lang:'id'});
        await openStudio(p, env.base);
        cdp = await p.createCDPSession();
      }
      const heapSamples=[],start=performance.now();let sampling=true;
      const sampleHeap=async()=>{
        const requested=performance.now()-start;
        try{const heap=await cdp.send('Runtime.getHeapUsage');heapSamples.push({tMs:Math.round(performance.now()-start),requestedMs:Math.round(requested),bytes:heap.usedSize??null});}
        catch{heapSamples.push({tMs:Math.round(performance.now()-start),requestedMs:Math.round(requested),bytes:null});}
      };
      const polling=(async()=>{while(sampling){await sampleHeap();await new Promise(r=>setTimeout(r,policy.heapIntervalMs));}})();
      await p.evaluate(() => {
        window.__perf = { gap: 0, last: performance.now(), on: true, lt: [], events: [], phase: 'preview', byPhase: {} };
        const P = window.__perf;
        const tick = () => { const n = performance.now(); const g = n - P.last; if (g > P.gap) P.gap = g; P.byPhase[P.phase] = Math.max(P.byPhase[P.phase] ?? 0, g); P.last = n; if (P.on) setTimeout(tick, 16); };
        setTimeout(tick, 16);
        P.observer=new MutationObserver(()=>{const text=document.querySelector('#render-state')?.textContent;if(text&&P.phase==='layout'&&P.events.at(-1)?.text!==text)P.events.push({text,ms:Math.round(performance.now()-P.layoutStart)});});
        P.observer.observe(document.querySelector('#render-state'),{childList:true,subtree:true,characterData:true});
        P.longTasks=new PerformanceObserver((l) => { for (const x of l.getEntries()) P.lt.push({ d: Math.round(x.duration), phase: P.phase }); });P.longTasks.observe({type:'longtask'});
      });
      const errorStart = p.log.errors.length;
      const rec = { sections, rep: r + 1, timestamp:new Date().toISOString(), sourceBytes: Buffer.byteLength(src), sourceSha256 };
      if (failedPrevious) rec.freshContextAfterFailedRep = r;
      const editSuffix = '\n\nParagraf tambahan setelah suntingan.';
      let pdfPage;
      try {
        let t = Date.now();
        await setSource(p, src); await waitReady(p, 900000);
        rec.previewMs = Date.now() - t;
        const m = await p.evaluate(() => window.__pf.metrics());
        const last = (ph) => m.filter((x) => x.phase === ph).at(-1)?.ms ?? null;
        Object.assign(rec, { workerParseRenderMs: last('engine-render'), workerCharsMs: last('engine-chars'), workerIntegrityModelMs: last('engine-integrityModel'), workerReferencesMs: last('engine-references'),
          analyzeWallMs: last('analyze-worker') ?? last('analyze-fallback'), mainFinishMs: last('finish'), mainIntegrityMs: last('integrity'), composeMs: last('compose') });
        await p.evaluate(() => { window.__perf.phase='layout';window.__perf.layoutStart=performance.now(); });
        t = Date.now();
        await p.click('#t-checks'); await p.click('#p-checks .layout-btn');
        await p.waitForFunction(() => ['done', 'failed'].includes(window.__pf.state().layout.status), { timeout: 1800000, polling: 500 });
        rec.layoutWallMs = Date.now() - t;
        rec.printReadyMs = rec.previewMs + rec.layoutWallMs;
        const f = await p.evaluate(() => window.__pf.flattened());
        const s = await p.evaluate(() => window.__pf.state());
        rec.layoutStatus = s.layout.status; rec.pages = s.layout.pages; rec.verification = s.layout.verification?.status ?? null;
        rec.blocking = s.issues.filter((i) => i.blocking).map((i) => i.code);
        if (f?.timings) Object.assign(rec, { paginatePassesMs: f.timings.paginatePasses, contentVerifyMs: f.timings.verify, flattenMs: f.timings.flatten, layoutTotalMs: f.timings.total, forcedBreaks: f.timings.forcedBreaks });
        // ekspor PDF (jalur A: mesin cetak Chrome atas HTML datar yang sama)
        if (f?.html && rec.verification === 'pass') {
          await p.evaluate(()=>{window.__perf.phase='pdf';});
          const q = pdfPage = await env.browser.newPage();
          t = Date.now(); await q.setContent(f.html, { waitUntil: 'load', timeout: 600000 }); await q.evaluate(() => document.fonts.ready);
          const pdf = await q.pdf({ preferCSSPageSize: true, printBackground: true, timeout: 1200000 });
          rec.pdfExportMs = Date.now() - t; rec.pdfBytes = pdf.length; await q.close();
          rec.pdfSha256 = hash(pdf);
          writeFileSync(join(pdfDir, sections + '-r' + rec.rep + '.pdf'), pdf);
        }
        // edit ulang setelah siap: waktu pratinjau & paginasi revisi baru
        await p.evaluate(() => { window.__perf.phase = 'reedit'; });
        t = Date.now();
        await p.evaluate(suffix => { const ed = document.querySelector('#editor'); ed.value += suffix; ed.dispatchEvent(new Event('input', { bubbles: true })); }, editSuffix);
        await waitReady(p, 900000);
        rec.reeditPreviewMs = Date.now() - t;
        {
          await p.evaluate(()=>{window.__perf.phase='cancel';});
          // pembatalan paginasi yang sedang berjalan: waktu dari Escape sampai status kembali diam
          await p.click('.ws-actions [data-action=publish]'); await p.waitForSelector('#dlg-publish[open]');
          await p.click('input[name=pub-kind][value=print]'); await p.click('#pub-go');
          await p.waitForFunction(() => !document.querySelector('#publish-progress').hidden, { timeout: 30000 });
          await new Promise((res) => setTimeout(res, Math.min(3000, 300 + sections * 5)));
          t = Date.now(); await p.keyboard.press('Escape');
          await p.waitForFunction(() => { const r = document.querySelector('#publish-result'); return r && !r.hidden && /dibatalkan|cancelled|siap|ready/i.test(r.textContent); }, { timeout: 120000, polling: 50 });
          rec.cancelToIdleMs = Date.now() - t;
          rec.cancelOutcome = await p.$eval('#publish-result', (e) => e.textContent.trim().slice(0, 80));
          rec.printSessionAfterCancel = (await p.evaluate(() => window.__pf.state())).print;
        }
        await cdp.send('HeapProfiler.collectGarbage');
        rec.heapAfterGcBytes=(await cdp.send('Runtime.getHeapUsage')).usedSize??null;
        const perf = await p.evaluate(() => { window.__perf.on = false; const P = window.__perf;P.observer.disconnect();P.longTasks.disconnect();return { gap: Math.round(P.gap), byPhase: Object.fromEntries(Object.entries(P.byPhase).map(([k, v]) => [k, Math.round(v)])), events:P.events, lt: P.lt }; });
        rec.progressEvents=perf.events;
        rec.firstProgressMs=perf.events[0]?.ms??null;
        const eventTimes=[0,...perf.events.map(v=>v.ms),rec.layoutWallMs];
        rec.maxProgressGapMs=Math.max(...eventTimes.slice(1).map((t,i)=>Math.max(0,t-eventTimes[i])));
        rec.maxEventLoopGapMs = perf.byPhase;
        const lt = (ph) => perf.lt.filter((x) => x.phase === ph).map((x) => x.d);
        rec.longTasks = { preview: { count: lt('preview').length, maxMs: Math.max(0, ...lt('preview')) }, layout: { count: lt('layout').length, maxMs: Math.max(0, ...lt('layout')) } };
        rec.engineMode = (await p.evaluate(() => window.__pf.engine())).mode;
        rec.errors = p.log.errors.slice(errorStart);
        rec.editedSourceAfterCancelSha256 = hash(await p.$eval('#editor', editor => editor.value));
        rec.cancelPreservedSource = rec.editedSourceAfterCancelSha256 === hash(src + editSuffix);
        await p.evaluate(()=>{document.querySelector('#dlg-publish')?.close();document.querySelector('[data-action=new]').click();});
        await p.waitForSelector('#dlg-choice[open] button[value=discard]',{timeout:5000});
        await p.click('#dlg-choice button[value=discard]');
        await p.waitForFunction(()=>window.__pf.state().revision===0 && document.querySelector('#editor').value==='',{timeout:15000});
        await waitReady(p);await cdp.send('HeapProfiler.collectGarbage');
        rec.closedProjectHeapAfterGcBytes=(await cdp.send('Runtime.getHeapUsage')).usedSize??null;
      } catch (e) { rec.error = String(e?.message || e).slice(0, 300); }
      finally {
        sampling=false;
        if (rec.error) {
          // Preserve the failed attempt and stop its observers before the next run.
          rec.errors = p.log.errors.slice(errorStart);
          rec.partial = await p.evaluate(() => {
            const monitor=window.__perf;
            if (!monitor) return null;
            monitor.on=false; monitor.observer.disconnect(); monitor.longTasks.disconnect();
            const layout=window.__pf.state().layout;
            return {phase:monitor.phase,progressEvents:monitor.events,observedGaps:monitor.byPhase,
              longTasks:monitor.lt,layoutStatus:layout.status,pages:layout.pages,verification:layout.verification?.status??null};
          }).catch(() => null);
          if (pdfPage && !pdfPage.isClosed()) await pdfPage.close().catch(() => {});
        }
        await polling;await sampleHeap();rec.heapSamples=heapSamples;
        rec.maximumSampledTargetHeapBytes=heapSamples.some(s=>s.bytes===null)?null:Math.max(...heapSamples.map(s=>s.bytes),rec.heapAfterGcBytes??0,rec.closedProjectHeapAfterGcBytes??0);
        rec.SLA={sourceAfterCancel:rec.cancelPreservedSource===true,preview:rec.previewMs<=policy.previewMs,reedit:rec.reeditPreviewMs<=policy.reeditPreviewMs,
          print:rec.printReadyMs<=policy.printReadyMs,firstProgress:rec.firstProgressMs!=null&&rec.firstProgressMs<=policy.firstProgressMs,
          progressGap:rec.maxProgressGapMs<=policy.maxProgressGapMs,cancel:rec.printSessionAfterCancel===null&&rec.cancelToIdleMs<=policy.cancelToIdleMs&&/dibatalkan|cancelled/i.test(rec.cancelOutcome??''),
          responsiveness:['preview','layout','reedit'].every(ph=>rec.maxEventLoopGapMs?.[ph]<=policy.maxEventLoopGapMs),
          observedHeap:rec.maximumSampledTargetHeapBytes>0&&rec.heapAfterGcBytes>0&&rec.closedProjectHeapAfterGcBytes>0};
      }
      runs.push(rec);save();
      console.log(`sections=${sections} rep=${r + 1}: pages=${rec.pages} preview=${rec.previewMs} layout=${rec.layoutWallMs} verify=${rec.contentVerifyMs} pdf=${rec.pdfExportMs} sampledHeapBytes=${rec.maximumSampledTargetHeapBytes} ${rec.verification ?? ''} ${rec.error ?? ''}`);
    }
    const keys = ['previewMs', 'workerParseRenderMs', 'workerCharsMs', 'workerIntegrityModelMs', 'workerReferencesMs', 'analyzeWallMs', 'mainFinishMs', 'mainIntegrityMs', 'composeMs', 'layoutWallMs', 'paginatePassesMs', 'contentVerifyMs', 'flattenMs', 'printReadyMs', 'pdfExportMs', 'pdfBytes', 'reeditPreviewMs', 'maximumSampledTargetHeapBytes', 'heapAfterGcBytes','closedProjectHeapAfterGcBytes'];
    const summary = Object.fromEntries(keys.map((k) => [k, stat(runs.map((x) => x[k]))]));
    summary.maxEventLoopGapMs = Object.fromEntries(['preview', 'layout', 'reedit'].map((ph) => [ph, stat(runs.map((x) => x.maxEventLoopGapMs?.[ph]))]));
    summary.longTaskMaxMs = { preview: stat(runs.map((x) => x.longTasks?.preview.maxMs)), layout: stat(runs.map((x) => x.longTasks?.layout.maxMs)) };
    await p.close();
    if (recoveryContext) await recoveryContext.close();
    const closed=runs.map(r=>r.closedProjectHeapAfterGcBytes).filter(Number.isFinite);
    const drift=closed.length===runs.length?closed.at(-1)-closed[0]:null;
    Object.assign(row,{ closedProjectHeapDriftBytes:drift, closedProjectDriftWithinSla:drift!==null&&drift<=policy.afterCloseRetainedDriftBytes, pages: runs.find((x) => x.pages)?.pages ?? null, reps: runs.length, allVerified: runs.length > 0 && runs.every(performanceRunPass), failures: runs.filter((x) => !performanceRunPass(x)).map((x) => x.error ?? x.blocking), summary, cancel: runs[0] && { ms: runs[0].cancelToIdleMs, outcome: runs[0].cancelOutcome, sessionLeft: runs[0].printSessionAfterCancel }, runs });
  }
} finally { await env.close(); }
const out = { ...receipt,after:bindings(), tool: 'tests/e2e/perf-matrix.mjs', candidateSha256: candidateSha256(), distQaTreeSha256: distTreeSha256('dist-qa'), at: new Date().toISOString(), browser: 'Chrome headless (lihat evidence/toolchain.txt)', env: 'Kontainer Linux, CPU bersama; bukan perangkat referensi. Angka untuk perbandingan relatif antar-kandidat.',
  baselineRc1: { sections: 115, pages: 196, layoutWallMs: 9256, previewMs: 2942, mainThreadLongestTaskMs: 888, source: 'evidence RC1 stress-115.json + profil awal sesi ini' }, rows };
const full=JSON.stringify(SIZES)===JSON.stringify(policy.sections)&&REPS>=policy.reps;
// Retain every emitted public PDF after all timed observations. Never overwrite
// a preceding attempt's bytes, even when a scheduled row missed an SLA.
if (acceptance || extended) {
  const folder = join(examples, 'capacity', acceptance ? 'formal' : 'extended');
  mkdirSync(folder, {recursive: true});
  for (const row of rows) {
    for (const run of row.runs) {
      if (!run.pdfBytes) continue;
      const destination = join(folder, `stress-${row.sections}-rep${run.rep}.pdf`);
      copyFileSync(join(pdfDir, `${row.sections}-r${run.rep}.pdf`), destination, constants.COPYFILE_EXCL);
      run.retainedPdf = destination;
    }
  }
  save();
}
// Read back actual files after all timed phases and heap measurements finish.
const physical = JSON.parse(execFileSync(process.env.PF_PYTHON || 'python3', [
  'tests/e2e/capacity-physical.py', pdfDir, dest
], {encoding:'utf8',maxBuffer:16 << 20}));
for (const row of rows) {
  for (const run of row.runs) {
    run.physical = physical.reports.find(result => result.sections === row.sections && result.rep === run.rep) ?? null;
  }
}
out.physicalOracle = {engine:physical.oracle,version:physical.version,negativeControls:physical.negativeControls,
  timing:'Every PDF reopened after browser collection. Editor recovery checks the exact new revision held after cancellation.'};
rmSync(pdfDir, {recursive:true,force:true});
const controlsPassed = Object.keys(physical.negativeControls).length === 4 && Object.values(physical.negativeControls).every(Boolean);
const good=controlsPassed && rows.every(row => row.runs.every(run => run.physical?.pass && run.pdfSha256 === run.physical.pdfSha256)) && rows.length===SIZES.length && rows.every(r=>r.allVerified && r.runs.every(x=>Object.values(x.SLA).every(Boolean))&&r.closedProjectDriftWithinSla);
out.status=good&&(!acceptance||full)&&JSON.stringify(out.before)===JSON.stringify(out.after)?'PASS':'FAIL';
atomic(dest,out);
console.log(JSON.stringify(rows.map(r=>({sections:r.sections,pages:r.pages,reps:r.reps,verified:r.allVerified,closedProjectHeapDriftBytes:r.closedProjectHeapDriftBytes,failingSLA:r.runs.flatMap(x=>Object.entries(x.SLA).filter(([,ok])=>!ok).map(([key])=>key))}))));
process.exitCode=out.status==='PASS'?0:1;
