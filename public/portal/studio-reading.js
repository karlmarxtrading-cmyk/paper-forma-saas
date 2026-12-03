// Adapt the live reading surface only. Printed and exported documents have their own styles.
(() => {
    function attach(frame) {
        if (!(frame instanceof HTMLIFrameElement) || frame.id !== 'live-frame') return;
        const doc = frame.contentDocument;
        if (!doc?.body.matches('.pf-screen.pf-adaptive') || doc.getElementById('pf-portal-reading')) return;
        const style = doc.createElement('style');
        style.id = 'pf-portal-reading';
        style.textContent = '@media screen and (prefers-color-scheme: dark){.pf-screen.pf-adaptive .pf-t-EDT-01{--pf-ink:inherit}}';
        doc.head.append(style);
    }
    document.addEventListener('load', event => attach(event.target), true);
    attach(document.getElementById('live-frame'));
})();
