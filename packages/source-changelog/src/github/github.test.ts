import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import type { GuardedFetch, GuardedFetchInit } from "@tracker/engine";
import { manualClock, memoryBlobs, memorySecrets, memorySourceState } from "@tracker/engine/memory";
import {
  pollContext,
  readContext,
  recordingEntries,
  recordingLogger,
  scriptedLlm,
} from "@tracker/engine/testing";
import { isAppError } from "@tracker/kernel";

import { github, page, parseConfig } from "../config.ts";
import type { ChangelogOptions } from "../config.ts";
import type { Facts } from "../facts.ts";
import { readLatest } from "../latest.ts";
import { pollChangelog } from "../poll.ts";
import { readRelease } from "../read.ts";
import { requestsPerRun } from "./api.ts";
import { changelogSections } from "./collect.ts";

const fixture = (name: string): string =>
  readFileSync(new URL(`../../fixtures/github/${name}`, import.meta.url), "utf8");
const HOUR = 3_600_000;
const START = Date.UTC(2026, 10, 25, 9);
const API = "https://api.github.com/repos";
const GEMINI = "google-gemini/gemini-cli";
const TOKEN = "ghp_test0000000000000000000000000000secret";

const url = {
  releases: (repo: string) => `${API}/${repo}/releases?per_page=20`,
  latest: (repo: string) => `${API}/${repo}/releases/latest`,
  tags: (repo: string) => `${API}/${repo}/tags?per_page=20`,
  file: (repo: string, path = "CHANGELOG.md") => `${API}/${repo}/contents/${path}`,
};

interface Call {
  readonly url: string;
  readonly init: GuardedFetchInit | undefined;
}

// GitHub as far as the collector sees it: resources with ETags that answer 304 to a matching
// `if-none-match`, rate-limit headers, and an optional rate-limited answer.
function fakeGitHub() {
  const resources = new Map<string, { body: string; etag: string }>();
  const calls: Call[] = [];
  let version = 0;
  let limitedUntil: number | null = null;
  let limitedWith: Record<string, string> | null = null;
  let remaining = 4999;
  const rateHeaders = () => ({
    "x-ratelimit-limit": "5000",
    "x-ratelimit-remaining": String(remaining),
    "x-ratelimit-reset": String(Math.floor((START + HOUR) / 1000)),
  });
  const fetch: GuardedFetch = async (target, init) => {
    calls.push({ url: target, init });
    if (limitedWith !== null && target.startsWith(API)) {
      return new Response('{"message":"You have exceeded a secondary rate limit."}', {
        status: 429,
        headers: limitedWith,
      });
    }
    if (limitedUntil !== null && target.startsWith(API)) {
      return new Response('{"message":"API rate limit exceeded for 203.0.113.7."}', {
        status: 403,
        headers: {
          "x-ratelimit-limit": "60",
          "x-ratelimit-remaining": "0",
          "x-ratelimit-reset": String(Math.floor(limitedUntil / 1000)),
        },
      });
    }
    const resource = resources.get(target);
    if (resource === undefined) {
      return new Response(fixture("not-found.json"), { status: 404, headers: rateHeaders() });
    }
    const ifNoneMatch = init?.headers?.["if-none-match"];
    if (ifNoneMatch === resource.etag || ifNoneMatch === "*") {
      return new Response(null, {
        status: 304,
        headers: { ...rateHeaders(), etag: resource.etag },
      });
    }
    return new Response(resource.body, {
      status: 200,
      headers: { ...rateHeaders(), etag: resource.etag },
    });
  };
  return {
    fetch,
    calls,
    set(target: string, body: string | object, etag?: string) {
      const text = typeof body === "string" ? body : JSON.stringify(body);
      if (resources.get(target)?.body === text) return;
      version += 1;
      resources.set(target, { body: text, etag: etag ?? `W/"v${version}"` });
    },
    remove(target: string) {
      resources.delete(target);
    },
    limit(until: number | null) {
      limitedUntil = until;
    },
    limitWith(headers: Record<string, string> | null) {
      limitedWith = headers;
    },
    setRemaining(value: number) {
      remaining = value;
    },
  };
}

type Release = Record<string, unknown> & { tag_name: string; body?: string | null };
const release = (tag: string, at: number, extra: Partial<Release> = {}): Release => ({
  tag_name: tag,
  name: tag,
  body: `Notes for ${tag}.`,
  draft: false,
  prerelease: false,
  published_at: new Date(at).toISOString(),
  ...extra,
});

