// Production UI only. The public capacity generator and its original digest are
// shared with G10. Browser input is delivered through Chromium's renderer.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {unzipSync} from 'fflate';
import {launch} from '../e2e/lib.mjs';
import {generateStress} from '../../scripts/generate-stress.mjs';
import {candidateSha256, treeHash} from '../../scripts/fingerprint.mjs';
import {acceptance} from '../../scripts/release-paths.mjs';

const output = resolve(process.env.PF_NATIVE_OUT || 'evidence/local15/native-large');
const pilot = process.argv.includes('--pilot');
const fixture = generateStress(590);
const sha = input => createHash('sha256').update(input).digest('hex');
const manifest = JSON.parse(await readFile('dist.build-manifest.json', 'utf8'));
const run = pilot ? {runId:null} : JSON.parse(await readFile(acceptance + '/start.json', 'utf8'));
const checks = ['productionGuard', 'importExact', 'editStart', 'editMiddle', 'editEnd',
  'selectionAndCopy', 'imeCommit', 'undoRedo', 'nativePaste', 'previewComplete',
  'progressAndCancel', 'bundleExact', 'freshReopen', 'noExternalRequests'];
const result = {
  candidateSha256:candidateSha256(process.cwd()), distTreeSha256:treeHash(['dist'],process.cwd()).sha256, runId:run.runId,
  sections:590, fixtureSha256:sha(fixture), fixtureBytes:Buffer.byteLength(fixture), pilot,
  started:new Date().toISOString(), status:'NOT_RUN', checks:Object.fromEntries(checks.map(name => [name,{status:'NOT_RUN'}])),
};
const verify = (name, actual, valid) => {
  result.checks[name] = {status:valid ? 'PASS' : 'FAIL', actual};
  assert.ok(valid, name + ': ' + JSON.stringify(actual).slice(0, 1000));
};
async function chord(p, modifier, key) {
  await p.keyboard.down(modifier);
  try { await p.keyboard.press(key); } finally { await p.keyboard.up(modifier); }
}
async function digestEditor(p) {
  return p.$eval('#editor', async editor => {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(editor.value));
    return {sha256:Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, '0')).join(''),
      chars:editor.value.length, start:editor.selectionStart, end:editor.selectionEnd};
  });
}
async function preview(p, marker) {
  await p.waitForFunction(end => {
    const frame = document.querySelector('#live-frame')?.contentDocument;
    return document.querySelector('#stale-banner')?.hidden && frame?.readyState === 'complete'
      && /\bwords\b/.test(document.querySelector('#render-state')?.textContent || '')
      && frame.querySelector('article')?.lastElementChild?.textContent?.includes(end);
  }, {timeout:150000,polling:150}, marker);
}
async function rendered(p, marker) {
  return p.$eval('#live-frame', (f, end) => {
    const article = f.contentDocument.querySelector('article');
    const headings = [...article.querySelectorAll('h2')];
    const boundaries = [...article.textContent.matchAll(/(?:START|END)_SECTION_\d{4}/g)].map(m => m[0]);
    const expected = Array.from({length:590}, (_, i) => {
      const id = String(i + 1).padStart(4, '0');
      return ['START_SECTION_' + id, 'END_SECTION_' + id];
    }).flat();
    return {sections:headings.length, ordered:headings.every((h,i) => h.textContent.trim() === 'Bagian ' + String(i + 1).padStart(4, '0'))
      && boundaries.length === expected.length && boundaries.every((s,i) => s === expected[i]),
    tables:article.querySelectorAll('table').length, endMarker:article.lastElementChild.textContent.includes(end)};
  }, marker);
}
const complete = r => r.sections === 590 && r.tables === 590 && r.ordered && r.endMarker;
const external = [], errors = [];
let requests = 0;
async function studio(context, base) {
  const p = await context.newPage();
  p.on('request', req => {
    const url = req.url();
    if (/^(https?|wss?):/.test(url)) {
      requests++;
      if (new URL(url).origin !== base) external.push(new URL(url).origin);
    }
  });
  p.on('pageerror', ex => errors.push(String(ex.message || ex)));
  await p.setViewport({width:1440,height:960});
  await p.evaluateOnNewDocument(() => {
    try { localStorage.setItem('pf.ui.lang', 'en'); } catch { /* sandboxed frames */ }
  });
  await p.goto(base + '/#/workspace');
  await p.waitForSelector('#editor', {visible:true});
  return p;
}
async function events(p) { return p.evaluate(() => window.pfNativeObserved); }
function trusted(journal, type, extra = () => true) { return journal.some(e => e.type === type && e.trusted && extra(e)); }

