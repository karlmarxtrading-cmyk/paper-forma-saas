// Lock other Studio windows before this browser changes accounts. Never send identity or draft data.
document.addEventListener('submit', event => {
    const form = event.target;
    if (!(form instanceof HTMLFormElement) || form.method !== 'post' || !('BroadcastChannel' in window)) return;
    const target = new URL(form.action);
    if (target.origin !== location.origin || !['/logout', '/login', '/register'].includes(target.pathname)) return;
    const channel = new BroadcastChannel('pf.studio.session');
    channel.postMessage('lock');
    channel.close();
}, true);
