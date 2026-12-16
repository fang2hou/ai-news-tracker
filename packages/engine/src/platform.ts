import type { Clock } from "@tracker/kernel";

import type { BlobStore, GuardedFetch, PdfText, Secrets, SourceState } from "./ports.ts";
import type { Identity, Job } from "./records.ts";
import type { EngineStore } from "./store.ts";

export interface Platform {
  readonly store: EngineStore;
  // The state view for one source, namespaced so that no other source can read or write it.
  state(source: string): SourceState;
  readonly blobs: BlobStore;
  // A message is only a wake-up: delivery is at least once and may be lost, and the store stays
  // the source of truth.
  readonly queue: {
    send(job: Job, opts?: { readonly delaySeconds?: number }): Promise<void>;
  };
  readonly secrets: Secrets;
  readonly fetch: GuardedFetch;
  readonly pdfText?: PdfText;
  readonly clock: Clock;
  readonly paused: { readonly ai: boolean; readonly notifications: boolean };
  // Who sent a request, when the platform can tell. Absent: nobody is ever identified.
  identify?(request: Request): Promise<Identity | null>;
}