function harness(
  {
    anonymous = false,
    ...options
  }: Partial<ChangelogOptions> & Pick<ChangelogOptions, "watch"> & { anonymous?: boolean },
  start = START,
) {
  const clock = manualClock(start);
  const gh = fakeGitHub();
  const entries = recordingEntries<Facts>({ source: "changelog", clock });
  const state = memorySourceState(clock)("changelog");
  const blobs = memoryBlobs();
  const secrets = memorySecrets({ GITHUB_TOKEN: TOKEN });
  const config = parseConfig({
    pollEveryMinutes: 5,
    ...(anonymous ? {} : { githubTokenSecret: "GITHUB_TOKEN" }),
    ...options,
  });
  const h = {
    clock,
    gh,
    entries,
    state,
    blobs,
    log: recordingLogger(),
    async poll() {
      h.log = recordingLogger();
      await pollChangelog(
        pollContext<Facts>({
          source: "changelog",
          clock,
          fetch: gh.fetch,
          state,
          blobs,
          secrets,
          entries,
          log: h.log,
        }),
        config,
      );
    },
    created: () => entries.list().map((entry) => entry.key),
    events: () => h.log.records.map((record) => record.event),
  };
  return h;
}

const rejectsWith = (code: string) => (error: unknown) => isAppError(error) && error.code === code;

test("cold start proposes the newest stable release only, linked to its release page", async () => {
  const h = harness({ watch: [github(GEMINI, { label: "Gemini CLI" })] });
  h.gh.set(url.releases(GEMINI), fixture("gemini-cli-releases.json"));
  await h.poll();
  assert.equal(h.entries.proposals.length, 1);
  const [seed] = h.entries.proposals;
  assert.ok(seed !== undefined);
  assert.deepEqual(
    { ...seed, facts: { ...seed.facts, notesRef: "-", notesHash: "-" } },
    {
      key: "github/google-gemini/gemini-cli/v0.71.1",
      url: "https://github.com/google-gemini/gemini-cli/releases/tag/v0.71.1",
      title: "Gemini CLI Release v0.71.1",
      publishedAt: Date.parse("2026-11-24T03:50:24Z"),
      tags: ["google-gemini/gemini-cli"],
      facts: {
        kind: "github",
        repo: "google-gemini/gemini-cli",
        tag: "v0.71.1",
        version: "0.71.1",
        notesRef: "-",
        notesHash: "-",
        seenAt: START,
      },
      origin: { name: "google-gemini/gemini-cli", icon: null },
      figure: "0.71.1",
    },
  );
  const notes = await h.blobs.get(seed.facts.notesRef);
  assert.ok(new TextDecoder().decode(notes ?? new Uint8Array()).startsWith("## What's Changed"));
  assert.equal(h.gh.calls[0]?.init?.headers?.["if-none-match"], undefined);
});

test("a new release is proposed; several at once are proposed oldest first", async () => {
  const repo = "acme/tool";
  const h = harness({ watch: [github(repo)] });
  const base = [release("v1.0.0", START - 2 * HOUR)];
  h.gh.set(url.releases(repo), base);
  await h.poll();
  h.gh.set(url.releases(repo), [release("v1.1.0", START - HOUR), ...base]);
  await h.poll();
  h.gh.set(url.releases(repo), [
    release("v1.3.0", START),
    release("v1.2.0", START),
    release("v1.1.0", START - HOUR),
    ...base,
  ]);
  await h.poll();
  assert.deepEqual(h.created(), [
    "github/acme/tool/v1.0.0",
    "github/acme/tool/v1.1.0",
    "github/acme/tool/v1.2.0",
    "github/acme/tool/v1.3.0",
  ]);
  assert.equal(h.entries.proposals[1]?.title, "tool v1.1.0");
});

test("an unchanged repository is asked conditionally and answered with 304", async () => {
  const h = harness({ watch: [github(GEMINI)] });
  h.gh.set(url.releases(GEMINI), fixture("gemini-cli-releases.json"));
  await h.poll();
  const stored = await h.state.get("github", GEMINI);
  await h.poll();
  assert.equal(h.gh.calls[1]?.init?.headers?.["if-none-match"], 'W/"v1"');
  assert.equal(h.entries.proposals.length, 1);
  assert.deepEqual(await h.state.get("github", GEMINI), stored);
});

test("prereleases count only when the option says so, and are never announced late", async () => {
  const on = harness({ watch: [github(GEMINI, { prereleases: true })] });
  on.gh.set(url.releases(GEMINI), fixture("gemini-cli-releases.json"));
  await on.poll();
  assert.deepEqual(on.created(), [
    "github/google-gemini/gemini-cli/v0.73.0-nightly.20261201.g60f8082b1",
  ]);
  // A version too long to show as a figure shows none, and is not the latest to list.
  assert.equal(on.entries.list()[0]?.figure, null);
  assert.equal(await on.state.get("latest", GEMINI), null);

  const repo = "acme/tool";
  const off = harness({ watch: [github(repo)] });
  const base = [release("v1.0.0", START - HOUR)];
  off.gh.set(url.releases(repo), base);
  await off.poll();
  off.gh.set(url.releases(repo), [release("v1.1.0-rc.1", START, { prerelease: true }), ...base]);
  await off.poll();
  assert.deepEqual(off.created(), ["github/acme/tool/v1.0.0"]);
});

