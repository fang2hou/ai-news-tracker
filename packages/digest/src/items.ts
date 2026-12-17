import type { DigestItem, Entry } from "@tracker/engine";
import { ELLIPSIS, clipTokens } from "@tracker/kernel";

// A link label: long enough for a product and version or a short headline.
const LABEL_LIMIT = 48;
const GRAPHEMES = new Intl.Segmenter("en", { granularity: "grapheme" });

/** An entry's weight in a digest: its tier, 0 for an entry listed without one. */
export function importance(entry: Entry): number {
  return entry.tier ?? 0;
}

/**
 * Items in the order a writer reads them: the most important first, then the ones already sent
 * to the reader's channel, then the newest.
 */
export function byWeight(items: readonly DigestItem[]): DigestItem[] {
  return items.toSorted(
    (a, b) =>
      importance(b.entry) - importance(a.entry) ||
      Number(b.delivered) - Number(a.delivered) ||
      (b.entry.listedAt ?? 0) - (a.entry.listedAt ?? 0),
  );
}

/** The text a link to the item shows: its headline, cut between words when it is long. */
export function itemLabel(item: DigestItem): string {
  const text = item.document.headline.replace(/`/gu, "").replace(/\s+/gu, " ").trim();
  const tokens = Array.from(GRAPHEMES.segment(text), (part) => part.segment);
  const { count, ellipsis } = clipTokens(tokens, LABEL_LIMIT);
  const kept = tokens.slice(0, count).join("").trimEnd();
  return ellipsis ? `${kept}${ELLIPSIS}` : kept;
}

/**
 * What a writer is told about an item besides its original: the reading's own words. A point's
 * note is the earlier reading's inference of what the point means for the readers, so it travels
 * beside the point, never inside it, and the prompt says it is not the source's.
 */
export function reading(item: DigestItem, pointLimit: number) {
  const points = item.document.blocks
    .flatMap((block) => (block.kind === "points" ? block.items : []))
    .slice(0, pointLimit)
    .map((point) =>
      point.note === undefined
        ? { point: point.text }
        : { point: point.text, inference: point.note },
    );
  const discussion = item.document.blocks.find((block) => block.kind === "discussion");
  return {
    origin: item.entry.origin.name,
    ...(item.entry.figure === null ? {} : { version: item.entry.figure }),
    headline: item.document.headline,
    summary: item.document.summary,
    points,
    ...(discussion?.kind === "discussion" ? { discussion: discussion.summary } : {}),
  };
}
