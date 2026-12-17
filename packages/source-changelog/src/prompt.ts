import { BRIEF, BRIEF_LENGTHS, PLAIN_PROSE } from "@tracker/editorial";
import type { LocalePack } from "@tracker/engine";
import { z } from "zod";

export const CATEGORIES = ["breaking", "new", "change", "fix"] as const;
export type Category = (typeof CATEGORIES)[number];

// The most each prose field may run: the reading holds a field to it by dropping whole sentences.
// The prompt asks for far less (BRIEF_LENGTHS) and never names these, because a model given a
// ceiling writes up to it. The schema allows twice as much because a provider that decodes
// against it closes a string at its maxLength, mid-word; the schema bound still stops an essay in
// one bullet.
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
  // First, so the count of points the prompt ties to it follows it.
  impact: z.int().min(0).max(3),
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
});

export type Response = z.infer<typeof responseSchema>;

// Each part of the system text sits in its own tag, so a rule is read inside its section and not
// as part of a neighbour's. The role and the fixed rules come first and the hardest invariants are
// repeated last, because the start and the end of a long prompt are the parts a smaller model
// holds best.
const role = [
  "<role>",
  "The briefing covers one release of a tool its reader uses every day. Their organization runs it on an enterprise plan, where administrators manage settings and policies for everyone. Report only the changes they would use, set or be affected by, each stated once in plain words.",
  ...BRIEF,
  "</role>",
];

const grounding = [
  "<grounding>",
  "Use only the supplied notes. They cover one release of one product: report that release alone.",
  'Report the change itself. Never refer to the supplied text as "the notes", "the changelog", "the release notes" or "the item".',
  "Read every line before choosing. Judge each change by what it does for the reader, not by how prominently or briefly the notes state it: a one-line addition of a command, flag, setting, hook event or shortcut is often the most useful change in a release.",
  // Vendors append a raw list of merged pull requests after the curated notes. A title alone does
  // not say what the change does, so the model cannot judge it against the tests below.
  "When the notes follow a curated list of changes with a raw list of merged pull requests, build the points from the curated list only and ignore the raw list.",
  "</grounding>",
];

const selection = [
  "<selection>",
  "Consider a change if it adds something to use or configure (a command, option, setting, hook, integration or shortcut); alters a default, workflow or what a key or command does; or fixes a bug that lost work, data or settings, or broke a common daily task. If a change applies to one platform or editor integration, judge its effect on readers who use it and name that platform or integration in the point.",
  // The reader's organization is on an enterprise plan, so what its administrators can enforce
  // shapes the tool the reader gets, even when the reader never sets it.
  "Also consider a change that only an enterprise plan or an administrator can turn on or enforce (a managed setting or policy, required plugin or server, permission or sign-in option, or organization-wide switch) when it changes what people in the organization can do, must do or cannot do. Always keep any step an administrator must take before users update. State clearly who sets it, as the notes do, with no label in front, and never invent a purpose the notes do not state.",
  // Production readings kept ten to fifteen points a release when the bar was only relative to
  // the release, so the prompt names the scale it expects as well as the tests.
  'Review all candidate changes together and keep only those a reader would regret missing. Always keep breaking changes, steps an administrator must take, new capabilities a reader would adopt, changed defaults or workflows, and fixes for bugs that lost work, data or money. Keep any other change only if readers will clearly notice it in daily use. Drop small refinements, narrow options, occasional annoyances, and fixes limited to one platform, editor, terminal, keyboard layout or uncommon setup, unless the release has little else. The impact you set caps the count (see fields); if your list runs longer, your bar is too low: drop the weakest points. In a very large release, every breaking change, major new capability and clear improvement to daily use still gets its point, and weaker changes give way to them. Drop routine fixes rather than listing them, and never pad a short release with weaker changes. Several fixes that each clear the bar only narrowly may share one "fix" point that names each in a few words; that is the only point that may join different features.',
  "Drop what the reader would not act on: renamed labels and menu items, reworded messages, output fields, changes limited to one cloud provider, one Git host or an unusual setup, internal refactors, tests, build and release tooling, dependency bumps, tracing and telemetry plumbing, retries and performance work with no stated effect, rendering details, cosmetic glitches, rare edge cases, and changes that matter only to people building on the product's SDK or API.",
  "Before answering, check every point and drop any for which you cannot name what the reader or their administrator would newly use or set, or no longer run into.",
  "</selection>",
];

