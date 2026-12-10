import assert from "node:assert/strict";
import { test } from "node:test";

import { PARSERS } from "./index.ts";

const entry = (
  platform: string,
  time: string,
) => `<li class="release svelte-demo" id="${platform}-1.0.1-preview.2">
  <time datetime="${time}">8 Dec 2026</time>
  <article><h2 class="title"><a href="#${platform}-1.0.1-preview.2">Rex for ${platform} 1.0.1-preview.2</a><span>Build 720</span></h2>
  <div class="devlog-prose notes svelte-demo"><ul><li>Added a <strong>search</strong> filter.<ul><li>Works in every tab.</li></ul></li></ul></div></article></li>`;

test("Rex preserves platform anchors, timestamps and nested release notes", () => {
  const html = [
    entry("mac", "2026-12-08T19:14:27.017Z"),
    entry("windows", "2026-12-08T19:10:00.000Z"),
  ].join("\n");
  const releases = PARSERS.rex.parse(html);
  assert.equal(PARSERS.rex.ordering, "date");
  assert.deepEqual(
    releases.map(({ marker, version }) => [marker, version]),
    [
      ["mac-1.0.1-preview.2", "1.0.1-preview.2"],
      ["windows-1.0.1-preview.2", "1.0.1-preview.2"],
    ],
  );
  assert.equal(releases[0]?.publishedAt, Date.parse("2026-12-08T19:14:27.017Z"));
  assert.equal(releases[0]?.label, "Rex for mac 1.0.1-preview.2");
  const notes = releases[0]?.notes ?? "";
  assert.ok(notes.includes("Added a **search** filter"));
  assert.ok(notes.includes("Works in every tab"));
  assert.doesNotMatch(releases[0]?.notes ?? "", /Build 720|Rex for windows/u);
});

test("Rex rejects incomplete releases instead of silently moving the polling cursor", () => {
  assert.throws(() => PARSERS.rex.parse(entry("mac", "yesterday")), { code: "invalid_response" });
  assert.throws(
    () =>
      PARSERS.rex.parse(
        entry("mac", "2026-12-08T19:14:27.017Z").replace("devlog-prose notes", "unknown"),
      ),
    { code: "invalid_response" },
  );
});
