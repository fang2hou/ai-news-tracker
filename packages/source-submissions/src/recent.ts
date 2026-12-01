import type { SourceState } from "@tracker/engine";
import { z } from "zod";

// The submissions the page and the tools list, newest first: one row each, so two submissions at
// once never contend for one row. Rows past the limit are removed as new ones arrive.
export const RECENT = "recent";
// Key order is newest first: the time counted down from a moment far beyond any real one.
const FAR = 10 ** 15;

const rowSchema = z.strictObject({ key: z.string().min(1), at: z.int().nonnegative() });
export type RecentRow = z.infer<typeof rowSchema>;

function recentKey(at: number, entryId: string): string {
  return `${String(FAR - at).padStart(16, "0")}:${entryId.slice(0, 16)}`;
}

export async function remember(
  state: SourceState,
  submission: { readonly key: string; readonly at: number; readonly entryId: string },
  limit: number,
): Promise<void> {
  await state.put(RECENT, recentKey(submission.at, submission.entryId), {
    key: submission.key,
    at: submission.at,
  });
  const rows = await state.list(RECENT, { limit: limit + 10 });
  for (const old of rows.slice(limit)) await state.delete(RECENT, old.key);
}

/** The newest `limit` submissions. A row that does not parse is skipped. */
export async function recentSubmissions(
  state: Pick<SourceState, "list">,
  limit: number,
): Promise<RecentRow[]> {
  const rows = await state.list(RECENT, { limit });
  return rows.flatMap((row) => {
    const parsed = rowSchema.safeParse(row.value);
    return parsed.success ? [parsed.data] : [];
  });
}