test("Codex: a list of alphas only is completed with the latest stable release", async () => {
  const repo = "openai/codex";
  const h = harness({ watch: [github(repo, { label: "Codex" })] });
  h.gh.set(url.releases(repo), fixture("codex-releases.json"));
  h.gh.set(url.latest(repo), fixture("codex-release-latest.json"));
  await h.poll();
  assert.deepEqual(h.created(), ["github/openai/codex/rust-v0.172.0"]);
  assert.equal(h.entries.proposals[0]?.title, "Codex 0.172.0");
});

test("a tag prefix keeps other components' releases out, and completes with the latest stable one", async () => {
  const repo = "acme/tool";
  const h = harness({ watch: [github(repo, { tagPrefix: "v" })] });
  const daemon = release("daemon-v0.6.1", START - HOUR);
  h.gh.set(url.releases(repo), [
    daemon,
    release("cli-v0.1.0-preview.2", START - 2 * HOUR, { prerelease: true }),
    release("v2.5.1", START - 3 * HOUR),
    release("v2.5.0", START - 4 * HOUR),
  ]);
  await h.poll();
  assert.deepEqual(h.created(), ["github/acme/tool/v2.5.1"]);

  h.gh.set(url.releases(repo), [
    release("daemon-v0.6.2", START),
    daemon,
    release("v2.5.2", START + HOUR),
    release("v2.5.1", START - 3 * HOUR),
  ]);
  h.clock.advance(2 * HOUR);
  await h.poll();
  assert.deepEqual(h.created(), ["github/acme/tool/v2.5.1", "github/acme/tool/v2.5.2"]);

  const only = harness({ watch: [github("acme/other", { tagPrefix: "v" })] });
  only.gh.set(url.releases("acme/other"), [release("daemon-v0.6.1", START - HOUR)]);
  only.gh.set(url.latest("acme/other"), release("v1.0.0", START - 5 * HOUR));
  await only.poll();
  assert.deepEqual(only.created(), ["github/acme/other/v1.0.0"]);
  const none = harness({ watch: [github("acme/none", { tagPrefix: "v" })] });
  none.gh.set(url.releases("acme/none"), [release("daemon-v0.6.1", START - HOUR)]);
  none.gh.set(url.latest("acme/none"), release("daemon-v0.6.1", START - HOUR));
  await none.poll();
  assert.deepEqual(none.created(), []);
});

test("a tag prefix is not bypassed by the tag and changelog fallbacks of an empty release list", async () => {
  const repo = "acme/tool";
  for (const releases of [[], [release("v9.9.9", START - HOUR, { draft: true })]]) {
    const h = harness({ watch: [github(repo, { tagPrefix: "v" })] });
    h.gh.set(url.releases(repo), releases);
    h.gh.set(url.tags(repo), [{ name: "daemon-v0.6.1" }, { name: "v1.0.0" }]);
    h.gh.set(url.file(repo), "## 1.0.0\n\nNotes.\n");
    await h.poll();
    assert.deepEqual(h.created(), []);
    assert.ok(
      h.gh.calls.every((call) => !call.url.includes("/tags") && !call.url.includes("/contents/")),
    );
  }
  const open = harness({ watch: [github(repo)] });
  open.gh.set(url.releases(repo), []);
  open.gh.set(url.tags(repo), [{ name: "daemon-v0.6.1" }]);
  open.gh.set(url.file(repo), "## 0.6.1\n\nNotes.\n");
  await open.poll();
  assert.ok(open.gh.calls.some((call) => call.url === url.tags(repo)));
});

test("a project's release carries the project as its origin and its version as the figure", async () => {
  const repo = "openai/codex";
  const icon = "/assets/icons/openai.png";
  const h = harness({ watch: [github(repo, { label: "Codex", icon })] });
  h.gh.set(url.releases(repo), fixture("codex-releases.json"));
  h.gh.set(url.latest(repo), fixture("codex-release-latest.json"));
  await h.poll();
  const entry = h.entries.list()[0];
  assert.deepEqual([entry?.origin, entry?.figure], [{ name: repo, icon }, "0.172.0"]);
  const latest = await h.state.get("latest", repo);
  assert.equal(latest === null ? null : readLatest(latest.value).figure, "0.172.0");
});

test("a draft is ignored until it is published", async () => {
  const repo = "acme/tool";
  const h = harness({ watch: [github(repo)] });
  const base = [release("v1.0.0", START - HOUR)];
  h.gh.set(url.releases(repo), base);
  await h.poll();
  h.gh.set(url.releases(repo), [
    release("v1.1.0", START, { draft: true, published_at: null }),
    ...base,
  ]);
  await h.poll();
  assert.deepEqual(h.created(), ["github/acme/tool/v1.0.0"]);
  h.gh.set(url.releases(repo), [release("v1.1.0", START), ...base]);
  await h.poll();
  assert.deepEqual(h.created(), ["github/acme/tool/v1.0.0", "github/acme/tool/v1.1.0"]);
});

