// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import { analyze, type AnalyzeInput } from '../../../src/engine/analyze';
import { createHandler } from '../../../src/engine/handler';
import { watchModel } from '../../../src/engine/parallel-source';
import { readSource, checkSourceImages, type ModelReply, type ModelRequest } from '../../../src/engine/source-model';
import { ENGINE_PROTOCOL, type EngineResponse } from '../../../src/engine/protocol';

const input: AnalyzeInput = {
  source: '# Source\n\n$x$ remains intact.\n\n![diagram](missing.png)\n\n' + 'text '.repeat(20100),
  options: { template: 'BUS-01', allowExternalImages: false, idPrefix: 'work-', assets: [] },
};
const fakeWorker = () => {
  const worker = { onmessage: null as ((event: { data: ModelReply | { type:'ready';protocol:number } }) => void) | null,
    onerror: null as ((error: { preventDefault(): void }) => void) | null, onmessageerror: null as (() => void) | null,
    postMessage: vi.fn(), terminate: vi.fn() };
  return { worker, start: (source: AnalyzeInput) => watchModel(worker as unknown as Worker, source) };
};

describe('Independent source parser', () => {
  it('preserves source order, formula and asset evidence across the parallel and serial paths', async () => {
    const serial = await analyze(input);
    const { worker, start } = fakeWorker();
    worker.postMessage.mockImplementation((message: ModelRequest) => {
      const source = message.input;
      worker.onmessage?.({ data: { type: 'ready', protocol: ENGINE_PROTOCOL } });
      worker.onmessage?.({ data: { kind: 'started' } });
      const { expected, parsed } = readSource(source);
      worker.onmessage?.({ data: { kind: 'result', value: { expected, assets: checkSourceImages(source, parsed), integrityMs: 10, referencesMs: 2 } } });
    });
    const parallel = await analyze(input, { startIndependentModel: start });
    expect(parallel.expected).toEqual(serial.expected);
    expect(parallel.assets).toEqual(serial.assets);
    expect(parallel.stage1.stats).toEqual(serial.stage1.stats);
    expect(parallel.timings).toMatchObject({ integrityModel: 10, references: 2 });
    expect(worker.terminate).toHaveBeenCalledOnce();
  });

  it('runs the ordinary full source check after a worker failure', async () => {
    const { worker, start } = fakeWorker();
    worker.postMessage.mockImplementation(() => worker.onerror?.({ preventDefault() {} }));
    const result = await analyze(input, { startIndependentModel: start });
    const { expected, parsed } = readSource(input);
    expect(result.expected).toEqual(expected);
    expect(result.assets).toEqual(checkSourceImages(input, parsed));
    expect(worker.terminate).toHaveBeenCalledOnce();
    expect(worker.onmessage).toBeNull();
  });

  it('releases an unavailable module or a failed message clone', async () => {
    vi.useFakeTimers();
    try {
      for (const cause of ['timeout', 'clone', 'invalid reply']) {
        const { worker, start } = fakeWorker();
        if (cause === 'clone') worker.postMessage.mockImplementation(() => { throw Error('clone failure'); });
        const task = start(input);
        if (cause === 'timeout') await vi.advanceTimersByTimeAsync(1000);
        if (cause === 'invalid reply') worker.onmessageerror?.();
        await task.started;
        await expect(task.result).resolves.toBeUndefined();
        task.dispose();
        expect(worker.terminate).toHaveBeenCalledOnce();
      }
    } finally { vi.useRealTimers(); }
  });

  it('cancels a pending child and never publishes its stale source', async () => {
    const { worker, start } = fakeWorker();
    let launched!: () => void;
    const opened = new Promise<void>(resolve => { launched = resolve; });
    const messages: EngineResponse[] = [];
    const handler = createHandler(message => messages.push(message), async () => {}, source => { const value = start(source); launched(); return value; });
    const job = handler({ type: 'job', protocol: ENGINE_PROTOCOL, jobId: 1, docVersion: 'old', kind: 'analyze', input });
    await opened;
    await handler({ type: 'cancel', jobId: 1 });
    await job;
    expect(messages.at(-1)).toEqual({ type: 'cancelled', jobId: 1 });
    expect(messages.some(message => message.type === 'result')).toBe(false);
    expect(worker.terminate).toHaveBeenCalledOnce();
  });

  it('keeps small documents on the existing path', async () => {
    const start = vi.fn();
    await analyze({ ...input, source: 'short' }, { startIndependentModel: start });
    expect(start).not.toHaveBeenCalled();
  });
});
