import { systemClock } from "@tracker/kernel";
import type { Clock } from "@tracker/kernel";
import type { Platform } from "@tracker/engine";
import { guardedFetch } from "@tracker/engine/egress";
import type { EgressOptions, Resolver, Transport } from "@tracker/engine/egress";

import { bindingSecrets, pausedFrom } from "./bindings.ts";
import { r2Blobs } from "./blobs.ts";
import type { R2Bucket } from "./blobs.ts";
import { dohResolver } from "./dns.ts";
import { d1EngineStore } from "./engine-store.ts";
import { workersPdfText } from "./pdf.ts";
import type { WorkersPdfAi } from "./pdf.ts";
import { cloudflareQueue } from "./queue.ts";
import type { Queue } from "./queue.ts";
import { d1SourceState } from "./source-state.ts";
import { d1Driver } from "./sql.ts";
import type { D1Database } from "./sql.ts";

/** The bindings a deployment declares. Every other text binding is readable as a secret. */
export interface CloudflareEnv {
  readonly DB: D1Database;
  readonly BLOBS: R2Bucket;
  readonly POLL_QUEUE: Queue;
  readonly READ_QUEUE: Queue;
  readonly DELIVER_QUEUE: Queue;
  readonly AI?: WorkersPdfAi;
  readonly PAUSE_AI?: unknown;
  readonly PAUSE_NOTIFICATIONS?: unknown;
}

export interface CloudflarePlatformOptions {
  readonly clock?: Clock;
  // The Worker's fetch, used for egress and for DNS over HTTPS. Defaults to the global one.
  readonly transport?: Transport;
  // Defaults to DNS over HTTPS through the transport.
  readonly resolve?: Resolver;
  readonly egress?: Pick<EgressOptions, "timeoutMs" | "maxBytes" | "maxRedirects">;
}

/**
 * A `Platform` from a Worker's bindings. It does not migrate the database: an entry point runs
 * `migrate` before it serves.
 */
export function cloudflarePlatform(
  env: CloudflareEnv,
  options: CloudflarePlatformOptions = {},
): Platform {
  const clock = options.clock ?? systemClock;
  const transport: Transport = options.transport ?? ((input, init) => fetch(input, init));
  const db = d1Driver(env.DB);
  return {
    store: d1EngineStore(db),
    state: d1SourceState(db, clock),
    blobs: r2Blobs(env.BLOBS),
    queue: cloudflareQueue({
      poll: env.POLL_QUEUE,
      read: env.READ_QUEUE,
      deliver: env.DELIVER_QUEUE,
    }),
    secrets: bindingSecrets(env),
    fetch: guardedFetch({
      transport,
      resolve: options.resolve ?? dohResolver(transport),
      ...options.egress,
    }),
    clock,
    ...(env.AI === undefined ? {} : { pdfText: workersPdfText(env.AI) }),
    paused: pausedFrom(env),
  };
}
