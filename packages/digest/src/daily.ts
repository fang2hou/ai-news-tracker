import type {
  Digest,
  DigestContext,
  DigestInput,
  DigestOutcome,
  LocalePack,
} from "@tracker/engine";
import { promptHash } from "@tracker/engine";
import { sha256Hex } from "@tracker/kernel";
import { z } from "zod";

import { toBody } from "./body.ts";
import { byWeight, importance, reading } from "./items.ts";
import { fieldBounds, lengthOf, paragraphBounds, readers, style } from "./prompt.ts";
import { TITLES } from "./terms.ts";

// The points a brief is given per item: enough to tell the story, not the whole reading.
const POINTS = 4;
// Past this many items, the rest are given by headline alone, so a flood of minor items cannot
// crowd out the ones that matter.
const FULL_ITEMS = 40;

// Bounds on a runaway answer, well above what the prompt asks for. A provider that decodes
// against the schema closes a string at its maxLength, so none is near the asked length.
export const responseSchema = z.strictObject({
  headline: z.string().max(200),
  sections: z
    .array(
      z.strictObject({
        heading: z.string().min(1).max(100),
        text: z.string().min(1).max(1500),
        items: z.array(z.int()).max(20),
      }),
    )
    .max(10),
});

export type DailyResponse = z.infer<typeof responseSchema>;

export function systemPrompt(locale: LocalePack): string {
  return [
    "<role>",
    "Write the morning brief: the news of the last 24 hours from the AI tools, models and developer news the readers follow, read in two to three minutes on a phone before work. It is one short piece with the biggest story first, not a list of items.",
    "</role>",
    ...readers(),
    "<input>",
    "Each item has a number n, where it came from (origin, and a version for a release), its headline, a summary, its main points with an earlier reading's note in parentheses, and what the discussion said when there was one. importance runs from 3 (most important) to 1; 0 means the item was listed but judged not worth a notification. sent says whether it was already pushed to the readers' channel.",
    "</input>",
    "<grounding>",
    "Use only the supplied items. State nothing they do not state: no version, number, date, name, cause or consequence of your own. Where an item's note draws a consequence, you may use it.",
    "</grounding>",
    "<selection>",
    "The first section carries the day's biggest story: the item of highest importance, preferring one that was sent, or a change that alters how the readers work, breaks something, fixes a security problem, or launches a major model or product.",
    "Cover every item of importance 3. Cover an item of importance 2 in a sentence or a clause where it changes something the readers use; skip it when the brief would otherwise run long. Use an item of importance 1 only where it adds to a story a more important item tells; leave out importance 0 unless it completes such a story. Releases that only fix small bugs get a clause at most.",
    "Give each item only the one or two facts that matter most to the readers' work. Never list a release's changes: the item's page, linked under the paragraph, has the rest.",
    "</selection>",
    "<structure>",
    "Group the items into three to five sections by theme, across products: several tools changing the same thing (permissions, pricing, a model they adopt), a launch with the reactions to it, related research or discussion. A section on one product is right only when its news stands alone. Order the sections by their most important item.",
    "Each section is one paragraph of two to four sentences that reads as one piece: name how its items relate (the same feature reaching two tools, a release answering a reported problem, one change following from another). Do not invent a relation the items do not support; unrelated items go in separate sections, and a section may hold a single item.",
    "headline: one line naming the day's biggest story concretely; it is not a summary of the day. The first section must not repeat it: go straight to the details.",
    fieldBounds(locale),
    "items: the numbers of the items the paragraph uses, most important first. Every paragraph lists at least one, and never one it does not use.",
    "</structure>",
    "<length>",
    `The headline, the headings and the paragraphs together run ${lengthOf(locale, "daily")}. ${paragraphBounds(locale)} Reach that by choosing and condensing: drop minor items before cutting what makes a major one clear. A day with little news may be shorter; never pad it.`,
    "If no item has importance 2 or 3 and nothing else would be worth the readers' time, return an empty headline and an empty sections array.",
    "</length>",
    ...style(locale),
    "<reminder>",
    "Biggest story first; sections connected, not listed; only what the items state; no URLs.",
    `Length: ${lengthOf(locale, "daily")} in all.`,
    "</reminder>",
  ].join("\n");
}

/** The model's input: the window's items, weightiest first, numbered from 1. */
export function dailyPrompt(input: DigestInput) {
  const ordered = byWeight(input.items);
  const items = ordered.map((item, index) => ({
    n: index + 1,
    importance: importance(item.entry),
    sent: item.delivered,
    ...(index < FULL_ITEMS
      ? reading(item, POINTS)
      : { origin: item.entry.origin.name, headline: item.document.headline }),
  }));
  const prompt = JSON.stringify({ digest: "daily", items });
  return { ordered, prompt };
}

// A day whose items are all listed without a tier has nothing a brief should lead with.
const QUIET = "quiet_window";

export async function writeDaily(ctx: DigestContext, input: DigestInput): Promise<DigestOutcome> {
  if (!input.items.some((item) => importance(item.entry) > 0)) {
    return { kind: "nothing", reason: QUIET };
  }
  const system = systemPrompt(ctx.locale);
  const { ordered, prompt } = dailyPrompt(input);
  const { value, model, usage } = await ctx.llm.object({
    role: "deep",
    system,
    prompt,
    schema: responseSchema,
    timeoutMs: ctx.deadline - ctx.now(),
  });
  const body = toBody(
    {
      headline: value.headline,
      lede: null,
      sections: value.sections.map((section) => ({
        heading: section.heading,
        paragraphs: [{ text: section.text, items: section.items }],
      })),
    },
    ordered,
  );
  if (body === null) return { kind: "nothing", reason: QUIET };
  return {
    kind: "issue",
    body,
    inputHash: await sha256Hex(prompt),
    promptHash: await promptHash(system, responseSchema),
    model,
    evidenceRef: null,
    usage,
  };
}

export interface DailyOptions {
  // The output key the brief is sent to.
  readonly to: string;
  // HH:MM in the deployment's time zone when the day's window closes, and the brief comes out
  // `publishAfterMinutes` later; it is written in between.
  readonly closesAt: string;
  readonly publishAfterMinutes: number;
  // A brief not sent this many hours after its window closed is not sent.
  readonly staleAfterHours: number;
  // The model client the brief is written with. Absent: the deployment's.
  readonly llm?: Digest["llm"];
}

/** The morning brief: every day's listed entries, written as one short piece and sent. */
export function daily(options: DailyOptions): Digest {
  return {
    id: "daily",
    title: TITLES.daily,
    schedule: {
      every: "day",
      closesAt: options.closesAt,
      writeAfterMinutes: 0,
      publishAfterMinutes: options.publishAfterMinutes,
      staleAfterHours: options.staleAfterHours,
    },
    to: options.to,
    ...(options.llm === undefined ? {} : { llm: options.llm }),
    write: writeDaily,
  };
}
