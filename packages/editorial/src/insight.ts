// What a point's insight is, for Hacker News and submissions. The card and the entry page print it
// under its point with a label saying it is the AI's reading, so it must hold only what the model
// inferred: a fact of the source above that label is as wrong as an inference stated as fact.
export function insightInstructions(limit: number): string {
  return [
    "A point's text states what the source says, with no reasoning of your own. Anything the source itself states, including a consequence, a caveat, a warning or a required step, is fact and belongs in text, never in implication.",
    `A point's implication field is your own insight into that point, printed under it with a label saying it is the AI's reading: one sentence of at most ${limit} characters on what the point makes possible or what it means in practice that neither the point nor the source says. Write one only when the point opens a new way of working, replaces a workaround, gives a clear gain such as fewer approvals, lower cost or no lost work, or carries a limit or risk that follows from the source but that it does not state. Use null otherwise, which is most points.`,
    'Reason only from the supplied text and add no fact it does not give, and do not say how something worked before unless the source does. Word the insight as your inference, never as something the source reports. Never restate the point in other words, never tell the reader to do what the point already implies, and never write a line that would be true of any piece on the subject, such as "improves the experience" or "saves time"; each is worse than null. Start with the insight itself and put no label of your own in front of it, such as "AI insight:" or "AI\'s reading:" in any language; the card and the page print that label.',
  ].join("\n");
}
