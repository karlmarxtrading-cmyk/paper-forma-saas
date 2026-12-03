(() => {
    const root = document.documentElement;
    let pref = 'system';
    try { pref = localStorage.getItem('pf.ui.theme') || localStorage.getItem('pf-portal-theme') || pref; } catch {}
    if (!['light','dark','system'].includes(pref)) pref = 'system';
    const select = document.querySelector('[data-theme-picker]');
    const media = matchMedia('(prefers-color-scheme: dark)');
    function render() {
        root.dataset.pfTheme = pref === 'system' ? (media.matches ? 'dark' : 'light') : pref;
        if (select) select.value = pref;
    }
    media.addEventListener('change', render);
    select?.addEventListener('change', () => {
        pref = select.value;
        try { localStorage.setItem('pf.ui.theme', pref); localStorage.setItem('pf-portal-theme', pref); } catch {}
        render();
    });
    render();
    if (document.querySelector('a[href="/studio/#/workspace"]')) {
        try { localStorage.setItem('pf.ui.lang', root.lang === 'en' ? 'en' : 'id'); localStorage.setItem('pf.ui.theme', pref); } catch {}
    }
})();
