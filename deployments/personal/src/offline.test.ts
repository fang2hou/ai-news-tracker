import assert from "node:assert/strict";
import { test } from "node:test";

import { offlineRun } from "./offline.ts";

// The offline model writes in the run's locale, like a real model told the deployment's locale.

for (const [locale, mark] of [
  ["en", "Offline sample: "],
  ["ja", "オフライン例："],
] as const) {
  test(`an offline run in ${locale} reads and lists entries in ${locale}`, async () => {
    const run = offlineRun({ locale, sources: ["changelog"] });
    await run.minutes(3);
    assert.ok(run.model.titles.length > 0);
    const timeline = await run.page("/");
    assert.equal(timeline.status, 200);
    assert.match(timeline.html, new RegExp(`lang="${locale}"`, "u"));
    assert.ok(timeline.html.includes(mark));
    assert.ok(!timeline.html.includes("离线示例"));
  });
}
