import {
  BRIEF,
  BRIEF_LENGTHS,
  PLAIN_PROSE,
  LANGUAGE_NAMES,
  hardLimit,
  outputLanguage,
} from "@tracker/editorial";
import type { LocalePack } from "@tracker/engine";
import { z } from "zod";

export const CATEGORIES = ["breaking", "new", "change", "fix"] as const;
export type Category = (typeof CATEGORIES)[number];

// The most each prose field may run: the reading holds a field to it by dropping whole sentences,
// so the prompt names each limit beside the far shorter target (BRIEF_LENGTHS). The schema allows
// twice as much because a provider that decodes against it closes a string at its maxLength,
// mid-word; the schema bound still stops an essay in one bullet.
export const PROSE_LIMITS = { summary: 160, point: 180, implication: 120 } as const;

// How many ordinary points a reading keeps; protected points are never cut. A bound on a runaway
// answer, not a target, so the prompt never names it: the rules decide the count. The schema
// allows room for protected points on top, so an answer that runs over is cut to its first
// ordinary points rather than refused.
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
        // Decided apart from the category, so a required step under Fixed survives the cap.
        protected: z.boolean(),
        text: prose(PROSE_LIMITS.point),
        implication: prose(PROSE_LIMITS.implication).nullable(),
      }),
    )
    .max(MAX_POINTS * 3),
});

export type Response = z.infer<typeof responseSchema>;

// Each part of the system text sits in its own tag, so a rule is read inside its section and not
// as part of a neighbour's. The role and the fixed rules come first and the hardest invariants are
// repeated last, because the start and the end of a long prompt are the parts a smaller model
// holds best.
const role = [
  "<role>",
  "This briefing covers one release of a tool its reader uses every day in an organization on an enterprise plan, where administrators manage settings and policies for everyone. Report only the changes they would use, set or feel in daily work.",
  ...BRIEF,
  "</role>",
];

const grounding = [
  "<grounding>",
  'Use only the supplied notes for this single release. Report the change directly; never refer to the source as "the notes", "the changelog", "the release notes" or "the item".',
  "Read every line before selecting. Judge each change by its effect on the reader, not how prominently the notes present it: a one-line change to a command's default behavior, a flag, a setting, a hook or a shortcut is often the biggest news in a release.",
  // Vendors append a raw list of merged pull requests after the curated notes. A title alone rarely
  // says what the change does, so the model cannot judge it against the tests below; but a
  // protected change the curated list leaves out is still one the reader must not miss, so a title
  // that plainly states one is read, on its merits rather than its marker.
  "When the notes follow curated changes with a raw list of merged pull requests, take points from the curated list, and read the raw list only to catch a protected change the curated list leaves out. A title counts only when it plainly states a breaking change, the removal of something users invoke, or a step users or administrators must take, judged by the same criteria as any other protected point; a marker such as `!` or BREAKING on an internal change does not qualify. Read nothing else into PR titles.",
  "</grounding>",
];

const selection = [
  "<selection>",
  "A change is protected when it is a breaking change (it stops existing behavior working, removes a capability or requires migration) or a required action (the notes say the reader or an administrator must act on it, such as a migration or a setting to change). An item under a Breaking or Removed heading is protected when it affects something users or administrators invoke, configure or rely on, even when a replacement exists (a removed command alias users still type); the removal of something internal, such as a CI-only flag or an already-disabled private hook, is dropped like any other internal change. Set protected to true on every such point, whatever its category. Protected points are kept whatever the count: each is its own point, never merged, dropped or counted against the ceiling in <fields>. Two protected changes that can fail independently are two points even when they concern the same feature, such as a read that now fails on a symlinked file and a wrapper that must now pass extra variables.",
  "Rank every other candidate change by this survival priority, and when the ceiling forces a cut, cut from the bottom:",
  "1. Unprompted default-behavior changes a daily user will notice without changing any setting (what a command, mode, review, model or instruction file now does by default).",
  "2. Major new user-facing capabilities or clear daily-workflow and UX improvements, and enterprise or administrator-managed policies, permissions or required settings that change what people in the organization can, must or cannot do (state clearly who sets it, as the notes do, with no prefix label, and never invent a purpose).",
  "3. Fixes for a failure that blocked normal use, such as a regression that made every request fail, or that lost data or corrupted files or settings. Such a fix outranks every tier-4 change, telemetry and logging options included. When the ceiling binds, a fix for a regression that blocked normal use for most users is never the point it removes: it takes a slot ahead of the lowest-ranked tier-2 change.",
  "4. Narrow fixes, platform- or setup-specific fixes, and minor options: drop these first, and keep them only when a small release has nothing higher.",
  "Within a tier, keep first the change that reaches most daily users of the product over one that reaches a single platform, editor, plan or mode, and then the one the notes lead with.",
  'Review all candidates together and keep only what a reader would regret missing. Drop routine fixes rather than listing them, and never pad a short release. Several narrow fixes that barely clear the bar may share one "fix" point naming each in a few words; that is the only point that may join different features. If a kept change applies to one platform or editor integration, name it in the point.',
  "Drop everything the reader cannot act on or will see on first use without help: renamed labels or menus, reworded messages, output fields, single-cloud or single-Git-host edge cases, internal refactors, tests, build and release tooling, dependency bumps, telemetry plumbing, unmeasured performance or retry tweaks, rendering and cosmetic glitches, rare edge cases, and SDK- or API-only changes. A breaking change or a required administrator step is never dropped as setup-specific or as an edge case, including on enterprise and self-hosted setups.",
  "Before answering, drop any point where you cannot name what the reader or administrator now does differently, sets, or stops running into.",
  "</selection>",
];

