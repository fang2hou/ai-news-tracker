import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import type { BlobStore, EntrySeed, PageContext, PollContext, SourceState } from "@tracker/engine";
import { manualClock, memoryBlobs, memorySourceState } from "@tracker/engine/memory";
import type { ManualClock } from "@tracker/engine/memory";
import {
  entryRow,
  fakeFetch,
  pollContext,
  readingRow,
  recordingEntries,
  recordingLogger,
  testLocale,
} from "@tracker/engine/testing";
import type { FakeFetch, RecordingEntries, RecordingLogger } from "@tracker/engine/testing";
import { AppError, isAppError, sha256Hex } from "@tracker/kernel";

import { page, parseConfig, watchName } from "./config.ts";
import type { ChangelogOptions, Watch } from "./config.ts";
import type { Facts } from "./facts.ts";
import { latestSchema } from "./latest.ts";
import { latestPanel } from "./panel.ts";
import { pollChangelog } from "./poll.ts";

const fixture = (name: string): string =>
  readFileSync(new URL(`../fixtures/${name}`, import.meta.url), "utf8");
const HOUR = 3_600_000;
const NOW = Date.UTC(2026, 11, 1, 9);
const day = (month: number, date: number): number => Date.UTC(2026, month - 1, date);

const CLAUDE_PAGE = "https://code.claude.com/docs/en/changelog";
const CLAUDE_MD = `${CLAUDE_PAGE}.md`;
const GRAVITY_PAGE = "https://antigravity.google/docs/changelog";
const GRAVITY_MD = `${GRAVITY_PAGE}.md`;
const OPENAI_PAGE = "https://learn.chatgpt.com/docs/changelog";

const claude = page("claude-code", {
  label: "Claude Code",
  pageUrl: CLAUDE_PAGE,
  fetchUrl: CLAUDE_MD,
});
const antigravity = (surfaces: string[]): Watch =>
  page("antigravity", {
    label: "Antigravity",
    pageUrl: GRAVITY_PAGE,
    fetchUrl: GRAVITY_MD,
    surfaces,
  });
const openai = page("chatgpt", {
  label: "Codex",
  pageUrl: OPENAI_PAGE,
  parser: "openai",
});

const claudeRelease = (version: string, date: number, notes = "Release notes."): string =>
  `**${version}**\n\nNovember ${date}, 2026\n\n${notes}\n\n`;
const claudePage = (...releases: string[]): string =>
  `# Claude Code changelog\n\n${releases.join("")}`;

interface Harness {
  readonly clock: ManualClock;
  readonly fetch: FakeFetch;
  readonly entries: RecordingEntries<Facts>;
  readonly state: SourceState;
  readonly blobs: BlobStore;
  log: RecordingLogger;
  serve(url: string, body: string | AppError | number): void;
  poll(entries?: PollContext<Facts>["entries"]): Promise<void>;
  created(): string[];
}

function harness(options: Omit<ChangelogOptions, "watch"> & { watch: Watch[] }): Harness {
  const clock = manualClock(NOW);
  const fetch = fakeFetch();
  const entries = recordingEntries<Facts>({ source: "changelog", clock });
  const state = memorySourceState(clock)("changelog");
  const blobs = memoryBlobs();
  const config = parseConfig(options);
  const h: Harness = {
    clock,
    fetch,
    entries,
    state,
    blobs,
    log: recordingLogger(),
    serve(url, body) {
      if (body instanceof AppError) fetch.on(url, body);
      else if (typeof body === "number") fetch.on(url, { status: body, body: "" });
      else fetch.on(url, { body });
    },
    async poll(override) {
      h.log = recordingLogger();
      const ctx = pollContext<Facts>({
        source: "changelog",
        clock,
        fetch,
        state,
        blobs,
        log: h.log,
        entries: override ?? entries,
      });
      await pollChangelog(ctx, config);
    },
    created: () => entries.list().map((entry) => entry.key),
  };
  return h;
}

const row = (id: string, date: number, title: string, notes = "Release notes.") =>
  `<li id="${id}" data-product="codex"><time>2026-11-${date}</time><h3><span>${title}</span><button>Copy</button></h3><article><ul><li>${notes}</li></ul></article></li>`;
const ul = (...rows: string[]) => `<ul>${rows.join("")}</ul>`;

const keys = (seeds: readonly EntrySeed<Facts>[]): string[] => seeds.map((seed) => seed.key);
const events = (log: RecordingLogger): string[] => log.records.map((record) => record.event);
const rejectsWith = (code: string) => (error: unknown) => isAppError(error) && error.code === code;

const rexRelease = (platform: string, version: string, date: string) =>
  `<li class="release" id="${platform}-${version}"><time datetime="${date}"></time><article><h2><a>Rex ${platform} ${version}</a></h2><div class="devlog-prose notes"><ul><li>Release notes.</li></ul></div></article></li>`;

