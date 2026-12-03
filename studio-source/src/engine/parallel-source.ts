import type { AnalyzeInput } from './analyze';
import type { IndependentModel, ModelReply, ModelRequest, ModelTask } from './source-model';
import { ENGINE_PROTOCOL } from './protocol';

export function startIndependentModel(input: AnalyzeInput, engineUrl: string): ModelTask | undefined {
  if (typeof Worker !== 'function' || (globalThis.navigator?.hardwareConcurrency ?? 1) < 3) return;
  let worker: Worker;
  try { worker = new Worker(engineUrl, { type: 'module', name: 'paperforma-source-model' }); }
  catch { return; }
  return watchModel(worker, input);
}

/** A worker belongs to exactly one immutable input and one parent job. A failed
 * or unresponsive startup uses the serial parser. The parent job owns the
 * execution deadline once parsing starts, and releases this child on cancel. */
export function watchModel(worker: Worker, input: AnalyzeInput): ModelTask {
  let didStart!: () => void;
  let complete!: (result: IndependentModel | undefined) => void;
  const started = new Promise<void>(resolve => { didStart = resolve; });
  const result = new Promise<IndependentModel | undefined>(resolve => { complete = resolve; });
  let closed = false;
  const finish = (value?: IndependentModel) => {
    if (closed) return;
    closed = true;
    clearTimeout(startupTimer);
    worker.onmessage = null; worker.onerror = null; worker.onmessageerror = null;
    worker.terminate();
    didStart();
    complete(value);
  };
  const startupTimer = setTimeout(() => finish(), 1000);
  worker.onmessage = (event: MessageEvent<ModelReply | { type: 'ready'; protocol: number }>) => {
    if (!event.data || typeof event.data !== 'object') { finish(); return; }
    if ('type' in event.data) {
      if (event.data.type !== 'ready' || event.data.protocol !== ENGINE_PROTOCOL) finish();
      return;
    }
    if (event.data?.kind === 'started') { clearTimeout(startupTimer); didStart(); }
    else finish(event.data?.kind === 'result' ? event.data.value : undefined);
  };
  worker.onerror = error => { error.preventDefault(); finish(); };
  worker.onmessageerror = () => finish();
  try { worker.postMessage({ type: 'source-model', input } satisfies ModelRequest); } catch { finish(); }
  return { started, result, dispose: () => finish() };
}