// The category is decided by separating independent changes first, then by breakage, then by the
// notes' own section, then by the item's own nature and verb where no section names a category.
// Whether a point is protected is a separate decision, so a required step that breaks nothing keeps
// its own category. A fix is often worded in the present tense about the corrected behaviour,
// which is what once let it pass for a change.
const grouping = [
  "<grouping_and_classification>",
  "Every point has a category: breaking, new, change or fix. Whether a point is protected is decided separately, in <selection>: every breaking point is protected, and a required action that breaks nothing keeps its own category. Decide the category in this order.",
  '1. Separate first. Split a bullet into its independent changes before classifying, so its opening verb does not swallow a distinct addition or fix later in the bullet (under a mixed or generic heading, "Updated X to show Y, and added support for dragging Z" is a "change" and a "new"; under a specific heading, both parts take that heading\'s category).',
  '2. Breaking first. A change that stops existing behavior working, removes a capability or requires migration is "breaking", whatever its heading or wording.',
  "3. A specific section heading decides the rest, outranking the item's wording even when it starts with another verb or states a fix in the present tense:",
  '- Breaking, Breaking Changes or Removed: "breaking".',
  '- Added, New, Features or New Features: "new".',
  '- Changed or Updated: "change".',
  '- Fixed, Bug Fixes or Fixes: "fix".',
  'Why: preserve the vendor\'s own sorting. A fix often states corrected behavior in the present tense ("X now keeps Y instead of falling back to Z"); under Fixed it stays "fix", never "change".',
  `4. With no specific heading (no heading, or a generic or mixed one such as Improvements, Highlights, What's new, New in this release or Other changes), judge the item. One that corrects broken, unintended or regressed behavior is "fix", never "change", whatever its leading verb ("Updated retry handling to correct a regression that rejected every request" is "fix"). Otherwise the leading verb decides: Added or Enabled is "new", Changed or Updated is "change". When the verb does not settle it, a capability, command or setting that did not exist before is "new", and a deliberate adjustment to an existing default, behavior or workflow is "change".`,
  `One point covers either one change, or several changes to the same feature, command or setting that share the same resulting category: lead with the main change and name related ones in a few words. Never merge items across categories, even for the same feature: a fix is never folded into a "change" or "new" point, a new item is never folded into a "change" point, and a protected change is always its own point.`,
  'Keep changes to different features in separate points: never join them with a semicolon (； or ;) or chain them with commas, except the single shared "fix" point for narrow fixes allowed in <selection>. Use a semicolon in a point only to attach a required step, flag or caveat for that same change.',
  "</grouping_and_classification>",
];

