import type { LocalePack } from "@tracker/engine";
import { z } from "zod";

export const CATEGORIES = ["breaking", "new", "change", "fix"] as const;
export type Category = (typeof CATEGORIES)[number];

// The lengths each prose field is asked to keep. The schema allows twice as much because a
// provider that decodes against it closes a string at its maxLength, mid-word; the reading holds
// a field to its length by dropping whole sentences instead. The schema bound still stops an
// essay in one bullet.
export const PROSE_LIMITS = { summary: 220, point: 180, implication: 120 } as const;

const prose = (limit: number) =>
  z
    .string()
    .min(1)
    .max(limit * 2);

// A card is read at a glance, so its shape is enforced here rather than asked for in prose.
export const responseSchema = z.strictObject({
  summary: prose(PROSE_LIMITS.summary),
  points: z
    .array(
      z.strictObject({
        // The card groups points by this, so it is required: a model that may omit it will.
        category: z.enum(CATEGORIES),
        text: prose(PROSE_LIMITS.point),
        implication: prose(PROSE_LIMITS.implication).nullable(),
      }),
    )
    .max(8),
  quotes: z.array(z.string().min(1).max(300)).max(4),
  impact: z.int().min(0).max(3),
});

export type Response = z.infer<typeof responseSchema>;

// How the two surfaces that print these fields render text, and where a quote may appear.
const common = [
  'Report the subject itself. Never refer to the supplied material as "the notes", "the changelog", "the release notes" or "the item": write the finding directly.',
  // Both surfaces that print these fields render inline code and nothing else, so that is the
  // whole of the markup budget.
  "Wrap an identifier, command, flag, path, setting key or version string in single backticks, as in `claude auth login` or `todo.backend`. A product name, a model name, a plan name and ordinary prose stay bare: write Antigravity and Gemini 4 Neon, never `Antigravity`. Use no other markup anywhere: no asterisks, hash signs, underscores, bullet characters, headings, tables or bracketed links, and never a code block.",
  "Use only the supplied notes. For quotes, copy up to four short passages from the notes, each a sentence or less, character for character and in the language the notes are written in. Never invent, translate or tidy a quote.",
  // Every link on the card is written by the program from a field it owns. A model that appends
  // one to its prose is overwriting a record it cannot see.
  "Quotes go in the quotes field and nowhere else. Never write a URL, a domain name, a numbered marker such as [1] or [citation:1], or a citation prefix such as Source: inside summary, a point's text or a point's implication. Those fields are prose and end with the sentence.",
];

// A release note. The reader runs this tool by hand and wants the few changes that will touch
// their own use of it.
const changelog = [
  "Write a quick preview for one engineer deciding whether to upgrade. They want the few changes that matter, each stated once, in plain words.",
  `Keep summary to one or two sentences, ${PROSE_LIMITS.summary} characters at the most, stating what changed. Do not argue that it is important and do not restate the title.`,
  `points carries the whole reading. Each point has a text field holding exactly one change, one or two sentences and ${PROSE_LIMITS.point} characters at the most, standing on its own. Two changes mean two points, or one of them is left out; a point that lists several is wrong even when every item in it is true. Order the points by how much they affect ordinary use and give at most six.`,
  // A point that names only a category is unreadable: the reader cannot tell whether it touches
  // anything they use.
  'Name the specifics the notes name: model names, version numbers, commands, settings, keys and defaults. "Added GPT-6.2 Sol and Astra to the model catalog, with Sol as the default" is a point; "expanded model discovery" is not.',
  // The page prints the implication as a labelled line of its own, so it must not be glued to
  // the change and must not be written for every point.
  `A point's implication field is one sentence of at most ${PROSE_LIMITS.implication} characters, saying what the change means in practice and nothing else: a fixed session-cache bug means a plan's quota goes further, a changed default means an existing habit stops working. One sentence, stated plainly, with no linking phrase back to the change. Use null unless the consequence is something the reader would not work out from the change itself; restating the change in other words is worse than leaving it null.`,
  "Do not restate the product name or the version number inside a point; the title already carries both.",
  // The reader is a working engineer using the tool by hand, not a platform team wiring it into
  // automation. Advice they would never act on reads as filler.
  "Keep a point only when someone using this by hand would notice it: a workflow that changes, a default that moves, something that now works or stops working. Leave out what only matters to automation scripts, CI, API consumers or agent harnesses unless ordinary use breaks too, and leave out narrow edge cases. Three solid points beat six padded ones.",
  'Set each point\'s category: "breaking" when something that worked stops working or is removed, "new" for a capability that did not exist, "change" for a default, behaviour or workflow that moved, "fix" for a bug that is now fixed. When a point fits two, take the one a reader would care about more, in that order.',
  "The notes are one release of one product. Cover that release only, and name its version in summary where the notes give one.",
  "Most release notes are routine. Skip performance work, dependency bumps and ordinary bug fixes entirely, or give them one closing point between them. Spend the points on new surface, changed defaults and anything that changes how the tool is used by hand.",
  "Score impact from 0 (no meaningful change) to 3 (breaking change or major workflow shift). When nothing in the release would change how an engineer uses the product by hand, set impact to 0 and leave points and quotes empty.",
];

/** The system prompt: fixed text and the locale's writing rules, nothing about one release. */
export function systemPrompt(locale: LocalePack): string {
  return [...common, ...changelog, locale.writingRules].join("\n");
}

// The model reads a long release well enough, but the first part carries what matters and the
// cost grows with every character.
export const MAX_NOTES_CHARS = 48_000;

export interface PromptRelease {
  readonly product: string;
  readonly title: string;
  readonly surface: string | null;
  readonly version: string | null;
  readonly notes: string;
}

/** The user prompt: the one release, as data. */
export function releasePrompt(release: PromptRelease): string {
  return JSON.stringify({
    product: release.product,
    title: release.title,
    surface: release.surface,
    version: release.version,
    notes: release.notes.slice(0, MAX_NOTES_CHARS),
  });
}
