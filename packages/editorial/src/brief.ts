// What a reading is for. Readings written to convey a source faithfully ran long: background, the
// vendor's framing and every detail survived condensing. The reader wants what changed and what it
// means for them, so the job is stated that way, with the cuts named, and length follows
// importance instead of the source's length.
export const BRIEF = [
  "Brief a busy engineer who uses AI coding tools every day: tell them what changed, what was found or what is new, and what it means for them, and leave out the rest. Missing a change they need is a failure, and so is padding.",
  "Cut everything that serves source completeness rather than the reader: background and history, the author's or vendor's motivation and marketing framing, any restatement of the headline, how something was built, mechanics that do not change what the reader does or decides, secondary conditions, hedges, and transitions. State each fact once. From an optional or exhaustive list (models, options, minor flags, examples or benchmarks), name only the one or two that matter and leave the rest to the original, which the card links; never chain a list with semicolons. A step, flag or prerequisite the reader must take or set is never such a list: state every one.",
  "Let importance set the length, not the length of the source: a minor item gets a one-sentence summary and a few short points, and only a major item gets real space.",
];

// In evaluation, models wrote parts about a fifth longer than the length they were given, so each
// target sits below the length a reader should see.
/** How long each part of a reading runs, in the words of a prompt. */
export const BRIEF_LENGTHS = {
  summary: "about 20 words in English, or about 45 characters in Chinese or Japanese",
  point: "about 14 words in English, or about 32 characters in Chinese or Japanese",
  insight: "about 12 words in English, or about 28 characters in Chinese or Japanese",
} as const;

// The reading keeps a field to its source's character limit by dropping the sentences past it, so
// the prompt names that limit beside the target: a model that never hears of it cannot write
// within it, and the dropped sentence may be a required step.
/** The hard limit on one field, in the words of a prompt. */
export function hardLimit(limit: number): string {
  return `never more than ${limit} characters, because the card drops the sentences that run past it`;
}

/** The name of each deployment locale's language, as the prompts write it. */
export const LANGUAGE_NAMES = {
  en: "English",
  ja: "Japanese",
  "zh-CN": "Simplified Chinese",
} as const;

/**
 * The lines that name the output language. Sources are mostly in English and the prompts are
 * English, so a model given only the locale's writing rules answered some readings in English.
 */
export function outputLanguage(language: string): string {
  if (language === "English") {
    return "Write every prose field in English, even when the source is in another language.";
  }
  return `Write every prose field in ${language}, even when the source is in English or another language. Before answering, check every English word outside backticks: keep product, model, company and on-screen UI names and standard acronyms such as API, CLI, HTTP, MCP, SDK and Git, and rewrite any other English phrase in ${language}, including descriptive terms such as background task, rate limit or managed setting.`;
}
