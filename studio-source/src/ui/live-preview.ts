import { pick } from './i18n';

// srcdoc navigation may still be parsing the last block after the application
// has finished composing the HTML. Cache the navigation separately from its HTML.
interface LoadedPreview { document: Document; scroll: number; restored: boolean }
interface Navigation {
  frame: HTMLIFrameElement;
  hash: string;
  loaded?: LoadedPreview;
  ready: Promise<LoadedPreview | null>;
  cancel(): void;
}

export class LivePreview {
  private active?: Navigation;

  reset(): void {
    this.active?.cancel();
    this.active = undefined;
  }

  show(frame: HTMLIFrameElement, hash: string, html: string): Promise<LoadedPreview | null> {
    const prior = this.active;
    if (prior?.frame === frame && prior.hash === hash && frame.hasAttribute('srcdoc') &&
        (!prior.loaded || prior.loaded.document === frame.contentDocument)) return prior.ready;
    this.reset();
    const previous = frame.contentDocument;
    const scroll = frame.contentWindow?.scrollY ?? 0;
    const events = new AbortController();
    const ready = new Promise<LoadedPreview | null>((resolve, reject) => {
      const failed = () => {
        this.active = undefined;
        reject(new Error(pick('Dokumen pratinjau gagal dimuat.', 'The preview document could not be loaded.')));
        events.abort();
      };
      frame.addEventListener('error', failed, {signal:events.signal});
      frame.addEventListener('load', () => {
        const doc = frame.contentDocument;
        if (!frame.hasAttribute('srcdoc') || !doc) { failed(); return; }
        // A project switch can navigate through about:blank before the new srcdoc.
        if (doc === previous || doc.URL === 'about:blank' || doc.readyState !== 'complete') return;
        const marker = doc.head?.querySelector<HTMLMetaElement>('meta[name="pf-render-input-hash"]');
        if (!marker) { failed(); return; }
        if (marker.content !== hash) {
          // A queued older load can arrive after assignment of the next srcdoc.
          if (frame.getAttribute('srcdoc') !== html) failed();
          return;
        }
        if (!doc.querySelector('main.pf-main > article#pf-content[data-template]')) { failed(); return; }
        const loaded = { document:doc, scroll, restored:false };
        this.active!.loaded = loaded;
        resolve(loaded);
        events.abort();
      }, {signal:events.signal});
      events.signal.addEventListener('abort', () => resolve(null), {once:true});
    });
    this.active = {frame, hash, ready, cancel:() => events.abort()};
    try { frame.srcdoc = html; }
    catch (error) { this.reset(); throw error; }
    return ready;
  }
}