test("Rex resumes a mixed-platform cursor without replay and collects only new macOS releases", async () => {
  const rexUrl = "https://example.com/rex/changelog";
  const h = harness({ watch: [page("rex", { label: "Rex", pageUrl: rexUrl, parser: "rex" })] });
  const original =
    rexRelease("mac", "1.0.0", "2026-11-30T10:00:00Z") +
    rexRelease("windows", "1.0.0", "2026-11-30T11:00:00Z");
  await h.state.put("page", "rex", {
    pageHash: await sha256Hex(JSON.stringify(["rex", [], original])),
    marks: {
      "": {
        kind: "date",
        since: Date.parse("2026-11-30T11:00:00Z"),
        seen: [
          { marker: "mac-1.0.0", day: Date.parse("2026-11-30T10:00:00Z") },
          { marker: "windows-1.0.0", day: Date.parse("2026-11-30T11:00:00Z") },
        ],
      },
    },
  });
  await h.state.put("latest", "rex", {
    figure: "1.0.0",
    key: "page/rex/windows-1.0.0",
    publishedAt: Date.parse("2026-11-30T11:00:00Z"),
    seenAt: NOW - HOUR,
  });
  h.serve(rexUrl, original);
  await h.poll();
  assert.deepEqual(h.created(), []);
  assert.deepEqual((await h.state.get("latest", "rex"))?.value, {
    figure: "1.0.0",
    key: "page/rex/mac-1.0.0",
    publishedAt: Date.parse("2026-11-30T10:00:00Z"),
    seenAt: NOW,
  });
  h.serve(
    rexUrl,
    rexRelease("mac", "1.0.1", "2026-12-01T08:00:00Z") +
      rexRelease("ios", "1.0.1", "2026-12-01T08:30:00Z") +
      original,
  );
  await h.poll();
  assert.deepEqual(h.created(), ["page/rex/mac-1.0.1"]);
  assert.equal(
    latestSchema.safeParse((await h.state.get("latest", "rex"))?.value).data?.key,
    "page/rex/mac-1.0.1",
  );
  await h.poll();
  assert.deepEqual(h.created(), ["page/rex/mac-1.0.1"]);
});

test("Rex keeps its existing macOS latest row and refuses to replace a stale row without a macOS release", async () => {
  const rexUrl = "https://example.com/rex/changelog";
  const h = harness({ watch: [page("rex", { label: "Rex", pageUrl: rexUrl, parser: "rex" })] });
  const body = rexRelease("windows", "1.0.1", "2026-12-01T08:30:00Z");
  const mac = { figure: "1.0.0", key: "page/rex/mac-1.0.0", publishedAt: NOW - HOUR, seenAt: NOW };
  await h.state.put("page", "rex", {
    pageHash: await sha256Hex(JSON.stringify(["rex", [], body])),
    marks: {},
  });
  await h.state.put("latest", "rex", mac);
  h.serve(rexUrl, body);
  await h.poll();
  assert.deepEqual((await h.state.get("latest", "rex"))?.value, mac);
  const windows = { ...mac, key: "page/rex/windows-1.0.1" };
  await h.state.put("latest", "rex", windows);
  await assert.rejects(h.poll(), rejectsWith("invalid_response"));
  assert.deepEqual((await h.state.get("latest", "rex"))?.value, windows);
  assert.deepEqual(h.created(), []);
});

test("an overlong Rex version does not block collection or rewrite the stale panel row", async () => {
  const url = "https://example.com/rex/changelog";
  const h = harness({ watch: [page("rex", { label: "Rex", pageUrl: url, parser: "rex" })] });
  const stale = {
    figure: "1.0.0",
    key: "page/rex/windows-1.0.0",
    publishedAt: NOW - HOUR,
    seenAt: NOW,
  };
  await h.state.put("latest", "rex", stale);
  h.serve(url, rexRelease("mac", "1.0.0-preview.123", "2026-12-01T08:30:00Z"));
  await h.poll();
  assert.deepEqual(h.created(), ["page/rex/mac-1.0.0-preview.123"]);
  assert.deepEqual((await h.state.get("latest", "rex"))?.value, stale);
});

test("unknown and unreadable Rex latest rows are not rewritten on an unchanged page", async () => {
  const url = "https://example.com/rex/changelog";
  const h = harness({ watch: [page("rex", { label: "Rex", pageUrl: url, parser: "rex" })] });
  const body = rexRelease("mac", "1.0.0", "2026-12-01T08:30:00Z");
  await h.state.put("page", "rex", {
    pageHash: await sha256Hex(JSON.stringify(["rex", [], body])),
    marks: {},
  });
  h.serve(url, body);
  for (const value of [{ figure: "1.0.0", publishedAt: NOW, seenAt: NOW }, { figure: "" }]) {
    await h.state.put("latest", "rex", value);
    await h.poll();
    assert.deepEqual((await h.state.get("latest", "rex"))?.value, value);
  }
  assert.deepEqual(h.created(), []);
  assert.ok(events(h.log).includes("changelog.latest_unreadable"));
});

test("Rex preserves a concurrent macOS correction without failing the poll", async () => {
  const url = "https://example.com/rex/changelog";
  const h = harness({ watch: [page("rex", { label: "Rex", pageUrl: url, parser: "rex" })] });
  const body = rexRelease("mac", "1.0.0", "2026-12-01T08:30:00Z");
  const winner = { figure: "1.0.0", key: "page/rex/mac-1.0.0", publishedAt: NOW, seenAt: NOW };
  await h.state.put("page", "rex", {
    pageHash: await sha256Hex(JSON.stringify(["rex", [], body])),
    marks: {},
  });
  await h.state.put("latest", "rex", { ...winner, key: "page/rex/windows-1.0.0" });
  h.serve(url, body);
  const put = h.state.put.bind(h.state);
  Object.assign(h.state, {
    put: async (...args: Parameters<SourceState["put"]>) => {
      if (args[0] === "latest" && args[3]?.ifVersion !== undefined) {
        await put("latest", "rex", winner);
        return false;
      }
      return put(...args);
    },
  });
  await h.poll();
  assert.deepEqual((await h.state.get("latest", "rex"))?.value, winner);
  assert.deepEqual(h.created(), []);
});

