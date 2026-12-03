/** Chromium creates a separate native layout object for every text run and hard
 * break inside a textarea. For many-line sources use the browser's plaintext
 * editing host with the full source in groups of consecutive lines. Both
 * fields expose UTF-16 offsets, including across the groups. */
type Direction = 'forward' | 'backward' | 'none';
type Point = {node: Node; offset: number};
type Span = {start: number; end: number; direction: Direction};
const flatTag = 'pf-source-text';
const startRange = (): Span => ({start: 0, end: 0, direction: 'none'});
const scrollPositions = new WeakMap<HTMLElement, {top: number; left: number}>();

function lf(value: string): string {
  return value.includes('\r') ? value.replace(/\r\n?/g, '\n') : value;
}

class PlaintextSource extends HTMLElement {
  private saved = startRange();
  private change?: {before: string; start: number; end: number; inserted: string; regroup: boolean};
  private composing = false;

  connectedCallback(): void {
    this.addEventListener('focus', this.restore);
    this.addEventListener('keydown', this.documentShortcut);
    this.addEventListener('copy', this.copyOrCut);
    this.addEventListener('cut', this.copyOrCut);
    this.addEventListener('beforeinput', this.beforeInput);
    this.addEventListener('input', this.afterInput);
    this.addEventListener('compositionstart', this.startComposition);
    this.addEventListener('compositionend', this.endComposition);
    this.ownerDocument.addEventListener('selectionchange', this.remember);
  }

  disconnectedCallback(): void {
    this.removeEventListener('focus', this.restore);
    this.removeEventListener('keydown', this.documentShortcut);
    this.removeEventListener('copy', this.copyOrCut);
    this.removeEventListener('cut', this.copyOrCut);
    this.removeEventListener('beforeinput', this.beforeInput);
    this.removeEventListener('input', this.afterInput);
    this.removeEventListener('compositionstart', this.startComposition);
    this.removeEventListener('compositionend', this.endComposition);
    this.ownerDocument.removeEventListener('selectionchange', this.remember);
  }

  get value(): string {
    return this.textContent ?? '';
  }

  set value(next: string) {
    const text = lf(next);
    if (text === this.value) return;
    this.writeText(text);
    this.setSelectionRange(text.length, text.length);
  }

  private writeText(text: string): void {
    const content = this.ownerDocument.createDocumentFragment();
    let start = 0, end = 0, lines = 0;
    for (;;) {
      const newline = text.indexOf('\n',end);
      end = newline < 0 ? text.length : newline + 1;
      lines++;
      if (lines === 64 || newline < 0) {
        const block = this.ownerDocument.createElement('span');
        block.className = 'source-lines';
        block.style.setProperty('--source-lines',String(lines));
        block.textContent = text.slice(start,end);
        content.append(block);
        start = end; lines = 0;
      }
      if (newline < 0) break;
    }
    this.replaceChildren(content);
  }

  private offset(node: Node, offset: number): number {
    // Each complete line group normally has one text node. Sum string lengths
    // (including hard line breaks) without asking layout for rendered text.
    if (node.nodeType === Node.TEXT_NODE && node.parentNode?.parentNode === this && node.parentNode.childNodes.length === 1) {
      let total = offset;
      for (let block = node.parentNode.previousSibling; block; block = block.previousSibling) total += block.textContent?.length ?? 0;
      return total;
    }
    const prefix = this.ownerDocument.createRange();
    prefix.selectNodeContents(this);
    prefix.setEnd(node, offset);
    return prefix.toString().length;
  }

