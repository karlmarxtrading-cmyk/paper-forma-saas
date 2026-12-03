import {expect, it} from 'vitest';
import {parseForEditor, parseMarkdown} from '../../../src/core/markdown';

it('preserves every node, source span and table across cancellable editor checkpoints', async () => {
  const section = '## Repeated title\n\n' + 'Prose. '.repeat(180) + '\n\n| X | Y |\n|---|---:|\n| 1 | -2 |\n\n';
  const source = section.repeat(55) + 'Last paragraph.';
  let yields = 0;
  expect(await parseForEditor(source, async () => { yields++; })).toEqual(parseMarkdown(source));
  expect(yields).toBeGreaterThan(1);
  await expect(parseForEditor(source, () => Promise.reject(new Error('cancel')))).rejects.toThrow('cancel');
  const rich = source + '\n\n[link]: https://example.test\n\n[link]';
  expect(await parseForEditor(rich, () => { throw Error('not independent'); })).toEqual(parseMarkdown(rich));
});
