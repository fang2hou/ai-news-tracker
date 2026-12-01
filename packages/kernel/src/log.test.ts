import assert from "node:assert/strict";
import { test } from "node:test";

import { AppError } from "./errors.ts";
import { consoleLogger, createRedactor } from "./log.ts";
import type { LogLevel } from "./log.ts";

function capture(level?: LogLevel) {
  const lines: { level: LogLevel; record: Record<string, unknown> }[] = [];
  const redactor = createRedactor(["s3cr3t-value"]);
  const log = consoleLogger({
    ...(level === undefined ? {} : { level }),
    redactor,
    clock: { now: () => 0 },
    write: (lineLevel, line) =>
      lines.push({ level: lineLevel, record: JSON.parse(line) as Record<string, unknown> }),
  });
  return { lines, log, redactor };
}

test("writes one JSON record with time, level, event and fields", () => {
  const { lines, log } = capture();
  log.info("poll.done", { source: "hn", proposed: 3 });
  assert.deepEqual(lines, [
    {
      level: "info",
      record: {
        source: "hn",
        proposed: 3,
        time: "1970-01-01T00:00:00.000Z",
        level: "info",
        event: "poll.done",
      },
    },
  ]);
});

test("drops records below the level and binds child fields", () => {
  const { lines, log } = capture("warn");
  const child = log.child({ source: "hn" });
  child.debug("a");
  child.info("b");
  child.warn("c", { attempt: 2 });
  child.error("d", { source: "x" });
  assert.deepEqual(
    lines.map((line) => [line.level, line.record["source"], line.record["attempt"]]),
    [
      ["warn", "hn", 2],
      ["error", "x", undefined],
    ],
  );
});

test("redacts sensitive keys and registered secret values at any depth", () => {
  const { lines, log, redactor } = capture();
  redactor.add("late-secret");
  redactor.add("abc");
  log.info("send", {
    url: "https://chat.example/hooks/s3cr3t-value?x=1",
    headers: { Authorization: "Bearer abc", accept: "text/html" },
    nested: [{ apiKey: "k", note: "late-secret and abc" }],
    webhookUrl: "https://chat.example/hooks/1",
  });
  assert.deepEqual(lines[0]?.record, {
    url: "https://chat.example/hooks/[redacted]?x=1",
    headers: { Authorization: "[redacted]", accept: "text/html" },
    nested: [{ apiKey: "[redacted]", note: "[redacted] and abc" }],
    webhookUrl: "[redacted]",
    time: "1970-01-01T00:00:00.000Z",
    level: "info",
    event: "send",
  });
});

test("serializes errors with code, kind and redacted cause", () => {
  const { lines, log } = capture();
  const cause = new Error("POST https://chat.example/hooks/s3cr3t-value failed");
  log.error("deliver.failed", { error: new AppError("timeout", "send timed out", { cause }) });
  const error = lines[0]?.record["error"] as Record<string, unknown>;
  assert.equal(error["name"], "AppError");
  assert.equal(error["code"], "timeout");
  assert.equal(error["kind"], "retryable");
  assert.equal(
    (error["cause"] as Record<string, unknown>)["message"],
    "POST https://chat.example/hooks/[redacted] failed",
  );
  assert.ok(!JSON.stringify(lines).includes("s3cr3t-value"));
});

test("survives circular and deep values", () => {
  const { lines, log } = capture();
  const loop: Record<string, unknown> = { id: 1n };
  loop["self"] = loop;
  let deep: unknown = "leaf";
  for (let i = 0; i < 10; i += 1) deep = { deep };
  log.info("odd", { loop, deep });
  assert.deepEqual(lines[0]?.record["loop"], { id: "1", self: "[circular]" });
  assert.match(JSON.stringify(lines[0]?.record["deep"]), /\[truncated\]/u);
});