  private point(offset: number): Point {
    const walker = this.ownerDocument.createTreeWalker(this, NodeFilter.SHOW_TEXT);
    let remaining = offset;
    let last: Text | undefined;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      last = node as Text;
      if (remaining < last.length) return {node: last, offset: remaining};
      if (remaining === last.length) {
        // After a group's final LF, the rendered caret belongs to the next
        // line, not the invisible trailing end of the previous block.
        const next = walker.nextNode();
        return next ? {node: next, offset: 0} : {node: last, offset: last.length};
      }
      remaining -= last.length;
    }
    return {node: last ?? this, offset: last?.length ?? 0};
  }

  private remember = (): void => {
    const sel = this.ownerDocument.getSelection();
    if (!sel?.anchorNode || !sel.focusNode || !this.contains(sel.anchorNode) || !this.contains(sel.focusNode)) return;
    const a = this.offset(sel.anchorNode, sel.anchorOffset);
    const b = this.offset(sel.focusNode, sel.focusOffset);
    this.saved = {start: Math.min(a,b), end: Math.max(a,b), direction: a === b ? 'none' : a > b ? 'backward' : 'forward'};
  };

  private restore = (): void => {
    if (this.ownerDocument.activeElement !== this) return;
    const {start,end,direction} = this.saved;
    const a = this.point(direction === 'backward' ? end : start);
    const b = this.point(direction === 'backward' ? start : end);
    this.ownerDocument.getSelection()?.setBaseAndExtent(a.node,a.offset,b.node,b.offset);
  };

  get selectionStart(): number { this.remember(); return this.saved.start; }
  get selectionEnd(): number { this.remember(); return this.saved.end; }
  get selectionDirection(): Direction { this.remember(); return this.saved.direction; }
  set selectionStart(start: number) { this.setSelectionRange(start, Math.max(start, this.selectionEnd)); }
  set selectionEnd(end: number) { this.setSelectionRange(Math.min(this.selectionStart,end),end); }
  setSelectionRange(start: number, end: number, direction: Direction = 'none'): void {
    const length = this.value.length;
    const last = Math.max(0,Math.min(end,length));
    this.saved = {start: Math.max(0, Math.min(start,last)), end: last, direction};
    this.restore();
  }

  select(): void { this.setSelectionRange(0,this.value.length,'forward'); }
  private documentShortcut = (e: KeyboardEvent): void => {
    if (e.defaultPrevented || this.composing || e.isComposing || e.altKey ||
        e.getModifierState('AltGraph') || !(e.ctrlKey || e.metaKey)) return;
    if (e.key.toLowerCase() === 'a' && !e.shiftKey) {
      // Native Select All on editing blocks may stop before a terminal hard LF.
      e.preventDefault(); this.select();
    } else if (e.key === 'Home' || e.key === 'End') {
      // A native block edge can precede its first text caret. Place the caret
      // directly in source text so the next arrow advances one character.
      const end = e.key === 'Home' ? 0 : this.value.length;
      const anchor = this.selectionDirection === 'backward' ? this.selectionEnd : this.selectionStart;
      e.preventDefault();
      if (!e.shiftKey) this.setSelectionRange(end,end);
      else this.setSelectionRange(Math.min(anchor,end),Math.max(anchor,end),end<anchor?'backward':'forward');
      this.scrollTop = end === 0 ? 0 : this.scrollHeight;
      if (end === 0) this.scrollLeft = 0;
    }
  };

  // Block layout can add presentation-only line breaks to a browser's copy
  // serialization. A source editor copies precisely the selected source.
  private copyOrCut = (event: ClipboardEvent): void => {
    if (!event.clipboardData) return;
    const start = this.selectionStart, end = this.selectionEnd;
    if (start === end) return;
    const source = this.value;
    event.clipboardData.setData('text/plain',source.slice(start,end));
    event.preventDefault();
    if (event.type === 'cut') {
      this.writeText(source.slice(0,start) + source.slice(end));
      this.setSelectionRange(start,start);
      this.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'deleteByCut'}));
    }
  };

  private startComposition = (): void => { this.composing = true; this.change = undefined; };
  private endComposition = (): void => { this.composing = false; };

  // A browser can keep a trailing placeholder line at the end of an editable.
  // beforeinput supplies the *native* replacement range (including word deletion).
  // Reconcile only when the native DOM added presentation text or block wrappers.
  // Never rewrite a live IME composition.
  private beforeInput = (e: InputEvent): void => {
    this.change = undefined;
    if (e.isComposing || this.composing) return;
    const type = e.inputType;
    const bounds = e.getTargetRanges?.()[0];
    if (bounds && (!this.contains(bounds.startContainer) || !this.contains(bounds.endContainer))) return;
    let inserted: string;
    if (type === 'insertParagraph' || type === 'insertLineBreak') inserted = '\n';
    else if (type.startsWith('delete')) inserted = '';
    else if (typeof e.data === 'string' && type.startsWith('insert')) inserted = lf(e.data);
    else return;
    const before = this.value;
    let start = bounds ? this.offset(bounds.startContainer,bounds.startOffset) : this.selectionStart;
    let end = bounds ? this.offset(bounds.endContainer,bounds.endOffset) : this.selectionEnd;
    // Plaintext editing hosts can deliver an empty target-range list. A selected
    // range is still exact. At a collapsed caret only infer a one-unit deletion
    // for a literal LF; let the browser choose all other grapheme/word ranges.
    if (type.startsWith('delete') && start === end) {
      if (type === 'deleteContentBackward' && before[start-1] === '\n') start--;
      else if (type === 'deleteContentForward' && before[end] === '\n') end++;
      else return;
    }
    this.change = {before,start,end,inserted,regroup:inserted.includes('\n') || before.slice(start,end).includes('\n')};
  };

  private afterInput = (e: Event): void => {
    const c = this.change;
    this.change = undefined;
    if (this.composing || (e as InputEvent).isComposing || !c) return;
    const expected = c.before.slice(0,c.start) + c.inserted + c.before.slice(c.end);
    if (!c.regroup && this.value === expected) return;
    this.writeText(expected);
    this.setSelectionRange(c.start+c.inserted.length,c.start+c.inserted.length);
  };
}

