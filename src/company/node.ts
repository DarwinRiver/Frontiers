// The company worker as a Node worker thread (for tests and tools)
import { Worker } from 'node:worker_threads';
import type { WorkerLike } from './host.ts';
import type { FromWorker, ToWorker } from './protocol.ts';

export function nodeWorker(): WorkerLike {
  const w = new Worker(new URL('./worker.ts', import.meta.url));
  return {
    post: (m: ToWorker) => w.postMessage(m),
    onMessage: (f: (m: FromWorker) => void) => { w.on('message', f); },
    onError: (f: (why: string) => void) => { w.on('error', e => f(e.message)); },
    terminate: () => { void w.terminate(); },
  };
}
