// Enhance disclosure forms with a native modal. The form remains usable without JavaScript.
(() => {
    const dialog = document.querySelector('#staff-confirmation');
    if (!dialog || typeof dialog.showModal !== 'function') return;
    const slot = dialog.querySelector('[data-form]');
    let active;
    document.querySelectorAll('main details').forEach(details => {
        const title = details.querySelector(':scope > summary');
        const form = details.querySelector(':scope > form');
        if (!title || !form) return;
        title.addEventListener('click', event => {
            if (dialog.open) return;
            dialog.querySelector('h2').textContent = title.textContent;
            active = {details, form, title};
            slot.append(form);
            try {
                dialog.showModal();
                event.preventDefault();
            } catch {
                details.append(form);
                active = undefined;
            }
        });
    });
    dialog.querySelector('[data-cancel]').addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => {
        if (!active) return;
        active.details.append(active.form);
        active.title.focus();
        active = undefined;
    });
})();