test("Rex does not correct the latest row when a configured surface is missing", async () => {
  const url = "https://example.com/rex/changelog";
  const h = harness({
    watch: [page("rex", { label: "Rex", pageUrl: url, parser: "rex", surfaces: ["missing"] })],
  });
  const stale = {
    figure: "1.0.0",
    key: "page/rex/windows-1.0.0",
    publishedAt: NOW - HOUR,
    seenAt: NOW,
  };
  await h.state.put("latest", "rex", stale);
  h.serve(url, rexRelease("mac", "1.0.0", "2026-12-01T08:30:00Z"));
  await assert.rejects(h.poll(), rejectsWith("invalid_response"));
  assert.deepEqual((await h.state.get("latest", "rex"))?.value, stale);
  assert.deepEqual(h.created(), []);
});

test("cold start proposes only the newest release, with its facts and notes", async () => {
  const h = harness({ watch: [claude] });
  const body = fixture("claude-code.md");
  h.serve(CLAUDE_MD, body);
  await h.poll();

  assert.deepEqual(keys(h.entries.proposals), ["page/claude-code/2.1.333"]);
  const seed = h.entries.proposals[0];
  assert.ok(seed !== undefined);
  const notes = body.slice(body.indexOf("**2.1.333**"), body.indexOf("**2.1.332**")).trim();
  assert.deepEqual(
    { ...seed, facts: { ...seed.facts, notesRef: "-" } },
    {
      key: "page/claude-code/2.1.333",
      url: CLAUDE_PAGE,
      title: "Claude Code 2.1.333",
      publishedAt: day(11, 30),
      tags: ["claude-code"],
      facts: {
        kind: "page",
        product: "claude-code",
        surface: null,
        version: "2.1.333",
        marker: "2.1.333",
        notesRef: "-",
        notesHash: await sha256Hex(notes),
        seenAt: NOW,
      },
      origin: { name: "Claude Code", icon: null },
      figure: "2.1.333",
    },
  );
  const stored = await h.blobs.get(seed.facts.notesRef);
  assert.equal(new TextDecoder().decode(stored ?? new Uint8Array()), notes);
  assert.equal(h.fetch.calls[0]?.init?.maxBytes, 16 * 1024 * 1024);
});

test("cold start proposes a dated newest release however old, and no undated one", async () => {
  const h = harness({
    watch: [
      claude,
      page("tool", {
        label: "Tool",
        pageUrl: "https://tool.example.com/changes",
        parser: "generic",
      }),
    ],
  });
  h.serve(CLAUDE_MD, claudePage(claudeRelease("1.0.0", 1)));
  h.serve("https://tool.example.com/changes", "## 3.1.0\n\nNotes.\n\n## 3.0.0\n\nOlder.\n");
  await h.poll();
  assert.deepEqual(keys(h.entries.proposals), ["page/claude-code/1.0.0"]);

  h.serve("https://tool.example.com/changes", "## 3.2.0\n\nNew.\n\n## 3.1.0\n\nNotes.\n");
  await h.poll();
  assert.deepEqual(h.created(), ["page/claude-code/1.0.0", "page/tool/3.2.0"]);
});

test("a new release on top is proposed; several are proposed oldest first", async () => {
  const h = harness({ watch: [claude] });
  h.serve(CLAUDE_MD, claudePage(claudeRelease("2.1.332", 25), claudeRelease("2.1.331", 23)));
  await h.poll();
  h.serve(
    CLAUDE_MD,
    claudePage(
      claudeRelease("2.1.333", 30),
      claudeRelease("2.1.332", 25),
      claudeRelease("2.1.331", 23),
    ),
  );
  await h.poll();
  assert.deepEqual(h.created(), ["page/claude-code/2.1.332", "page/claude-code/2.1.333"]);

  h.serve(CLAUDE_MD, claudePage(claudeRelease("2.1.335", 30), claudeRelease("2.1.334", 30)));
  await h.poll();
  assert.deepEqual(h.created().slice(2), ["page/claude-code/2.1.334", "page/claude-code/2.1.335"]);
});

test("a release shows its product and version, and becomes the product's latest", async () => {
  const icon = "/assets/icons/claude.svg";
  const h = harness({ watch: [page("claude-code", { ...claude, icon })] });
  h.serve(CLAUDE_MD, claudePage(claudeRelease("2.1.332", 25)));
  await h.poll();
  const first = h.entries.list()[0];
  assert.deepEqual([first?.origin, first?.figure], [{ name: "Claude Code", icon }, "2.1.332"]);
  assert.deepEqual((await h.state.get("latest", "claude-code"))?.value, {
    figure: "2.1.332",
    key: "page/claude-code/2.1.332",
    publishedAt: day(11, 25),
    seenAt: NOW,
    earlier: [],
  });

  h.clock.advance(HOUR);
  h.serve(CLAUDE_MD, claudePage(claudeRelease("2.1.333", 30), claudeRelease("2.1.332", 25)));
  await h.poll();
  assert.deepEqual((await h.state.get("latest", "claude-code"))?.value, {
    figure: "2.1.333",
    key: "page/claude-code/2.1.333",
    publishedAt: day(11, 30),
    seenAt: NOW + HOUR,
    earlier: [
      {
        figure: "2.1.332",
        key: "page/claude-code/2.1.332",
        publishedAt: day(11, 25),
        seenAt: NOW,
      },
    ],
  });
});