test("an edited release is revised at or above the threshold and not below it", async () => {
  const repo = "acme/tool";
  const h = harness({ watch: [github(repo)], minRevisionChars: 200 });
  h.gh.set(url.releases(repo), [release("v1.0.0", START - HOUR)]);
  await h.poll();
  h.gh.set(url.releases(repo), [
    release("v1.0.0", START - HOUR, { body: `Notes for v1.0.0. ${"a".repeat(100)}` }),
  ]);
  await h.poll();
  assert.equal(h.entries.revisions.length, 0);
  h.gh.set(url.releases(repo), [
    release("v1.0.0", START - HOUR, { body: `Notes for v1.0.0. ${"b".repeat(300)}` }),
  ]);
  await h.poll();
  assert.deepEqual(
    h.entries.revisions.map((revision) => [
      revision.key,
      revision.accepted,
      revision.change.facts?.seenAt,
    ]),
    [["github/acme/tool/v1.0.0", true, START]],
  );
});

test("a busy entry keeps the ETag, so the next poll asks again and revises", async () => {
  const repo = "acme/tool";
  const h = harness({ watch: [github(repo)] });
  h.gh.set(url.releases(repo), [release("v1.0.0", START - HOUR)]);
  await h.poll();
  h.entries.setBusy("github/acme/tool/v1.0.0");
  h.gh.set(url.releases(repo), [release("v1.0.0", START - HOUR, { body: "x".repeat(400) })]);
  await h.poll();
  h.entries.setBusy("github/acme/tool/v1.0.0", false);
  await h.poll();
  assert.deepEqual(
    h.entries.revisions.map((revision) => revision.accepted),
    [false, true],
  );
});

test("a rate limit pauses GitHub until it resets, without failing, while pages carry on", async () => {
  const PAGE = "https://tool.example.com/changes.md";
  const repos = ["acme/one", "acme/two"];
  const h = harness({
    watch: [page("tool", { label: "Tool", pageUrl: PAGE }), ...repos.map((repo) => github(repo))],
  });
  h.gh.set(PAGE, "**1.0.0**\n\nNovember 25, 2026\n\nFirst.\n");
  for (const repo of repos) h.gh.set(url.releases(repo), [release("v1.0.0", START - HOUR)]);
  const reset = START + 0.75 * HOUR;
  h.gh.limit(reset);
  await h.poll();
  assert.deepEqual(h.created(), ["page/tool/1.0.0"]);
  assert.ok(h.events().includes("github.rate_limited"));
  assert.deepEqual((await h.state.get("github-run", "run"))?.value, {
    until: reset,
    next: "acme/one",
  });

  h.gh.limit(null);
  const before = h.gh.calls.length;
  h.clock.advance(0.5 * HOUR);
  await h.poll();
  assert.equal(h.gh.calls.length - before, 1, "only the page is fetched while GitHub is paused");
  assert.ok(h.events().includes("github.paused"));

  h.clock.advance(0.5 * HOUR);
  await h.poll();
  assert.deepEqual(h.created(), [
    "page/tool/1.0.0",
    "github/acme/one/v1.0.0",
    "github/acme/two/v1.0.0",
  ]);
});

test("the remaining allowance falling below a quarter pauses GitHub after this answer", async () => {
  const h = harness({ watch: [github("acme/one"), github("acme/two")] });
  for (const repo of ["acme/one", "acme/two"])
    h.gh.set(url.releases(repo), [release("v1.0.0", START)]);
  h.gh.setRemaining(1000);
  await h.poll();
  assert.deepEqual(h.created(), ["github/acme/one/v1.0.0"]);
  assert.deepEqual((await h.state.get("github-run", "run"))?.value, {
    until: START + HOUR,
    next: "acme/two",
  });
});

test("a pause GitHub asks for is stored as whole milliseconds within an hour, and lifts", async () => {
  const MINUTE = 60_000;
  for (const [headers, until] of [
    [{ "retry-after": "100.0005" }, START + 100_001],
    [{ "retry-after": "100.0000001" }, START + 100_001],
    [{ "retry-after": "1e13" }, START + HOUR],
    [{ "retry-after": "1e309" }, START + HOUR],
    [{ "x-ratelimit-reset": "1e309" }, START + HOUR],
    [
      { "retry-after": "-1e309", "x-ratelimit-reset": String((START + 30 * MINUTE) / 1000) },
      START + 30 * MINUTE,
    ],
    [{ "retry-after": "-1e309" }, START + 15 * MINUTE],
    [
      { "retry-after": "Infinity", "x-ratelimit-reset": String((START + 2 * MINUTE) / 1000) },
      START + 2 * MINUTE,
    ],
    [{ "retry-after": "-5" }, START + MINUTE],
    [
      { "x-ratelimit-reset": String((START + 30 * MINUTE) / 1000 + 0.25) },
      START + 30 * MINUTE + 250,
    ],
    [{ "x-ratelimit-reset": "1e306" }, START + HOUR],
  ] as const) {
    const h = harness({ watch: [github("acme/one")] });
    h.gh.set(url.releases("acme/one"), [release("v1.0.0", START)]);
    h.gh.limitWith(headers);
    await h.poll();
    assert.deepEqual((await h.state.get("github-run", "run"))?.value, {
      until,
      next: "acme/one",
    });

    h.gh.limitWith(null);
    h.clock.advance(HOUR);
    await h.poll();
    assert.deepEqual(h.created(), ["github/acme/one/v1.0.0"], JSON.stringify(headers));
  }
});

