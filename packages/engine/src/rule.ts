import type { Json } from "@tracker/kernel";

function canonical(value: Json): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  const members = Object.entries(value)
    .toSorted(([a], [b]) => (a < b ? -1 : 1))
    .map(([key, member]) => `${JSON.stringify(key)}:${canonical(member)}`);
  return `{${members.join(",")}}`;
}

/**
 * The version of a decision rule: the revision of its code, bumped by hand when the logic
 * changes, and the thresholds it was configured with, written out in full. A verdict therefore
 * records everything needed to run the same rule again. Synchronous so that a source factory
 * can build its `rule` without awaiting.
 */
export function ruleVersion(revision: number, thresholds: Json): string {
  return `r${revision}:${canonical(thresholds)}`;
}