test("a run of releases keeps the ones before the newest on its latest row", async () => {
  // The real page of 2026-12-17: 2.1.349 with notes, then two builds of only "bug fixes".
  const h = harness({ watch: [claude] });
  h.serve(CLAUDE_MD, claudePage(claudeRelease("2.1.348", 15)));
  await h.poll();
  h.clock.advance(HOUR);
  h.serve(CLAUDE_MD, fixture("claude-code-bug-fixes-only.md"));
  await h.poll();
  assert.deepEqual(h.created().slice(1), [
    "page/claude-code/2.1.349",
    "page/claude-code/2.1.350",
    "page/claude-code/2.1.351",
  ]);
  const latest = latestSchema.parse((await h.state.get("latest", "claude-code"))?.value);
  assert.equal(latest.key, "page/claude-code/2.1.351");
  assert.deepEqual(
    latest.earlier?.map((release) => release.key),
    ["page/claude-code/2.1.350", "page/claude-code/2.1.349", "page/claude-code/2.1.348"],
  );
});

// An entry as an earlier poll proposed it, with the figure and date its release had.
async function seedEntry(
  h: Harness,
  key: string,
  figure: string | null,
  publishedAt: number | null,
): Promise<void> {
  await h.entries.propose({
    key,
    url: OPENAI_PAGE,
    title: key,
    publishedAt,
    tags: ["chatgpt"],
    facts: {} as Facts,
    origin: { name: "Codex", icon: null },
    figure,
  });
}

test("Codex: a row written before earlier releases were kept is filled in on an unchanged page", async () => {
  // The production row and page of 2026-12-17: the row names CLI 0.177.1, which the desktop-only
  // watch no longer collects, and the app's 26.1209 is listed with a document.
  const codex = page("chatgpt", { label: "Codex", pageUrl: OPENAI_PAGE, parser: "openai-desktop" });
  const h = harness({ watch: [codex] });
  const body = fixture("chatgpt-2026-12-17.html.txt");
  await h.state.put("page", "chatgpt", {
    pageHash: await sha256Hex(JSON.stringify(["openai-desktop", [], body])),
    marks: {},
  });
  const legacy = {
    figure: "0.177.1",
    publishedAt: 1796947200000,
    seenAt: 1796969506401,
    key: "page/chatgpt/github-release-477730322",
  };
  await h.state.put("latest", "chatgpt", legacy);
  await seedEntry(h, legacy.key, "0.177.1", legacy.publishedAt);
  await seedEntry(h, "page/chatgpt/codex-2026-12-10-app", "26.1209", day(12, 10));
  await seedEntry(h, "page/chatgpt/codex-2026-12-08-app", "26.1204", day(12, 8));
  h.serve(OPENAI_PAGE, body);
  await h.poll();
  assert.equal(h.entries.proposals.length, 3);
  const healed = latestSchema.parse((await h.state.get("latest", "chatgpt"))?.value);
  assert.deepEqual(healed, {
    ...legacy,
    earlier: [
      {
        figure: "26.1209",
        key: "page/chatgpt/codex-2026-12-10-app",
        publishedAt: day(12, 10),
        seenAt: NOW,
      },
      {
        figure: "26.1204",
        key: "page/chatgpt/codex-2026-12-08-app",
        publishedAt: day(12, 8),
        seenAt: NOW,
      },
    ],
  });
  assert.deepEqual(events(h.log), ["changelog.latest_healed", "changelog.unchanged"]);

  const app = entryRow({
    source: "changelog",
    key: "page/chatgpt/codex-2026-12-10-app",
    listedAt: NOW,
  });
  const ctx: PageContext = {
    now: () => NOW,
    locale: testLocale("zh-CN"),
    timeZone: "Asia/Tokyo",
    log: recordingLogger(),
    sitePath: (path) => path,
    state: h.state,
    identity: null,
    entries: {
      get: async (key) => (key === app.key ? app : h.entries.get(key)),
      reading: (key) =>
        Promise.resolve(
          key === app.key
            ? readingRow({ entryId: app.id })
            : readingRow({ document: null, nothingReason: "no_engineer_facing_change" }),
        ),
      deliveries: () => Promise.resolve([]),
    },
  };
  const panel = await latestPanel(parseConfig({ watch: [codex] })).render(ctx);
  assert.match(panel?.html ?? "", new RegExp(`<a class="figure-row" href="/e/${app.id}">`, "u"));
  assert.ok(panel?.html.includes(`<span class="figure-note">暂无要点 · 查看 26.1209</span>`));

  const version = (await h.state.get("latest", "chatgpt"))?.version;
  await h.poll();
  assert.equal((await h.state.get("latest", "chatgpt"))?.version, version);
  assert.deepEqual(events(h.log), ["changelog.unchanged"]);
});

test("Claude Code: a legacy row gets the releases before it from the page", async () => {
  const h = harness({ watch: [claude] });
  const body = fixture("claude-code-bug-fixes-only.md");
  await h.state.put("page", "claude-code", {
    pageHash: await sha256Hex(JSON.stringify(["markdown", [], body])),
    marks: {},
  });
  await h.state.put("latest", "claude-code", {
    figure: "2.1.351",
    publishedAt: 1797379200000,
    seenAt: 1797467931078,
    key: "page/claude-code/2.1.351",
  });
  for (const version of ["2.1.349", "2.1.350"]) {
    await seedEntry(h, `page/claude-code/${version}`, version, 1797379200000);
  }
  h.serve(CLAUDE_MD, body);
  await h.poll();
  const healed = latestSchema.parse((await h.state.get("latest", "claude-code"))?.value);
  assert.deepEqual(
    healed.earlier?.map((release) => release.key),
    ["page/claude-code/2.1.350", "page/claude-code/2.1.349"],
  );
});

const antigravityApp = (version: string): string => `page/antigravity/Antigravity%20App/${version}`;