await mkdir(output, {recursive:true});
const work = await mkdtemp(join(tmpdir(), 'paperforma-native-590-'));
let env, activePage;
try {
  assert.equal(result.fixtureSha256, 'eefd116818e339f7129735b07f43acb1080ea529c3726899108c7ee3db2a5cde');
  assert.equal(manifest.profile, 'production');
  assert.equal(result.distTreeSha256, manifest.distTreeSha256);
  if (!pilot) {
    assert.equal(result.candidateSha256, manifest.candidateSha256);
    assert.equal(run.identity.candidateSha256, result.candidateSha256);
    assert.equal(run.identity.distTreeSha256, result.distTreeSha256);
    assert.ok(result.runId);
  }
  env = await launch({dir:'dist', port:Number(process.env.PF_NATIVE_PORT || 4984)});
  const ctx = await env.browser.createBrowserContext({downloadBehavior:{policy:'allow',downloadPath:work}});
  await ctx.overridePermissions(env.base,['clipboard-read','clipboard-write','clipboard-sanitized-write']);
  const p = await studio(ctx, env.base);
  activePage = p;
  const cdp = await p.createCDPSession();
  result.browser = await env.browser.version();
  await p.evaluate(() => {
    window.pfNativeObserved = [];
    for (const type of ['keydown','input','paste','copy','change','compositionstart','compositionupdate','compositionend','click']) {
      // The browser may target a text-bearing child of a contenteditable.
      // Capture clipboard delivery before the editor handles or stops the event.
      document.addEventListener(type,event => window.pfNativeObserved.push({type,
        trusted:event.isTrusted, prevented:event.defaultPrevented, cancelable:event.cancelable,
        key:event.key, inputType:event.inputType, target:event.target?.id || '',
        inEditor:event.composedPath().some(node => node?.id === 'editor'), time:Math.round(performance.now())}),
      type === 'paste' || type === 'copy');
    }
  });
  await p.focus('#editor');
  await p.keyboard.press('F12');
  const guard = await p.evaluate(() => ({qa:typeof window.__pf !== 'undefined', event:window.pfNativeObserved.find(e => e.key === 'F12')}));
  let expected = fixture;
  const original = join(work, 'public-590.md');
  await writeFile(original, fixture);
  await (await p.$('#file-open')).uploadFile(original);
  await preview(p, 'END_SECTION_0590');
  let current = await digestEditor(p);
  const changed = trusted(await events(p), 'change', e => e.target === 'file-open');
  await p.focus('#editor'); await p.keyboard.press('F12');
  const largeHost = await p.$eval('#editor', e => ({tag:e.tagName,role:e.getAttribute('role'),editable:e.isContentEditable,
    event:window.pfNativeObserved.filter(x=>x.key==='F12').at(-1)}));
  const blocked = e => e?.trusted && e.cancelable && e.prevented && e.inEditor;
  verify('productionGuard', {...guard, largeHost}, !guard.qa && blocked(guard.event) && blocked(largeHost.event));
  verify('importExact', {...current, expectedSha256:sha(expected), trustedFileChange:changed}, changed && current.sha256 === sha(expected));

  const pasteTail = 'NATIVE590_PASTE';
  expected += '\n\n' + pasteTail;
  await p.focus('#editor');
  await chord(p, 'Control', 'KeyA');
  const all = await p.$eval('#editor', e => ({start:e.selectionStart,end:e.selectionEnd}));
  await p.evaluate(s => navigator.clipboard.writeText(s), expected);
  await chord(p, 'Control', 'KeyV');
  await preview(p, pasteTail);
  current = await digestEditor(p);
  const pasteEvents = (await events(p)).filter(e => e.type === 'paste');
  const pasted = trusted(pasteEvents, 'paste', e => e.inEditor);
  const pastedSource = current;
  // A rich fragment must still take the studio's official paste-at-cursor
  // path when the delivered ClipboardEvent targets a child of the large host.
  const richTail = 'NATIVE590_RICH_FRAGMENT';
  await chord(p,'Control','End');
  await p.evaluate(async text => navigator.clipboard.write([new ClipboardItem({
    'text/plain':new Blob([text],{type:'text/plain'}), 'text/html':new Blob(['<b>'+text+'</b>'],{type:'text/html'})
  })]),richTail);
  await chord(p,'Control','KeyV');
  const rich = await digestEditor(p);
  const offered = await p.$eval('#notices',n=>[...n.querySelectorAll('button')].some(b=>b.textContent.includes('Convert this part to Markdown')));
  await chord(p,'Control','KeyZ');
  const restoredPlain = await digestEditor(p);
  const richProof = {sha256:rich.sha256,expectedSha256:sha(expected+richTail),offered,afterUndo:restoredPlain.sha256};
  verify('nativePaste', {...pastedSource, originalSelection:all, trustedPaste:pasted, pasteEvents, expectedSha256:sha(expected),rich:richProof},
    pasted && all.start === 0 && all.end === fixture.length && pastedSource.sha256 === sha(expected)
      && richProof.sha256===richProof.expectedSha256 && offered && restoredPlain.sha256===sha(expected));

  await p.focus('#editor');
  const cursor = () => p.$eval('#editor', e => {
    const s = getSelection(), n = s?.anchorNode;
    return {start:e.selectionStart, end:e.selectionEnd, anchor:n?.nodeName, owner:n?.parentElement?.nodeName,
      anchorOffset:s?.anchorOffset, direction:e.selectionDirection};
  });
  await chord(p,'Control','End'); const atEnd = await cursor();
  await chord(p,'Control','Home'); const atHome = await cursor();
  await p.keyboard.press('ArrowRight'); const right = await cursor();
  await p.keyboard.press('ArrowRight'); const twice = await cursor();
  const navigation = {atEnd,atHome,right,twice};
  await p.keyboard.type('A');
  expected = expected.slice(0,2) + 'A' + expected.slice(2);
  current = await digestEditor(p);
  verify('editStart', {...current,navigation,expectedSha256:sha(expected)},
    current.sha256 === sha(expected) && current.start === 3 && current.end === 3
      && atEnd.start === expected.length - 1 && atHome.start === 0 && right.start === 1 && twice.start === 2);

  // Scroll only. A trusted click determines the actual editing position.
  const point = await p.$eval('#editor', async e => {
    e.scrollTop = Math.floor((e.scrollHeight - e.clientHeight) / 2);
    await new Promise(requestAnimationFrame);
    const r = e.getBoundingClientRect();
    return {x:r.left + r.width * .35, y:r.top + r.height * .5, scrollTop:e.scrollTop, scrollHeight:e.scrollHeight};
  });
  await p.mouse.click(point.x,point.y);
  let mid = await p.$eval('#editor', e => e.selectionStart);
  const middleHit = {halfHeight:{...point, offset:mid}};
  if (await p.$eval('#editor',e=>e.isContentEditable)) {
    // Estimated block heights are allowed to differ from character fractions.
    // Scroll the known central paragraph onscreen, then click its measured glyph.
    const glyph = await p.$eval('#editor',async e=>{
      const needle='Paragraf 0295.3: Kalimat';
      const walker=document.createTreeWalker(e,NodeFilter.SHOW_TEXT);
      let node;
      while ((node=walker.nextNode()) && !node.nodeValue.includes(needle)) { /* next text run */ }
      if (!node) throw new Error('The central paragraph has no editable DOM text');
      const offset=node.nodeValue.indexOf(needle)+needle.length-2;
      node.parentElement.scrollIntoView({block:'start',inline:'start'});
      const range=document.createRange();range.setStart(node,offset);range.setEnd(node,offset+1);
      const tick=()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      await tick();
      for (let i=0;i<3;i++) {
        const g=range.getBoundingClientRect(),box=e.getBoundingClientRect();
        e.scrollTop+=g.y-box.y-box.height/2; e.scrollLeft+=g.x-box.x-box.width/2;
        await tick();
      }
      const g=range.getBoundingClientRect(),box=e.getBoundingClientRect();
      const x=g.x+g.width/2,y=g.y+g.height/2;
      return {x,y,width:g.width,height:g.height,contained:x>box.left&&x<box.right&&y>box.top&&y<box.bottom,
        scrollTop:e.scrollTop,scrollHeight:e.scrollHeight,hit:e.contains(document.elementFromPoint(x,y))};
    });
    assert.ok(glyph.width>0 && glyph.height>0 && glyph.contained && glyph.hit,'visible central editable glyph '+JSON.stringify(glyph));
    await p.mouse.click(glyph.x,glyph.y);
    mid=await p.$eval('#editor',e=>e.selectionStart);
    middleHit.targeted={...glyph,offset:mid};
  }
  // Keep the functional edit in prose so the release generator's sentinels
  // and Markdown table grammar remain independently checkable.
  for (let n=0; n<18 && !/Kalimat|contoh|keterbacaan/.test(expected.slice(mid - 30, mid + 30)); n++) {
    await p.keyboard.press('ArrowDown');
    mid = await p.$eval('#editor', e => e.selectionStart);
  }
  assert.ok(mid > expected.length * .35 && mid < expected.length * .65,'native middle hit '+JSON.stringify(middleHit));
  assert.ok(/Kalimat|contoh|keterbacaan/.test(expected.slice(mid - 30, mid + 30)));
  await p.keyboard.type('M');
  expected = expected.slice(0,mid) + 'M' + expected.slice(mid);
  current = await digestEditor(p);
  verify('editMiddle', {...current, offset:mid, middleHit, expectedSha256:sha(expected)}, current.sha256 === sha(expected) && current.start === mid + 1);
  await chord(p,'Shift','ArrowLeft'); await chord(p,'Control','KeyC');
  const selected = await p.$eval('#editor', async e => ({start:e.selectionStart,end:e.selectionEnd,clipboard:await navigator.clipboard.readText()}));
  verify('selectionAndCopy', selected, selected.start === mid && selected.end === mid+1 && selected.clipboard === 'M'
    && trusted(await events(p),'copy'));

  // Keep this edit outside the project's documented 1,200 ms coalescing window.
  await delay(1300);
  await chord(p,'Control','End'); await p.keyboard.type('Z');
  const beforeEnd = expected;
  expected += 'Z';
  current = await digestEditor(p);
  verify('editEnd', {...current, expectedSha256:sha(expected)}, current.sha256 === sha(expected) && current.start === expected.length);
  await chord(p,'Control','KeyZ');
  const undo = await digestEditor(p);
  await chord(p,'Control','KeyY');
  const redo = await digestEditor(p);
  verify('undoRedo',{undoSha256:undo.sha256,redoSha256:redo.sha256, expectedUndo:sha(beforeEnd),expectedRedo:sha(expected)},
    undo.sha256 === sha(beforeEnd) && redo.sha256 === sha(expected));

  await chord(p,'Control','End');
  await cdp.send('Input.imeSetComposition',{text:'漢',selectionStart:1,selectionEnd:1});
  await cdp.send('Input.imeSetComposition',{text:'漢字',selectionStart:2,selectionEnd:2});
  await cdp.send('Input.insertText',{text:'漢字'});
  expected += '漢字';
  current = await digestEditor(p);
  const journal = await events(p);
  const composition = journal.filter(e => e.type.startsWith('composition'));
  const input = journal.filter(e => e.type === 'input' && e.time >= composition[0]?.time);
  // Chromium sends an untrusted compositionend from CDP's commit command.
  // Retain its observed trust and prove the committed result via the editable
  // value and the saved/reopened source, independent of the event label.
  verify('imeCommit',{...current, expectedSha256:sha(expected), composition, input,
    driver:'Chromium native renderer Input.imeSetComposition + Input.insertText'},
    ['compositionstart','compositionupdate'].every(type => trusted(composition,type))
      && composition.some(e => e.type === 'compositionend' && !e.prevented)
      && trusted(input,'input', e => e.inputType === 'insertCompositionText') && current.sha256 === sha(expected));
  const tail = pasteTail + 'Z漢字';
  await preview(p,tail);
  const proof = await rendered(p,tail); verify('previewComplete',proof,complete(proof));

  await p.click('.ws-actions [data-action=publish]'); await p.click('#dlg-publish input[value=print]');
  if (await p.$('#pub-ack')) await p.click('#pub-ack');
  await p.click('#pub-go');
  await p.waitForFunction(() => {
    const area=document.querySelector('#publish-progress');
    return !area.hidden && /paginating|pagination|pass \d|page \d/i.test(area.textContent);
  },{timeout:150000,polling:60});
  const progress = await p.$eval('#publish-progress',e=>e.textContent.trim());
  await p.click('#pub-cancel');
  await p.waitForFunction(() => /cancelled/i.test(document.querySelector('#publish-result').textContent),{timeout:30000});
  const cancel = await p.$eval('#publish-result',e=>e.textContent.trim());
  current = await digestEditor(p);
  verify('progressAndCancel',{progress,cancel,sourceSha256:current.sha256,expectedSha256:sha(expected)},
    current.sha256 === sha(expected) && trusted(await events(p),'click',e=>e.target==='pub-cancel'));
  await p.keyboard.press('Escape');
  await p.click('#src-menu-btn'); await p.click('#src-menu [data-action=save-bundle]');
  let downloaded;
  for(let i=0;i<300 && !downloaded;i++) {
    downloaded=(await readdir(work)).find(n=>n.endsWith('.pfproj'));
    if (!downloaded) await delay(100);
  }
  assert.ok(downloaded,'project bundle download');
  const bundle = join(output,'native-590.pfproj'); await copyFile(join(work,downloaded),bundle);
  const bytes = await readFile(bundle), files = unzipSync(bytes);
  const sourceSha256 = sha(files['source.md']);
  const metadata = JSON.parse(new TextDecoder().decode(files['project.json']));
  const inputs = metadata.inputs.map(i=>({kind:i.kind,path:i.plainFile,sha256:sha(files[i.plainFile]),declaredSha256:i.rawSourceHash}));
  const originalInput = inputs.find(i=>i.kind==='markdown-file' && i.sha256===sha(fixture) && i.declaredSha256===i.sha256);
  const pasteInput = inputs.find(i=>i.kind==='paste-plain' && i.sha256===sha(fixture+'\n\n'+pasteTail) && i.declaredSha256===i.sha256);
  verify('bundleExact',{path:'native-590.pfproj',sha256:sha(bytes),bytes:bytes.length,sourceSha256,expectedSha256:sha(expected),inputs},
    sourceSha256 === sha(expected) && Boolean(originalInput && pasteInput));
  await ctx.close();

  const fresh = await env.browser.createBrowserContext(), restored = await studio(fresh,env.base);
  activePage = restored;
  assert.equal(await restored.$eval('#editor',e=>e.value.length),0);
  await (await restored.$('#file-open')).uploadFile(bundle); await preview(restored,tail);
  const restoredSource = await digestEditor(restored), restoredView = await rendered(restored,tail);
  verify('freshReopen',{sha256:restoredSource.sha256, expectedSha256:sha(expected), ...restoredView},
    restoredSource.sha256 === sha(expected) && complete(restoredView));
  await fresh.close();
  verify('noExternalRequests',{requests,external,pageErrors:errors},requests>0 && external.length===0 && errors.length===0);
  result.status = checks.every(k => result.checks[k].status === 'PASS') ? 'PASS' : 'FAIL';
} catch (error) {
  result.status = 'FAIL';
  result.error = String(error.stack || error);
  if (activePage && !activePage.isClosed()) {
    try {
      result.uiAtFailure = await activePage.evaluate(() => ({
        active:document.activeElement?.id, host:document.querySelector('#editor')?.tagName,
        render:document.querySelector('#render-state')?.textContent,
        publish:document.querySelector('#publish-result')?.textContent?.slice(0,600),
        progress:document.querySelector('#publish-progress')?.textContent?.slice(0,200),
        gate:document.querySelector('#publish-gate')?.textContent?.slice(0,600),
        journal:window.pfNativeObserved?.slice(-15),
      }));
    } catch (diagnostic) { result.diagnosticError = String(diagnostic); }
  }
  console.error(result.error); process.exitCode=1;
} finally {
  if (env) await env.close();
  result.finished = new Date().toISOString();
  await writeFile(join(output,'results.json'),JSON.stringify(result,null,2)+'\n');
  await rm(work,{force:true,recursive:true});
}
