import type { Relevance } from "./config.ts";
import type { Judgment } from "./judgment.ts";

// `fit` 3 is the readers' focus, 1 and 2 are other engineering (1 only in passing), 0 is nothing
// for them.
export function rubricRelevance(rubric: Judgment): Relevance {
  if (rubric.fit === 0) return "unrelated";
  return rubric.fit === 3 ? "core" : "adjacent";
}

// The 1-5 importance. What a reader takes away (impact plus substance) sets it; fit and evidence
// only adjust it, so no topic is ruled in or out by its category:
// - a zero on any dimension is 1;
// - otherwise impact + substance - 1, so a niche, thin piece (impact 1, substance 1) stays at 1;
// - a first-hand development in the focus (fit 3, evidence 3) is one higher;
// - thinly supported claims (evidence 1) are at most 3, and a piece only in passing (fit 1) at most 2.
export function rubricImportance(rubric: Judgment): number {
  if (Object.values(rubric).includes(0)) return 1;
  let importance = rubric.impact + rubric.substance - 1;
  if (rubric.fit === 3 && rubric.evidence === 3) importance += 1;
  if (rubric.evidence === 1) importance = Math.min(importance, 3);
  if (rubric.fit === 1) importance = Math.min(importance, 2);
  return Math.min(5, importance);
}

// Whether a read story belongs on the site at all, apart from whether it is worth an alert. It does
// not when it holds nothing for an engineer (fit 0), nothing to take away (impact 0), nothing new
// (substance 0), or when it is thin and unsupported at once (substance 1, evidence 0), as personal
// venting is.
export function rubricPublishable(rubric: Judgment): boolean {
  if (rubric.fit === 0 || rubric.impact === 0 || rubric.substance === 0) return false;
  return !(rubric.substance === 1 && rubric.evidence === 0);
}

// A story that qualified only through the product-release gate never cleared an engagement gate,
// so its alert needs a material, well-supported first-party release in the readers' focus.
export function productReleaseFloor(rubric: Judgment): boolean {
  return rubric.fit === 3 && rubric.impact >= 2 && rubric.substance >= 2 && rubric.evidence >= 2;
}