test("Antigravity: a legacy row looks up earlier releases by version, as their entries are keyed", async () => {
  // The poll keys a version-ordered page's entries by version, not by the heading it parsed
  // ("Antigravity App v2.36.0").
  const h = harness({ watch: [antigravity(["Antigravity App", "Antigravity CLI"])] });
  const body = fixture("antigravity.md");
  await h.state.put("page", "antigravity", {
    pageHash: await sha256Hex(
      JSON.stringify(["markdown", ["Antigravity App", "Antigravity CLI"], body]),
    ),
    marks: {},
  });
  const legacy = {
    figure: "2.37.0",
    publishedAt: day(11, 30),
    seenAt: NOW,
    key: antigravityApp("2.37.0"),
  };
  await h.state.put("latest", "antigravity", legacy);
  await seedEntry(h, antigravityApp("2.37.0"), "2.37.0", day(11, 30));
  await seedEntry(h, antigravityApp("2.36.0"), "2.36.0", day(11, 27));
  h.serve(GRAVITY_MD, body);
  await h.poll();
  const healed = latestSchema.parse((await h.state.get("latest", "antigravity"))?.value);
  assert.deepEqual(
    healed.earlier?.map((release) => release.key),
    [antigravityApp("2.36.0")],
  );
});

test("on every page parser the deployment uses, the backfill finds the entry a poll created", async () => {
  const rexUrl = "https://example.com/rex/changelog";
  const cases: readonly { readonly watch: Watch; readonly url: string; readonly body: string }[] = [
    { watch: claude, url: CLAUDE_MD, body: fixture("claude-code.md") },
    {
      watch: antigravity(["Antigravity App", "Antigravity CLI"]),
      url: GRAVITY_MD,
      body: fixture("antigravity.md"),
    },
    {
      watch: page("chatgpt", { label: "Codex", pageUrl: OPENAI_PAGE, parser: "openai-desktop" }),
      url: OPENAI_PAGE,
      body: fixture("chatgpt-2026-12-17.html.txt"),
    },
    { watch: openai, url: OPENAI_PAGE, body: fixture("chatgpt.html.txt") },
    {
      watch: page("rex", { label: "Rex", pageUrl: rexUrl, parser: "rex" }),
      url: rexUrl,
      body: rexRelease("mac", "1.0.1", "2026-12-01T08:30:00Z"),
    },
  ];
  for (const { watch, url, body } of cases) {
    const h = harness({ watch: [watch] });
    h.serve(url, body);
    await h.poll();
    const proposed = h.entries.list().filter((entry) => entry.figure !== null);
    assert.ok(proposed.length > 0, `${watchName(watch)} proposes a release with a version`);
    await h.state.put("latest", watchName(watch), {
      figure: "99.0",
      publishedAt: NOW + HOUR,
      seenAt: NOW,
      key: "unread",
    });
    await h.poll();
    const healed = latestSchema.parse((await h.state.get("latest", watchName(watch)))?.value);
    assert.deepEqual(
      healed.earlier?.map((release) => release.key).toSorted(),
      proposed.map((entry) => entry.key).toSorted(),
      watchName(watch),
    );
  }
});

test("a backfill that finds no entry leaves the row for a later poll, which fills it in", async () => {
  const h = harness({ watch: [claude] });
  const body = fixture("claude-code-bug-fixes-only.md");
  await h.state.put("page", "claude-code", {
    pageHash: await sha256Hex(JSON.stringify(["markdown", [], body])),
    marks: {},
  });
  const legacy = {
    figure: "2.1.351",
    publishedAt: 1797379200000,
    seenAt: 1797467931078,
    key: "page/claude-code/2.1.351",
  };
  await h.state.put("latest", "claude-code", legacy);
  h.serve(CLAUDE_MD, body);
  await h.poll();
  assert.deepEqual((await h.state.get("latest", "claude-code"))?.value, legacy);
  await seedEntry(h, "page/claude-code/2.1.349", "2.1.349", 1797379200000);
  await h.poll();
  assert.deepEqual(
    latestSchema
      .parse((await h.state.get("latest", "claude-code"))?.value)
      .earlier?.map((release) => release.key),
    ["page/claude-code/2.1.349"],
  );
});

test("a legacy row on a page the parser now rejects is left alone, and the unchanged poll passes", async () => {
  const rexUrl = "https://example.com/rex/changelog";
  const h = harness({ watch: [page("rex", { label: "Rex", pageUrl: rexUrl, parser: "rex" })] });
  const body = rexRelease("windows", "1.0.1", "2026-12-01T08:30:00Z");
  await h.state.put("page", "rex", {
    pageHash: await sha256Hex(JSON.stringify(["rex", [], body])),
    marks: {},
  });
  const legacy = { figure: "1.0.0", key: "page/rex/mac-1.0.0", publishedAt: NOW, seenAt: NOW };
  await h.state.put("latest", "rex", legacy);
  h.serve(rexUrl, body);
  await h.poll();
  assert.deepEqual((await h.state.get("latest", "rex"))?.value, legacy);
  assert.deepEqual(events(h.log), ["changelog.latest_heal_skipped", "changelog.unchanged"]);
});

test("an unchanged page is not parsed again", async () => {
  const h = harness({ watch: [claude] });
  h.serve(CLAUDE_MD, fixture("claude-code.md"));
  await h.poll();
  await h.poll();
  assert.equal(h.fetch.calls.length, 2);
  assert.equal(h.entries.proposals.length, 1);
  assert.deepEqual(events(h.log), ["changelog.unchanged"]);
});

test("a re-ordered page or an edited release label changes nothing", async () => {
  const h = harness({ watch: [claude] });
  const r331 = claudeRelease("2.1.331", 23);
  h.serve(CLAUDE_MD, claudePage(claudeRelease("2.1.332", 25), r331));
  await h.poll();
  h.serve(CLAUDE_MD, claudePage(r331, claudeRelease("v2.1.332 (notes updated)", 25)));
  await h.poll();
  assert.deepEqual(h.created(), ["page/claude-code/2.1.332"]);
  assert.equal(h.entries.revisions.length, 0);
});