const fields = [
  "<fields>",
  "impact comes first: an integer from 0 to 3 for the release as a whole. 0: nothing changes how an engineer or administrator uses the product; return an empty points array. 1: minor: small additions, narrow options or routine fixes, with no changed default, workflow or required step. 2: notable: a new capability readers will adopt, or a changed default or workflow they will notice, with nothing breaking. 3: a breaking change, a required migration or administrator step, or a major workflow shift.",
  // Production readings ran to ten points and more whatever the release; tying the count to the
  // impact the model has just set keeps a minor release short.
  "The impact sets the ceiling on ordinary points, the ones with protected false: one or two at impact 1, three at impact 2, and five at impact 3. Protected points come on top of the ceiling and never reduce how many ordinary points a release keeps. These are ceilings, not targets: write fewer whenever fewer changes clear the bar; a typical release needs two or three ordinary points, and a large release four or five. When the ceiling forces a choice, cut from the bottom of <selection>'s survival priority. One exception: when more tier-2 changes clear the bar than the ceiling leaves room for, keep one more ordinary point, and only for a change that alters how most daily users of the product work, such as a new mode, command or workflow across the product, never an option, binding, integration or plan-specific feature. So an impact-2 release has at most four ordinary points and an impact-3 release at most six; count the points with protected false before answering, and never raise impact to make room. Set protected to true only when a change stops existing behavior working, removes a capability or requires migration, or the notes say the reader or an administrator must take a step; never to keep a point past the ceiling.",
  `summary: one sentence of ${BRIEF_LENGTHS.summary}, ${hardLimit(PROSE_LIMITS.summary)}, shown alone in lists and at the top of the card. State the single most important change in the release, naming the feature, command or setting and what changed, and stop. Add a second clause only when a second change is truly co-equal in impact (such as two breaking changes); never list three changes, and never append a trailing clause like "and fixes several bugs". Leave conditions, steps, flags and mechanics to the points, and do not repeat the product name or version from the headline.`,
  `points: each point's text states the change and any action the user or administrator must take, as the notes give it, with no reasoning of your own: one sentence of ${BRIEF_LENGTHS.point}, standing on its own. With any second sentence included, a point is ${hardLimit(PROSE_LIMITS.point)}. A required step goes in the same sentence as its change, after a semicolon, or leads a short point of its own; never put it in a second sentence, which the card drops first when a point runs long.`,
  'Add a second short sentence to text only for a critical caveat. Keep exact names, model names, version numbers, commands, flags, settings, keys and defaults ("Added GPT-6.2 Sol and Astra, with Sol as default", not "expanded model discovery"), and cut UI paths, menu clicks, banners, minor sub-options, secondary conditions, how it was built, and vendor rationale, except in a required step: keep the setting, flag or command, or the page or menu where the switch lives, that makes the step possible to follow. Do not repeat the product name or version inside a point.',
  // Importance decides what is kept and which point opens, not the order of the rest.
  "Order points for readability rather than strict rank: open with the most important change for a daily user, group points on related features together, and end with the least important kept changes.",
  // The page and the card print the implication under its point, labelled as the AI's reading,
  // so it must not repeat the fact above it or carry a fact of the notes.
  `Split text and implication strictly: for each kept point, the facts the notes state that you keep after condensing, including every required step, command, flag, wrapper or config requirement, warning and caveat, belong in text, never in implication. A point's implication field is printed below the point as the AI's reading: one sentence of ${BRIEF_LENGTHS.insight}, ${hardLimit(PROSE_LIMITS.implication)}, stating only an unstated consequence or impact a daily user would not see from text alone (a workaround it replaces, data loss it prevents, an operational trade-off or workflow risk, or how it changes team configuration or review habits). It is the only place for your own inference, inferred strictly from the notes without claiming how the tool worked before unless the notes say so. Set implication to null whenever text already states the full effect and any required action (even on a breaking change or changed default), when the change speaks for itself (a convenience, moved UI control or routine fix), or when implication would paraphrase text, invert text into what the reader no longer has to do, state a required action, use meta-framing ("this means", "这意味着", "これにより"), or add generic filler ("improves the experience", "saves time"). Keep at most two implications per reading, on at most half of the points, and usually none on a minor release; state the consequence directly with no label in front. An implication states what follows and never tells the reader what to do: no instruction or advice such as need to, must or should, or their equivalents in the output language.`,
  "</fields>",
];

