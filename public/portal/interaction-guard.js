// This is an interface preference. Laravel authorizes every private request.
(() => {
    function nativeInteraction(event) {
        return event.isComposing || event.keyCode === 229 ||
            event.composedPath().some(node => node instanceof Element &&
                (node.isContentEditable || node.matches('input,textarea,select,video,audio,[role="textbox"]')));
    }
    document.addEventListener('keydown', event => {
        if (event.defaultPrevented || nativeInteraction(event)) return;
        const key = event.key.toLowerCase();
        if (key === 'f12' || ((event.ctrlKey || event.metaKey) &&
            ((event.shiftKey && ['i','j','c'].includes(key)) || (!event.shiftKey && key === 'u')))) {
            event.preventDefault();
        }
    });
    document.addEventListener('contextmenu', event => {
        if (!nativeInteraction(event) && !window.getSelection()?.toString() &&
            event.target instanceof Element && event.target.closest('header,nav') &&
            !event.target.closest('a,button,summary')) event.preventDefault();
    });
})();
