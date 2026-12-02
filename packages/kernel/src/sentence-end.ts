// A terminal mark, perhaps inside a closing quote or bracket.
const TERMINAL = /[.!?。！？…]["'”’」』）)\]]*\s*$/u;

// A period after a title or a Latin abbreviation does not end a sentence: "Dr. Smith".
const ABBREVIATION = /(?:^|[\s("“'‘])(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|Mt|vs|e\.g|i\.e|cf)\.\s*$/u;
// Nor does a single capital that is a name's initial: one that opens the text or follows a
// capitalized word or another initial ("J. K. Rowling", "John F. Kennedy", "Dr. J. Smith").
// After a lowercase word it is a label that can end a sentence: "option B.".
const INITIAL = /(?:^|(?:^|[\s("“'‘])\p{Lu}[\p{L}'’-]*\.?\s+)\p{Lu}\.\s*$/u;

/** Whether `text` ends with a period that belongs to an abbreviation or an initial. */
export function endsInAbbreviation(text: string): boolean {
  return ABBREVIATION.test(text) || INITIAL.test(text);
}

/**
 * Whether `text` ends a sentence: a terminal mark that is not an abbreviation's or an initial's
 * period. One that does not was cut short: by a provider's length bound, by a clip, or by the
 * model losing its place.
 */
export function endsSentence(text: string): boolean {
  return TERMINAL.test(text) && !endsInAbbreviation(text);
}
