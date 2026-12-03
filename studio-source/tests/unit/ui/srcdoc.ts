// jsdom stores the srcdoc attribute but doesn't navigate. Studio UI tests still
// use the production preview listener and wait for a fully parsed document.
export function emulatePreviewNavigation(): void {
  const frame = document.querySelector<HTMLIFrameElement>('#live-frame')!;
  const src = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'srcdoc')!;
  const original = frame.contentDocument;
  let current = original;
  Object.defineProperty(frame, 'contentDocument', { configurable:true, get:() => frame.hasAttribute('srcdoc') ? current : original });
  Object.defineProperty(frame, 'srcdoc', {
    configurable:true, get:() => src.get!.call(frame),
    set(html: string) {
      src.set!.call(frame,html);
      queueMicrotask(() => {
        if (frame.getAttribute('srcdoc') !== html) return;
        current = new DOMParser().parseFromString(html,'text/html');
        Object.defineProperties(current,{
          URL:{value:'about:srcdoc'},readyState:{value:'complete'},defaultView:{value:frame.contentWindow},
        });
        frame.dispatchEvent(new Event('load'));
      });
    },
  });
  if (frame.contentWindow) frame.contentWindow.scrollTo = () => {};
}
