import { AppError, consoleLogger, createRedactor, isAppError } from "@tracker/kernel";
import type { Clock, Logger, LogLevel } from "@tracker/kernel";
import { createEngine, stageSchema } from "@tracker/engine";
import type {
  ActionContext,
  Deployment,
  Engine,
  EngineOptions,
  EngineStore,
  Identity,
  LocalePack,
  Platform,
  SourceState,
  Stage,
} from "@tracker/engine";

import { migrate } from "./migrate.ts";
import { cloudflarePlatform } from "./platform.ts";
import type { CloudflareEnv, CloudflarePlatformOptions } from "./platform.ts";
import { decodeJobs } from "./queue.ts";
import { d1Driver } from "./sql.ts";
import type { SqlDriver } from "./sql.ts";

/** What the reader site is built from. It has the shape of `@tracker/site`'s `SiteOptions`. */
export interface SiteParts {
  readonly store: EngineStore;
  readonly locale: LocalePack;
  readonly siteOrigin: string;
  readonly clock: Clock;
  readonly timeZone: string;
  readonly logger: Logger;
  readonly sources: Deployment["sources"];
  // The routes, so an entry page can tell a notification held for quiet hours.
  readonly routes: Deployment["routes"];
  // Reads one source's private state; the site gives a source's pages only these two reads.
  readonly state: (source: string) => Pick<SourceState, "get" | "list">;
  // Who sent a request, when the platform can tell.
  readonly identify?: (request: Request) => Promise<Identity | null>;
  // The context a request to a source's action runs with, from the engine.
  readonly actions: (source: string, identity: Identity | null) => ActionContext;
}

export type SiteHandler = (request: Request) => Promise<Response>;

/** The reader site's factory. A deployment passes `createSite` from `@tracker/site`. */
export type SiteFactory = (parts: SiteParts) => SiteHandler;

export interface WorkerOptions {
  readonly site: SiteFactory;
  // Overrides for the engine's timing. Its logger is always the Worker's.
  readonly engine?: Omit<EngineOptions, "log">;
  readonly platform?: CloudflarePlatformOptions;
  readonly logLevel?: LogLevel;
  // Where log lines go. Defaults to the Worker's console.
  readonly write?: (level: LogLevel, line: string) => void;
}

// The structural slices of the Workers handler arguments that the entry points use.
export interface QueueMessage {
  readonly id: string;
  readonly body: unknown;
  ack(): void;
  retry(): void;
}

export interface MessageBatch {
  readonly queue: string;
  readonly messages: readonly QueueMessage[];
}

export interface ScheduledController {
  readonly cron: string;
  readonly scheduledTime: number;
}

export interface WorkerHandlers<Env extends CloudflareEnv> {
  fetch(request: Request, env: Env): Promise<Response>;
  scheduled(controller: ScheduledController, env: Env): Promise<void>;
  queue(batch: MessageBatch, env: Env): Promise<void>;
}

/**
 * The job kind a queue carries, from its name: the one hyphen-separated part of the name that
 * is a stage, as in `tracker-next-poll-dev`. Anything else is `invalid_config`.
 */
export function queueStage(name: string): Stage {
  const stages = name.split("-").filter((part) => stageSchema.safeParse(part).success);
  const [stage] = stages;
  if (stages.length !== 1 || stage === undefined) {
    throw new AppError("invalid_config", `The queue "${name}" does not name exactly one stage`, {
      details: { queue: name },
    });
  }
  return stageSchema.parse(stage);
}

// Every text binding is a secret or a switch, and the switches are too short to redact, so every
// one of them is taken out of the log lines.
function textBindings(env: object): string[] {
  return Object.values(env).filter((value): value is string => typeof value === "string");
}

interface Isolate {
  readonly log: Logger;
  readonly db: SqlDriver;
  readonly platform: Platform;
  readonly engine: Engine;
  migrated: boolean;
}

function describe(error: unknown): { readonly code: string; readonly message: string } {
  return {
    code: isAppError(error) ? error.code : "unexpected",
    message: error instanceof Error ? error.message : String(error),
  };
}

