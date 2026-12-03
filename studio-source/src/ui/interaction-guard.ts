// PF-LOCAL-IG-1.0 applies only to the running studio and the frames it owns.
type Chord = Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'shiftKey' | 'altKey' | 'metaKey' | 'isComposing'>;
type Shortcut = 'inspect' | 'source' | 'save' | 'print' | 'select';
export function guardedShortcut(e: Chord, mac: boolean, altGraph: boolean): Shortcut | undefined {
  if (e.isComposing || altGraph || e.key === 'Process') return;
  const ctrl = e.ctrlKey && !e.metaKey;
  const cmd = mac && e.metaKey && !e.ctrlKey;
  if (e.key === 'F12' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) return 'inspect';
  const macInspector = cmd && e.altKey && !e.shiftKey;
  if (!(ctrl || cmd)) return;
  let key = e.key.toLowerCase();
  // Option may produce a diacritic, a dead key, or a symbol on macOS.
  // Respect a layout's logical ASCII letter (including remapped layouts).
  if (!/^[a-z]$/.test(key) && (macInspector || /^\p{L}$/u.test(key)) && /^Key[A-Z]$/.test(e.code)) {
    key = e.code.slice(3).toLowerCase();
  }
  if ((ctrl && e.shiftKey && !e.altKey) || macInspector) {
    if (['i','j','c'].includes(key)) return 'inspect';
    if (macInspector && key === 'u') return 'source';
  }
  if (e.shiftKey || e.altKey) return;
  if (key === 'u') return 'source';
  if (key === 's') return 'save';
  if (key === 'p') return 'print';
  if (key === 'a') return 'select';
}

const viewer = '#live-frame,#p-pages > iframe,body > iframe[title="PaperForma print"],#pf-book-print';

export type InteractionOptions = {
  shortcut: (kind: 'save' | 'print') => void;
  importFiles: (files: File[]) => void;
};
export function installInteractionGuard(shell: Document, options: InteractionOptions): () => void {
  const mac = /Mac|iPhone|iPad|iPod/.test(shell.defaultView?.navigator.platform ?? '');
  // Scope listeners to these documents only. Never write to document markup,
  // flattened HTML, the print job or the user's downloaded project.
  const dropZone = shell.getElementById('drop-overlay');
  let dropTimeout: ReturnType<typeof setTimeout> | undefined;
  function hideDrop(): void {
    clearTimeout(dropTimeout);
    if (dropZone) dropZone.hidden = true;
  }
  function showDrop(): void {
    if (!dropZone) return;
    dropZone.hidden = false;
    clearTimeout(dropTimeout);
    // An external drag source can cancel without sending the page a final
    // dragleave/drop. A live drag renews this one-shot timer with dragover.
    dropTimeout = setTimeout(hideDrop, 2000);
  }
  const attached = new Map<HTMLIFrameElement, {doc: Document; detach: () => void}>();

  function listen(doc: Document, isShell: boolean): () => void {
    const release = new doc.defaultView!.AbortController();
    const opts = {capture:true, passive:false, signal:release.signal};
    const readingHome = () => isShell && shell.getElementById('view-landing')?.hidden === false;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && dropZone && !dropZone.hidden) hideDrop();
      if (readingHome() || !e.cancelable || e.defaultPrevented) return;
      const action = guardedShortcut(e, mac, e.getModifierState('AltGraph'));
      if (action !== 'save' && action !== 'print') return;
      if (shell.querySelector('dialog[open]')) return;
      e.preventDefault();
      if (!e.repeat) options.shortcut(action);
    };
    const onDrop = (e: DragEvent) => {
      const files = e.dataTransfer?.types.includes('Files') || !!e.dataTransfer?.files.length;
      if (!files) return;
      if (e.cancelable) e.preventDefault();
      if (files && e.type === 'dragover') { showDrop(); return; }
      if (e.type !== 'drop') return;
      const accepted = isShell && dropZone && !dropZone.hidden && e.composedPath().includes(dropZone);
      hideDrop();
      if (files && accepted && e.dataTransfer?.files.length) options.importFiles([...e.dataTransfer.files]);
    };
    doc.addEventListener('dragenter',e=>{if (e.dataTransfer?.types.includes('Files')) showDrop();},opts);
    doc.addEventListener('dragleave',e=>{
      if (!e.relatedTarget && (e.target === dropZone || e.target === doc.documentElement)) hideDrop();
    },opts);
    doc.addEventListener('dragend',hideDrop,opts);
    doc.addEventListener('keydown', onKey, opts);
    doc.addEventListener('dragover',onDrop,opts);
    doc.addEventListener('drop',onDrop,opts);
    if (!isShell) {
      doc.defaultView?.addEventListener('pagehide',e=>{if (!e.persisted) release.abort();},opts);
    }
    return () => release.abort();
  }
  const detachShell = listen(shell,true);
  function sync(frame: HTMLIFrameElement): void {
    const previous = attached.get(frame);
    const doc = frame.contentDocument; // null for a sandboxed opaque or cross-origin frame
    if (previous && previous.doc === doc) return;
    previous?.detach();
    attached.delete(frame);
    if (doc && frame.isConnected) attached.set(frame,{doc,detach:listen(doc,false)});
  }
  function load(e: Event): void {
    const frame = e.target as HTMLIFrameElement;
    if (frame?.matches?.(viewer)) sync(frame);
  }
  shell.addEventListener('load',load,true);
  shell.querySelectorAll<HTMLIFrameElement>(viewer).forEach(sync);
  // All dynamic viewer mounts are direct children of these three hosts.
  // No observation of document content, preview mutations or pagination.
  const observer = new MutationObserver(() => {
    for (const [frame,binding] of attached) {
      if (!frame.isConnected) { binding.detach(); attached.delete(frame); }
    }
  });
  for (const mount of [shell.body,shell.querySelector('#p-pages'),shell.querySelector('#format-cards')]) {
    if (mount) observer.observe(mount,{childList:true});
  }
  function dispose(): void {
    shell.defaultView?.removeEventListener('pagehide',onExit);
    shell.removeEventListener('load',load,true);
    observer.disconnect();
    hideDrop();
    detachShell();
    for (const binding of attached.values()) binding.detach();
    attached.clear();
  }
  function onExit(e: PageTransitionEvent): void { if (!e.persisted) dispose(); }
  shell.defaultView?.addEventListener('pagehide',onExit);
  return dispose;
}
