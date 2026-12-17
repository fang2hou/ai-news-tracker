import type { Clock, Logger } from "@tracker/kernel";
import type { z } from "zod";

import type { SourceAction } from "./action.ts";
import type { Document } from "./document.ts";
import type { SourcePage, SourcePanel } from "./page.ts";
import type {
  BlobStore,
  GuardedFetch,
  LocaleId,
  LocalePack,
  PdfText,
  Secrets,
  SourceState,
} from "./ports.ts";
import type {
  Entry,
  EntrySeed,
  Origin,
  Pulse,
  RuleRef,
  Usage,
  Verdict,
  VerdictDraft,
} from "./records.ts";

export interface Llm {
  object<T>(request: {
    readonly role: "deep" | "fast";
    readonly system: string;
    readonly prompt: string;
    readonly schema: z.ZodType<T>;
    readonly timeoutMs?: number;
    // One target of the role's chain, by the name results carry, instead of the whole chain. The
    // engine sets it for an operator's re-read that names a model; sources never do. A name the
    // role does not have rejects with the permanent `invalid_config`.
    readonly target?: string;
  }): Promise<{
    readonly value: T;
    readonly model: string;
    readonly usage: Usage | null;
    // Set when the answer looked cut short and was kept because no later target gave one that did
    // not: each later target also looked cut, failed in any way, or the call's cap left it no time.
    // The first answer that looked cut is the one returned, and a pinned target returns it the same way.
    readonly suspect?: true;
  }>;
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
      change: {
        readonly facts?: Facts;
        readonly title?: string;
        readonly figure?: string | null;
        readonly origin?: Origin;
        readonly reason: string;
      },
    ): Promise<boolean>;
    get(key: string): Promise<Entry<Facts> | null>;
    // Display only: sets the entry's pulse with no revision and no new reading. An unknown key is
    // ignored.
    pulse(key: string, pulse: Pulse): Promise<void>;
  };
}

export interface ReadContext extends BaseContext {
  readonly pdfText?: PdfText;
}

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

/**
 * One row a reader sees under "why this was selected": a label and its value, both localized.
 * A value that is a score on a short scale also gives it as `meter`, which the site draws as
 * segments; `value` stays its text.
 */
export interface ExplainRow {
  readonly label: string;
  readonly value: string;
  readonly meter?: { readonly value: number; readonly max: number };
}

/**
 * The original material a reading was written from, as a digest reads it: the source's own text,
 * never a reading of it.
 */
export interface Original {
  readonly title: string | null;
  // The piece itself: an article, a post or a release's notes. Null when there was none, as for a
  // discussion whose linked page could not be read.
  readonly text: string | null;
  // What people said about it, one comment each, in the order the source kept them.
  readonly discussion: readonly string[];
  // True when the source kept only the start of the piece or of its discussion.
  readonly truncated?: boolean;
}

export interface Source<Facts, Judgment> {
  readonly id: string;
  // Null: entries arrive by action, not by poll.
  readonly pollEveryMinutes: number | null;
  readonly facts: z.ZodType<Facts>;
  readonly judgment: z.ZodType<Judgment>;
  readonly rule: RuleRef;
  // The filter label for this source's entries, per locale.
  readonly title: Readonly<Record<LocaleId, string>>;
  // True when each entry is a release of a tool, which a digest tells as where the tool stands.
  readonly releases?: boolean;
  // A reference value on its entries' 0 to 100 pulse scale, such as the floor of a heat level.
  // The site then draws each entry's pulse on the whole scale, ruled at this value. Display only.
  readonly pulseThreshold?: number;
  poll?(ctx: PollContext<Facts>): Promise<void>;
  read(ctx: ReadContext, entry: Entry<Facts>): Promise<ReadOutcome<Judgment>>;
  // Pure. The engine stores its input, so any entry can be judged again offline.
  decide(input: DecideInput<Facts, Judgment>): VerdictDraft;
  // Pure, over the stored verdict alone (its reasons and inputs): the source's own reasons in the
  // locale's words. The site adds the generic rows (tier, notification state and time).
  explain?(input: {
    readonly verdict: Verdict;
    readonly locale: LocalePack;
  }): readonly ExplainRow[];
  // Pure, over the evidence blob a reading of this source kept: the original it holds, or null
  // when it holds none. A digest that reads originals reads them through this.
  original?(evidence: Uint8Array): Original | null;
  // Pages this source mounts on the reader site, by name: served at /s/<id>/<name>, and the page
  // named "" at /s/<id>/.
  readonly pages?: Readonly<Record<string, SourcePage>>;
  // Requests this source accepts that change something, by name: served at /s/<id>/<name> for
  // every method but GET and HEAD.
  readonly actions?: Readonly<Record<string, SourceAction<Facts>>>;
  // Panels this source fills on the site's generic pages.
  readonly panels?: { readonly timeline?: SourcePanel };
}
