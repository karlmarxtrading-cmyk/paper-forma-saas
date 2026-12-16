// Revalidate a restored tab without polling or touching local document storage.
(() => {
    if (!location.hash) location.replace('#/workspace');
    const scope = document.documentElement.dataset.storageScope;
    let switched = false;
    let pending, leaving = false, panel, denied = false;
    const labels = {
        id: ['Akses Studio', 'Akses Premium perlu diperbarui. Draf Anda masih di tab ini.', 'Koneksi terputus. Draf tetap tersedia.', 'Periksa kembali', 'Buka akun', 'Unduh teks draf', 'Akun telah berganti. Masuk kembali ke akun semula untuk melanjutkan draf ini.'],
        en: ['Studio access', 'Renew your Premium access. Your draft is still in this tab.', 'Connection interrupted. Your draft is still available.', 'Try again', 'Open account', 'Download draft text', 'The account changed. Sign back in to the original account to continue this draft.']
    };
    function recover() {
        if (switched || pending) return;
        const editor = document.getElementById('editor');
        if (!editor) return;
        const url = URL.createObjectURL(new Blob([editor.value], {type:'text/markdown;charset=utf-8'}));
        const link = document.createElement('a');
        link.href = url;
        link.download = 'PaperForma-draft.md';
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
    }
    function show() {
        const words = labels[document.documentElement.lang === 'en' ? 'en' : 'id'];
        if (!panel) {
            panel = document.createElement('dialog');
            panel.id = 'pf-access-dialog';
            panel.setAttribute('aria-labelledby', 'pf-access-heading');
            panel.innerHTML = '<h2 id="pf-access-heading"></h2><p role="status"></p><button type="button"></button> <a href="/account" target="_blank" rel="noopener"></a> <button type="button"></button>';
            panel.addEventListener('cancel', event => {
                if (denied) event.preventDefault();
            });
            const [retry, save] = panel.querySelectorAll('button');
            retry.onclick = verify;
            save.onclick = recover;
            document.body.append(panel);
        }
        const items = [words[0], words[switched ? 6 : denied ? 1 : 2], ...words.slice(3)];
        panel.querySelector('button:last-child').hidden = switched;
        panel.querySelectorAll('h2,p,button,a').forEach((node,i) => node.textContent = items[i]);
        if (denied && !panel.matches(':modal')) {
            if (panel.open) panel.close();
            panel.showModal();
        } else if (!panel.open) panel.show();
    }
    async function verify() {
        if (leaving || pending || document.hidden) return;
        const request = new AbortController();
        pending = request;
        const timer = setTimeout(() => request.abort(), 7000);
        try {
            const result = await fetch('/workspace/access', {headers:{Accept:'application/json'}, credentials:'same-origin', cache:'no-store', redirect:'manual', signal:request.signal});
            if (leaving || request !== pending) return;
            if ([204, 401, 403].includes(result.status) || result.type === 'opaqueredirect') {
                switched = Boolean(scope && result.headers.get('X-Studio-Scope') !== scope);
                denied = result.status !== 204 || switched;
                if (!denied) {
                    if (panel?.open) panel.close();
                    return;
                }
            }
            show();
        } catch {
            if (!leaving && request === pending) show();
        } finally {
            clearTimeout(timer);
            if (pending === request) pending = undefined;
        }
    }
    // A second window can sign out while this editor stays visible. Only verify() can unlock it.
    if ('BroadcastChannel' in window) {
        const channel = new BroadcastChannel('pf.studio.session');
        channel.onmessage = event => {
            if (event.data !== 'lock') return;
            pending?.abort();
            pending = undefined;
            switched = true;
            denied = true;
            show();
        };
    }
    addEventListener('pagehide', () => { leaving = true; pending?.abort(); pending = undefined; });
    addEventListener('pageshow', event => { leaving = false; if (event.persisted) void verify(); });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) void verify(); });
    addEventListener('online', () => { if (panel?.open) void verify(); });
})();
