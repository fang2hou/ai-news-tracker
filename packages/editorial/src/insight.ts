// What a point's insight is, for Hacker News and submissions. The card and the entry page print it
// under its point with a label saying it is the AI's reading, so it must hold only what the model
// inferred: a fact of the source above that label is as wrong as an inference stated as fact.
// Worded as an exception ("use null otherwise, which is most points"), it was left null on more
// than four in five points in production.
export function insightInstructions(limit: number): string {
  return [
    "A point's text states what the source says, with no reasoning of your own. Anything the source itself states, including a consequence, a caveat, a warning or a required step, is fact and belongs in text, never in implication.",
    `A point's implication field is printed below the point and labelled as the AI's reading: one sentence of at most ${limit} characters stating a practical effect or new possibility that follows from the source without being mentioned in the point or the source, such as a new way of working, a replaced workaround, a clear gain (fewer approvals, lower cost or no lost work), or an unstated limit or risk. It is the only place for your own reasoning; the plain-prose rules govern how you word it, not whether you write it. Write one for a point that carries the piece's main news, a measured result or a change in how engineers work, unless you would only be restating the point; background, supporting details and minor points rarely need one. Use null when you have nothing to add.`,
    'Reason only from the supplied text and add no fact it does not give, and do not say how something worked before unless the source does. Word the insight as your inference, never as something the source reports. Never restate the point in other words, never tell the reader to do what the point already implies, and never write a line that would be true of any piece on the subject, such as "improves the experience" or "saves time"; each is worse than null. Start with the insight itself and put no label of your own in front of it, such as "AI insight:" or "AI\'s reading:" in any language; the card and the page print that label.',
  ].join("\n");
}
