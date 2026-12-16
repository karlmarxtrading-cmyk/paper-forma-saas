import { firefoxPrintStacks } from './css';

// Firefox can map contextual Inter glyphs to U+FFFD when encoding a PDF.
// Append after pagination so the native print frame and flattened export share the rule.
export const firefoxPrintFontFeatures = firefoxPrintStacks + `@media print {
  .pf-doc [data-block-id] { isolation: isolate; }
}
@supports (-moz-appearance: none) {
  @media print {
    .pf-doc, .pf-doc :not(.katex):not(.katex *) {
      font-feature-settings: 'calt' 0, 'tnum' 0, 'pnum' 0 !important;
    }
  }
}`;
