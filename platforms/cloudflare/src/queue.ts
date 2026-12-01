import { AppError, parse } from "@tracker/kernel";
import { jobSchema } from "@tracker/engine";
import type { Job, Platform, Stage } from "@tracker/engine";

// Cloudflare Queues accepts a delay of at most 24 hours, on send and on retry.
export const MAX_DELAY_SECONDS = 86_400;

// The structural slice of a Cloudflare Queues producer binding.
export interface Queue {
  send(
    body: unknown,
    options?: { readonly contentType?: "json"; readonly delaySeconds?: number },
  ): Promise<unknown>;
}

export type JobQueues = Readonly<Record<Stage, Queue>>;

/**
 * The platform queue on Cloudflare Queues: one queue per job kind, the job itself as the JSON
 * body. A delay is rounded up to whole seconds, so a job never wakes early, and capped at the
 * platform limit; the store stays the source of truth, so a capped job only wakes sooner.
 */
export function cloudflareQueue(queues: JobQueues): Platform["queue"] {
  return {
    async send(job, opts) {
      const valid = parse(jobSchema, job, "job");
      const delay = opts?.delaySeconds ?? 0;
      if (!Number.isFinite(delay)) {
        throw new AppError("invalid_data", "A queue delay must be a finite number of seconds");
      }
      const delaySeconds = Math.min(MAX_DELAY_SECONDS, Math.max(0, Math.ceil(delay)));
      await queues[valid.kind].send(valid, { contentType: "json", delaySeconds });
    },
  };
}

export interface DecodedJob<M> {
  readonly job: Job;
  readonly message: M;
}

export interface RejectedMessage<M> {
  readonly message: M;
  readonly error: AppError;
}

/**
 * Splits a consumer batch from the queue of one job kind into valid jobs and messages to drop.
 * A body that is not a valid job, or is a job of another kind, can never succeed, so the entry
 * point acknowledges it instead of retrying it.
 */
export function decodeJobs<M extends { readonly body: unknown }>(
  batch: { readonly messages: readonly M[] },
  kind: Stage,
): { readonly jobs: readonly DecodedJob<M>[]; readonly rejected: readonly RejectedMessage<M>[] } {
  const jobs: DecodedJob<M>[] = [];
  const rejected: RejectedMessage<M>[] = [];
  for (const message of batch.messages) {
    try {
      const job = parse(jobSchema, message.body, `${kind} job`);
      if (job.kind !== kind) {
        throw new AppError("invalid_data", `A ${job.kind} job arrived on the ${kind} queue`);
      }
      jobs.push({ job, message });
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      rejected.push({ message, error });
    }
  }
  return { jobs, rejected };
}
