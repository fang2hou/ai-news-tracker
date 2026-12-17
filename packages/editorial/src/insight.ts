import { BRIEF_LENGTHS, hardLimit } from "./brief.ts";

// What a point's insight is, for Hacker News and submissions. The card and the entry page print it
// under its point with a label saying it is the AI's reading, so it must hold only what the model
// inferred: a fact of the source above that label is as wrong as an inference stated as fact.
// Worded as an exception ("use null otherwise, which is most points"), it was left null on more
// than four in five points in production. Worded as the norm for every main point, it put one under
// more than half of the points of a submission, many of them the point turned around ("no longer
// needs X"), a remark on what the source leaves out, or advice anyone would give. So the rule keeps
// a default, names what makes one worth printing, and gives the test that rejects the rest.
export function insightInstructions(limit: number): string {
  return [
    "Split each point cleanly between text and implication. A point's text states what the source reports and every action, step, flag, prerequisite, warning or caveat the reader must know or take, with no reasoning of your own; never move a required step or source-stated warning into implication.",
    `A point's implication field is printed below the point as the AI's reading: one sentence of ${BRIEF_LENGTHS.insight}, ${hardLimit(limit)}, stating only an unstated consequence or impact an engineer would not see from text alone: how it changes their workflow or choices, a trade-off, a migration or compatibility risk, a cost, an unstated limit, or what it shifts for tools and practices beyond the piece. It is the only place for your own inference; the plain-prose rules govern its wording, not whether to write it. Reserve it for the main news or a measured result or workflow shift with a non-obvious consequence. Most readings carry one or two, and a minor piece carries none; set implication to null whenever text already tells the whole story or the reader would draw the consequence on first read.`,
    'Test every candidate implication and set it to null if it fails any check, because a weak insight is worse than null: it paraphrases text; it inverts text into what the reader no longer has to do (such as "no longer needs to switch windows" when text says something works in place); it states a step or action that belongs in text, or tells the reader what they need to do (such as "teams that rely on X need to add Y"); it remarks on the source rather than what follows for the reader (such as noting a figure is vendor-reported or that no method, price or scope is given); it merely names who is affected; it gives generic caution to watch, check, re-test or weigh costs ("evaluate on your own workload", "keep an eye on usage") without naming what goes wrong; or it fits almost any piece on the subject ("improves the experience", "saves time"). A reading keeps at most two implications, on at most half of its points; keep only the strongest and set the rest to null.',
    'Infer strictly from the supplied text without adding unstated facts or claiming how something worked before unless the source says so. State the consequence directly, with no meta-framing ("this means", "this allows", "这意味着", "これにより") and no label in front (such as "AI insight:" in any language), because the UI already prints that label. Write it as your inference, never as something the source reports, and as a consequence, never an instruction: no advice such as need to, must or should, or their equivalents in the output language.',
  ].join("\n");
}
