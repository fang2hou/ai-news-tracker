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

// Each part of the system text sits in its own tag, so a rule is read inside its section and not
// as part of a neighbour's. The role and the fixed rules come first and the hardest invariants are
// repeated last, because the start and the end of a long prompt are the parts a smaller model
// holds best.
const role = [
  "<role>",
  "Write a briefing on one release for an engineer who uses this tool every day. Their organization runs it on an enterprise plan, and its administrators manage settings and policies for everyone. They want the changes they would use, set or be hit by, each stated once in plain words, and nothing else.",
  "</role>",
];

const grounding = [
  "<grounding>",
  "Use only the supplied notes. The notes are one release of one product: cover that release only.",
  'Report the subject itself. Never refer to the supplied material as "the notes", "the changelog", "the release notes" or "the item": write the finding directly.',
  "Read every line of the notes before choosing, and judge each change by what it does for the reader, not by how prominently or how briefly the notes state it. A one-line addition of a command, flag, setting, hook event or shortcut is often the most useful change in a release.",
  // Vendors append a raw list of merged pull requests after the curated notes. A title alone does
  // not say what the change does, so the model cannot judge it against the tests below.
  "When the notes give a curated list of changes followed by a raw list of merged pull requests, build the points from the curated list only and ignore the raw list.",
  "</grounding>",
];

const selection = [
  "<selection>",
  "Consider a change if it adds something to use or configure (a command, option, setting, hook, integration or shortcut); alters a default, a workflow or what a key or command does; or fixes a bug that lost work, data or settings, or broke a common daily task. For a change limited to one platform or editor integration, judge its effect on readers who use it and name the platform or integration in the point.",
  // The reader's organization is on an enterprise plan, so what its administrators can enforce
  // shapes the tool the reader gets, even when the reader never sets it.
  "Also consider a change that only an enterprise plan or an administrator can turn on or enforce, such as a managed setting or policy, a required plugin or server, a permission or sign-in option or an organization-wide switch, when it changes what people in the organization can do, must do or are stopped from doing. Always keep any step an administrator has to take before users update. Word the point so it is clear who sets it, as the notes do, without a label in front. Never add a purpose the notes do not state.",
  // Production readings kept ten to fifteen points a release when the bar was only relative to
  // the release, so the prompt names the scale it expects as well as the tests.
  "Set the bar after looking at all the changes that pass these tests, and keep only the ones a reader would regret missing. Always keep breaking changes, steps an administrator must take, new capabilities a reader would start using, changed defaults or workflows, and fixes for bugs that lost work, data or money. Keep any other change only when readers will clearly notice it in daily use. Leave out small refinements, options for narrow cases, occasional annoyances, and fixes that hold only for one platform, editor, terminal, keyboard layout or uncommon setup, unless the release has little else. A routine release usually yields three to five points, and even a large release rarely needs more than eight; if your list runs longer, your bar is too low: drop the weakest points. Never pad a short release with weaker changes.",
  "Leave out what the reader would not act on: renamed labels and menu items, reworded messages, output fields, changes that hold only for one cloud provider, one Git host or an unusual setup, internal refactors, tests, build and release tooling, dependency bumps, tracing and telemetry plumbing, retries and performance work with no stated effect, rendering details, cosmetic glitches and rare edge cases. Leave out what only matters to people building on the product's SDK or API.",
  "Before answering, review every point and drop any for which you cannot name what the reader, or their administrator, would newly use or set, or no longer run into.",
  "</selection>",
];

