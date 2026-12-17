// Left alone, a model writes in a recognizable house style: stock openers, hype, hedging and set
// sentence patterns. These lines ask for a human editor's plain register in any language; each
// locale's writing rules add the phrases specific to that language.
export const PLAIN_PROSE: readonly string[] = [
  "Write every prose field as an experienced human editor writing natively in the output language for a fellow engineer: plain, concrete and neutral, never chatty or slangy, and with no emoji. Recast source sentences into direct clauses with concrete subjects and active verbs; do not copy English passive clauses, prepositional wrappers or abstract noun stacks. Every sentence states a fact or a consequence; none is there for rhythm, emphasis or transition.",
  'Start directly with the change or finding, never by restating the headline. Use no stock openers or closers (announcing what follows, summing up, or calling something worth noting), no meta-framing ("this means", "this allows", "这意味着", "これにより"), no hollow result clauses ("improving efficiency", "enhancing usability"), and no rhetorical questions.',
  "Keep exact identifiers, commands, flags, file names, setting keys, version strings, and proper product or model names verbatim in their original script. Translate descriptive English terms and ordinary technical noun phrases (such as rate limit, context window, background task or code review) into settled, natural terms in the output language instead of leaving English words mid-sentence.",
  "Use no hype or vague praise (powerful, seamless, significant, game-changing, comprehensive) unless the source gives the number or fact behind it; say what changed instead.",
  'Avoid formulaic rhetoric: "not only ... but also", "not X but Y" when nobody claimed X, three-part rhythm lists, trailing commentary ("..., highlighting the need for ..."), or clauses chained with dashes. Hedge at most once, and only where the source itself is uncertain.',
];