test("a release that leaves the page is never new again when it returns", async () => {
  const h = harness({ watch: [claude] });
  const [r331, r332, r333] = [
    claudeRelease("2.1.331", 23),
    claudeRelease("2.1.332", 25),
    claudeRelease("2.1.333", 30),
  ];
  h.serve(CLAUDE_MD, claudePage(r332, r331));
  await h.poll();
  h.serve(CLAUDE_MD, claudePage(r331));
  await h.poll();
  h.serve(CLAUDE_MD, claudePage(r333));
  await h.poll();
  h.serve(CLAUDE_MD, claudePage(r333, r332, r331));
  await h.poll();
  assert.deepEqual(keys(h.entries.proposals), [
    "page/claude-code/2.1.332",
    "page/claude-code/2.1.333",
  ]);
});

test("dated pages: same-day entries are told apart, and an edited entry is not new", async () => {
  const codexCli = row("github-release-456141969", 24, "Codex CLI <span>0.172.0</span>");
  const codexApp = row("codex-2026-11-23-app", 23, "Codex app <span>26.1120</span>");
  const model = row("codex-gpt-62-astra", 25, "GPT-6.2 Astra in Codex");
  const anotherApp = row("codex-2026-11-25-app", 25, "Codex app <span>26.1124</span>");
  const h = harness({ watch: [openai] });

  h.serve(OPENAI_PAGE, ul(codexCli, codexApp));
  await h.poll();
  assert.deepEqual(h.created(), ["page/chatgpt/github-release-456141969"]);

  h.serve(OPENAI_PAGE, ul(codexApp, codexCli.replace("Release notes.", "Revised notes.")));
  await h.poll();
  assert.equal(h.created().length, 1);

  h.serve(OPENAI_PAGE, ul(model, codexCli, anotherApp, codexApp));
  await h.poll();
  assert.deepEqual(h.created().slice(1), [
    "page/chatgpt/codex-2026-11-25-app",
    "page/chatgpt/codex-gpt-62-astra",
  ]);

  h.serve(OPENAI_PAGE, ul(anotherApp, model));
  await h.poll();
  h.serve(OPENAI_PAGE, ul(model, codexCli, anotherApp, codexApp));
  await h.poll();
  assert.equal(h.created().length, 3);
  assert.equal(h.entries.proposals.length, 3);
});

test("the saved ChatGPT page starts from its newest entry", async () => {
  const h = harness({ watch: [openai] });
  h.serve(OPENAI_PAGE, fixture("chatgpt.html.txt"));
  await h.poll();
  assert.deepEqual(h.created(), ["page/chatgpt/github-release-456141969"]);
  assert.equal(h.entries.proposals[0]?.title, "Codex CLI 0.172.0");
});

test("watched surfaces: one newest release each, and a newly watched surface starts cold", async () => {
  const body = fixture("antigravity.md");
  const h = harness({ watch: [antigravity(["Antigravity App", "Antigravity CLI"])] });
  h.serve(GRAVITY_MD, body);
  await h.poll();
  assert.deepEqual(h.created(), [
    "page/antigravity/Antigravity%20App/2.37.0",
    "page/antigravity/Antigravity%20CLI/1.5.16",
  ]);
  assert.equal(h.entries.proposals[0]?.title, "Antigravity App v2.37.0");

  const wider = harness({ watch: [antigravity(["Antigravity App"])] });
  wider.serve(GRAVITY_MD, body);
  await wider.poll();
  const config = parseConfig({ watch: [antigravity(["Antigravity App", "Antigravity SDK"])] });
  const ctx = pollContext<Facts>({
    source: "changelog",
    clock: wider.clock,
    fetch: wider.fetch,
    state: wider.state,
    blobs: wider.blobs,
    entries: wider.entries,
  });
  await pollChangelog(ctx, config);
  assert.deepEqual(wider.created(), [
    "page/antigravity/Antigravity%20App/2.37.0",
    "page/antigravity/Antigravity%20SDK/0.1.24",
  ]);
});

test("a watched surface missing from the page fails the page and keeps its marks", async () => {
  const h = harness({ watch: [antigravity(["Antigravity App", "Antigravity Mobile"])] });
  h.serve(GRAVITY_MD, fixture("antigravity.md"));
  await assert.rejects(h.poll(), rejectsWith("invalid_response"));
  assert.equal(await h.state.get("page", "antigravity"), null);
  assert.equal(h.entries.proposals.length, 0);
});

test("a page with no releases fails without touching the marks", async () => {
  const h = harness({ watch: [claude] });
  h.serve(CLAUDE_MD, claudePage(claudeRelease("2.1.332", 25)));
  await h.poll();
  const before = await h.state.get("page", "claude-code");
  h.serve(CLAUDE_MD, "# Maintenance\n\nBack soon.\n");
  await assert.rejects(h.poll(), rejectsWith("invalid_response"));
  assert.deepEqual(await h.state.get("page", "claude-code"), before);
});

test("HTTP failures keep their meaning", async () => {
  for (const [status, code] of [
    [429, "rate_limited"],
    [503, "upstream_unavailable"],
    [404, "upstream_rejected"],
  ] as const) {
    const h = harness({ watch: [claude] });
    h.serve(CLAUDE_MD, status);
    await assert.rejects(h.poll(), rejectsWith(code));
  }
});

