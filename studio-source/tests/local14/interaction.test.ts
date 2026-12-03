// @vitest-environment jsdom
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {guardedShortcut, installInteractionGuard} from '../../src/ui/interaction-guard';

const base = {key:'',code:'',ctrlKey:false,metaKey:false,altKey:false,shiftKey:false,isComposing:false};
describe('PF-LOCAL-IG-1.0 shortcuts',()=>{
  it.each(['i','j','c'])('blocks exact inspect chord %s across supported platforms',letter=>{
    expect(guardedShortcut({...base,key:letter,ctrlKey:true,shiftKey:true},false,false)).toBe('inspect');
    expect(guardedShortcut({...base,key:letter,metaKey:true,altKey:true},true,false)).toBe('inspect');
    expect(guardedShortcut({...base,key:letter,metaKey:true,altKey:true},false,false)).toBeUndefined();
  });
  it.each([['a','select'],['p','print'],['s','save'],['u','source']])('handles Ctrl or Mac Cmd + %s', (key,result)=>{
    expect(guardedShortcut({...base,key,ctrlKey:true},false,false)).toBe(result);
    expect(guardedShortcut({...base,key,metaKey:true},true,false)).toBe(result);
  });
  it('preserves text, AltGraph, IME, zoom and non-matching modifiers',()=>{
    for(const event of [{key:'c',ctrlKey:true},{key:'v',ctrlKey:true},{key:'f',ctrlKey:true},{key:'+',ctrlKey:true},
      {key:'F12',shiftKey:true},{key:'s',ctrlKey:true,metaKey:true},{key:'j',ctrlKey:true,altKey:true,shiftKey:true},
      {key:'i',ctrlKey:true,shiftKey:true,isComposing:true},{key:'Process',code:'KeyI',ctrlKey:true,shiftKey:true}]) {
      expect(guardedShortcut({...base,...event},true,false)).toBeUndefined();
    }
    expect(guardedShortcut({...base,key:'F12'},false,false)).toBe('inspect');
    expect(guardedShortcut({...base,key:'I',ctrlKey:true,shiftKey:true},false,true)).toBeUndefined();
  });
  it('uses logical Latin keys, non-Latin shortcut letters and Mac Option dead-key codes',()=>{
    expect(guardedShortcut({...base,key:'C',code:'KeyU',ctrlKey:true,shiftKey:true},false,false)).toBe('inspect');
    expect(guardedShortcut({...base,key:'Ы',code:'KeyS',ctrlKey:true},false,false)).toBe('save');
    expect(guardedShortcut({...base,key:'/',code:'KeyS',ctrlKey:true},false,false)).toBeUndefined();
    expect(guardedShortcut({...base,key:'Dead',code:'KeyI',metaKey:true,altKey:true},true,false)).toBe('inspect');
    expect(guardedShortcut({...base,key:'u',metaKey:true,altKey:true},true,false)).toBe('source');
  });
});

describe('studio and frame lifecycle',()=>{
  const notice=vi.fn();
  let detach:()=>void;
  beforeEach(()=>{
    document.body.innerHTML='<div id="shell" tabindex="0"></div><textarea id="editor"></textarea><pre id="raw-view" tabindex="0">recovery</pre><div id="p-pages"></div><div id="drop-overlay" hidden></div>';
    detach=installInteractionGuard(document,{shortcut:notice,importFiles:vi.fn()});
  });
  afterEach(()=>{detach();notice.mockClear();document.body.replaceChildren();});
  const fire=(node:EventTarget,type:string,init:KeyboardEventInit={})=>node.dispatchEvent(new KeyboardEvent(type,{bubbles:true,composed:true,cancelable:true,...init}));
  it('ignores noncancelable keys and suppresses repeated notices',()=>{
    const shell=document.querySelector('#shell')!;
    expect(fire(shell,'keydown',{key:'p',ctrlKey:true,cancelable:false})).toBe(true);
    expect(notice).not.toHaveBeenCalled();
    expect(fire(shell,'keydown',{key:'p',ctrlKey:true})).toBe(false);
    expect(fire(shell,'keydown',{key:'p',ctrlKey:true,repeat:true})).toBe(false);
    expect(notice).toHaveBeenCalledTimes(1);
  });
  it('preserves work-area selection, context menu and drag including nested editable and shadow controls',()=>{
    const host=document.querySelector('#shell')!,shadow=host.attachShadow({mode:'open'});
    shadow.innerHTML='<div contenteditable="plaintext-only"><strong id="nested">kept</strong></div><input>';
    for(const element of [document.querySelector('#editor')!,shadow.querySelector('#nested')!,shadow.querySelector('input')!]){
      for(const type of ['selectstart','dragstart','contextmenu'])expect(fire(element,type)).toBe(true);
      expect(fire(element,'keydown',{key:'a',ctrlKey:true})).toBe(true);
    }
    expect(fire(host,'keydown',{key:'a',ctrlKey:true})).toBe(true);
    const raw=document.querySelector('#raw-view')!;
    expect(fire(raw,'keydown',{key:'a',ctrlKey:true})).toBe(true);
    expect(fire(raw,'contextmenu')).toBe(true);
  });
  it('dismisses an orphaned external drag without importing and resets on Escape',()=>{
    vi.useFakeTimers();
    try {
      const overlay=document.getElementById('drop-overlay')!, target=document.getElementById('shell')!;
      const enter=()=>{
        const e=new Event('dragenter',{bubbles:true,cancelable:true});
        Object.defineProperty(e,'dataTransfer',{value:{types:['Files'],files:[]}});
        target.dispatchEvent(e);expect(overlay.hidden).toBe(false);
      };
      enter();vi.advanceTimersByTime(2100);expect(overlay.hidden).toBe(true);
      enter();expect(fire(target,'keydown',{key:'Escape'})).toBe(true);expect(overlay.hidden).toBe(true);
    } finally {vi.useRealTimers();}
  });
  it('detaches on teardown; repeat loads preserve browser context menus and removed frame is released',async()=>{
    const host=document.querySelector('#p-pages')!,frame=document.createElement('iframe');host.append(frame);
    frame.dispatchEvent(new Event('load'));frame.dispatchEvent(new Event('load'));
    const old=frame.contentDocument!,event=new Event('contextmenu',{bubbles:true,cancelable:true});
    const spy=vi.spyOn(event,'preventDefault');
    expect(old.dispatchEvent(event)).toBe(true);expect(spy).not.toHaveBeenCalled();
    frame.remove();await Promise.resolve();
    expect(fire(old,'contextmenu')).toBe(true);
    detach();expect(fire(document.querySelector('#shell')!,'contextmenu')).toBe(true);
  });
});
