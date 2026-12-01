import assert from "node:assert/strict";
import { test } from "node:test";

import { entryId } from "../ids.ts";
import { manualClock } from "../memory/clock.ts";
import { entrySchema } from "../records.ts";
import { recordingEntries } from "./entries.ts";
import { TEST_EPOCH } from "./rows.ts";

const seed = {
  key: "v1",
  url: "https://example.com/v1",
  title: "v1",
  publishedAt: null,
  tags: ["tool"],
  facts: { score: 1 },
  origin: { name: "Tool", icon: null },
  figure: "1.0",
};

test("recordingEntries creates an entry once and remembers every proposal", async () => {
  const clock = manualClock(TEST_EPOCH);
  const entries = recordingEntries<{ score: number }>({ source: "beta", clock });
  const first = await entries.propose(seed);
  assert.equal(first.created, true);
  assert.equal(first.entry.id, await entryId("beta", "v1"));
  assert.equal(first.entry.firstSeenAt, TEST_EPOCH);
  entrySchema.parse(first.entry);
  clock.advance(10);
  const again = await entries.propose({ ...seed, title: "changed" });
  assert.deepStrictEqual(again, { created: false, entry: first.entry });
  assert.equal(entries.proposals.length, 2);
  assert.deepStrictEqual(await entries.get("v1"), first.entry);
  assert.equal(await entries.get("other"), null);
});

test("recordingEntries applies revisions, refuses them while busy, and records both", async () => {
  const clock = manualClock(TEST_EPOCH);
  const entries = recordingEntries<{ score: number }>({ clock });
  await entries.propose(seed);
  clock.advance(5);
  assert.equal(await entries.revise("v1", { facts: { score: 9 }, reason: "score" }), true);
  const revised = await entries.get("v1");
  assert.equal(revised?.revision, 2);
  assert.equal(revised.version, 2);
  assert.deepStrictEqual(revised.facts, { score: 9 });
  assert.equal(revised.title, "v1");
  assert.equal(revised.updatedAt, TEST_EPOCH + 5);

  entries.setBusy("v1");
  assert.equal(await entries.revise("v1", { title: "new", reason: "title" }), false);
  assert.equal((await entries.get("v1"))?.title, "v1");
  entries.setBusy("v1", false);
  assert.equal(await entries.revise("v1", { title: "new", reason: "title" }), true);
  assert.deepStrictEqual(
    entries.revisions.map((revision) => [revision.change.reason, revision.accepted]),
    [
      ["score", true],
      ["title", false],
      ["title", true],
    ],
  );
  assert.equal(entries.list().length, 1);
  await assert.rejects(entries.revise("missing", { reason: "x" }), { code: "not_found" });
});

test("recordingEntries revises the figure and origin and sets a pulse alone", async () => {
  const entries = recordingEntries<{ score: number }>();
  await entries.propose(seed);
  const origin = { name: "Renamed", icon: "/assets/icons/tool.svg" };
  assert.equal(await entries.revise("v1", { figure: "1.1", origin, reason: "renamed" }), true);
  const revised = await entries.get("v1");
  assert.equal(revised?.figure, "1.1");
  assert.deepStrictEqual(revised.origin, origin);
  const pulse = { values: [1, 2], at: TEST_EPOCH };
  await entries.pulse("v1", pulse);
  await entries.pulse("missing", pulse);
  assert.deepStrictEqual(await entries.get("v1"), { ...revised, pulse });
  assert.deepStrictEqual(entries.pulses, [{ key: "v1", pulse }]);
  assert.equal(await entries.get("missing"), null);
});
