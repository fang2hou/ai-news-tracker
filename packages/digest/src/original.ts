// A cut this far into the allowance or later may end at a paragraph or a sentence; an earlier one
// would give up too much of the text, so it ends at the allowance itself.
const BOUNDARY_SHARE = 0.8;
const ENDINGS = ["\n\n", "\n", "。", "！", "？", ". ", "! ", "? "] as const;

/** The start of `text`, at most `limit` characters, ended at a paragraph or sentence if near. */
export function clip(
  text: string,
  limit: number,
): { readonly text: string; readonly truncated: boolean } {
  const trimmed = text.trim();
  if (trimmed.length <= limit) return { text: trimmed, truncated: false };
  const head = trimmed.slice(0, Math.max(0, limit));
  const floor = Math.floor(limit * BOUNDARY_SHARE);
  for (const ending of ENDINGS) {
    const at = head.lastIndexOf(ending);
    if (at >= floor) return { text: head.slice(0, at + ending.length).trimEnd(), truncated: true };
  }
  return { text: head.trimEnd(), truncated: true };
}
