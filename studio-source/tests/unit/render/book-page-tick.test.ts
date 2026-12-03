import { afterEach, expect, it, vi } from 'vitest';
import { bookPageTick } from '../../../src/render/paginate';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it.each([true, false])('yields between ordered groups and after a slow page (scheduler %s)', native => {
  const ticks: string[] = [], completed: number[] = [];
  const browserTasks: (() => void)[] = [];
  let now = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  const post = (next: () => void) => { ticks.push('task'); browserTasks.push(next); };
  vi.stubGlobal('window', native ? { scheduler: { postTask: post } } : { setTimeout: post });
  vi.stubGlobal('queueMicrotask', (next: () => void) => { ticks.push('microtask'); next(); });
  const tick = bookPageTick();
  const nextPage = (page: number) => tick(() => {
    completed.push(page);
    now += page === 5 ? 32 : 1;
    if (page < 6) nextPage(page + 1);
  });
  nextPage(1);
  expect(completed).toEqual([]);
  browserTasks.shift()!();
  expect(completed).toEqual([1, 2, 3, 4]);
  browserTasks.shift()!();
  expect(completed).toEqual([1, 2, 3, 4, 5]);
  browserTasks.shift()!();
  expect(completed).toEqual([1, 2, 3, 4, 5, 6]);
  expect(ticks).toEqual(['task', 'microtask', 'microtask', 'microtask', 'task', 'task']);
  expect(browserTasks).toHaveLength(0);
});
