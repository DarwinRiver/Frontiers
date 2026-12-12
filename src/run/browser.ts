// The fleet worker as a Web Worker (the browser's side of node.ts)
import type { WorkerLike } from '../fleet/host.ts';
import type { FromWorker, ToWorker } from '../fleet/protocol.ts';

export function browserWorker(url: string | URL): WorkerLike {
  const w = new Worker(url, { type: 'module', name: 'fleet' });
  return {
    post: (m: ToWorker) => w.postMessage(m),
    onMessage: (f: (m: FromWorker) => void) => { w.addEventListener('message', e => f(e.data as FromWorker)); },
    onError: (f: (why: string) => void) => { w.addEventListener('error', e => { e.preventDefault(); f(e.message || 'the fleet worker failed'); }); },
    terminate: () => w.terminate(),
  };
}
