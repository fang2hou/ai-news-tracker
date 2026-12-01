import type { Outcome, Tier } from "./records.ts";

const RANK: Readonly<Record<Outcome, number>> = { discard: 0, timeline: 1, notify: 2 };

export function outcomeRank(outcome: Outcome): number {
  return RANK[outcome];
}

export interface Standing {
  readonly outcome: Outcome | null;
  readonly tier: Tier | null;
}

/**
 * Whether a new verdict moves an entry up from where it stands: to a higher outcome, or to a
 * higher tier within `notify`. An equal or lower verdict never changes the entry.
 */
export function promotes(
  current: Standing,
  next: Standing & { readonly outcome: Outcome },
): boolean {
  if (current.outcome === null) return true;
  const step = outcomeRank(next.outcome) - outcomeRank(current.outcome);
  if (step !== 0) return step > 0;
  return (next.tier ?? 0) > (current.tier ?? 0);
}
