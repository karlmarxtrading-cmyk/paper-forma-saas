// Keep disclosures usable without scripts. Only move the active operation into the dialog.
(() => {
    const dialog = document.querySelector('#staff-confirmation');
    if (!dialog || typeof dialog.showModal !== 'function') return;
    const slot = dialog.querySelector('[data-form]');
    let active;

    function open(details) {
        if (dialog.open) return false;
        const title = details.querySelector('summary');
        const content = title.nextElementSibling;
        const menu = details.closest('.row-actions');
        if (menu) menu.open = true;
        dialog.querySelector('h2').textContent = title.textContent;
        slot.append(content);
        try {
            dialog.showModal();
        } catch {
            details.append(content);
            return false;
        }
        active = {details, content, title};
        dialog.scrollTop = 0;
        slot.querySelector('[aria-invalid]')?.focus();
        return true;
    }

    for (const details of document.querySelectorAll('details.operation')) {
        details.querySelector('summary').addEventListener('click', event => {
            if (open(details)) event.preventDefault();
        });
        for (const alert of details.querySelectorAll('[data-error]')) {
            const field = alert.closest('form').elements.namedItem(alert.dataset.error);
            if (field instanceof HTMLElement && field.type !== 'hidden') {
                field.setAttribute('aria-invalid', 'true');
                (field.closest('label') || field).after(alert);
            }
        }
        if (details.querySelector('[data-error]')) open(details);
    }
    dialog.querySelector('[data-cancel]').addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => {
        if (!active) return;
        active.details.append(active.content);
        active.title.focus();
        active = undefined;
    });
    // Keep the clicked button's value in the submitted data (clarify vs reject).
    dialog.addEventListener('submit', event => {
        if (dialog.hasAttribute('aria-busy')) return event.preventDefault();
        dialog.setAttribute('aria-busy', 'true');
        setTimeout(() => dialog.querySelectorAll('form button').forEach(button => button.disabled = true), 0);
    });
    addEventListener('pageshow', () => {
        dialog.removeAttribute('aria-busy');
        dialog.querySelectorAll('form button').forEach(button => button.disabled = false);
    });
})();
