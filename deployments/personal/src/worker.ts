import { cloudflare } from "@tracker/platform-cloudflare";
import { createSite } from "@tracker/site";

import { ENGINE, composition } from "./composition.ts";

// The bindings in wrangler.jsonc, with the official Workers types: `cloudflare<Env>` requires
// each of them to fit the platform's structural slice of it.
interface Env {
  readonly DB: D1Database;
  readonly BLOBS: R2Bucket;
  readonly POLL_QUEUE: Queue;
  readonly READ_QUEUE: Queue;
  readonly DELIVER_QUEUE: Queue;
  readonly AI: Ai;
  readonly PAUSE_AI?: string;
  readonly PAUSE_NOTIFICATIONS?: string;
}

const worker = cloudflare<Env>(composition(), {
  site: createSite,
  engine: ENGINE,
}) satisfies ExportedHandler<Env>;

// oxlint-disable-next-line import/no-default-export -- Workers run the module's default export.
export default worker;
