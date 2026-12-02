import { createEngine, siteAddress, siteParts, siteUrl } from "@tracker/engine";
import type { Deployment, Engine, SiteFactory, SiteHandler } from "@tracker/engine";
import type { Logger } from "@tracker/kernel";

import { memoryPlatform } from "./platform.ts";
import type { MemoryPlatform, MemoryPlatformOptions } from "./platform.ts";

const MINUTE = 60_000;

export interface MemoryRunOptions extends MemoryPlatformOptions {
  // The reader site's factory: a deployment passes `createSite` from `@tracker/site`.
  readonly site: SiteFactory;
  readonly log?: Logger;
}

/** A deployment running on the memory platform, driven by hand. */
export interface MemoryRun {
  readonly deployment: Deployment;
  readonly platform: MemoryPlatform;
  readonly engine: Engine;
  readonly site: SiteHandler;
  // Handles due jobs, and the jobs they enqueue, until none is due.
  drain(): Promise<void>;
  // Lets `count` minutes pass, ticking and draining every minute as a cron and queues would.
  minutes(count: number): Promise<void>;
  // GETs a site path, such as `/e/<id>`, under the site's base.
  page(path: string): Promise<{ readonly status: number; readonly html: string }>;
  // POSTs a form to a site path under the site's base, as a browser on the site would.
  post(
    path: string,
    fields: Readonly<Record<string, string>>,
  ): Promise<{ readonly status: number; readonly location: string | null }>;
}

/**
 * The whole flow of a deployment in one process: the engine and the reader site over one memory
 * platform, with time and the queues advanced by the caller. End-to-end tests and local runs
 * start here, so they build the deployment exactly as a platform's entry points do.
 */
export function memoryRun(deployment: Deployment, options: MemoryRunOptions): MemoryRun {
  const { site: factory, log, ...platformOptions } = options;
  const platform = memoryPlatform(platformOptions);
  const engine = createEngine(deployment, platform, log === undefined ? {} : { log });
  const site = factory(siteParts(deployment, platform, engine, log));
  const address = siteAddress(deployment.siteOrigin);

  const drain = async (): Promise<void> => {
    for (let round = 0; round < 1000; round += 1) {
      const jobs = platform.queue.takeDue(platform.clock.now());
      if (jobs.length === 0) return;
      for (const job of jobs) await engine.handle(job);
    }
    throw new Error("The queue never drained");
  };

  return {
    deployment,
    platform,
    engine,
    site,
    drain,
    async minutes(count) {
      for (let minute = 0; minute < count; minute += 1) {
        await engine.tick();
        await drain();
        platform.clock.advance(MINUTE);
      }
    },
    async page(path) {
      const response = await site(new Request(siteUrl(address, path)));
      return { status: response.status, html: await response.text() };
    },
    async post(path, fields) {
      const response = await site(
        new Request(siteUrl(address, path), {
          method: "POST",
          headers: {
            "content-type": "application/x-www-form-urlencoded",
            origin: address.origin,
          },
          body: new URLSearchParams(fields).toString(),
        }),
      );
      return { status: response.status, location: response.headers.get("location") };
    },
  };
}