test("an ETag the repository state cannot hold is dropped, and the repository is still polled", async () => {
  for (const etag of ["", "*", "v1", `"${"x".repeat(600)}"`]) {
    const h = harness({ watch: [github("acme/one")] });
    h.gh.set(url.releases("acme/one"), [release("v1.0.0", START)], etag);
    await h.poll();
    const stored = (await h.state.get("github", "acme/one"))?.value as {
      validators: Record<string, unknown>;
    };
    assert.equal(stored.validators["releases"], null);

    h.gh.set(
      url.releases("acme/one"),
      [release("v1.1.0", START + HOUR), release("v1.0.0", START)],
      etag,
    );
    h.clock.advance(HOUR);
    await h.poll();
    assert.deepEqual(h.created(), ["github/acme/one/v1.0.0", "github/acme/one/v1.1.0"]);
  }
});

test("a stored ETag that is not an entity tag is not sent back, so the repository is read again", async () => {
  for (const bad of ["*", "v1", 'W/"open']) {
    const h = harness({ watch: [github("acme/one")] });
    h.gh.set(url.releases("acme/one"), [release("v1.0.0", START)]);
    await h.poll();
    const row = await h.state.get("github", "acme/one");
    const stored = row?.value as { validators: Record<string, unknown> };
    await h.state.put(
      "github",
      "acme/one",
      { ...stored, validators: { ...stored.validators, releases: bad } },
      { ifVersion: row?.version ?? 0 },
    );

    h.gh.set(
      url.releases("acme/one"),
      [release("v1.1.0", START + HOUR), release("v1.0.0", START)],
      'W/"fresh"',
    );
    h.clock.advance(HOUR);
    const before = h.gh.calls.length;
    await h.poll();
    const asked = h.gh.calls.slice(before).find((call) => call.url === url.releases("acme/one"));
    assert.equal(asked?.init?.headers?.["if-none-match"], undefined, bad);
    assert.deepEqual(h.created(), ["github/acme/one/v1.0.0", "github/acme/one/v1.1.0"]);
    const next = (await h.state.get("github", "acme/one"))?.value as {
      validators: Record<string, unknown>;
    };
    assert.equal(next.validators["releases"], 'W/"fresh"');
  }
});

test("each run spends only its share of requests, and the next run starts where it stopped", async () => {
  assert.equal(requestsPerRun(false, 30), 15);
  assert.equal(requestsPerRun(false, 5), 2);
  assert.equal(requestsPerRun(false, 1440), 30);
  assert.equal(requestsPerRun(true, 1440), 300);
  assert.equal(requestsPerRun(true, 5), 208);
  const repos = ["acme/a", "acme/b", "acme/c"];
  const h = harness({ watch: repos.map((repo) => github(repo)), anonymous: true });
  for (const repo of repos) h.gh.set(url.releases(repo), [release("v1.0.0", START)]);
  await h.poll();
  assert.deepEqual(h.created(), ["github/acme/a/v1.0.0", "github/acme/b/v1.0.0"]);
  assert.ok(h.events().includes("github.share_spent"));
  await h.poll();
  assert.deepEqual(
    h.gh.calls.slice(2).map((call) => call.url),
    [url.releases("acme/c"), url.releases("acme/a")],
  );
  assert.equal(h.created().length, 3);
});

test("a repository that needs more requests than a run's share still completes", async () => {
  const empty = "acme/untagged";
  const normal = "acme/normal";
  const h = harness({ watch: [github(empty), github(normal)], anonymous: true });
  h.gh.set(url.releases(empty), []);
  h.gh.set(url.tags(empty), [{ name: "v1.0.0" }]);
  h.gh.set(url.file(empty), "## 1.0.0 (2026-11-25)\n\n- One.\n");
  h.gh.set(url.releases(normal), [release("v2.0.0", START)]);
  for (let run = 0; run < 3; run++) await h.poll();
  assert.deepEqual(h.created(), ["github/acme/untagged/v1.0.0", "github/acme/normal/v2.0.0"]);
  assert.notEqual(await h.state.get("github", empty), null);
  assert.notEqual(await h.state.get("github", normal), null);
});