test("a notes revision at or above the threshold is revised; one below it is not", async () => {
  const h = harness({ watch: [claude], minRevisionChars: 200 });
  const notes = "* Added `/rewind`.";
  h.serve(CLAUDE_MD, claudePage(claudeRelease("2.1.333", 30, notes)));
  await h.poll();
  const original = h.entries.proposals[0]?.facts;

  h.clock.advance(HOUR);
  h.serve(CLAUDE_MD, claudePage(claudeRelease("2.1.333", 30, `${notes}\n* ${"x".repeat(150)}`)));
  await h.poll();
  assert.equal(h.entries.revisions.length, 0);

  const longer = `${notes}\n* ${"y".repeat(250)}`;
  h.serve(CLAUDE_MD, claudePage(claudeRelease("2.1.333", 30, longer)));
  await h.poll();
  assert.equal(h.entries.revisions.length, 1);
  const revision = h.entries.revisions[0];
  assert.equal(revision?.key, "page/claude-code/2.1.333");
  assert.equal(revision.accepted, true);
  assert.equal(revision.change.reason, "notes_changed");
  assert.equal(revision.change.figure, "2.1.333");
  assert.deepEqual(revision.change.origin, { name: "Claude Code", icon: null });
  assert.equal(revision.change.facts?.seenAt, NOW);
  assert.notEqual(revision.change.facts?.notesHash, original?.notesHash);
  assert.equal(h.entries.list()[0]?.revision, 2);
  assert.deepEqual(h.created(), ["page/claude-code/2.1.333"]);
});

test("notes that change after the release went stale are left alone", async () => {
  const h = harness({ watch: [claude], freshHours: 48 });
  h.serve(CLAUDE_MD, claudePage(claudeRelease("2.1.333", 30, "Short.")));
  await h.poll();
  h.clock.advance(72 * HOUR);
  h.serve(CLAUDE_MD, claudePage(claudeRelease("2.1.333", 30, `Short. ${"z".repeat(400)}`)));
  await h.poll();
  assert.equal(h.entries.revisions.length, 0);
});

test("a revision refused while the entry is read keeps the marks, and the next poll retries", async () => {
  const h = harness({ watch: [claude] });
  h.serve(CLAUDE_MD, claudePage(claudeRelease("2.1.333", 30, "Short.")));
  await h.poll();
  const before = await h.state.get("page", "claude-code");

  h.entries.setBusy("page/claude-code/2.1.333");
  const edited = claudePage(
    claudeRelease("2.1.334", 30),
    claudeRelease("2.1.333", 30, `Short. ${"z".repeat(400)}`),
  );
  h.serve(CLAUDE_MD, edited);
  await h.poll();
  assert.deepEqual(
    h.entries.revisions.map((revision) => revision.accepted),
    [false],
  );
  assert.deepEqual(await h.state.get("page", "claude-code"), before);
  assert.ok(events(h.log).includes("changelog.revision_deferred"));

  h.entries.setBusy("page/claude-code/2.1.333", false);
  await h.poll();
  assert.deepEqual(
    h.entries.revisions.map((revision) => revision.accepted),
    [false, true],
  );
  assert.deepEqual(h.created(), ["page/claude-code/2.1.333", "page/claude-code/2.1.334"]);
  assert.notDeepEqual(await h.state.get("page", "claude-code"), before);
  await h.poll();
  assert.deepEqual(events(h.log), ["changelog.unchanged"]);
});

test("one failing page does not stop another, and the failure is reported after", async () => {
  const h = harness({ watch: [claude, antigravity([])] });
  h.serve(CLAUDE_MD, 503);
  h.serve(GRAVITY_MD, fixture("antigravity.md"));
  await assert.rejects(h.poll(), (error) => {
    assert.ok(isAppError(error));
    assert.equal(error.code, "upstream_unavailable");
    assert.equal(error.kind, "retryable");
    assert.deepEqual(error.details?.["products"], ["claude-code"]);
    return true;
  });
  assert.equal(h.created().length, 5);
  assert.ok(events(h.log).includes("changelog.page_failed"));

  h.serve(CLAUDE_MD, fixture("claude-code.md"));
  await h.poll();
  assert.ok(events(h.log).includes("changelog.unchanged"));
  assert.ok(h.created().includes("page/claude-code/2.1.333"));
});

test("an unexpected failure is reported as internal", async () => {
  const h = harness({ watch: [claude] });
  h.serve(CLAUDE_MD, new AppError("address_blocked", "blocked"));
  await assert.rejects(h.poll(), rejectsWith("address_blocked"));
  const throwing: PollContext<Facts>["entries"] = {
    ...h.entries,
    propose: () => Promise.reject(new TypeError("boom")),
  };
  h.serve(CLAUDE_MD, claudePage(claudeRelease("2.1.333", 30)));
  await assert.rejects(h.poll(throwing), rejectsWith("internal"));
});

test("marks do not advance when a proposal fails, so the next poll proposes it again", async () => {
  const h = harness({ watch: [claude] });
  h.serve(CLAUDE_MD, claudePage(claudeRelease("2.1.332", 25)));
  await h.poll();
  const before = await h.state.get("page", "claude-code");

  h.serve(
    CLAUDE_MD,
    claudePage(
      claudeRelease("2.1.334", 30),
      claudeRelease("2.1.333", 30),
      claudeRelease("2.1.332", 25),
    ),
  );
  const failing: PollContext<Facts>["entries"] = {
    ...h.entries,
    propose: (seed) =>
      seed.key.endsWith("2.1.334")
        ? Promise.reject(new AppError("conflict", "store busy"))
        : h.entries.propose(seed),
  };
  await assert.rejects(h.poll(failing), rejectsWith("conflict"));
  assert.deepEqual(await h.state.get("page", "claude-code"), before);
  assert.deepEqual(h.created(), ["page/claude-code/2.1.332", "page/claude-code/2.1.333"]);

  await h.poll();
  assert.deepEqual(h.created(), [
    "page/claude-code/2.1.332",
    "page/claude-code/2.1.333",
    "page/claude-code/2.1.334",
  ]);
});

