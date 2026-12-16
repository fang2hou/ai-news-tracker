import { AppError } from "@tracker/kernel";
import type { EngineStore, GuardedFetch, Identity, PdfText, Platform } from "@tracker/engine";
import {
  manualClock,
  memoryBlobs,
  memoryQueue,
  memorySecrets,
  memorySourceState,
  memoryStore,
} from "@tracker/engine/memory";
import type { ManualClock, MemoryQueue } from "@tracker/engine/memory";

export interface MemoryPlatformOptions {
  // Defaults to a manual clock started at the current time.
  readonly clock?: ManualClock;
  readonly secrets?: Readonly<Record<string, string>>;
  // Defaults to one that refuses every URL: the memory platform has no network of its own.
  readonly fetch?: GuardedFetch;
  readonly pdfText?: PdfText;
  readonly paused?: { readonly ai?: boolean; readonly notifications?: boolean };
  // Who sent a request. The memory platform identifies nobody itself; a test or a local run may
  // pass one in.
  readonly identify?: (request: Request) => Promise<Identity | null>;
}

export interface MemoryPlatform extends Platform {
  readonly store: EngineStore;
  readonly queue: MemoryQueue;
  readonly clock: ManualClock;
}

const offline: GuardedFetch = (url) =>
  Promise.reject(
    new AppError("address_blocked", `The memory platform has no network: ${url}`, {
      details: { url },
    }),
  );

/** A whole platform in one process, from the engine's reference implementations. */
export function memoryPlatform(options: MemoryPlatformOptions = {}): MemoryPlatform {
  const clock = options.clock ?? manualClock(Date.now());
  return {
    store: memoryStore(),
    state: memorySourceState(clock),
    blobs: memoryBlobs(),
    queue: memoryQueue(clock),
    secrets: memorySecrets(options.secrets),
    fetch: options.fetch ?? offline,
    ...(options.pdfText === undefined ? {} : { pdfText: options.pdfText }),
    clock,
    paused: {
      ai: options.paused?.ai ?? false,
      notifications: options.paused?.notifications ?? false,
    },
    ...(options.identify === undefined ? {} : { identify: options.identify }),
  };
}