test("a tag whose changelog section arrives later is revised whatever its length", async () => {
  const repo = "acme/tagged";
  const h = harness({ watch: [github(repo, { strategy: "tags" })] });
  h.gh.set(url.tags(repo), [{ name: "v1.0.0" }]);
  h.gh.set(url.file(repo), "# Changelog\n");
  await h.poll();
  h.gh.set(url.tags(repo), [{ name: "v1.1.0" }, { name: "v1.0.0" }]);
  await h.poll();
  assert.deepEqual(h.created(), ["github/acme/tagged/v1.1.0"]);
  h.gh.set(url.file(repo), "# Changelog\n\n## 1.1.0\n\n- Adds a short flag.\n");
  await h.poll();
  assert.deepEqual(
    h.entries.revisions.map((revision) => [revision.key, revision.accepted]),
    [["github/acme/tagged/v1.1.0", true]],
  );
});

test("a missing repository fails by name while a healthy one is polled", async () => {
  const h = harness({
    watch: [github("fang2hou/this-repository-does-not-exist-404"), github(GEMINI)],
  });
  h.gh.set(url.releases(GEMINI), fixture("gemini-cli-releases.json"));
  await assert.rejects(h.poll(), (error) => {
    assert.ok(isAppError(error));
    assert.equal(error.code, "not_found");
    assert.deepEqual(error.details?.["products"], ["fang2hou/this-repository-does-not-exist-404"]);
    return true;
  });
  assert.deepEqual(h.created(), ["github/google-gemini/gemini-cli/v0.71.1"]);
});

test("tags strategy: each tag takes its section of the changelog file", async () => {
  const repo = "anthropics/claude-code";
  const h = harness({ watch: [github(repo, { label: "Claude Code", strategy: "tags" })] });
  const tags = JSON.parse(fixture("claude-code-tags.json")) as { name: string }[];
  const changelog = fixture("claude-code-CHANGELOG.md");
  h.gh.set(url.tags(repo), tags);
  h.gh.set(url.file(repo), changelog);
  await h.poll();
  assert.deepEqual(h.created(), [], "tags are undated, so a first look announces nothing");

  const next = changelog.replace(
    "# Changelog\n\n",
    "# Changelog\n\n## 2.1.334\n\n- Added `/rewind` to undo a turn\n\n",
  );
  h.gh.set(url.tags(repo), [{ name: "v2.1.334" }, ...tags]);
  h.gh.set(url.file(repo), next);
  await h.poll();
  assert.deepEqual(h.created(), ["github/anthropics/claude-code/v2.1.334"]);
  const [seed] = h.entries.proposals;
  assert.equal(seed?.title, "Claude Code v2.1.334");
  assert.equal(seed.url, "https://github.com/anthropics/claude-code/releases/tag/v2.1.334");
  const notes = await h.blobs.get(seed.facts.notesRef);
  assert.equal(
    new TextDecoder().decode(notes ?? new Uint8Array()),
    "- Added `/rewind` to undo a turn",
  );
  assert.equal(
    h.gh.calls.find((call) => call.url === url.file(repo))?.init?.headers?.accept,
    "application/vnd.github.raw+json",
  );

  const calls = h.gh.calls.length;
  await h.poll();
  assert.deepEqual(
    h.gh.calls.slice(calls).map((call) => call.init?.headers?.["if-none-match"]),
    ['W/"v3"', 'W/"v4"'],
  );
  assert.equal(h.entries.proposals.length, 1);
});

test("changelog strategy: each version section of the file is a release", async () => {
  const repo = "acme/lib";
  const h = harness({
    watch: [github(repo, { strategy: "changelog", changelogPath: "docs/CHANGES.md" })],
  });
  const file =
    "# Changes\n\n## [1.1.0] - 2026-11-20\n\n- Old.\n\n## [1.0.0] - 2026-11-01\n\n- Older.\n";
  h.gh.set(url.file(repo, "docs/CHANGES.md"), file);
  await h.poll();
  assert.deepEqual(h.created(), ["github/acme/lib/1.1.0"]);
  h.gh.set(
    url.file(repo, "docs/CHANGES.md"),
    file.replace(
      "# Changes\n\n",
      "# Changes\n\n## [1.2.0-beta.1] - 2026-11-24\n\n- Beta.\n\n## [1.1.1] - 2026-11-25\n\n- Fix.\n\n",
    ),
  );
  await h.poll();
  assert.deepEqual(h.created(), ["github/acme/lib/1.1.0", "github/acme/lib/1.1.1"]);
  assert.equal(
    h.entries.proposals[1]?.url,
    "https://github.com/acme/lib/blob/HEAD/docs/CHANGES.md",
  );
  assert.equal(h.entries.proposals[1]?.publishedAt, Date.UTC(2026, 10, 25));

  const missing = harness({ watch: [github("acme/none", { strategy: "changelog" })] });
  await assert.rejects(missing.poll(), rejectsWith("not_found"));
});

