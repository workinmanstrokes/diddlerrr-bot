import cron from 'node-cron';
import type { Routine } from '../types.js';

export class Scheduler {
  private jobs = new Map<string, { stop: () => void }>();
  private active = false;

  constructor(
    private readonly list: () => Routine[],
    private readonly run: (id: string) => Promise<void>,
  ) {}

  start(): void {
    this.active = true;
    this.reload();
  }

  stop(): void {
    this.active = false;
    for (const job of this.jobs.values()) job.stop();
    this.jobs.clear();
  }

  reload(): void {
    for (const job of this.jobs.values()) job.stop();
    this.jobs.clear();
    if (!this.active) return;
    for (const routine of this.list()) {
      if (!routine.enabled || !cron.validate(routine.cron)) continue;
      const task = cron.schedule(routine.cron, () => {
        void this.run(routine.id);
      });
      this.jobs.set(routine.id, task);
    }
  }
}

const running = new Set<string>();

export function routineLock(id: string): boolean {
  if (running.size > 0) return false;
  running.add(id);
  return true;
}

export function routineUnlock(id: string): void {
  running.delete(id);
}
