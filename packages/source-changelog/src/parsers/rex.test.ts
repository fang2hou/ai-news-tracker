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

test("Rex returns only macOS releases and preserves timestamps and nested notes", () => {
  const html = [
    entry("mac", "2026-12-08T19:14:27.017Z"),
    entry("windows", "2026-12-08T19:10:00.000Z").replace(
      'class="release svelte-demo"',
      "class='svelte-demo release'",
    ),
    entry("ios", "2026-12-08T19:09:00.000Z"),
    entry("server", "2026-12-08T19:08:00.000Z"),
  ].join("\n");
  const releases = PARSERS.rex.parse(html);
  assert.equal(PARSERS.rex.ordering, "date");
  assert.deepEqual(
    releases.map(({ marker, version }) => [marker, version]),
    [["mac-1.0.1-preview.2", "1.0.1-preview.2"]],
  );
  assert.equal(releases[0]?.publishedAt, Date.parse("2026-12-08T19:14:27.017Z"));
  assert.equal(releases[0]?.label, "Rex for mac 1.0.1-preview.2");
  const notes = releases[0]?.notes ?? "";
  assert.ok(notes.includes("Added a **search** filter"));
  assert.ok(notes.includes("Works in every tab"));
  assert.doesNotMatch(releases[0]?.notes ?? "", /Build 720|Rex for windows/u);
});

test("Rex iOS returns only stable iOS releases", () => {
  const stable = entry("ios", "2026-12-08T19:09:00.000Z")
    .replaceAll("ios-1.0.1-preview.2", "ios-1.0.1")
    .replace("Rex for ios 1.0.1-preview.2", "Rex for ios 1.0.1");
  const beta = entry("ios", "2026-12-07T19:09:00.000Z").replaceAll(
    "ios-1.0.1-preview.2",
    "ios-0.1.0-1971",
  );
  const html = [
    entry("ios", "2026-12-08T20:00:00.000Z"),
    stable,
    beta,
    entry("mac", "2026-12-08T19:14:27.017Z"),
    entry("windows", "2026-12-08T19:10:00.000Z"),
    entry("server", "2026-12-08T19:08:00.000Z"),
  ].join("\n");
  const releases = PARSERS["rex-ios"].parse(html);
  assert.deepEqual(
    releases.map(({ marker, version }) => [marker, version]),
    [["ios-1.0.1", "1.0.1"]],
  );
  assert.equal(releases[0]?.publishedAt, Date.parse("2026-12-08T19:09:00.000Z"));
});

test("Rex iOS skips an incomplete prerelease but still refuses an unreadable stable one", () => {
  const stable = entry("ios", "2026-12-08T19:09:00.000Z").replaceAll(
    "ios-1.0.1-preview.2",
    "ios-1.0.1",
  );
  const preview = entry("ios", "yesterday").replace("devlog-prose notes", "other");
  assert.equal(PARSERS["rex-ios"].parse(preview + stable).length, 1);
  assert.throws(() => PARSERS["rex-ios"].parse(stable.replace("devlog-prose notes", "other")), {
    code: "invalid_response",
  });
});

test("Rex refuses a release of a platform it does not know", () => {
  const unknown = entry("linux", "2026-12-08T19:00:00.000Z");
  assert.throws(() => PARSERS.rex.parse(unknown), { code: "invalid_response" });
  assert.throws(() => PARSERS["rex-ios"].parse(unknown), { code: "invalid_response" });
});

test("Rex ignores incomplete fields on other platforms without losing macOS releases", () => {
  const mac = entry("mac", "2026-12-08T19:14:27.017Z");
  const windows = entry("windows", "yesterday")
    .replace("devlog-prose notes", "other")
    .replace('id="windows-1.0.1-preview.2"', 'id="windows-1.2"');
  assert.deepEqual(
    PARSERS.rex.parse(windows + mac).map((release) => release.marker),
    ["mac-1.0.1-preview.2"],
  );
});

test("Rex refuses missing anchors and never borrows notes from a neighboring release", () => {
  const mac = entry("mac", "2026-12-08T19:14:27.017Z");
  const anchorless = entry("windows", "2026-12-08T19:10:00.000Z")
    .replace(' id="windows-1.0.1-preview.2"', "")
    .replace('class="release svelte-demo"', 'class="svelte-demo release"');
  const server = entry("server", "2026-12-08T19:00:00.000Z");
  assert.throws(() => PARSERS.rex.parse(mac + anchorless + server), { code: "invalid_response" });
  assert.throws(
    () => PARSERS.rex.parse(mac.replace("devlog-prose notes", "other") + anchorless + server),
    { code: "invalid_response", details: { marker: "mac-1.0.1-preview.2" } },
  );
  assert.throws(() => PARSERS.rex.parse(mac.slice(0, -5) + server), { code: "invalid_response" });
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