test("releases strategy falls back to tags and the changelog file when there are no releases", async () => {
  const repo = "acme/tagged";
  const h = harness({ watch: [github(repo)] });
  h.gh.set(url.releases(repo), []);
  h.gh.set(url.tags(repo), [{ name: "v2.0.0" }]);
  h.gh.set(url.file(repo), "# Changelog\n\n## 2.0.0 (2026-11-25)\n\n- Two.\n");
  await h.poll();
  assert.deepEqual(h.created(), ["github/acme/tagged/v2.0.0"]);
  await h.poll();
  assert.equal(
    h.gh.calls.at(-3)?.init?.headers?.["if-none-match"],
    undefined,
    "an empty release list keeps no ETag, so a first release is noticed",
  );
});

test("the token is sent only as a header with redirects refused, and never logged", async () => {
  const h = harness({ watch: [github(GEMINI), github("acme/missing")] });
  h.gh.set(url.releases(GEMINI), fixture("gemini-cli-releases.json"));
  const error = await h.poll().then(
    () => null,
    (thrown: unknown) => thrown,
  );
  for (const call of h.gh.calls) {
    assert.equal(call.init?.headers?.["authorization"], `Bearer ${TOKEN}`);
    assert.equal(call.init?.redirect, "error");
    assert.ok(!call.url.includes(TOKEN));
  }
  assert.ok(isAppError(error));
  const everything = JSON.stringify([
    h.log.records,
    error.message,
    error.details,
    String(error.cause),
  ]);
  assert.ok(!everything.includes(TOKEN));
  assert.ok(!everything.includes("ghp_"));

  const anonymous = harness({ watch: [github(GEMINI)], anonymous: true });
  anonymous.gh.set(url.releases(GEMINI), fixture("gemini-cli-releases.json"));
  await anonymous.poll();
  assert.equal(anonymous.gh.calls[0]?.init?.headers?.["authorization"], undefined);
  assert.equal(anonymous.gh.calls[0]?.init?.redirect, "follow");

  const unset = harness({ watch: [github(GEMINI)], githubTokenSecret: "MISSING" });
  await assert.rejects(unset.poll(), rejectsWith("secret_missing"));
});

test("a GitHub release reads like any release and links to its release page", async () => {
  const h = harness({ watch: [github(GEMINI, { label: "Gemini CLI" })] });
  h.gh.set(url.releases(GEMINI), fixture("gemini-cli-releases.json"));
  await h.poll();
  const [entry] = h.entries.list();
  assert.ok(entry !== undefined);
  const config = parseConfig({ watch: [github(GEMINI, { label: "Gemini CLI" })] });
  const llm = scriptedLlm().answer("deep", {
    summary: "Gemini CLI 0.71.1 patches the 0.71.0 release.",
    points: [
      {
        category: "fix",
        protected: false,
        text: "Cherry-picks a fix into 0.71.1.",
        implication: null,
      },
    ],
    impact: 1,
  });
  const result = await readRelease(readContext({ blobs: h.blobs, llm }), config, entry);
  assert.ok(result.kind === "document");
  assert.equal(
    result.document.links.source,
    "https://github.com/google-gemini/gemini-cli/releases/tag/v0.71.1",
  );
  assert.equal(result.document.headline, "Gemini CLI Release v0.71.1");
  assert.ok(llm.requests[0]?.prompt.includes('"product":"Gemini CLI"'));
});

test("Orca 1.4.312: a nothing answer to its real notes is asked again, and kept when contradicted", async () => {
  // Production read this release once and stored the model's nothing answer, so it was never
  // listed; a replay of the same prompt answered with eight points.
  const repo = "stablyai/orca";
  const orca = JSON.parse(fixture("orca-release-v1.4.312.json")) as Release;
  const h = harness({ watch: [github(repo)] }, Date.parse("2026-12-16T13:47:49Z"));
  h.gh.set(url.releases(repo), [orca]);
  await h.poll();
  const [entry] = h.entries.list();
  assert.equal(entry?.key, "github/stablyai/orca/v1.4.312");
  assert.ok(entry !== undefined);
  // The notes production stored and read, before the release was edited upstream.
  assert.equal(
    entry.facts.notesHash,
    "7592235d87b2419e89a3c6c6b70adc036a5503266bfd06fa597e4ad950c7a12e",
  );
  const config = parseConfig({ watch: [github(repo)] });
  const llm = scriptedLlm()
    .answer("deep", { summary: "Nothing.", points: [], impact: 0 }, { model: "test/first" })
    .answer(
      "deep",
      {
        summary: "Type `/usage` in a Claude or Antigravity chat to see its remaining quota.",
        points: [
          {
            category: "new",
            protected: false,
            text: "Type `/usage` in a Claude or Antigravity chat to see its account and remaining quota.",
            implication: null,
          },
        ],
        impact: 2,
      },
      { model: "test/second" },
    );
  const result = await readRelease(readContext({ blobs: h.blobs, llm }), config, entry);
  assert.equal(result.kind, "document");
  assert.equal(llm.requests.length, 2);
  assert.ok(llm.requests[0]?.prompt.includes("Try out the App rail and Activity Center"));
});

