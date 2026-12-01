import type { Clock } from "@tracker/kernel";
import { parse } from "@tracker/kernel";

import type { Platform } from "../platform.ts";
import { jobSchema } from "../records.ts";
import type { Job } from "../records.ts";

export interface QueuedJob {
  readonly job: Job;
  readonly delaySeconds: number;
  readonly sentAt: number;
  readonly dueAt: number;
}

type PlatformQueue = Platform["queue"];

export interface MemoryQueue extends PlatformQueue {
  // Every job ever sent, in send order, including the ones already taken.
  readonly sent: readonly QueuedJob[];
  // Jobs sent and not yet taken, in the order `takeDue` would return them.
  pending(): readonly QueuedJob[];
  // Removes and returns the jobs due at `now`: earliest `dueAt` first, then send order.
  takeDue(now: number): readonly Job[];
}

export function memoryQueue(clock: Clock): MemoryQueue {
  const sent: QueuedJob[] = [];
  let waiting: QueuedJob[] = [];

  const ordered = (): QueuedJob[] => waiting.toSorted((a, b) => a.dueAt - b.dueAt);

  return {
    sent,
    async send(job, opts) {
      const delaySeconds = opts?.delaySeconds ?? 0;
      const sentAt = clock.now();
      const queued: QueuedJob = {
        job: parse(jobSchema, job, "job"),
        delaySeconds,
        sentAt,
        dueAt: sentAt + delaySeconds * 1000,
      };
      sent.push(queued);
      waiting.push(queued);
    },
    pending: ordered,
    takeDue(now) {
      const due = ordered().filter((queued) => queued.dueAt <= now);
      waiting = waiting.filter((queued) => queued.dueAt > now);
      return due.map((queued) => queued.job);
    },
  };
}