/**
 * The Worker's `fetch`, `scheduled` and `queue` handlers over one deployment.
 *
 * - The platform and the engine are built once per `env`, which the runtime keeps for the
 *   isolate. They hold bindings and no pending promise, so sharing them between invocations is
 *   safe. The site handler starts an asynchronous hash when it is built, so it is built per
 *   request instead: a promise begun in one invocation must not be awaited by another.
 * - The migrations run before the first store use in each isolate, from whichever handler comes
 *   first, and again until one run succeeds. They are idempotent and safe to run concurrently,
 *   so two invocations racing in a new isolate both run them. A failure is logged at error level
 *   and fails the invocation: `scheduled` rejects, `queue` retries the whole batch, `fetch`
 *   answers 503.
 */
export function cloudflare<Env extends CloudflareEnv>(
  deployment: Deployment,
  options: WorkerOptions,
): WorkerHandlers<Env> {
  const isolates = new WeakMap<Env, Isolate>();

  const build = (env: Env): Isolate => {
    const known = isolates.get(env);
    if (known !== undefined) return known;
    const log = consoleLogger({
      level: options.logLevel ?? "info",
      redactor: createRedactor(textBindings(env)),
      ...(options.write === undefined ? {} : { write: options.write }),
    });
    try {
      const platform = cloudflarePlatform(env, options.platform);
      const engine = createEngine(deployment, platform, { ...options.engine, log });
      const isolate: Isolate = { log, db: d1Driver(env.DB), platform, engine, migrated: false };
      isolates.set(env, isolate);
      return isolate;
    } catch (error) {
      log.error("worker.build_failed", describe(error));
      throw error;
    }
  };

  const ready = async (env: Env): Promise<Isolate> => {
    const isolate = build(env);
    if (isolate.migrated) return isolate;
    try {
      const applied = await migrate(isolate.db, isolate.platform.clock);
      // Once per isolate, so the logs show how often isolates start.
      isolate.log.info("worker.ready", { applied });
      isolate.migrated = true;
      return isolate;
    } catch (error) {
      isolate.log.error("worker.migrate_failed", describe(error));
      throw error;
    }
  };

  return {
    async fetch(request, env) {
      let isolate: Isolate;
      try {
        isolate = await ready(env);
      } catch {
        return new Response(null, {
          status: 503,
          headers: { "cache-control": "no-store", "retry-after": "60" },
        });
      }
      const site = options.site({
        store: isolate.platform.store,
        locale: deployment.locale,
        siteOrigin: deployment.siteOrigin,
        clock: isolate.platform.clock,
        timeZone: deployment.timeZone,
        logger: isolate.log.child({ part: "site" }),
        sources: deployment.sources,
        routes: deployment.routes,
        state: (source) => isolate.platform.state(source),
        ...(isolate.platform.identify === undefined
          ? {}
          : { identify: isolate.platform.identify.bind(isolate.platform) }),
        actions: (source, identity) => isolate.engine.actionContext(source, identity),
      });
      return site(request);
    },

    async scheduled(_controller, env) {
      const isolate = await ready(env);
      await isolate.engine.tick();
    },

    async queue(batch, env) {
      const isolate = await ready(env);
      const log = isolate.log.child({ queue: batch.queue });
      let stage: Stage;
      try {
        stage = queueStage(batch.queue);
      } catch (error) {
        // Not acknowledged: the batch comes back until the configuration names the queue.
        log.error("worker.queue.unknown", describe(error));
        throw error;
      }
      const { jobs, rejected } = decodeJobs(batch, stage);
      for (const { message, error } of rejected) {
        log.warn("worker.queue.dropped", { message: message.id, code: error.code });
        message.ack();
      }
      for (const { job, message } of jobs) {
        try {
          await isolate.engine.handle(job);
          message.ack();
        } catch {
          // The engine has logged why; only an unreachable store or queue lands here.
          message.retry();
        }
      }
    },
  };
}