test("Orca: a row written before earlier releases were kept is filled in from the known tags, with no request", async () => {
  const repo = "stablyai/orca";
  const h = harness({ watch: [github(repo)] });
  h.gh.set(url.releases(repo), [release("v1.4.312", START)], 'W/"same"');
  await h.state.put("github", repo, {
    validators: { releases: 'W/"same"', tags: null, file: null },
    tags: [],
    known: ["v1.4.312", "v1.4.311", "android-v0.0.78", "v1.4.310"],
  });
  const legacy = {
    figure: "1.4.312",
    publishedAt: 1797428141000,
    seenAt: 1797428869663,
    key: "github/stablyai/orca/v1.4.312",
  };
  await h.state.put("latest", repo, legacy);
  for (const [tag, at] of [
    ["v1.4.311", 1797375043000],
    ["v1.4.310", 1797257193000],
  ] as const) {
    await h.entries.propose({
      key: `github/stablyai/orca/${tag}`,
      url: `https://github.com/${repo}/releases/tag/${tag}`,
      title: `orca ${tag}`,
      publishedAt: at,
      tags: [repo],
      facts: {} as Facts,
      origin: { name: repo, icon: null },
      figure: tag.slice(1),
    });
  }
  await h.poll();
  assert.equal(h.gh.calls.length, 1);
  assert.equal(h.gh.calls[0]?.init?.headers?.["if-none-match"], 'W/"same"');
  assert.deepEqual(h.events(), ["changelog.latest_healed", "github.unchanged"]);
  assert.deepEqual(
    readLatest((await h.state.get("latest", repo))?.value).earlier?.map((one) => one.figure),
    ["1.4.311", "1.4.310"],
  );
});

test("a tag without notes is nothing, without asking the model", async () => {
  const repo = "acme/tagged";
  const h = harness({ watch: [github(repo, { strategy: "tags" })] });
  h.gh.set(url.tags(repo), [{ name: "v1.0.0" }]);
  await h.poll();
  h.gh.set(url.tags(repo), [{ name: "v1.1.0" }, { name: "v1.0.0" }]);
  await h.poll();
  const [entry] = h.entries.list();
  assert.ok(entry !== undefined);
  const llm = scriptedLlm();
  const config = parseConfig({ watch: [github(repo, { strategy: "tags" })] });
  const result = await readRelease(readContext({ blobs: h.blobs, llm }), config, entry);
  assert.deepEqual(
    [result.kind, result.kind === "nothing" ? result.reason : null, result.model],
    ["nothing", "no_release_notes", "none"],
  );
  assert.equal(llm.requests.length, 0);
});

test("changelog sections read versions, dates and notes from headings", () => {
  assert.deepEqual(
    changelogSections("# Changelog\n\n## [v1.2.0] - 2026-11-30\n\n- A.\n\n### 1.1.0\n\nB.\n"),
    [
      { version: "1.2.0", notes: "- A.", publishedAt: Date.UTC(2026, 10, 30) },
      { version: "1.1.0", notes: "B.", publishedAt: null },
    ],
  );
  assert.equal(changelogSections(fixture("claude-code-CHANGELOG.md")).length, 4);
});

test("configuration: one line per repository, validated", () => {
  assert.deepEqual(github("OpenAI/Codex"), {
    kind: "github",
    repo: "openai/codex",
    label: "Codex",
    strategy: "releases",
    prereleases: false,
    tagPrefix: "",
    changelogPath: "CHANGELOG.md",
    icon: null,
  });
  assert.equal(github("a/b", { icon: "/assets/icons/b.png" }).icon, "/assets/icons/b.png");
  for (const watch of [
    github("a/b", { icon: "https://example.com/b.png" }),
    github("a/b", { icon: "//example.com/b.png" }),
    github("not-a-repo"),
    github("a/.."),
    github("a/b", { changelogPath: "../etc/passwd" }),
    github("a/b", { strategy: "rss" as "tags" }),
    github("a/b", { tagPrefix: "v/" }),
    github("a/b", { tagPrefix: "v", strategy: "tags" }),
    github("a/b", { tagPrefix: "v", strategy: "changelog" }),
  ]) {
    assert.throws(
      () => parseConfig({ watch: [watch] }),
      (error) => isAppError(error) && error.code === "invalid_config",
    );
  }
  assert.throws(
    () => parseConfig({ watch: [github("a/b"), github("A/B")] }),
    (error) => isAppError(error) && error.code === "invalid_config",
  );
});
