import type { TileJob, TileResult } from './work';
import type { WorkerInit, WorkerReply, WorkerRequest } from './tile.worker';

export interface TilePool {
  readonly free: number;
  run(job: Omit<TileJob, 'id'>): Promise<TileResult>;
  dispose(): void;
}

interface Slot {
  worker: Worker;
  jobs: Map<number, { done: (r: TileResult) => void; fail: (e: Error) => void }>;
}

const PER_WORKER = 2; // 하나를 만드는 동안 다음 타일을 받아 둔다

export function createPool(size: number, init: WorkerInit): TilePool {
  let next = 1;
  let closed = false;
  const open = (): Slot => {
    const worker = new Worker(new URL('./tile.worker.ts', import.meta.url), { type: 'module' });
    const slot: Slot = { worker, jobs: new Map() };
    worker.onmessage = (e: MessageEvent<WorkerReply>) => {
      const m = e.data;
      const id = 'result' in m ? m.result.id : m.failed;
      const job = slot.jobs.get(id);
      slot.jobs.delete(id);
      if ('result' in m) job?.done(m.result);
      else job?.fail(new Error(m.reason));
    };
    const broken = (reason: string): void => {
      worker.terminate();
      const i = slots.indexOf(slot);
      if (i >= 0) slots.splice(i, 1);
      if (!closed && restarts-- > 0) slots.push(open());
      for (const job of slot.jobs.values()) job.fail(new Error(reason));
      slot.jobs.clear();
    };
    worker.onerror = (e) => broken(e.message || 'world: tile worker failed');
    worker.onmessageerror = () => broken('world: a tile message could not be deserialized');
    worker.postMessage({ init } satisfies WorkerRequest);
    return slot;
  };
  let restarts = 2; // 같은 오류로 끝없이 다시 띄우지 않는다
  const slots: Slot[] = [];
  for (let i = 0; i < size; i++) slots.push(open());

  return {
    get free() {
      return slots.reduce((n, s) => n + PER_WORKER - s.jobs.size, 0);
    },
    run(job) {
      const slot = slots.reduce<Slot | null>(
        (best, s) => (!best || s.jobs.size < best.jobs.size ? s : best),
        null,
      );
      if (!slot) return Promise.reject(new Error('world: no tile worker left'));
      const id = next++;
      return new Promise((done, fail) => {
        slot.jobs.set(id, { done, fail });
        slot.worker.postMessage({ job: { ...job, id } } satisfies WorkerRequest);
      });
    },
    dispose() {
      closed = true;
      for (const s of slots) {
        s.worker.terminate();
        for (const job of s.jobs.values()) job.fail(new Error('world: disposed'));
      }
      slots.length = 0;
    },
  };
}
