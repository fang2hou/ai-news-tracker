import { AppError } from "@tracker/kernel";

import { digestScheduleSchema } from "../digest.ts";
import { routeSchema } from "../output.ts";
import type { Deployment } from "../output.ts";
import { slugSchema } from "../records.ts";
import { assertDistinctRoutes, routeId } from "../routing.ts";
import { siteAddress } from "../site.ts";
import { configValue } from "./config.ts";

function invalid(message: string): AppError {
  return new AppError("invalid_config", message);
}

function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value }).format(0);
    return true;
  } catch {
    return false;
  }
}

/**
 * Checks what the engine relies on and throws `invalid_config` naming the first problem. A
 * source's own configuration is its factory's to check.
 */
export function validateDeployment(deployment: Deployment): void {
  siteAddress(deployment.siteOrigin);
  if (!isTimeZone(deployment.timeZone)) {
    throw invalid(`The deployment's time zone "${deployment.timeZone}" is not an IANA zone`);
  }

  const sources = new Set<string>();
  for (const source of deployment.sources) {
    if (!slugSchema.safeParse(source.id).success) {
      throw invalid(`The source id "${source.id}" is not a lowercase slug`);
    }
    if (sources.has(source.id)) throw invalid(`Two sources share the id "${source.id}"`);
    sources.add(source.id);
    const every = source.pollEveryMinutes;
    if (every !== null && !(Number.isFinite(every) && every > 0)) {
      throw invalid(`The source "${source.id}" has a poll interval that is not a positive number`);
    }
    if (every !== null && source.poll === undefined) {
      throw invalid(`The source "${source.id}" has a poll interval but no poll`);
    }
  }

  const outputs = Object.entries(deployment.outputs);
  for (const [key] of outputs) {
    if (!slugSchema.safeParse(key).success) {
      throw invalid(`The output key "${key}" is not a lowercase slug`);
    }
  }

  for (const route of deployment.routes) {
    const id = routeId(route);
    configValue(routeSchema, route, `route ${id}`);
    if (!sources.has(route.from)) throw invalid(`The route ${id} names an unknown source`);
    if (!Object.hasOwn(deployment.outputs, route.to)) {
      throw invalid(`The route ${id} names an unknown output`);
    }
  }
  assertDistinctRoutes(deployment.routes);

  const digests = new Set<string>();
  for (const digest of deployment.digests ?? []) {
    if (!slugSchema.safeParse(digest.id).success) {
      throw invalid(`The digest id "${digest.id}" is not a lowercase slug`);
    }
    if (digests.has(digest.id)) throw invalid(`Two digests share the id "${digest.id}"`);
    digests.add(digest.id);
    configValue(digestScheduleSchema, digest.schedule, `digest ${digest.id} schedule`);
    if (digest.to !== undefined) {
      const output = Object.hasOwn(deployment.outputs, digest.to)
        ? deployment.outputs[digest.to]
        : undefined;
      if (output === undefined) throw invalid(`The digest ${digest.id} names an unknown output`);
      if (output.digest === undefined) {
        throw invalid(`The output ${digest.to} cannot send the digest ${digest.id}`);
      }
    }
  }

  const maintainer = deployment.maintainer;
  if (maintainer !== undefined) {
    if (maintainer.notice === undefined) throw invalid("The maintainer output cannot send notices");
    // Incidents never travel on a route, so the maintainer may not be a news output.
    if (outputs.some(([, output]) => output === maintainer)) {
      throw invalid("The maintainer output is also a news output");
    }
  }
}