// The category is decided by separating independent changes first, then by breakage, then by the
// notes' own section, then by the item's own verb and nature where no section names a category. A fix is often worded in the present tense about the corrected
// behaviour, which is what once let it pass for a change.
const grouping = [
  "<grouping_and_classification>",
  "Every point has a category: breaking, new, change or fix. Decide it in this order.",
  '1. Separate first. Split a bullet into its independent changes before classifying, so that its opening verb does not swallow a distinct addition or fix stated later in the same bullet ("Updated X to show Y, and added support for dragging Z" is a "change" and a "new").',
  '2. Breaking first. A change that stops existing behavior working, removes a capability or requires migration is "breaking", whatever its heading or wording.',
  "3. A specific section heading decides the rest, and it outranks the item's own wording, even when the item starts with a different verb or states a fix in the present tense:",
  '- Breaking, Breaking Changes or Removed: "breaking".',
  '- Added, New, Features or New Features: "new".',
  '- Changed or Updated: "change".',
  '- Fixed, Bug Fixes or Fixes: "fix".',
  'Why: the vendor has already sorted its items, and readers expect that sorting preserved. A fix often states the corrected behavior in the present tense ("X now keeps Y instead of falling back to Z"); that wording does not make it a "change".',
  `4. With no specific heading (no heading, or a generic or mixed one such as Improvements, Highlights, What's new, New in this release or Other changes), read the item's own leading verb: Fixed or Resolved is "fix", Added or Enabled is "new", Changed or Updated is "change". When the verb does not settle it, or the item is a present-tense statement, judge by what the item does: a correction of broken, unintended or regressed behavior is "fix"; a capability, command or setting that did not exist before is "new"; a deliberate adjustment to an existing default, behavior or workflow is "change".`,
  `One point covers either a single change, or several changes to the same feature, command or setting that share the same resulting category: lead with the main change and name the related ones briefly after it so the point stays short. Never merge items of different categories into one point, even for the same feature: a change and a fix to one feature are two points, and so are a new item and a change. A fix is never folded into a "change" or "new" point, a new item is never folded into a "change" point, and a breaking change is always its own point, never a detail of another.`,
  'Keep changes to different features in separate points: never join them with a semicolon (； or ;) or chain them with commas. Use a semicolon only to attach a caveat, step or setting for that same change. Keep each unrelated change that clears the bar as its own point and drop the rest. The one exception is the shared "fix" point for minor fixes described under selection.',
  "</grouping_and_classification>",
];

