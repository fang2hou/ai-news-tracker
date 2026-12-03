import { insightInstructions } from "@tracker/editorial";
import type { LocalePack } from "@tracker/engine";
import { z } from "zod";

export const CATEGORIES = ["breaking", "new", "change", "fix"] as const;
export type Category = (typeof CATEGORIES)[number];

// The lengths each prose field is asked to keep. The schema allows twice as much because a
// provider that decodes against it closes a string at its maxLength, mid-word; the reading holds
// a field to its length by dropping whole sentences instead. The schema bound still stops an
// essay in one bullet.
export const PROSE_LIMITS = { summary: 220, point: 180, implication: 120 } as const;

// How many points a reading keeps. A bound on a runaway answer, not a target, so the prompt never
// names it: the rules decide the count. The schema allows twice as many, as it does for the prose
// fields, so an answer that runs over is cut to its first points rather than refused.
export const MAX_POINTS = 15;

const prose = (limit: number) =>
  z
    .string()
    .min(1)
    .max(limit * 2);

// The answer's shape and bounds are enforced here rather than asked for in prose.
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
    .max(MAX_POINTS * 2),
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

// Release notes state a change plainly and leave its use unsaid, so the reader gets most from an
// insight here: a release asks for one wherever a concrete use can be named.
export const INSIGHT_WHEN =
  "Look for one in every point: write one whenever you can name what the change is good for in practice that the notes leave unsaid, such as a concrete task it can be put to, a workaround or manual step it replaces, a new way of working it opens, a clear gain such as fewer approvals, lower cost or no lost work, or a risk that follows from the notes but that they do not state. A plainly worded change often hides the most useful one, so weigh every new command, option, setting, hook and changed default. Naming a concrete use the notes do not state is an inference, not the advice ruled out below. Use null only when all you could write restates the point, repeats the notes or would fit any change.";

// A release note. The reader works with this tool every day on a team whose organization runs
// it on an enterprise plan, and wants the changes they would act on, wherever the notes put them.
const changelog = [
  "Write a briefing on one release for an engineer who uses this tool every day. Their organization runs it on an enterprise plan, and its administrators manage settings and policies for everyone. They want the changes they would use, set or be hit by, each stated once in plain words, and nothing else.",
  `summary is one or two sentences, ${PROSE_LIMITS.summary} characters at the most. Its first sentence is shown alone in lists and opens the card: name the two or three changes you ranked first. The headline already carries the product and the release, so start with the change. Do not argue that it is important.`,
  `points carries the whole reading. Each point has a text field holding exactly one change, one or two sentences and ${PROSE_LIMITS.point} characters at the most, standing on its own. Two changes mean two points; a point that lists several is wrong even when every item in it is true. Order the points by how much they matter to this reader, most first, with a change to their own daily use ahead of an administrator setting of similar weight. The count follows the release: a routine release has two to five changes worth this reader's time, and a very large one about ten. When more pass the tests below, keep the ones that matter most, and never add a weaker one to make the list longer.`,
  // A point that names only a category is unreadable: the reader cannot tell whether it touches
  // anything they use.
  'Name the specifics the notes name: model names, version numbers, commands, settings, keys and defaults. "Added GPT-6.2 Sol and Astra to the model catalog, with Sol as the default" is a point; "expanded model discovery" is not.',
  "Do not restate the product name or the version number inside a point; the title already carries both.",
  // Long releases hide their most useful changes in single plain lines; ranking by how loudly the
  // notes announce a change loses them.
  "Read every line of the notes before choosing, and judge each change by what it does for the reader, not by how prominently or how briefly the notes state it. A one-line addition of a command, flag, setting, hook event or shortcut is often the most useful change in a release.",
  "Keep a change when it does one of these: gives the reader something new to use or configure (a command, option, setting, hook, integration or shortcut); changes a default, a workflow or what a key or command does; or fixes a bug that lost work, data or settings, or that got in the way of common use. A change limited to one platform or editor integration passes the same tests; say which one in the point.",
  // The reader's organization is on an enterprise plan, so what its administrators can enforce
  // shapes the tool the reader gets, even when the reader never sets it.
  "Also keep a change that only an enterprise plan or an administrator can turn on or enforce, such as a managed setting or policy, a required plugin or server, a permission or sign-in option or an organization-wide switch, when it changes what people in the organization can do, must do or are stopped from doing; and keep any step an administrator has to take before users update. Word the point so it is clear who sets it, as the notes do, without a label in front of it, and add no purpose the notes do not state.",
  "Before answering, go through the points once more and drop every one for which you cannot say what the reader would do, set or no longer run into because of it.",
  "Leave out what the reader would not act on: renamed labels and menu items, reworded messages, output fields, changes that hold only for one cloud provider, one Git host or an unusual setup, internal refactors, tests, build and release tooling, dependency bumps, tracing and telemetry plumbing, retries and performance work with no stated effect, rendering details, cosmetic glitches and rare edge cases. Leave out what only matters to people building on the product's SDK or API.",
  // Vendors append a raw list of merged pull requests after the curated notes. A title alone does
  // not say what the change does, so the model cannot judge it against the tests above.
  "When the notes give a curated list of changes followed by a raw list of merged pull requests, build the points from the curated list only and ignore the raw list.",
  'Set each point\'s category: "breaking" when something that worked stops working or is removed, "new" for a capability that did not exist, "change" for a default, behaviour or workflow that moved, "fix" for a bug that is now fixed. When a point fits two, take the one a reader would care about more, in that order.',
  insightInstructions(PROSE_LIMITS.implication, INSIGHT_WHEN),
  [
    "Examples of implication:",
    '- Point: "Project settings can now be stored in the repository\'s `.tool/settings.json`." Implication: "A team can share one configuration through the repository instead of each person setting it by hand." This is an insight: the point does not say it.',
    '- Point: "A new `--max-turns` flag stops a non-interactive run after the given number of turns." Implication: "An unattended run in CI can be given a hard stop, so a looping agent cannot keep spending until someone notices." This is an insight: it names a use the notes do not state.',
    '- Point: "`/login` can sign in through the organization\'s identity provider, including over SSH." Implication "Signing in now works over SSH." is wrong: it restates the point. Use null.',
    '- Point: "Setting `strictSplit` to `true` keeps a Bash command as one argument; very long commands may then fail." Implication "Check how long your team\'s commands are before turning it on." is wrong: the caveat is in the notes, so it belongs in text, and the advice is what any reader would think of. Use null.',
    '- Point: "Runners must list the new host before users update, or clones fall back to HTTPS." Implication "Update the runners first." is wrong: the notes already give the step. Use null.',
  ].join("\n"),
  "The notes are one release of one product. Cover that release only.",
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
