import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {launch,openStudio,page,setSource} from '../e2e/lib.mjs';

const digest=text=>createHash('sha256').update(text).digest('hex');
const trig=readFileSync('fixtures/rc6/user-trigonometry.md','utf8'), trigHash=digest(trig).slice(0,10);
const accepted='18e95cfc86746f088967c37ad7172a09b448fd0fc367220711d6006294ec87a3';
const env=await launch({dir:process.env.PF_PREVIEW_READY_DIST||'dist-qa',port:Number(process.env.PF_PREVIEW_READY_PORT||4596)});
try {
  const p=await page(env,{lang:'en'});
  await p.evaluateOnNewDocument(expected=>{
    if (window!==top) return;
    const record=window.previewProbe={assignments:0,dispatches:[],commits:[],action:null};
    const original=Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype,'srcdoc');
    Object.defineProperty(HTMLIFrameElement.prototype,'srcdoc',{...original,set(html) {
      if (this.id!=='live-frame') {original.set.call(this,html);return;}
      record.assignments++;
      const action=record.action && html.includes(record.action.match) ? record.action : null;
      if(action) record.action=null;
      // Missing article is a controlled bad navigation, parsed by the real browser.
      const assigned=action?.kind==='bad' ? html.replace('id="pf-content"','id="wrong-content"') : html;
      original.set.call(this,assigned);
      if(!action) return;
      record.dispatches.push({kind:action.kind,ready:window.__pf?.state().view.status});
      if(action.kind==='join') document.querySelector('[data-action=open-workspace]').click();
      if(action.kind==='edit') {
        const editor=document.querySelector('#editor');editor.value=action.next;
        editor.dispatchEvent(new Event('input',{bubbles:true}));
      }
      if(action.kind==='undo')document.querySelector('#btn-undo').click();
      if(action.kind==='new'){
        document.querySelector('[data-action=new]').click();
        document.querySelector('#dlg-choice[open] button[value=discard]')?.click();
      }
    }});
    function shape(n) {
      if(n.nodeType===3) return n.nodeValue;
      if(n.nodeType!==1) return null;
      return [n.localName,[...n.attributes].filter(a=>a.name!=='id'&&!a.name.startsWith('data-')).map(a=>[a.name,a.value]),Array.from(n.childNodes,shape)];
    }
    document.addEventListener('DOMContentLoaded',()=>{
      const status=document.querySelector('#src-hash');
      new MutationObserver(()=>{
        const text=status.textContent;
        if (!text.trim()) return;
        const doc=document.querySelector('#live-frame').contentDocument, nodes=[...(doc?.querySelectorAll('.pf-math')??[])];
        const row={text,state:doc?.readyState,sourceHead:(document.querySelector('#editor')?.value??'').slice(0,72),visibleHash:doc?.head?.querySelector('meta[name=pf-render-input-hash]')?.content,
          hash:window.__pf?.state().view.hash,mathCount:nodes.length,article:!!doc?.querySelector('article#pf-content')};
        record.commits.push(row);
        if(!text.includes(expected))return;
        // Serialize synchronously at the public revision marker. The browser may
        // continue parsing after this observer returns.
        try {
          const tuples=nodes.map(n=>{
            const m=n.querySelector('.katex-mathml math'),v=n.querySelector('.katex-html');
            return [n.dataset.sourceTex,n.dataset.tex,n.classList.contains('pf-math-display'),
              m.querySelector('annotation[encoding="application/x-tex"]').textContent,Array.from(v.childNodes,shape),Array.from(m.childNodes,shape)];
          });
          crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(tuples))).then(bytes=>{
            row.mathSha256=Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
          });
        }catch(e){row.mathError=String(e);}
      }).observe(status,{childList:true,characterData:true,subtree:true});
    });
  },trigHash);
  await openStudio(p,env.base);
  const arm=(match,kind,next)=>p.evaluate(arg=>{window.previewProbe.action=arg;},{match,kind,next});
  const waitForText=text=>p.waitForFunction(s=>document.querySelector('#editor').value===s && window.__pf.state().view.status==='ready' &&
    window.__pf.state().revision===window.__pf.state().view.revision,{polling:50,timeout:60000},text);
  const reset=async()=>{
    await p.evaluate(()=>document.querySelector('[data-action=new]').click());
    await p.waitForSelector('#dlg-choice[open] button[value=discard]');await p.click('#dlg-choice button[value=discard]');
    await waitForText('');
  };

  // One actual srcdoc assignment serves two refresh callers. Inspect the DOM
  // at the first revision announcement, before any subsequent load can mask it.
  const start=await p.evaluate(()=>window.previewProbe.assignments);
  await arm('pf-math-display','join'); await setSource(p,trig);
  await p.waitForFunction(h=>window.previewProbe.commits.some(x=>x.text.includes(h)&&(x.mathSha256||x.mathError)),{},trigHash);
  const result=await p.evaluate(h=>({marker:window.previewProbe.commits.find(x=>x.text.includes(h)),assignments:window.previewProbe.assignments}),trigHash);
  assert.equal(result.marker.mathSha256,accepted,JSON.stringify(result.marker));
  assert.equal(result.marker.state,'complete');assert.equal(result.marker.mathCount,231);assert.equal(result.marker.visibleHash,result.marker.hash);
  assert.equal(result.assignments-start,1);

  // Reopening the same completed document through the studio route keeps its DOM.
  await p.evaluate(()=>{window.previousPreview=document.querySelector('#live-frame').contentDocument; document.querySelector('a.brand').click();});
  await p.waitForFunction(()=>document.querySelector('#view-workspace').hidden);
  await p.click('[data-action=open-workspace]');await waitForText(trig);
  assert.equal(await p.evaluate(()=>window.previousPreview===document.querySelector('#live-frame').contentDocument),true);

  const scroll=await p.evaluate(()=>{const win=document.querySelector('#live-frame').contentWindow;win.scrollTo(0,400);return win.scrollY;});
  assert.ok(scroll>0);
  const longer=trig+'\n\nSCROLL-RESTORED';await setSource(p,longer);await waitForText(longer);
  const restored=await p.evaluate(()=>document.querySelector('#live-frame').contentWindow.scrollY);
  assert.equal(restored,scroll);

  const obsolete='# OBSOLETE-LIVE\n\nFirst.',latest='# CURRENT-LIVE\n\n[Jump](#h-target)\n\n## Target';
  await arm('OBSOLETE-LIVE','edit',latest);await setSource(p,obsolete);await waitForText(latest);
  const anchors=await p.evaluate(()=>{
    const frame=document.querySelector('#live-frame'),doc=frame.contentDocument;
    const link=[...doc.querySelectorAll('a[href^="#"]')].find(a=>a.textContent==='Jump'),target=doc.getElementById('h-target');
    link?.click();return !!target && doc.activeElement===target && frame.contentDocument===doc;
  });
  assert.equal(anchors,true);
  const obsoleteHash=digest(obsolete).slice(0,10);
  assert.equal(await p.evaluate(h=>window.previewProbe.commits.some(x=>x.text.includes(h)),obsoleteHash),false);

  await reset();
  const undone='# UNDO-WHILST-LOADING';
  await arm('UNDO-WHILST-LOADING','undo');await setSource(p,undone);
  await p.waitForFunction(()=>window.previewProbe.dispatches.some(x=>x.kind==='undo'));await waitForText('');
  assert.equal(await p.evaluate(h=>window.previewProbe.commits.some(x=>x.text.includes(h)),digest(undone).slice(0,10)),false);

  const replaced='# NEW-WHILST-LOADING';
  await arm('NEW-WHILST-LOADING','new');await setSource(p,replaced);
  await p.waitForFunction(()=>window.previewProbe.dispatches.some(x=>x.kind==='new'));await waitForText('');
  // While confirmation is open the old project may still be current.
  // Once the new project owns the editor, an old load cannot publish its hash.
  assert.equal(await p.evaluate(h=>window.previewProbe.commits.some(x=>x.text.includes(h) && x.sourceHead===''),digest(replaced).slice(0,10)),false);
  assert.equal(await p.$eval('#src-hash',n=>n.textContent.includes('rev 0')),true);
  assert.equal(await p.evaluate(()=>document.querySelector('#live-frame').contentDocument.URL),'about:srcdoc');

  const retry='# INVALID-FRAME-CONTROL';
  await arm('INVALID-FRAME-CONTROL','bad');await setSource(p,retry);
  await p.waitForFunction(()=>window.__pf.state().view.status==='failed');
  assert.equal(await p.$eval('#src-hash',n=>n.textContent),'');
  await p.evaluate(()=>document.querySelector('[data-action=open-workspace]').click());await waitForText(retry);
  assert.ok(await p.evaluate(()=>document.querySelector('#live-frame').contentDocument.querySelector('main > article').textContent.includes('INVALID-FRAME-CONTROL')));
  assert.deepEqual(p.log.errors,[]);
  console.log(JSON.stringify({pass:true,firstMarker:result.marker,sameHashAssignments:result.assignments-start,anchors,
    actions:await p.evaluate(()=>window.previewProbe.dispatches),blankReopened:true,retried:true}));
}finally{await env.close();}
