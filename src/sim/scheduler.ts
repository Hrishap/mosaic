export type Scheduler = {
  after(ms: number, fn: () => void): number;
  cancel(id: number): void;
  step(ms: number): void;
};

export function createManualScheduler(): Scheduler {
  let now = 0;
  let nextId = 1;
  const tasks = new Map<number, { at: number; fn: () => void }>();
  return {
    after(ms, fn) {
      const id = nextId++;
      tasks.set(id, { at: now + ms, fn });
      return id;
    },
    cancel(id) {
      tasks.delete(id);
    },
    step(ms) {
      const end = now + ms;
      for (;;) {
        // Earliest due task; Map order breaks ties by scheduling order.
        let pick: [number, { at: number; fn: () => void }] | undefined;
        for (const e of tasks) if (e[1].at <= end && (!pick || e[1].at < pick[1].at)) pick = e;
        if (!pick) break;
        tasks.delete(pick[0]);
        now = Math.max(now, pick[1].at);
        pick[1].fn();
      }
      now = end;
    },
  };
}

export const browserScheduler: Scheduler = {
  after: (ms, fn) => window.setTimeout(fn, ms),
  cancel: (id) => window.clearTimeout(id),
  step() {
    throw new Error('browserScheduler runs on real time; step is for the manual scheduler');
  },
};
