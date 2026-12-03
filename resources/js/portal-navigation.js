let sidebarObserver;

function observeSidebar() {
    sidebarObserver?.disconnect();
    const sidebar = document.getElementById('portal-sidebar');
    if (!sidebar) return;

    let wasExpanded = false;
    const update = () => {
        const expanded = sidebar.hasAttribute('data-flux-sidebar-on-mobile')
            && !sidebar.hasAttribute('data-flux-sidebar-collapsed-mobile');
        document.querySelectorAll('[data-flux-sidebar-toggle][aria-controls="portal-sidebar"]')
            .forEach(toggle => toggle.setAttribute('aria-expanded', String(expanded)));
        if (expanded && !wasExpanded) {
            sidebar.querySelector('a[href], button:not([disabled])')?.focus({ preventScroll: true });
        }
        wasExpanded = expanded;
    };
    sidebarObserver = new MutationObserver(update);
    sidebarObserver.observe(sidebar, {
        attributes: true,
        attributeFilter: ['data-flux-sidebar-on-mobile', 'data-flux-sidebar-collapsed-mobile'],
    });
    update();
}

document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('dialog[open]')) return;
    const sidebar = document.querySelector('#portal-sidebar[data-flux-sidebar-on-mobile]:not([data-flux-sidebar-collapsed-mobile])');
    if (!sidebar) return;
    event.preventDefault();
    sidebar.dispatchEvent(new CustomEvent('flux-sidebar-toggle', { bubbles: true }));
    document.querySelector('[data-flux-sidebar-toggle][aria-controls="portal-sidebar"]')?.focus();
});

document.addEventListener('DOMContentLoaded', observeSidebar);
document.addEventListener('livewire:navigated', observeSidebar);
observeSidebar();

// Language changes stay on the same auth form. Carry its controls across
// Livewire's in-page navigation in memory without submitting or storing credentials.
let languageDraft;
document.addEventListener('livewire:navigate', (event) => {
    languageDraft = undefined;
    const link = document.querySelector('a[data-auth-language]');
    const target = event.detail.url.href;
    if (!link || link.href !== target) return;

    const controls = [...document.querySelectorAll('main form input[name]')];
    const fields = controls.filter(field => !['hidden', 'file', 'submit'].includes(field.type))
        .map(field => ({name: field.name, value: field.value, checked: field.checked}));
    languageDraft = {target, fields};
});

document.addEventListener('livewire:navigated', () => {
    const draft = languageDraft;
    languageDraft = undefined;
    if (!draft || draft.target !== location.href) return;

    for (const saved of draft.fields) {
        const field = document.querySelector('main form input[name="' + CSS.escape(saved.name) + '"]');
        if (!field) continue;
        if (field.type === 'checkbox' || field.type === 'radio') field.checked = saved.checked;
        else field.value = saved.value;
        field.dispatchEvent(new Event('input', {bubbles: true}));
        field.dispatchEvent(new Event('change', {bubbles: true}));
    }
});
window.addEventListener('pagehide', () => { languageDraft = undefined; });