const fields = [
  "<fields>",
  "impact comes first: an integer from 0 (no meaningful change) to 3 (breaking change or major workflow shift), for the release as a whole. When nothing in the release changes how an engineer or administrator uses the product, set impact to 0 and return an empty points array.",
  // Production readings ran to ten points and more whatever the release; tying the count to the
  // impact the model has just set keeps a minor release short.
  "The impact sets the most points the reading may have: one or two at impact 1, four at impact 2, and six at impact 3. These are ceilings, not targets: write fewer whenever fewer changes clear the bar. When the ceiling forces a choice, keep breaking changes and steps an administrator must take, then changes to what a daily user sees or does (a default, a command, a workflow, how the tool treats their files or instructions), then new capabilities, and fixes last: a fix takes a place only when no change or new capability that clears the bar is left out, and changes to the same feature in the same category share one point.",
  `summary: one sentence of ${BRIEF_LENGTHS.summary}, readable at a glance. It appears alone in lists and opens the card. Name the single most important change for this reader in one short clause that names the feature, command or setting and what changed; add a second clause only for a change of similar weight, and never list more. Use no ranking words, and leave conditions, steps, option lists and mechanics to the points. The headline already names the product and version, so start directly with the change and never argue that it matters.`,
  `points: the body of the reading. Each point's text states what is different now, as the notes give it, with no reasoning of your own: one sentence of ${BRIEF_LENGTHS.point}, standing on its own.`,
  // Length comes from condensing, not from a cut: the reading drops whole sentences only past
  // PROSE_LIMITS, as a guard.
  "Add a second sentence only when needed to use, set or safely adopt the change (a caveat, warning or required step). Keep actionable specifics and cut what readers will see on first use or never need: UI locations, menu paths and clicks, exhaustive lists of minor options, progress indicators and banners, the vendor's reasons for the change, and how it was built. Keep the name, command, setting or default the reader needs to find or use the change, and leave lists of secondary flags, options and conditions to the original notes, which the card links. Never drop a caveat, warning or required step the reader needs, but state it in a few words.",
  // A point that names only a category is unreadable: the reader cannot tell whether it touches
  // anything they use.
  'Name the exact specifics from the notes: model names, version numbers, commands, settings, keys and defaults. "Added GPT-6.2 Sol and Astra to the model catalog, with Sol as the default" is a point; "expanded model discovery" is not.',
  "Do not repeat the product name or version number inside a point; the headline already carries both.",
  // Importance decides what is kept and which point opens, not the order of the rest.
  "Order points for reading rather than strict rank: open with the change that matters most to this reader (putting daily use ahead of an administrator setting of similar weight), group points about related features together, and finish with the least important kept changes.",
  // The page and the card print the implication under its point, labelled as the AI's reading,
  // so it must not repeat the fact above it or carry a fact of the notes. Worded as an exception,
  // with mostly counter-examples, it was left null on nearly every point in production; worded as
  // the norm for every new capability, many were the point turned around ("no longer needs to
  // switch windows").
  `For each kept point, the facts the notes state that you keep after condensing (including a required caveat, warning or step) belong in text, never in implication. A point's implication field is printed below the point as the AI's reading: one sentence of ${BRIEF_LENGTHS.insight}, stating a concrete consequence a daily user would not see from the point alone: a workaround or extra tool it replaces, work or data it prevents losing, a trade-off or operational risk it introduces, what to verify before upgrading or changing a setting, or how it changes team configuration or review workflows. It is the only place for your own inference; the style rules below govern how to word it, not whether to write it. Write one for a breaking change or a changed default that has a consequence beyond its text, such as what else it breaks or what has to migrate, and for a new capability or fix whose practical effect reaches beyond its text. When the point already states the full effect and any action to take, null takes precedence, even for a breaking change or a changed default. Set implication to null when a change speaks for itself (adding a convenience, moving a control, merging steps or showing information in a new place) and for routine fixes whose text tells the whole story. A reading keeps at most two, on no more than a third of its points, and a minor release usually none; if nearly every point has one, most are restatements, so keep only the strongest and set the rest to null. Infer strictly from the supplied notes without inventing facts or claiming how the tool worked before unless the notes say so. Set implication to null if it would paraphrase the point, invert it into what the reader no longer has to do (such as "no longer needs to leave the conversation" under a point that something now works in place), open with empty framing ("This means", "This allows", "这意味着", "これにより"), or add generic filler ("improves the experience", "saves time"); any of these is worse than null. State the consequence directly, with no label of your own in front.`,
  "</fields>",
];