const examples = [
  "<examples>",
  "Summary:",
  '- A release changes what `/review` reports by default, adds a setting for memory files and fixes three crashes -> Summary: "`/review` now reports only likely bugs by default." (State the single biggest daily-use change; joining two or three changes or tacking on "and fixes several bugs" is wrong.)',
  "Condensing:",
  '- Notes: "Conversations can now be forked: choose Fork on any completed turn, the conversation header or the sidebar menu, then Fork in Current Folder or Fork in New Git Worktree; a Forked from banner links back to the original." -> Point: "Conversations can be forked from any completed turn into the current folder or a new Git worktree."',
  "Text vs. implication:",
  '- Point: "Project settings can now be stored in `.tool/settings.json`." -> Implication: "Teams can commit one shared configuration instead of each developer setting it by hand."',
  '- Point: "Workspace file edits now default to Auto instead of Ask." -> Implication: "Edits now land without anyone approving them first, so per-edit review no longer catches a bad change before commit."',
  '- Point: "Removed `--legacy-output`; scripts must pass `--format text`." -> Implication: null (text already states the break and required action).',
  '- Notes: "Build agents now fetch plugins from the new mirror; proxies must allow the mirror\'s host before agents update, or installs fail." -> The proxy requirement goes in text; an implication that repeats it is wrong, and implication is null once text states the requirement and the failure.',
  '- Point: "Fixed hooks not running for commands started from the background task panel." -> Implication: "Team policies enforced via hooks now cover commands launched from that panel too."',
  '- Point: "Workers started on a paired computer keep the saved permission mode instead of falling back to Ask." -> Implication: null (the fix tells the whole story).',
  '- Point: "The usage badge shows today\'s spend." -> Implication "Spending is visible without opening the billing page." is wrong (inverts text); use null.',
  '- Point: "`/review` now hides style nits by default; `--all` shows them." -> Implication "Teams that want every finding need to add `--all`." is wrong (it tells the reader what to do, which text already says); use null.',
  "Category:",
  '- Notes: "### Changed: Compaction keeps the last five turns." and "### Fixed: Compaction no longer drops pinned files." -> Adjacent points, "change" and "fix"; never merge across categories.',
  '- Notes: "### Added: `/export` writes Markdown." and "### Changed: `/export` asks before overwriting." -> Two points, "new" and "change"; never fold "new" into "change".',
  '- Notes: "### Fixed: Interrupting a running bash command moves it to the background instead of canceling it." -> Present-tense wording under Fixed stays "fix", never "change".',
  '- Notes under "### Bug Fixes": "Added a recovery prompt when a session fails to resume." -> Specific heading wins: "fix", even though it starts with "Added".',
  '- Notes under "### Fixed": "Fixed the token fallback. Existing configs must rename `auth.legacy` to `auth.mode`, or sign-in fails." -> "breaking", with protected true: it requires migration, so breaking first outranks the heading.',
  '- Notes under "### Changed": "After updating, administrators must run `tool reindex` once so search covers sessions from before the update." -> "change", with protected true: nothing that worked before stops working, so the heading keeps the category, and the required step makes the point protected.',
  '- Notes under generic "Improvements": "Enabled `/review` in the CLI", "Consolidated the two approval settings into one defaulting to on", "Fixed sidebar scroll reset", and "Updated dragged links to show titles, and added dragging conversations into the message box." -> Split and classify in step 4: "new", "change", "fix", plus "change" and "new".',
  "</examples>",
];

// Both surfaces that print these fields render inline code and nothing else, so that is the whole
// of the markup budget. Every link on the card is written by the program from a field it owns; a
// model that appends one to its prose is overwriting a record it cannot see.
const style = (locale: LocalePack) => [
  "<style>",
  "Wrap exact identifiers, commands, flags, file names, paths, setting keys and version strings in single backticks (`tool auth login`, `settings.json`, `--dry-run`). Keep proper product, model and plan names bare (Antigravity, Gemini 4 Neon, Enterprise, never `Antigravity`). Use no other markup anywhere: no bold, headings, bullets, links or code blocks.",
  "Never write a URL, domain name, citation marker ([1]) or prefix (Source:) in summary, text or implication.",
  'Write complete, natural sentences, not telegraphic shorthand, and say what the tool or reader now does directly, never datasheet passive ("is provided", "is supported").',
  ...PLAIN_PROSE,
  locale.writingRules,
  "</style>",
];

const finalConstraints = (locale: LocalePack) => [
  "<final_constraints>",
  "Write a tight brief sized by impact: summary states the single most important change (a second only if co-equal, never three); protected points are always kept on top of the ceiling, and unprompted default-behavior changes outrank narrow fixes; drop minor details and lists of secondary options.",
  "Ordinary points stay within the ceiling plus at most one more for a change that alters how most daily users of the product work: at most four at impact 2 and six at impact 3. A fix for a regression that blocked normal use for most users is never the ordinary point the ceiling removes; it takes a slot ahead of the lowest-ranked tier-2 change.",
  "Classify in this order: split independent changes in a bullet first; breaking if it breaks behavior, removes a capability or requires migration, whatever its heading; then a specific section heading (Breaking or Removed, Added, Changed, Fixed); otherwise fix if it corrects broken or regressed behavior, then the leading verb, then what it does. Never fold fix or new into change and never merge across categories.",
  "Decide protected apart from the category: true for every breaking point and every required action, which keeps its own category when it breaks nothing; each is its own point, never merged, dropped or counted against the ceiling, and two protected changes that can fail independently are two points. A required step sits in the first sentence of its point, never in a second sentence.",
  'One feature and category per point; never join different features with semicolons or comma chains, except narrow fixes sharing one "fix" point.',
  "Facts the notes state that you keep after condensing, including every required step, flag, config change, warning and caveat, belong in text, never in implication. Implication holds only an unstated consequence beyond text, at most two per reading, or null whenever text already gives the change and action or would be paraphrased.",
  "Use only the supplied notes and write no URLs or markup besides single backticks.",
  outputLanguage(LANGUAGE_NAMES[locale.id]),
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
    ...finalConstraints(locale),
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
