import type { Clock, Logger } from "@tracker/kernel";
import type { z } from "zod";

import type { Document } from "./document.ts";
import type { SourcePage } from "./page.ts";
import type { BlobStore, GuardedFetch, LocalePack, Secrets, SourceState } from "./ports.ts";
import type { Entry, EntrySeed, RuleRef, Usage, VerdictDraft } from "./records.ts";

export interface Llm {
  object<T>(request: {
    readonly role: "deep" | "fast";
    readonly system: string;
    readonly prompt: string;
    readonly schema: z.ZodType<T>;
    readonly timeoutMs?: number;
  }): Promise<{ readonly value: T; readonly model: string; readonly usage: Usage | null }>;
}

// What the engine builds a deployment's model client from: the platform's secrets, egress and
// clock, and the engine's logger.
export interface LlmDeps {
  readonly secrets: Secrets;
  readonly fetch: GuardedFetch;
  readonly clock: Clock;
  readonly log: Logger;
}

export interface BaseContext {
  now(): number;
  // Epoch ms after which the step must stop starting work.
  readonly deadline: number;
  readonly log: Logger;
  readonly locale: LocalePack;
  readonly state: SourceState;
  readonly blobs: BlobStore;
  readonly fetch: GuardedFetch;
  readonly secrets: Secrets;
  // The deployment's model client. While the platform's AI pause is on, every call rejects with
  // the retryable `AppError` `ai_paused` and no model is called. A poll should catch it, skip
  // what needs the model and carry on; a read that meets it is put back until the pause ends.
  readonly llm: Llm;
}

export interface PollContext<Facts> extends BaseContext {
  readonly entries: {
    propose(
      seed: EntrySeed<Facts>,
    ): Promise<{ readonly created: boolean; readonly entry: Entry<Facts> }>;
    // False when the entry is being read right now; the source tries again on its next poll.
    revise(
      key: string,
      change: { readonly facts?: Facts; readonly title?: string; readonly reason: string },
    ): Promise<boolean>;
    get(key: string): Promise<Entry<Facts> | null>;
  };
}

export type ReadContext = BaseContext;

export type ReadOutcome<Judgment> =
  | {
      readonly kind: "document";
      readonly document: Document;
      readonly judgment: Judgment;
      readonly inputHash: string;
      readonly promptHash: string;
      readonly model: string;
      readonly evidenceRef: string | null;
      readonly usage: Usage | null;
    }
  // The read succeeded and found nothing worth publishing.
  | {
      readonly kind: "nothing";
      readonly reason: string;
      readonly inputHash: string;
      readonly promptHash: string;
      readonly model: string;
      readonly usage: Usage | null;
    };

export interface DecideInput<Facts, Judgment> {
  readonly facts: Facts;
  readonly tags: readonly string[];
  readonly publishedAt: number | null;
  readonly judgment: Judgment;
}

export interface Source<Facts, Judgment> {
  readonly id: string;
  // Null: entries arrive by action, not by poll.
  readonly pollEveryMinutes: number | null;
  readonly facts: z.ZodType<Facts>;
  readonly judgment: z.ZodType<Judgment>;
  readonly rule: RuleRef;
  poll?(ctx: PollContext<Facts>): Promise<void>;
  read(ctx: ReadContext, entry: Entry<Facts>): Promise<ReadOutcome<Judgment>>;
  // Pure. The engine stores its input, so any entry can be judged again offline.
  decide(input: DecideInput<Facts, Judgment>): VerdictDraft;
  // Pages this source mounts on the reader site, by name: served at /s/<id>/<name>.
  readonly pages?: Readonly<Record<string, SourcePage>>;
}
