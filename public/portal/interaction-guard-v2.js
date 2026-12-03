// Interface shortcuts only. Access decisions are always made by the server.
(() => {
    const attached = new WeakSet();
    const frames = '#live-frame, #p-pages > iframe, body > iframe[title="PaperForma print"], #pf-book-print, #format-cards iframe';
    const native = 'input, textarea, select, [role="textbox"], video, audio';
    function install(doc) {
        if (!doc || attached.has(doc)) return;
        attached.add(doc);
        const ownsInput = event => event.isComposing || event.keyCode === 229 ||
            event.composedPath().some(node => node.isContentEditable || node.matches?.(native));
        doc.addEventListener('keydown', event => {
            if (!event.cancelable || event.defaultPrevented || ownsInput(event) ||
                event.getModifierState?.('AltGraph')) return;
            const key = event.key.toLowerCase();
            const inspect = ['i', 'j', 'c'].includes(key) &&
                ((event.ctrlKey && event.shiftKey) || (event.metaKey && event.altKey));
            const source = key === 'u' && (event.ctrlKey || event.metaKey) && !event.shiftKey;
            if (key === 'f12' || inspect || source) event.preventDefault();
        });
        doc.addEventListener('contextmenu', event => {
            if (!event.cancelable || ownsInput(event) || doc.getSelection()?.toString()) return;
            if (event.composedPath().some(node => node.matches?.('a[href], button, summary'))) return;
            event.preventDefault();
        });
        function bindFrame(frame) {
            if (!frame?.matches?.(frames)) return;
            try { install(frame.contentDocument); } catch (error) {
                if (error.name !== 'SecurityError') throw error;
            }
        }
        doc.addEventListener('load', event => bindFrame(event.target), true);
        doc.querySelectorAll(frames).forEach(bindFrame);
    }
    install(document);
})();