const examples = [
  "<examples>",
  "Summary:",
  '- A release changes what `/review` reports by default, adds a setting for memory files and fixes three crashes -> Summary: "`/review` now reports only likely bugs by default, and `--all` restores every finding." It names the one change that matters most, never all three.',
  "Condensing:",
  '- Notes: "Conversations can now be forked: choose Fork on any completed turn, the conversation header or the sidebar menu, then Fork in Current Folder or Fork in New Git Worktree; a Forked from banner links back to the original." -> Point: "Conversations can be forked from any completed turn into the current folder or a new Git worktree."',
  "Implication:",
  '- Point: "Project settings can now be stored in the repository\'s `.tool/settings.json`." -> Implication: "A team can share one configuration through the repository instead of each person setting it by hand."',
  '- Point: "File edits inside the workspace now default to Auto instead of Ask." -> Implication: "Edits land unprompted, so a team that relied on approving each edit needs another check before committing."',
  '- Point: "Workers started on a paired computer keep the saved permission mode instead of falling back to Ask." -> Implication: null (the fix is the whole story).',
  '- Point: "Fixed hooks not running for commands started from the background task panel." -> Implication: "Policies a team enforces through hooks now also apply to commands started from that panel." (consequence goes beyond the point text).',
  '- Point: "Removed the `--legacy-output` flag; scripts must use `--format text` instead." -> Implication: null (the point states the break and the action to take).',
  '- Point: "`/login` can sign in through the organization\'s identity provider, including over SSH." -> Implication "Signing in now works over SSH." is wrong because it restates the point; use null.',
  '- Point: "Typing `/plan` followed by a message switches to Plan mode and sends the message." -> Implication "Switching modes and typing become one step." is wrong because it restates the point; use null.',
  '- Point: "The usage badge shows how much was spent today." -> Implication "Spending is visible without opening the billing page." is wrong because it merely inverts the point; use null.',
  '- Point: "Runners must list the new host before users update, or clones fall back to HTTPS." -> Implication "Update the runners first." is wrong because the notes already state that step; use null.',
  "Category:",
  '- Notes: "### Changed: Compaction now keeps the last five turns." and "### Fixed: Compaction no longer drops pinned files." -> Both touch compaction, so keep them adjacent, as two points: "change" and "fix". Never merge them into one "change" point.',
  '- Notes: "### Added: `/export` writes the conversation to Markdown." and "### Changed: `/export` asks before overwriting a file." -> Two points: "new" and "change". The "new" item is never folded into the "change" point.',
  '- Notes: "### Fixed: Interrupting a running bash command moves it to the background instead of canceling it." -> Present-tense wording under Fixed stays "fix", never "change". Likewise, in a mixed section, "Workers started on a paired computer keep the saved permission setting instead of falling back to Ask" corrects broken behavior, so it is "fix".',
  '- Notes under one "Improvements" heading: "Enabled `/review` in the CLI", "Consolidated the two approval settings into one that defaults to on", and "Fixed the sidebar losing its scroll position". -> "Improvements" is not a category label, so judge each item in step 4: three points, "new", "change" and "fix".',
  '- Notes under "### Bug Fixes": "Added a recovery prompt when a session fails to resume." -> The section decides: "fix", although the item starts with "Added".',
  '- Notes under one "Improvements" heading: "Updated dragged links to show their titles, and added support for dragging a conversation from the sidebar into the message box." -> Two independent changes: "change" for the titles and "new" for the dragging.',
  "</examples>",
];

// Both surfaces that print these fields render inline code and nothing else, so that is the whole
// of the markup budget. Every link on the card is written by the program from a field it owns; a
// model that appends one to its prose is overwriting a record it cannot see.
const style = (locale: LocalePack) => [
  "<style>",
  "Wrap an identifier, command, flag, path, setting key or version string in single backticks, as in `claude auth login` or `todo.backend`. Keep product names, model names, plan names and ordinary prose bare: write Antigravity and Gemini 4 Neon, never `Antigravity`. Use no other markup anywhere: no asterisks, hash signs, underscores, bullet characters, headings, tables, bracketed links or code blocks.",
  "Never write a URL, domain name, numbered marker such as [1] or [citation:1], or citation prefix such as Source: inside summary, text or implication. Every field is plain prose and ends with the sentence.",
  "Translate meaning rather than English sentence structure: recast English passive clauses, prepositional wrappers and abstract noun phrases into natural, idiomatic clauses with concrete subjects and direct verbs in the target language. Use settled engineering terms in the target language rather than literal calques of English metaphors, while keeping exact technical identifiers, flags and proper names verbatim.",
  'Write complete, natural sentences rather than telegraphic shorthand or datasheet boilerplate (say what the tool or reader now does, not that a capability "is provided" or "is supported"), and do not append hollow result clauses such as "improving efficiency" or "enhancing usability".',
  ...PLAIN_PROSE,
  locale.writingRules,
  "</style>",
];

const finalConstraints = [
  "<final_constraints>",
  "Write a brief, not a complete account: what changed and what it means for the reader, with the count and length of points following the release's importance.",
  'Classify in this order: split independent changes in a bullet first; breaking if it stops working, removes a capability or needs migration; then a specific section heading (Added, Changed, Fixed, Breaking); with no specific heading, the item\'s own leading verb, then what it does. A fix is never "change", a new item is never "change", and a breaking change always stands alone.',
  'Merge items into one point only when they touch the same feature and share the same resulting category. Never join different features with a semicolon or a comma chain, except minor fixes sharing one "fix" point.',
  "Facts the notes state that you keep after condensing (including required caveats, warnings and steps) belong in text, never in implication; implication holds only an unstated consequence a daily user would not see from the point alone, stated directly without meta-framing; set implication to null when a point speaks for itself, when it already states the full effect and any action to take (even for a breaking change or a changed default), or when you have nothing genuine to add; at most two per reading.",
  "Use only the supplied notes, preserve exact technical specifics, write no URLs or markup other than single backticks, and write idiomatic prose in the target language under the style rules above.",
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