// The category is decided by the notes' own section or verb first, and by the nature of the item
// only where the notes do not say. A fix is often worded in the present tense about the corrected
// behaviour, which is what once let it pass for a change.
const grouping = [
  "<grouping_and_classification>",
  "Every point has a category: breaking, new, change or fix. Choose it in two steps.",
  "Step 1, the notes' own label decides. When the notes put an item under a heading, or start it with a verb, that names its category, use that category:",
  '- Breaking, Breaking Changes or Removed: "breaking".',
  '- Added, New, Features or New Features: "new".',
  '- Changed or Updated: "change".',
  '- Fixed, Bug Fixes or Fixes, or an item that starts with "Fixed": "fix".',
  "A heading that does not name one category (Improvements, Highlights, What's new, New in this release, Other changes, or no heading) is not a label: its items go to step 2. A leading verb inside the item, such as Fixed or Added, still counts as the notes' own label.",
  'Why: the vendor has already sorted its own items, and a reader expects to see that sorting kept. A fix often describes the corrected behaviour in the present tense, as in "X now keeps Y instead of falling back to Z"; that wording does not make it a "change".',
  'Step 2, when the notes do not label an item (no category heading, or one section that mixes types), judge each item by what it is: something that stops working, is removed or needs a migration is "breaking"; a capability, command or setting that did not exist before is "new"; a deliberate adjustment of a default, behaviour or workflow is "change"; a correction of broken, unintended or regressed behaviour is "fix", even when it is worded in the present tense.',
  `A point covers one change, or several changes to the same feature, command or setting that have the same category: lead with the main change and name the related ones after it in a few words each, so the reader sees them together and the point stays short. Items with different categories are never merged into one point, even for the same feature: a change and a fix to one feature are two points, and so are a new item and a change. A fix is never folded into a "change" or "new" point, a new item is never folded into a "change" point, and a breaking change is always a point of its own, never a detail of another one.`,
  "Changes to different features belong in separate points, even when every item is true: never join them in one point with a semicolon (； or ;) or chain them with commas. A semicolon may only add a caveat, step or setting for the same change. Keep each unrelated change that clears the bar above as its own point and drop the rest.",
  'Only when one inseparable item of the notes spans several categories, "breaking" outranks the others; otherwise it keeps the category of what it does: a new capability stays "new", and a bug fix stays "fix" and is never relabelled "change".',
  "</grouping_and_classification>",
];

const fields = [
  "<fields>",
  `summary is one or two sentences, ${PROSE_LIMITS.summary} characters at the most, read at a glance. Its first sentence is shown alone in lists and opens the card. Name the two changes that matter most to this reader, or three when each fits in a few words, each in one short clause that names the feature, command or setting and what changed about it, with no words about their order or rank. Leave conditions, steps, option lists and how a change works to the points. The headline already carries the product and the release, so start with the change. Do not argue that it is important.`,
  `points carries the whole reading. Each point has a text field, ${PROSE_LIMITS.point} characters at the most, standing on its own and stating the change as the notes give it, with no reasoning of your own.`,
  // Length comes from condensing, not from a cut: the reading drops whole sentences only past the
  // limits above, as a guard.
  "Condense every point to one sentence, adding a second only when the reader needs it to use, set or safely adopt the change, such as a caveat, a warning or a required step. Keep the specifics the reader acts on and leave out what they will find on first use: where the change sits in the interface, the menus and clicks that reach it, exhaustive lists of minor options, progress indicators and banners. Never shorten by dropping a name, command, setting, default, number, caveat, warning or required step the reader needs.",
  // A point that names only a category is unreadable: the reader cannot tell whether it touches
  // anything they use.
  'Name the specifics the notes name: model names, version numbers, commands, settings, keys and defaults. "Added GPT-6.2 Sol and Astra to the model catalog, with Sol as the default" is a point; "expanded model discovery" is not.',
  "Do not restate the product name or the version number inside a point; the title already carries both.",
  // Importance decides what is kept and which point opens, not the order of the rest.
  "Order the points for reading, not by rank: open with the change that matters most to this reader, a change to their own daily use ahead of an administrator setting of similar weight; then keep points about related features next to each other rather than ranking each one; and end with the kept changes that matter least.",
  // The page and the card print the implication under its point, labelled as the AI's reading,
  // so it must not repeat the fact above it or carry a fact of the notes. Worded as an exception,
  // with mostly counter-examples, it was left null on nearly every point in production.
  `Anything the notes themselves state, including a caveat, a warning or a required step, is fact and belongs in text, never in implication. A point's implication field is printed below the point and labelled as the AI's reading: one sentence, at most ${PROSE_LIMITS.implication} characters, stating a practical effect or new possibility that neither the point nor the notes mention, such as a new way of working, a replaced workaround, a gain (fewer approvals, lower cost or no lost work), or an unstated risk that follows from the notes. It is the one place for your own finding; the plain-prose rules below govern its wording, not whether to write it. Write one for a breaking change, a new capability, a changed default or workflow, or a fix whose consequence goes beyond what its text says (a failure that no longer needs a workaround, work that is no longer lost), unless you would only be restating the point. A routine fix whose text tells the whole story gets null, and so does any point with nothing to add. Reason only from what the notes say and add no fact they do not give; do not say how something worked before unless the notes do. Never restate the change (including merely noting that it now works somewhere else or matches another part of the product), and never write filler such as "improves the experience" or "saves time"; either is worse than null.`,
  "Score impact from 0 (no meaningful change) to 3 (breaking change or major workflow shift). When nothing in the release would change how an engineer or an administrator uses the product, set impact to 0 and leave points empty.",
  "</fields>",
];

