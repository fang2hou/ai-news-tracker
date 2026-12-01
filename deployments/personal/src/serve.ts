import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";

import { consoleLogger } from "@tracker/kernel";

import { offlineRun } from "./offline.ts";

// Serves the reader site locally from the memory platform, after running the pipeline over the
// saved fixtures with the offline model for ninety simulated minutes. No network, no secrets.

const port = Number(process.env["PORT"] ?? "8787");
const run = offlineRun({ log: consoleLogger({ level: "warn" }) });
await run.minutes(90);

async function respond(incoming: IncomingMessage, outgoing: ServerResponse): Promise<void> {
  try {
    const url = new URL(incoming.url ?? "/", `http://127.0.0.1:${port}`);
    const response = await run.site(new Request(url, { method: incoming.method ?? "GET" }));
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
  const listed = run.model.titles.length;
  process.stdout.write(
    `Reader site with ${listed} offline readings: http://127.0.0.1:${port}/ (Ctrl-C stops it)\n`,
  );
});
