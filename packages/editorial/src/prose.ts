// Left alone, a model writes in a recognizable house style: stock openers, hype, hedging and set
// sentence patterns. These lines ask for a human editor's plain register in any language; each
// locale's writing rules add the phrases specific to that language.
export const PLAIN_PROSE: readonly string[] = [
  "Write as an experienced editor briefing a fellow engineer: plain, concrete and neutral, never chatty or slangy, and with no emoji. Every sentence states a fact or a finding; none is there for rhythm, emphasis or transition.",
  "Start with the fact itself. Use no stock openers or closers, such as announcing what follows, summing up, or calling something worth noting, and no rhetorical questions.",
  "Use no hype or vague praise, such as powerful, seamless, significant, game-changing or comprehensive, unless the source gives the number or fact behind it; say what changed instead.",
  'Avoid formulaic rhetoric: "not only ... but also", a contrast such as "not X but Y" when nobody claimed X, a list of three for rhythm, a trailing clause of commentary such as "..., highlighting the need for ...", or clauses chained with dashes. Hedge at most once, and only where the source itself is uncertain.',
];