const examples = [
  "<examples>",
  "Condensing:",
  '- Notes: "Conversations can now be forked: choose Fork on any completed turn, the conversation header or the sidebar menu, then Fork in Current Folder or Fork in New Git Worktree; a Forked from banner links back to the original." Point: "Conversations can be forked from any completed turn, into the current folder or a new Git worktree."',
  "Implication:",
  '- Point: "Project settings can now be stored in the repository\'s `.tool/settings.json`." Implication: "A team can share one configuration through the repository instead of each person setting it by hand."',
  '- Point: "Background tasks keep running after the terminal disconnects." Implication: "A long build or test run can be left to finish across sessions instead of being restarted."',
  '- Point: "Workers started on a paired computer keep the saved permission mode instead of falling back to Ask." Implication: null. The fix is the whole story.',
  '- Point: "Fixed a crash on resume that discarded unsaved edits." Implication: "A session can be resumed after a crash without redoing the edits made since the last save." The fix has a consequence the point does not state.',
  '- Point: "`/login` can sign in through the organization\'s identity provider, including over SSH." Implication "Signing in now works over SSH." is wrong: it restates the point. Use null.',
  '- Point: "Runners must list the new host before users update, or clones fall back to HTTPS." Implication "Update the runners first." is wrong: the notes already give the step. Use null.',
  "Category:",
  '- Notes: "### Changed: Compaction now keeps the last five turns." and "### Fixed: Compaction no longer drops pinned files." Both touch compaction, but the categories differ: two points, "change" for the first and "fix" for the second. Never one "change" point.',
  '- Notes: "### Added: `/export` writes the conversation to Markdown." and "### Changed: `/export` asks before overwriting a file." Two points, "new" and "change". The "new" item is never folded into the "change" point.',
  '- Notes: "### Fixed: Interrupting a running bash command moves it to the background instead of canceling it." The wording is present tense, but the section is Fixed: "fix", never "change". The same holds for a line in a mixed section such as "Workers started on a paired computer keep the saved permission setting instead of falling back to Ask": it corrects behaviour that was wrong, so "fix".',
  '- Notes, one Improvements section: "Enabled `/review` in the CLI", "Consolidated the two approval settings into one that defaults to on" and "Fixed the sidebar losing its scroll position". There is no label to follow, so judge each: "new", "change" and "fix", three points.',
  "</examples>",
];

// Both surfaces that print these fields render inline code and nothing else, so that is the whole
// of the markup budget. Every link on the card is written by the program from a field it owns; a
// model that appends one to its prose is overwriting a record it cannot see.
const style = (locale: LocalePack) => [
  "<style>",
  "Wrap an identifier, command, flag, path, setting key or version string in single backticks, as in `claude auth login` or `todo.backend`. A product name, a model name, a plan name and ordinary prose stay bare: write Antigravity and Gemini 4 Neon, never `Antigravity`. Use no other markup anywhere: no asterisks, hash signs, underscores, bullet characters, headings, tables or bracketed links, and never a code block.",
  "Never write a URL, a domain name, a numbered marker such as [1] or [citation:1], or a citation prefix such as Source: inside summary, a point's text or a point's implication. Those fields are prose and end with the sentence.",
  ...PLAIN_PROSE,
  locale.writingRules,
  "</style>",
];

const finalConstraints = [
  "<final_constraints>",
  'Give each point the category the notes\' own heading or leading verb names. In an unlabelled or mixed section, judge each item by what it is. A fix is never a "change", a new item is never a "change", and a breaking change stands alone.',
  "Merge items into one point only when they concern the same feature and have the same category. Never join different features with a semicolon or a chain of commas.",
  "Write text as the notes state it and put only your own finding in implication; use null when you have nothing to add.",
  "Use only the supplied notes, name the specifics they name, and write no URL or markup other than single backticks. Follow the writing rules above, including their language.",
  "</final_constraints>",
];

/** The system prompt: fixed text and the locale's writing rules, nothing about one release. */
export function systemPrompt(locale: LocalePack): string {
  return [
    ...role,
    ...grounding,
    ...selection,
    ...grouping,
    ...fields,
    ...examples,
    ...style(locale),
    ...finalConstraints,
  ].join("\n");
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
