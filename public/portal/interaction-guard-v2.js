/* PaperForma soft interaction guard. Browser UX only; not DRM or access control.
 * Opt in explicitly with data-pf-guard on non-editable surfaces. Do not stack
 * with interaction-guard.js or interaction-guard-v2.js. No network/telemetry.
 * Exempt editor, forms, print, controls and assistive interactions.
 */
(() => {
  'use strict';
  const doc = document;
  const installed = Symbol.for('paperforma.softGuard.v1');
  if (doc[installed]) return;
  doc[installed] = true;
  const protectedSurface = '[data-pf-guard]';
  const exempt = '[data-pf-guard-exempt], input, textarea, select, option, button, a[href], summary, video, audio, canvas, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="combobox"], [role="menuitem"], [role="button"], [role="slider"], [role="spinbutton"], [role="listbox"], [role="option"], [role="tab"], [role="grid"], [role="dialog"]';
  const pathFor = e => typeof e.composedPath === 'function' ? e.composedPath() : [e.target];
  const matches = (node, selector) => typeof node?.matches === 'function' && node.matches(selector);
  const exempted = path => path.some(node => node?.isContentEditable || matches(node, exempt));
  function eligible(e) {
    if (e.defaultPrevented || !e.cancelable || e.isComposing || e.keyCode === 229 || e.getModifierState?.('AltGraph')) return false;
    const path = pathFor(e);
    return path.some(node => matches(node, protectedSurface)) && !exempted(path);
  }
  doc.addEventListener('keydown', e => {
    if (!eligible(e)) return;
    const key = String(e.key || '').toLowerCase();
    const inspect = ['i','j','c'].includes(key) && ((e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey) || (e.metaKey && e.altKey && !e.ctrlKey && !e.shiftKey));
    const source = key === 'u' && !e.shiftKey && !e.altKey && ((e.ctrlKey && !e.metaKey) || (e.metaKey && !e.ctrlKey));
    if (key === 'f12' || inspect || source) e.preventDefault();
  });
  doc.addEventListener('contextmenu', e => {
    if (!eligible(e) || e.shiftKey || e.ctrlKey || e.altKey || e.metaKey) return;
    // Keep keyboard/assistive invocation and touch/pen interactions available.
    if (e.button !== 2 || (e.pointerType && e.pointerType !== 'mouse')) return;
    if (doc.getSelection?.()?.toString()) return;
    e.preventDefault();
  });
})();