export type SourceField = HTMLTextAreaElement | PlaintextSource;

function manyLines(text: string): boolean {
  // 4,096 breaks already create thousands of native controls' internal nodes.
  // Short and single-line inputs retain the original textarea.
  if (text.length < 100_000) return false;
  let offset = -1;
  for (let lines = 0; lines < 4096; lines++) {
    offset = text.indexOf('\n', offset + 1);
    if (offset < 0) return false;
  }
  return true;
}

export function createSourceFields(panel: HTMLElement): (source: string, composing: boolean) => void {
  const original = panel.querySelector<HTMLTextAreaElement>('textarea#editor')!;
  const small = original.cloneNode(false) as HTMLTextAreaElement;
  const probe = document.createElement('div');
  try { probe.contentEditable = 'plaintext-only'; }
  catch { return () => {}; }
  if (typeof customElements === 'undefined' || probe.contentEditable !== 'plaintext-only' || typeof InputEvent.prototype.getTargetRanges !== 'function') return () => {};
  if (!customElements.get(flatTag)) customElements.define(flatTag,PlaintextSource);
  panel.addEventListener('scroll', e => {
    const field = e.target;
    if (field instanceof HTMLElement && field.id === 'editor') scrollPositions.set(field,{top:field.scrollTop,left:field.scrollLeft});
  }, {capture:true, passive:true});
  return (source, composing) => {
    if (composing) return;
    const old = panel.querySelector<SourceField>('#editor')!;
    const useFlat = manyLines(source);
    if ((old.localName === flatTag) === useFlat) return;
    const focused = old.ownerDocument.activeElement === old;
    // Drop the old layout tree before asking a focused text control for its
    // caret. The browser can otherwise synchronously lay out a just-assigned
    // multi-megabyte value merely to return its UTF-16 selection positions.
    old.hidden = true;
    const start = old.selectionStart, end = old.selectionEnd, direction = old.selectionDirection;
    const position = scrollPositions.get(old);
    let next: SourceField;
    if (useFlat) {
      next = document.createElement(flatTag) as PlaintextSource;
      next.id = 'editor';
      next.className = 'long-source';
      next.contentEditable = 'plaintext-only';
      next.setAttribute('role','textbox');
      next.setAttribute('aria-multiline','true');
      next.setAttribute('aria-labelledby','t-src');
      next.spellcheck = false;
      next.setAttribute('autocapitalize','off');
    } else next = small.cloneNode(false) as HTMLTextAreaElement;
    next.value = source;
    next.setSelectionRange(start,end,direction);
    old.replaceWith(next);
    if (focused) next.focus({preventScroll:true});
    if (position) { next.scrollTop = position.top; next.scrollLeft = position.left; }
  };
}
