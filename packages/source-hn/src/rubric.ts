import type { Judgment } from "./judgment.ts";

// A story that qualified only through the product-release gate never cleared an engagement gate,
// so its alert needs a material, well-supported first-party release in the readers' focus.
export function productReleaseFloor(rubric: Judgment): boolean {
  return rubric.fit === 3 && rubric.impact >= 2 && rubric.substance >= 2 && rubric.evidence >= 2;
}
