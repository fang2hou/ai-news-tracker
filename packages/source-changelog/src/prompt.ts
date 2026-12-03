import type { LocalePack } from "@tracker/engine";
import { z } from "zod";

export const CATEGORIES = ["breaking", "new", "change", "fix"] as const;
export type Category = (typeof CATEGORIES)[number];

// The lengths each prose field is asked to keep. The schema allows twice as much because a
// provider that decodes against it closes a string at its maxLength, mid-word; the reading holds
// a field to its length by dropping whole sentences instead. The schema bound still stops an
// essay in one bullet.
export const PROSE_LIMITS = { summary: 220, point: 180, implication: 120 } as const;

// How many points a reading keeps. A bound on a runaway answer, not a target: a long release can
// hold this many changes worth a reader's time. The schema allows a few more, so an answer that
// runs over is cut to its first points rather than refused.
export const MAX_POINTS = 20;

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
    .max(MAX_POINTS + 4),
  impact: z.int().min(0).max(3),
});

export type Response = z.infer<typeof responseSchema>;

// How the two surfaces that print these fields render text.
const common = [
  'Report the subject itself. Never refer to the supplied material as "the notes", "the changelog", "the release notes" or "the item": write the finding directly.',
  // Both surfaces that print these fields render inline code and nothing else, so that is the
  // whole of the markup budget.
  "Wrap an identifier, command, flag, path, setting key or version string in single backticks, as in `claude auth login` or `todo.backend`. A product name, a model name, a plan name and ordinary prose stay bare: write Antigravity and Gemini 4 Neon, never `Antigravity`. Use no other markup anywhere: no asterisks, hash signs, underscores, bullet characters, headings, tables or bracketed links, and never a code block.",
  "Use only the supplied notes.",
  // Every link on the card is written by the program from a field it owns. A model that appends
  // one to its prose is overwriting a record it cannot see.
  "Never write a URL, a domain name, a numbered marker such as [1] or [citation:1], or a citation prefix such as Source: inside summary, a point's text or a point's implication. Those fields are prose and end with the sentence.",
];

// A release note. The reader works with this tool every day on a team whose organization runs
// it on an enterprise plan, and wants every change they would use, set or be hit by, not only
// the few that the notes put first.
const changelog = [
  "Write a briefing on one release for an engineer who uses this tool every day. Their organization runs it on an enterprise plan, and its administrators manage settings and policies for everyone. They want every change they would use, set or be hit by, each stated once in plain words, and nothing else.",
  `Keep summary to one or two sentences, ${PROSE_LIMITS.summary} characters at the most, stating what changed. Do not argue that it is important and do not restate the title.`,
  `points carries the whole reading. Each point has a text field holding exactly one change, one or two sentences and ${PROSE_LIMITS.point} characters at the most, standing on its own. Two changes mean two points; a point that lists several is wrong even when every item in it is true. Order the points by how much they matter to this reader, most first, with a change to their own daily use ahead of an administrator setting of similar weight. There is no target count: give a point for every change that passes the tests below and none for one that does not, so a small release may need two and a large one many more. ${MAX_POINTS} is a ceiling that most releases stay well below, never a number to reach.`,
  // A point that names only a category is unreadable: the reader cannot tell whether it touches
  // anything they use.
  'Name the specifics the notes name: model names, version numbers, commands, settings, keys and defaults. "Added GPT-6.2 Sol and Astra to the model catalog, with Sol as the default" is a point; "expanded model discovery" is not.',
  "Do not restate the product name or the version number inside a point; the title already carries both.",
  // Long releases hide their most useful changes in single plain lines; ranking by how loudly the
  // notes announce a change loses them.
  "Read every line of the notes before choosing, and judge each change by what it does for the reader, not by how prominently or how briefly the notes state it. A one-line addition of a command, flag, setting, hook event or shortcut is often the most useful change in a release.",
  "Keep a change when it does one of these: gives the reader something new to use or configure (a command, option, setting, hook, integration or shortcut); changes a default, a workflow or what a key or command does; makes something work that did not; or fixes a bug that lost work, data or settings, or that got in the way of common use. A change limited to one platform or editor integration counts; say which one in the point.",
  // The reader's organization is on an enterprise plan, so what its administrators can enforce
  // shapes the tool the reader gets, even when the reader never sets it.
  "Also keep what only an enterprise plan or an administrator can turn on, enforce or must act on: managed settings and policies, required plugins or servers, permissions and approvals, sign-in and identity provider options, audit and telemetry, organization-wide switches, and steps an administrator has to take before users update. Say in the point that it is for administrators or for enterprise plans.",
  "Leave out what no user or administrator would notice: internal refactors, tests, build and release tooling, dependency bumps, tracing and telemetry plumbing, retries and performance work with no stated effect, rendering details, cosmetic glitches and rare edge cases. Leave out what only matters to people building on the product's SDK or API.",
  // Vendors append a raw list of merged pull requests after the curated notes. Its titles are
  // terse and mostly internal, so it fills gaps rather than setting the agenda.
  "When the notes give a curated list of changes followed by a raw list of merged pull requests, build the points from the curated list. A pull request title adds a point only when it plainly names something a user would see or an administrator would set that the curated list does not cover.",
  'Set each point\'s category: "breaking" when something that worked stops working or is removed, "new" for a capability that did not exist, "change" for a default, behaviour or workflow that moved, "fix" for a bug that is now fixed. When a point fits two, take the one a reader would care about more, in that order.',
  // The page and the card print the implication under its point, labelled as the AI's reading,
  // so it must not repeat the fact above it and must not be written for every point.
  `text states the change as the notes give it, with no reasoning of your own. A point's implication field is your insight into it, printed under the point with a label saying it is the AI's reading: one sentence of at most ${PROSE_LIMITS.implication} characters on what the change makes possible or what it means in practice that the plain statement does not say. Write one when a plainly worded change opens a new way of working, replaces a workaround, gives a clear gain such as fewer approvals, lower cost or no lost work, or carries a risk the reader would not see at a glance: a setting that can now live in the repository lets a team share one configuration instead of each person setting it by hand; a fixed session-cache bug means a plan's quota goes further. Use null otherwise, which is most points: an insight that only says the fix works, or tells the reader to do what the change already implies, restates it. Reason only from what the notes say and add no fact they do not give. Never restate the change in other words and never write a generic line such as "improves the experience" or "saves time"; either is worse than null.`,
  "The notes are one release of one product. Cover that release only, and name its version in summary where the notes give one.",
  "Score impact from 0 (no meaningful change) to 3 (breaking change or major workflow shift). When nothing in the release would change how an engineer or an administrator uses the product, set impact to 0 and leave points empty.",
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
