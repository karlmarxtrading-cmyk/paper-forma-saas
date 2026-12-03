// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { detectCompat, needsFirefoxPdfTextNotice } from '../../../src/ui/compat';
describe('deteksi kompatibilitas browser', () => {
  it('melaporkan setiap kemampuan dengan penjelasan dua bahasa dan dampaknya', () => {
    const items = detectCompat();
    expect(items.map((i) => i.key)).toEqual(['indexeddb', 'worker', 'subtle', 'dialog', 'print-css']);
    for (const i of items) { expect(i.id.length).toBeGreaterThan(30); expect(i.en.length).toBeGreaterThan(30); }
  });
});

describe('Firefox PDF text notice', () => {
  const linux = 'Mozilla/5.0 (X11; Linux x86_64; rv:153.0) Gecko/20100101 Firefox/153.0';
  it.each(['print', 'print-book'])('warns before %s on the affected Linux family', kind => {
    expect(needsFirefoxPdfTextNotice(kind, linux)).toBe(true);
  });
  it.each(['html-standalone', 'html-zip', 'html-publication'])('keeps %s independent of PDF printing', kind => {
    expect(needsFirefoxPdfTextNotice(kind, linux)).toBe(false);
  });
  it.each([
    linux.replace('Firefox/153.0','Firefox/161.0'), linux.replace('Firefox/153.0','Firefox/1530.0'),
    linux.replace('Linux x86_64','Windows NT 10.0'), linux.replace('Linux x86_64','Linux; Android 16'),
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/156.0.0.0 Safari/537.36',
  ])('keeps the notice hidden on another browser or platform', ua => {
    expect(needsFirefoxPdfTextNotice('print', ua)).toBe(false);
    expect(needsFirefoxPdfTextNotice('print-book', ua)).toBe(false);
  });
});
