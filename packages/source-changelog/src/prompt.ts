import { PLAIN_PROSE } from "@tracker/editorial";
import type { LocalePack } from "@tracker/engine";
import { z } from "zod";

export const CATEGORIES = ["breaking", "new", "change", "fix"] as const;
export type Category = (typeof CATEGORIES)[number];

// The lengths each prose field is asked to keep. The schema allows twice as much because a
// provider that decodes against it closes a string at its maxLength, mid-word; the reading holds
// a field to its length by dropping whole sentences instead. The schema bound still stops an
// essay in one bullet.
export const PROSE_LIMITS = { summary: 160, point: 180, implication: 120 } as const;

// How many points a reading keeps. A bound on a runaway answer, not a target, so the prompt never
// names it: the rules decide the count. The schema allows twice as many, as it does for the prose
// fields, so an answer that runs over is cut to its first points rather than refused.
export const MAX_POINTS = 10;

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

// A release note. The reader works with this tool every day on a team whose organization runs
// it on an enterprise plan, and wants the changes they would act on, wherever the notes put them.
const changelog = [
  "Write a briefing on one release for an engineer who uses this tool every day. Their organization runs it on an enterprise plan, and its administrators manage settings and policies for everyone. They want the changes they would use, set or be hit by, each stated once in plain words, and nothing else.",
  `summary is one or two sentences, ${PROSE_LIMITS.summary} characters at the most, read at a glance. Its first sentence is shown alone in lists and opens the card. Name the two changes that matter most to this reader, or three when each fits in a few words, each in one short clause that names the feature, command or setting and what changed about it, with no words about their order or rank. Leave conditions, steps, option lists and how a change works to the points. The headline already carries the product and the release, so start with the change. Do not argue that it is important.`,
  `points carries the whole reading. Each point has a text field, ${PROSE_LIMITS.point} characters at the most, standing on its own. A point covers one change, or several changes to the same feature, command or setting: lead with the main change and name the related ones after it in a few words each, so the reader sees them together and the point stays short. Changes to different features belong in separate points, even when every item is true: never join them in one point with a semicolon (； or ;) or chain them with commas. A semicolon may only add a caveat, step or setting for the same change. Keep each unrelated change that clears the bar below as its own point and drop the rest. A breaking change is always a point of its own, never a detail of another one. Never fold a change the notes list as new or added (under Added, New or Features, or introduced as a new capability) into another point either: it keeps its own point, and a related tweak joins it, never the other way round.`,
  // Length comes from condensing, not from a cut: the reading drops whole sentences only past the
  // limits above, as a guard.
  "Condense every point to one sentence, adding a second only when the reader needs it to use, set or safely adopt the change, such as a caveat, a warning or a required step. Keep the specifics the reader acts on and leave out what they will find on first use: where the change sits in the interface, the menus and clicks that reach it, exhaustive lists of minor options, progress indicators and banners. Never shorten by dropping a name, command, setting, default, number, caveat, warning or required step the reader needs.",
  'For example, "Conversations can now be forked: choose Fork on any completed turn, the conversation header or the sidebar menu, then Fork in Current Folder or Fork in New Git Worktree; a Forked from banner links back to the original." condenses to "Conversations can be forked from any completed turn, into the current folder or a new Git worktree."',
  // Importance decides what is kept and which point opens, not the order of the rest.
  "Order the points for reading, not by rank: open with the change that matters most to this reader, a change to their own daily use ahead of an administrator setting of similar weight; then keep points about related features next to each other rather than ranking each one; and end with the kept changes that matter least.",
  // A point that names only a category is unreadable: the reader cannot tell whether it touches
  // anything they use.
  'Name the specifics the notes name: model names, version numbers, commands, settings, keys and defaults. "Added GPT-6.2 Sol and Astra to the model catalog, with Sol as the default" is a point; "expanded model discovery" is not.',
  "Do not restate the product name or the version number inside a point; the title already carries both.",
  // Long releases hide their most useful changes in single plain lines; ranking by how loudly the
  // notes announce a change loses them.
  "Read every line of the notes before choosing, and judge each change by what it does for the reader, not by how prominently or how briefly the notes state it. A one-line addition of a command, flag, setting, hook event or shortcut is often the most useful change in a release.",
  "Consider a change if it adds something to use or configure (a command, option, setting, hook, integration or shortcut); alters a default, a workflow or what a key or command does; or fixes a bug that lost work, data or settings, or broke a common daily task. For a change limited to one platform or editor integration, judge its effect on readers who use it and name the platform or integration in the point.",
  // The reader's organization is on an enterprise plan, so what its administrators can enforce
  // shapes the tool the reader gets, even when the reader never sets it.
  "Also consider a change that only an enterprise plan or an administrator can turn on or enforce, such as a managed setting or policy, a required plugin or server, a permission or sign-in option or an organization-wide switch, when it changes what people in the organization can do, must do or are stopped from doing. Always keep any step an administrator has to take before users update. Word the point so it is clear who sets it, as the notes do, without a label in front. Never add a purpose the notes do not state.",
  // Production readings kept ten to fifteen points a release when the bar was only relative to
  // the release, so the prompt names the scale it expects as well as the tests.
  "Set the bar after looking at all the changes that pass these tests, and keep only the ones a reader would regret missing. Always keep breaking changes, steps an administrator must take, new capabilities a reader would start using, changed defaults or workflows, and fixes for bugs that lost work, data or money. Keep any other change only when readers will clearly notice it in daily use. Leave out small refinements, options for narrow cases, occasional annoyances, and fixes that hold only for one platform, editor, terminal, keyboard layout or uncommon setup, unless the release has little else. A routine release usually yields three to five points, and even a large release rarely needs more than eight; if your list runs longer, your bar is too low: drop the weakest points. Never pad a short release with weaker changes.",
  "Before answering, review every point and drop any for which you cannot name what the reader, or their administrator, would newly use or set, or no longer run into.",
  "Leave out what the reader would not act on: renamed labels and menu items, reworded messages, output fields, changes that hold only for one cloud provider, one Git host or an unusual setup, internal refactors, tests, build and release tooling, dependency bumps, tracing and telemetry plumbing, retries and performance work with no stated effect, rendering details, cosmetic glitches and rare edge cases. Leave out what only matters to people building on the product's SDK or API.",
  // Vendors append a raw list of merged pull requests after the curated notes. A title alone does
  // not say what the change does, so the model cannot judge it against the tests above.
  "When the notes give a curated list of changes followed by a raw list of merged pull requests, build the points from the curated list only and ignore the raw list.",
  'Set each point\'s category: "breaking" when something that worked stops working or is removed, "new" for a capability that did not exist before, "change" for a changed default, behaviour or workflow, "fix" for a bug that is now fixed. What the notes list as new or added is "new", not "change", even when it touches the same feature as a change. A point that groups several changes takes the category of the change it leads with, and a point that includes a change the notes list as new or added is at least "new", never "change". When a point fits more than one, take the first that fits in this order: breaking, new, change, fix.',
  // The page and the card print the implication under its point, labelled as the AI's reading,
  // so it must not repeat the fact above it or carry a fact of the notes. Worded as an exception,
  // with mostly counter-examples, it was left null on nearly every point in production.
  `text states the change as the notes give it, with no reasoning of your own. Anything the notes themselves state, including a caveat, a warning or a required step, is fact and belongs in text, never in implication. A point's implication field is printed below the point and labelled as the AI's reading: one sentence, at most ${PROSE_LIMITS.implication} characters, stating a practical effect or new possibility that neither the point nor the notes mention, such as a new way of working, a replaced workaround, a gain (fewer approvals, lower cost or no lost work), or an unstated risk that follows from the notes. It is the one place for your own finding; the plain-prose rules below govern its wording, not whether to write it. Write one for a breaking change, a new capability, or a changed default or workflow unless you would only be restating the change; a fix rarely needs one. Use null for a point with nothing to add. Reason only from what the notes say and add no fact they do not give; do not say how something worked before unless the notes do. Never restate the change (including merely noting that it now works somewhere else or matches another part of the product), and never write filler such as "improves the experience" or "saves time"; either is worse than null.`,
  [
    "Examples of implication:",
    '- Point: "Project settings can now be stored in the repository\'s `.tool/settings.json`." Implication: "A team can share one configuration through the repository instead of each person setting it by hand."',
    '- Point: "Background tasks keep running after the terminal disconnects." Implication: "A long build or test run can be left to finish across sessions instead of being restarted."',
    '- Point: "Workers started on a paired computer keep the saved permission mode instead of falling back to Ask." Implication: null. The fix is the whole story.',
    '- Point: "`/login` can sign in through the organization\'s identity provider, including over SSH." Implication "Signing in now works over SSH." is wrong: it restates the point. Use null.',
    '- Point: "Runners must list the new host before users update, or clones fall back to HTTPS." Implication "Update the runners first." is wrong: the notes already give the step. Use null.',
  ].join("\n"),
  "The notes are one release of one product. Cover that release only.",
  "Score impact from 0 (no meaningful change) to 3 (breaking change or major workflow shift). When nothing in the release would change how an engineer or an administrator uses the product, set impact to 0 and leave points empty.",
];

/** The system prompt: fixed text and the locale's writing rules, nothing about one release. */
export function systemPrompt(locale: LocalePack): string {
  return [...common, ...changelog, ...PLAIN_PROSE, locale.writingRules].join("\n");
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
