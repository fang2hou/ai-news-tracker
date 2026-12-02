import { endsSentence } from "./sentence-end.ts";

export const ELLIPSIS = "…";

// A cut may fall before a space or after a clause or sentence mark that needs no space after it.
const SPACE = /^\s+$/u;
const MARK = /^[，、；：。！？]$/u;
// What a cut text does not end on: an ellipsis after it would read as a dangling clause.
const DANGLING = /^[\s,;:，、；：]$/u;

export interface Clip {
  // How many leading tokens to keep.
  readonly count: number;
  // Whether the kept tokens need an ellipsis after them.
  readonly ellipsis: boolean;
}

/**
 * Where to cut a run of indivisible tokens (graphemes, escapes, code spans) so the kept ones and
 * an ellipsis fit in `limit`, measured by `measure`. The cut backs off to the last space or clause
 * mark when one lies in the second half of what fits, so a clipped text ends between words rather
 * than inside one; a cut that ends a sentence needs no ellipsis.
 */
export function clipTokens(
  tokens: readonly string[],
  limit: number,
  measure: (token: string) => number = (token) => token.length,
): Clip {
  const sizes = tokens.map(measure);
  if (sizes.reduce((sum, size) => sum + size, 0) <= limit) {
    return { count: tokens.length, ellipsis: false };
  }
  const room = limit - measure(ELLIPSIS);
  let count = 0;
  let used = 0;
  let cut = { count: 0, used: 0 };
  for (const [index, token] of tokens.entries()) {
    const size = sizes[index] ?? 0;
    if (used + size > room) break;
    if (SPACE.test(token)) cut = { count: index, used };
    used += size;
    count = index + 1;
    if (MARK.test(token)) cut = { count, used };
  }
  // A space right after the last token that fits makes the end of what fits a clean break.
  if (SPACE.test(tokens[count] ?? "")) cut = { count, used };
  if (cut.count > 0 && cut.used * 2 >= used) count = cut.count;
  while (count > 0 && DANGLING.test(tokens[count - 1] ?? "")) count--;
  if (count === 0) return { count: 0, ellipsis: false };
  return { count, ellipsis: !endsSentence(tokens.slice(0, count).join("")) };
}
