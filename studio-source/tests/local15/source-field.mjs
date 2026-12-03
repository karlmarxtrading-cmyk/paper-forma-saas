// Exercise both real source controls, including the logical break between two
// independently laid out blocks. The 590-section native suite covers full scale.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {launch,openStudio,page,waitReady} from '../e2e/lib.mjs';

const sha = text => createHash('sha256').update(text).digest('hex');
const rows = Array.from({length:4200},(_,i) => `Line ${String(i+1).padStart(4,'0')} — editable טקסט 日本語 ${i%120 === 0 ? 'wide '.repeat(70) : 'value'}`);
const text = rows.join('\n')+'\n';
const env = await launch({dir:process.env.PF_FIELD_DIST || 'dist-qa',port:Number(process.env.PF_FIELD_PORT || 4529)});
try {
  const p = await page(env,{lang:'en'});
  await openStudio(p,env.base);
  const chord=async key=>{await p.keyboard.down('Control');try{await p.keyboard.press(key);}finally{await p.keyboard.up('Control');}};
  const cdp=await p.createCDPSession();
  await cdp.send('Browser.grantPermissions',{origin:env.base,permissions:['clipboardReadWrite','clipboardSanitizedWrite']});
  const observe=()=>p.evaluate(()=>{
    const f=document.querySelector('#editor'),state=window.__pf.state();
    return {tag:f.localName,focused:document.activeElement===f,source:state.source,value:f.value,
      range:[f.selectionStart,f.selectionEnd,f.selectionDirection],liveCount:document.querySelectorAll('#editor').length};
  });
  const checkText=async expected=>{const v=await observe();assert.equal(sha(v.source),sha(expected));assert.equal(sha(v.value),sha(expected));assert.equal(v.liveCount,1);return v;};
  const set=(value,start,end)=>p.evaluate(({value,start,end})=>{
    const f=document.querySelector('#editor');f.focus();f.value=value;f.setSelectionRange(start,end,'backward');f.dispatchEvent(new Event('input',{bubbles:true}));
  },{value,start,end});
  const cross=text.indexOf(rows[63])+rows[63].length-3;
  await set(text,cross,cross+12);
  await waitReady(p);
  let v=await checkText(text);
  assert.equal(v.tag,'pf-source-text');assert.equal(v.focused,true);assert.deepEqual(v.range,[cross,cross+12,'backward']);
  const ax=await cdp.send('Accessibility.getFullAXTree');
  assert.ok(ax.nodes.some(n=>n.role?.value==='textbox'&&n.name?.value==='Source'&&n.properties.some(a=>a.name==='multiline'&&a.value.value===true)));
  const geometry=await p.evaluate(async()=>{
    const e=document.querySelector('#editor'), blocks=[...e.querySelectorAll('.source-lines')];
    const visible=[];
    for(const i of [0,Math.floor(blocks.length/2),blocks.length-1]){
      const b=blocks[i];b.scrollIntoView({block:'center'});
      await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
      const range=new Range();range.setStart(b.firstChild,0);range.setEnd(b.firstChild,3);
      const box=range.getBoundingClientRect(),view=e.getBoundingClientRect();
      // Tall groups can extend above the viewport; select an actual line rect
      // from the complete range that intersects the scrolled editor.
      range.selectNodeContents(b);
      visible.push([...range.getClientRects()].some(r=>r.width>0&&r.bottom>view.top&&r.top<view.bottom)&&box.width>0);
    }
    return {groups:blocks.length,lineCount:e.value.split('\n').length,scrollHeight:e.scrollHeight,
      expectedHeight:e.value.split('\n').length*parseFloat(getComputedStyle(e).lineHeight),
      horizontal:e.scrollWidth>e.clientWidth,visible};
  });
  assert.ok(geometry.groups>32&&geometry.horizontal&&geometry.visible.every(Boolean),JSON.stringify(geometry));
  assert.ok(Math.abs(geometry.expectedHeight-geometry.scrollHeight)<100,JSON.stringify(geometry));
  await p.$eval('#editor',(f,[s,e])=>{f.focus();f.setSelectionRange(s,e,'backward');},[cross,cross+12]);
  await chord('c');
  assert.equal(await p.evaluate(()=>navigator.clipboard.readText()),text.slice(cross,cross+12));
  await chord('x');
  const cut=text.slice(0,cross)+text.slice(cross+12);
  v=await checkText(cut);assert.deepEqual(v.range.slice(0,2),[cross,cross]);
  await chord('v');await checkText(text);
  await p.$eval('#editor',f=>f.setSelectionRange(f.value.length,f.value.length));
  await p.keyboard.press('Enter');await checkText(text+'\n');
  await p.keyboard.press('Backspace');await checkText(text);
  const lineBreak=text.indexOf('\n',text.indexOf(rows[63]));
  await p.$eval('#editor',(f,i)=>f.setSelectionRange(i,i+1),lineBreak);
  await p.keyboard.press('Delete');
  await checkText(text.slice(0,lineBreak)+text.slice(lineBreak+1));
  assert.equal(await p.$eval('#editor',f=>[...f.children].slice(0,-1).every(b=>b.textContent.endsWith('\n'))),true);
  await set(text,0,0);
  await chord('Home');await p.keyboard.press('ArrowRight');await p.keyboard.press('ArrowRight');
  assert.deepEqual((await observe()).range.slice(0,2),[2,2]);
  await chord('End');assert.deepEqual((await observe()).range.slice(0,2),[text.length,text.length]);
  await chord('a');
  assert.deepEqual((await observe()).range.slice(0,2),[0,text.length]);
  await chord('c');
  assert.equal(sha(await p.evaluate(()=>navigator.clipboard.readText())),sha(text));
  await p.keyboard.sendCharacter('tiny');
  v=await checkText('tiny');assert.equal(v.tag,'textarea');assert.equal(v.focused,true);
  await p.keyboard.press('End');await p.keyboard.sendCharacter('!');await checkText('tiny!');

  // Crossing the layout threshold during a composition must leave the
  // native composing surface attached until its compositionend.
  const nearly=rows.slice(0,4096).join('\n');
  await set(nearly,nearly.length,nearly.length);await waitReady(p);
  await p.evaluate(()=>{
    const f=document.querySelector('#editor');window.originalComposingField=f;
    f.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));
    f.value+='\n日本語';f.dispatchEvent(new InputEvent('input',{bubbles:true,isComposing:true,data:'日本語'}));
  });
  assert.equal(await p.evaluate(()=>window.originalComposingField===document.querySelector('#editor')),true);
  await p.$eval('#editor',f=>f.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true,data:'日本語'})));
  await waitReady(p);
  v=await checkText(nearly+'\n日本語');assert.equal(v.tag,'pf-source-text');
  assert.deepEqual(p.log.errors,[]);assert.deepEqual(p.log.external,[]);
  console.log(JSON.stringify({pass:true,geometry,sourceSha256:sha(text),exactCrossBlockCopyCutPaste:true,
    completeNativeCopy:true,compositionCrossing:true,smallFocusRetained:true,accessibilityTextbox:true}));
} finally {await env.close();}
