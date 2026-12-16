import type { Clock, Json } from "@tracker/kernel";

import { memoryBlobs } from "../memory/blobs.ts";
import { manualClock } from "../memory/clock.ts";
import { memorySecrets } from "../memory/secrets.ts";
import { memorySourceState } from "../memory/source-state.ts";
import type { BaseContext, PollContext, ReadContext } from "../source.ts";
import { recordingEntries } from "./entries.ts";
import { fakeFetch } from "./fetch.ts";
import { scriptedLlm } from "./llm.ts";
import { testLocale } from "./locale.ts";
import { recordingLogger } from "./logger.ts";
import { TEST_EPOCH } from "./rows.ts";

const DEADLINE_MS = 5 * 60_000;

export interface ContextParts extends Partial<BaseContext> {
  // The source the state view and the default entries belong to. Defaults to "alpha".
  readonly source?: string;
  // Drives `now`, `deadline` and state expiry unless those are given. Defaults to a manual
  // clock at `TEST_EPOCH`.
  readonly clock?: Clock;
}

/**
 * A full read context from the reference implementations and fakes: a manual clock, memory
 * state, blobs and secrets, a recording logger, the test locale, a fetch with no canned
 * responses and a model with no scripted answers. Pass any part to replace it, and keep a
 * reference to the fakes you pass to inspect them afterwards.
 */
export function readContext(parts: ContextParts & Pick<ReadContext, "pdfText"> = {}): ReadContext {
  const { source = "alpha", clock = manualClock(TEST_EPOCH), ...given } = parts;
  return {
    now: () => clock.now(),
    deadline: clock.now() + DEADLINE_MS,
    log: recordingLogger(),
    locale: testLocale(),
    state: memorySourceState(clock)(source),
    blobs: memoryBlobs(),
    fetch: fakeFetch(),
    secrets: memorySecrets(),
    llm: scriptedLlm(),
    ...given,
  };
}

/** `readContext` plus `entries`, by default a `recordingEntries` for the same source and clock. */
export function pollContext<Facts = Json>(
  parts: ContextParts & { readonly entries?: PollContext<Facts>["entries"] } = {},
): PollContext<Facts> {
  const { entries, ...rest } = parts;
  const source = rest.source ?? "alpha";
  const clock = rest.clock ?? manualClock(TEST_EPOCH);
  return {
    ...readContext({ ...rest, source, clock }),
    entries: entries ?? recordingEntries<Facts>({ source, clock }),
  };
}
