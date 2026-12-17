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

// The kinds that have a queue of their own.
export type QueueStage = Exclude<Stage, "digest">;

export type JobQueues = Readonly<Record<QueueStage, Queue>>;

/**
 * The queue a job kind travels on. A digest issue is written by one long model call, like a
 * read, so it shares the read queue and its consumer: one message per invocation, with the
 * consumer's 15-minute wall-clock limit, and no queue of its own to create.
 */
export function queueOf(kind: Stage): QueueStage {
  return kind === "digest" ? "read" : kind;
}

/**
 * The platform queue on Cloudflare Queues: one queue per queue stage, the job itself as the
 * JSON body. A delay is rounded up to whole seconds, so a job never wakes early, and capped at
 * the platform limit; the store stays the source of truth, so a capped job only wakes sooner.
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
      await queues[queueOf(valid.kind)].send(valid, { contentType: "json", delaySeconds });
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
 * Splits a consumer batch from the queue of one stage into valid jobs and messages to drop.
 * A body that is not a valid job, or is a job that travels on another queue, can never succeed,
 * so the entry point acknowledges it instead of retrying it.
 */
export function decodeJobs<M extends { readonly body: unknown }>(
  batch: { readonly messages: readonly M[] },
  kind: QueueStage,
): { readonly jobs: readonly DecodedJob<M>[]; readonly rejected: readonly RejectedMessage<M>[] } {
  const jobs: DecodedJob<M>[] = [];
  const rejected: RejectedMessage<M>[] = [];
  for (const message of batch.messages) {
    try {
      const job = parse(jobSchema, message.body, `${kind} job`);
      if (queueOf(job.kind) !== kind) {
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
