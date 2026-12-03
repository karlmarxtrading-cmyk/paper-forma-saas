// Keep the open draft in memory when the portal is unavailable. No polling or input listeners.
(() => {
    let pending;
    let leaving = false;
    let lock;
    const copy = {
        id: ['Memeriksa akses Studio', 'Studio perlu koneksi dan Premium aktif. Draf masih ada di tab ini.', 'Periksa kembali', 'Buka akun', 'Unduh teks draf'],
        en: ['Checking Studio access', 'Studio requires a connection and active Premium. Your draft is still in this tab.', 'Check again', 'Open account', 'Download draft text']
    };
    function block() {
        if (!lock) {
            lock = document.createElement('dialog');
            lock.id = 'pf-access-dialog';
            lock.setAttribute('aria-labelledby', 'pf-access-heading');
            lock.innerHTML = '<h2 id="pf-access-heading"></h2><p></p><button type="button"></button> <a href="/account" target="_blank" rel="noopener"></a> <button type="button"></button>';
            lock.addEventListener('cancel', event => event.preventDefault());
            const [retry, save] = lock.querySelectorAll('button');
            retry.onclick = verify;
            save.onclick = () => {
                const editor = document.getElementById('editor');
                if (!editor) return;
                const url = URL.createObjectURL(new Blob([editor.value], {type:'text/markdown;charset=utf-8'}));
                const link = document.createElement('a');
                link.href = url;
                link.download = 'PaperForma-draft.md';
                link.click();
                setTimeout(() => URL.revokeObjectURL(url), 60000);
            };
            document.body.append(lock);
        }
        const words = copy[document.documentElement.lang === 'en' ? 'en' : 'id'];
        lock.querySelectorAll('h2,p,button,a').forEach((element, i) => element.textContent = words[i]);
        if (!lock.open) lock.showModal();
    }
    async function verify() {
        if (leaving || pending || document.hidden) return;
        const request = new AbortController();
        pending = request;
        block();
        try {
            const result = await fetch('/workspace/access', {
                credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal: request.signal
            });
            if (!leaving && !request.signal.aborted && result.status === 204) lock.close();
        } catch {
            // Keep the draft and the recovery controls available until a new check succeeds.
        } finally {
            if (pending === request) pending = undefined;
        }
    }
    addEventListener('pagehide', () => { leaving = true; pending?.abort(); pending = undefined; });
    addEventListener('pageshow', event => { leaving = false; if (event.persisted) void verify(); });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) void verify(); });
})();