test("pages the deadline leaves out wait for the next poll", async () => {
  const h = harness({ watch: [claude] });
  h.serve(CLAUDE_MD, fixture("claude-code.md"));
  const ctx = pollContext<Facts>({
    source: "changelog",
    clock: h.clock,
    fetch: h.fetch,
    deadline: NOW,
    log: h.log,
  });
  await pollChangelog(ctx, parseConfig({ watch: [claude] }));
  assert.equal(h.fetch.calls.length, 0);
  assert.deepEqual(events(h.log), ["changelog.deadline_reached"]);
});

const DAY = 24 * HOUR;
const isoDay = (at: number): string => new Date(at).toISOString().slice(0, 10);
// An entry dated `daysFromNow` days from the harness's start (negative is earlier).
const dated = (id: string, daysFromNow: number, title = `Entry ${id}`, notes = "Release notes.") =>
  `<li id="${id}" data-product="codex"><time>${isoDay(NOW + daysFromNow * DAY)}</time><h3><span>${title}</span><button>Copy</button></h3><article><ul><li>${notes}</li></ul></article></li>`;
const seenAnchors = async (h: Harness): Promise<{ marker: string; day: number }[]> => {
  const stored = await h.state.get("page", "chatgpt");
  const value = stored?.value as {
    marks: Record<string, { seen: { marker: string; day: number }[] }>;
  };
  return value.marks[""]?.seen ?? [];
};

test("dated pages: an entry published two days late is announced once", async () => {
  const h = harness({ watch: [openai] });
  h.serve(OPENAI_PAGE, ul(dated("a", -1)));
  await h.poll();
  h.clock.advance(3 * DAY);
  h.serve(OPENAI_PAGE, ul(dated("g", 3), dated("a", -1)));
  await h.poll();
  h.serve(OPENAI_PAGE, ul(dated("g", 3), dated("late", 1), dated("a", -1)));
  await h.poll();
  assert.deepEqual(h.created(), ["page/chatgpt/a", "page/chatgpt/g", "page/chatgpt/late"]);

  h.serve(OPENAI_PAGE, ul(dated("late", 1), dated("g", 3), dated("a", -1), "<!-- moved -->"));
  await h.poll();
  assert.equal(h.entries.proposals.length, 3);
});

test("dated pages: an entry dated before the window or the first poll is never announced", async () => {
  const h = harness({ watch: [openai], dateWindowDays: 14 });
  h.serve(OPENAI_PAGE, ul(dated("a", -1)));
  await h.poll();
  h.clock.advance(20 * DAY);
  h.serve(OPENAI_PAGE, ul(dated("b", 20), dated("a", -1)));
  await h.poll();
  h.serve(
    OPENAI_PAGE,
    ul(
      dated("b", 20),
      dated("in-window", 10),
      dated("too-old", 4),
      dated("before-first", -3),
      dated("a", -1),
    ),
  );
  await h.poll();
  assert.deepEqual(h.created(), ["page/chatgpt/a", "page/chatgpt/b", "page/chatgpt/in-window"]);

  const fresh = harness({ watch: [openai] });
  fresh.serve(OPENAI_PAGE, ul(dated("a", 0)));
  await fresh.poll();
  fresh.serve(OPENAI_PAGE, ul(dated("a", 0), dated("older", -2)));
  await fresh.poll();
  assert.deepEqual(fresh.created(), ["page/chatgpt/a"]);
});

test("dated pages: the first poll announces only the newest entry", async () => {
  const h = harness({ watch: [openai] });
  h.serve(OPENAI_PAGE, ul(dated("x", 0), dated("y", 0), dated("z", -1)));
  await h.poll();
  assert.deepEqual(h.created(), ["page/chatgpt/x"]);
  h.serve(OPENAI_PAGE, ul(dated("y", 0), dated("x", 0), dated("z", -1)));
  await h.poll();
  assert.equal(h.entries.proposals.length, 1);
});

test("dated pages: an entry whose title and notes change keeps its anchor and is not new again", async () => {
  const h = harness({ watch: [openai] });
  h.serve(OPENAI_PAGE, ul(dated("app", 0, "Codex app 26.1120")));
  await h.poll();
  h.serve(OPENAI_PAGE, ul(dated("app", 0, "Codex app 26.1121 (re-cut)", "Revised notes.")));
  await h.poll();
  assert.deepEqual(keys(h.entries.proposals), ["page/chatgpt/app"]);
});

test("dated pages: the state keeps only the window, however many polls run", async () => {
  const h = harness({ watch: [openai], dateWindowDays: 14 });
  const rows: string[] = [];
  for (let poll = 0; poll < 60; poll++) {
    rows.unshift(dated(`day-${poll}`, poll));
    h.serve(OPENAI_PAGE, ul(...rows));
    await h.poll();
    h.clock.advance(DAY);
  }
  assert.equal(h.created().length, 60);
  const seen = await seenAnchors(h);
  const windowStart = Date.UTC(2026, 11, 1) + 59 * DAY - 14 * DAY;
  assert.equal(seen.length, 15);
  assert.ok(seen.every((anchor) => anchor.day >= windowStart));

  const crowded = harness({ watch: [openai] });
  crowded.serve(
    OPENAI_PAGE,
    ul(...Array.from({ length: 600 }, (_, index) => dated(`n${index}`, 0))),
  );
  await crowded.poll();
  assert.equal((await seenAnchors(crowded)).length, 500);
});
