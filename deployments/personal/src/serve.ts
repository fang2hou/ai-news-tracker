import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";

import { consoleLogger, parse } from "@tracker/kernel";
import { z } from "zod";

import { SITE_ORIGIN } from "./composition.ts";
import { demoRun } from "./demo.ts";
import { offlineRun } from "./offline.ts";
import { staticAssets } from "./static.ts";

// Serves the reader site locally, and `public/` as the Worker's static assets. No network, no
// secrets. By default the stores hold the design's content in `LOCALE` (ja unless set); with
// `SEED=offline` they hold what the pipeline made of the saved fixtures with the offline model
// over ninety simulated minutes. `IDENTITY=<name>` has the platform identify every request as
// that reader, which shows what an identified reader sees. A form posted from this local origin
// is passed on as from the deployment's own, which the site's write boundary requires.

const port = Number(process.env["PORT"] ?? "8787");
const log = consoleLogger({ level: "warn" });
const locale = parse(z.enum(["ja", "zh-CN", "en"]), process.env["LOCALE"] || "ja", "LOCALE");
let site: (request: Request) => Promise<Response>;
let described: string;
if (process.env["SEED"] === "offline") {
  const run = offlineRun({ log });
  await run.minutes(90);
  site = run.site;
  described = `${run.model.titles.length} offline readings`;
} else {
  const name = process.env["IDENTITY"];
  site = (await demoRun(locale, log, name ? { id: "local", name } : null)).site;
  described = `the design's content in ${locale}`;
}
const assets = staticAssets();

const local = `http://127.0.0.1:${port}`;

async function forward(incoming: IncomingMessage, url: URL, method: string): Promise<Request> {
  const headers = new Headers();
  for (const [name, value] of Object.entries(incoming.headers)) {
    if (typeof value === "string") headers.set(name, value);
  }
  if (headers.get("origin") === local) headers.set("origin", new URL(SITE_ORIGIN).origin);
  if (method === "GET" || method === "HEAD") return new Request(url, { method, headers });
  const chunks: Uint8Array[] = [];
  for await (const chunk of incoming) {
    if (chunk instanceof Uint8Array) chunks.push(chunk);
  }
  return new Request(url, { method, headers, body: Buffer.concat(chunks) });
}

async function respond(incoming: IncomingMessage, outgoing: ServerResponse): Promise<void> {
  try {
    const url = new URL(incoming.url ?? "/", local);
    const method = incoming.method ?? "GET";
    const asset = method === "GET" || method === "HEAD" ? assets(url.pathname) : null;
    const response = asset ?? (await site(await forward(incoming, url, method)));
    outgoing.writeHead(response.status, Object.fromEntries(response.headers));
    outgoing.end(new Uint8Array(await response.arrayBuffer()));
  } catch (error) {
    outgoing.writeHead(500).end(String(error));
  }
}

const server = createServer((incoming, outgoing) => {
  void respond(incoming, outgoing);
});

server.listen(port, "127.0.0.1", () => {
  process.stdout.write(
    `Reader site with ${described}: http://127.0.0.1:${port}/ (Ctrl-C stops it)\n`,
  );
});
