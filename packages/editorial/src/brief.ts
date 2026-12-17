// What a reading is for. Readings written to convey a source faithfully ran long: background, the
// vendor's framing and every detail survived condensing. The reader wants what changed and what it
// means for them, so the job is stated that way, with the cuts named, and length follows
// importance instead of the source's length.
export const BRIEF = [
  "Brief a busy engineer who uses AI coding tools every day: tell them what changed, what was found or what is new, and what it means for them, and leave out the rest. Missing a change they need is a failure, and so is padding.",
  "Cut everything that serves source completeness rather than the reader: background and history, the author's or vendor's motivation and marketing framing, any restatement of the headline, how something was built, mechanics that do not change what the reader does or decides, secondary conditions, hedges, and transitions. State each fact once. From a list of models, options, flags, steps or benchmarks, name only the one or two that matter and leave the rest to the original, which the card links; never chain a list with semicolons.",
  "Let importance set the length, not the length of the source: a minor item gets a one-sentence summary and one or two short points, and only a major item gets real space.",
];

// In evaluation, models wrote parts about a fifth longer than the length they were given, so each
// target sits below the length a reader should see. The schema's character limits stay the guard against a runaway field.
/** How long each part of a reading runs, in the words of a prompt. */
export const BRIEF_LENGTHS = {
  summary: "about 20 words in English, or about 45 characters in Chinese or Japanese",
  point: "about 14 words in English, or about 32 characters in Chinese or Japanese",
  insight: "about 12 words in English, or about 28 characters in Chinese or Japanese",
} as const;
