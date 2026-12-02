import type { Document } from "./document.ts";

// What a notification card shows of a document, the same on every channel. A card is read on a
// phone, so it shows the summary, a few points and at most two readings of them; the rest is on
// the entry page.
export const OUTLINE_LIMITS = {
  points: 3,
  // A discussion takes the room of one point.
  pointsWithDiscussion: 2,
  notes: 2,
} as const;

export interface OutlinePoint {
  readonly text: string;
  // The model's reading of this point, when it is one of the ones the card shows.
  readonly note?: string;
}

/**
 * Consecutive points from one block that share a label. A labelled group is headed by its label,
 * after its mark when it has one; an unlabelled group by its block's title, or by the output's
 * own heading for points when the block has none.
 */
export interface OutlineGroup {
  readonly label?: string;
  readonly mark?: string;
  readonly title?: string;
  readonly points: readonly OutlinePoint[];
}

export interface Outline {
  readonly summary: string;
  readonly groups: readonly OutlineGroup[];
  // What the comment thread says, from the first discussion block.
  readonly discussion: string | null;
}

interface Candidate {
  readonly block: number;
  readonly title: string | undefined;
  readonly text: string;
  readonly note: string | undefined;
  readonly label: string | undefined;
  readonly mark: string | undefined;
  readonly strong: boolean;
}

/**
 * The outline of a card. Points are taken in document order; a point that is blank is skipped.
 * Notes go first to strong points, then in order. Quote blocks are not shown: a card carries no
 * excerpt.
 */
export function outline(document: Document): Outline {
  const discussionBlock = document.blocks.find((block) => block.kind === "discussion");
  const discussion =
    discussionBlock === undefined || discussionBlock.summary.trim() === ""
      ? null
      : discussionBlock.summary;
  const room = discussion === null ? OUTLINE_LIMITS.points : OUTLINE_LIMITS.pointsWithDiscussion;

  const candidates: Candidate[] = [];
  for (const [index, block] of document.blocks.entries()) {
    if (block.kind !== "points") continue;
    for (const item of block.items) {
      if (item.text.trim() === "") continue;
      candidates.push({
        block: index,
        title: block.title,
        text: item.text,
        note: item.note?.trim() === "" ? undefined : item.note,
        label: item.label,
        mark: item.mark,
        strong: item.strong === true,
      });
    }
  }
  const shown = candidates.slice(0, room);
  const noted = new Set(
    [...shown.filter((one) => one.strong), ...shown.filter((one) => !one.strong)]
      .filter((one) => one.note !== undefined)
      .slice(0, OUTLINE_LIMITS.notes),
  );

  const groups: { key: string; group: OutlineGroup; points: OutlinePoint[] }[] = [];
  for (const one of shown) {
    const key = `${one.block}\n${one.label ?? ""}`;
    const point: OutlinePoint =
      noted.has(one) && one.note !== undefined
        ? { text: one.text, note: one.note }
        : { text: one.text };
    const last = groups.at(-1);
    if (last?.key === key) {
      last.points.push(point);
      continue;
    }
    const points = [point];
    const group: OutlineGroup =
      one.label === undefined
        ? { ...(one.title === undefined ? {} : { title: one.title }), points }
        : { label: one.label, ...(one.mark === undefined ? {} : { mark: one.mark }), points };
    groups.push({ key, group, points });
  }
  return { summary: document.summary, groups: groups.map((one) => one.group), discussion };
}
