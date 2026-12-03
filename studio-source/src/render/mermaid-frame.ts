// This layout realm cannot load images through any DOM or CSS mechanism.
import { checkedDiagram } from './diagram-policy';
import type { DiagramRaster } from './diagram-raster';

type Resolve = (url: string) => Promise<DiagramRaster>;
export type DiagramRenderer = (id: string, source: string, resolve: Resolve, signal: AbortSignal) => Promise<string>;
export type DiagramWindow = Window & { paperFormaDiagram?: DiagramRenderer };

(window as DiagramWindow).paperFormaDiagram = async (id, source, get, signal) => {
  // Mermaid 11's image shape asks an Image for its intrinsic dimensions.
  // Supply checked header dimensions; this object has no native image loader.
  class LayoutImage {
    src = '';
    naturalWidth = 0;
    naturalHeight = 0;
    async decode() {
      signal.throwIfAborted();
      const raster = await get(this.src);
      this.naturalWidth = raster.width; this.naturalHeight = raster.height;
    }
  }
  Object.defineProperty(window, 'Image', {configurable: true, value: LayoutImage});
  const { default: mermaid } = await import('mermaid');
  mermaid.initialize({
    startOnLoad: false, securityLevel: 'strict', theme: 'neutral', htmlLabels: false,
    flowchart: { htmlLabels: false }, fontFamily: 'Inter, Arial, sans-serif',
    deterministicIds: true, deterministicIDSeed: id,
  });
  const template = document.createElement('template');
  template.innerHTML = (await mermaid.render(id, source)).svg;
  // Other diagram types may emit SVG images without asking for dimensions.
  // Validate both href spellings on the detached result and use the exact
  // inspected bytes when it later enters the publication document.
  for (const img of template.content.querySelectorAll('image')) {
    for (const attr of [...img.attributes]) {
      if (attr.localName !== 'href' || attr.value.startsWith('#')) continue;
      const approved = await get(attr.value);
      img.setAttributeNS(attr.namespaceURI, attr.name, approved.dataUrl);
    }
  }
  signal.throwIfAborted();
  return checkedDiagram(template.innerHTML, document).outerHTML;
};
