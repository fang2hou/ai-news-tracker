import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { AppError } from "@tracker/kernel";

import type { Digest, DigestInput, DigestOutcome, DigestSchedule } from "../digest.ts";
import type { Output } from "../output.ts";
import { fakeHash } from "../testing/rows.ts";
import { DRAFT_STEPS } from "./digest.ts";
import { HOUR, MINUTE, harness, hang, notify, testOutput, testSource } from "./harness.ts";
import type { Harness, TestOutput, TestSource } from "./harness.ts";

// 2026-01-01T08:00:00Z: the deployment runs in UTC, so the window of 2026-01-02 runs from 07:30
// on 2026-01-01 to 07:30 on 2026-01-02 and the issue comes out at 08:00.
const START = Date.parse("2026-01-01T08:00:00Z");
const CLOSE = Date.parse("2026-01-02T07:30:00Z");
const PUBLISH = Date.parse("2026-01-02T08:00:00Z");
const ISSUE = "daily:2026-01-02";

const SCHEDULE: DigestSchedule = {
  every: "day",
  closesAt: "07:30",
  writeAfterMinutes: 0,
  publishAfterMinutes: 30,
  staleAfterHours: 4,
};

type Answer = "issue" | "nothing" | "hang" | "stray" | "draft" | AppError;

interface TestDraft {
  readonly steps: number;
  readonly first: string;
  readonly evidence: readonly { readonly source: string; readonly ref: string }[];
  readonly texts: readonly (string | null)[];
}

interface TestDigest extends Digest {
  readonly inputs: DigestInput[];
  answers: Answer[];
}

function testDigest(options: { readonly to?: string } = {}): TestDigest {
  const digest: TestDigest = {
    id: "daily",
    title: { en: "Daily", ja: "日報", "zh-CN": "日报" },
    schedule: SCHEDULE,
    ...(options.to === undefined ? {} : { to: options.to }),
    inputs: [],
    answers: [],
    async write(ctx, input): Promise<DigestOutcome> {
      digest.inputs.push(input);
      const answer = digest.answers.length > 1 ? digest.answers.shift() : digest.answers[0];
      if (answer === "hang") return hang();
      if (answer instanceof AppError) throw answer;
      if (answer === "nothing") return { kind: "nothing", reason: "quiet" };
      const kept = input.draft as TestDraft | null;
      if (answer === "draft") {
        // A later step works from what the first kept, as a writer in steps does.
        const evidence =
          kept?.evidence ??
          input.items.flatMap((item) =>
            item.evidenceRef === null ? [] : [{ source: item.entry.source, ref: item.evidenceRef }],
          );
        const originals = await Promise.all(
          evidence.map((one) => ctx.original(one.source, one.ref)),
        );
        return {
          kind: "draft",
          draft: {
            steps: (kept?.steps ?? 0) + 1,
            first: kept?.first ?? input.items[0]?.entry.id ?? "",
            evidence,
            texts: originals.map((original) => original?.text ?? null),
          } satisfies TestDraft,
        };
      }
      const first = kept?.first ?? input.items[0]?.entry.id ?? "";
      const entry = answer === "stray" ? fakeHash("elsewhere") : first;
      return {
        kind: "issue",
        body: {
          headline: `${input.items.length} items in ${ctx.locale.id}`,
          lede: null,
          sections: [
            {
              heading: "Tools",
              paragraphs: [{ text: "What changed.", refs: [{ entry, label: "First" }] }],
            },
          ],
        },
        inputHash: fakeHash("input"),
        promptHash: fakeHash("prompt"),
        model: "test/model",
        evidenceRef: null,
        usage: { inputTokens: 100, outputTokens: 50 },
      };
    },
  };
  return digest;
}

interface Run {
  readonly h: Harness;
  readonly source: TestSource;
  readonly news: TestOutput;
  readonly digest: TestDigest;
}

// Two entries listed in the window, one notified and sent, then the clock just before 07:30.
async function run(
  options: { readonly to?: string | null; readonly maintainer?: TestOutput } = {},
): Promise<Run> {
  const source = testSource("alpha");
  const news = testOutput("news");
  const to = options.to === null ? undefined : (options.to ?? "news");
  const digest = testDigest(to === undefined ? {} : { to });
  const h = harness(
    {
      sources: [source],
      outputs: { news },
      routes: [{ from: "alpha", to: "news", minTier: 2, expiresAfterHours: 24 }],
      digests: [digest],
      ...(options.maintainer === undefined ? {} : { maintainer: options.maintainer }),
    },
    { start: START },
  );
  source.publish("big").answer("big", notify(3)).publish("small");
  await h.minutes(10);
  h.clock.set(CLOSE - MINUTE);
  digest.answers = ["issue"];
  return { h, source, news, digest };
}

async function issue(h: Harness) {
  const found = await h.store.getIssue(ISSUE);
  assert.ok(found);
  return found;
}

describe("digests", () => {
  test("an issue is written when its window closes and sent once when it comes out", async () => {
    const { h, news, digest } = await run();
    await h.minutes(1);
    assert.equal(digest.inputs.length, 1);
    const [input] = digest.inputs;
    assert.deepStrictEqual(input?.window, {
      key: "2026-01-02",
      windowStart: Date.parse("2026-01-01T07:30:00Z"),
      windowEnd: CLOSE,
    });
    assert.deepStrictEqual(
      input?.items.map((item) => [item.entry.key, item.entry.tier, item.delivered]),
      [
        ["small", null, false],
        ["big", 3, true],
      ],
    );
    const written = await issue(h);
    assert.equal(written.state, "written");
    assert.equal(written.sendState, "pending");
    assert.equal(written.itemCount, 2);
    assert.equal(news.issues.length, 0);

    await h.minutes(30);
    assert.equal(news.issues.length, 1);
    const [message] = news.issues;
    assert.equal(message?.url, "https://news.example.com/d/daily/2026-01-02");
    assert.equal(message?.digest.title, "Daily");
    assert.match(
      message?.sections[0]?.paragraphs[0]?.links[0]?.url ?? "",
      /^https:\/\/news\.example\.com\/e\/[0-9a-f]{64}$/u,
    );
    const sent = await issue(h);
    assert.equal(sent.sendState, "sent");
    assert.equal(sent.providerMessageId, "news-2");
    assert.equal(sent.wakeAt, null);

    await h.minutes(120);
    await h.engine.handle({ kind: "digest", digest: "daily", period: "2026-01-02" });
    assert.equal(digest.inputs.length, 1);
    assert.equal(news.issues.length, 1);
    assert.equal(h.clock.now() >= PUBLISH, true);
  });

  test("a repeated tick or a replayed job writes and sends nothing twice", async () => {
    const { h, news, digest } = await run();
    h.clock.set(PUBLISH);
    await h.tick();
    await h.tick();
    await h.drain();
    const job = { kind: "digest", digest: "daily", period: "2026-01-02" } as const;
    await h.engine.handle(job);
    await h.engine.handle(job);
    await h.tick();
    await h.drain();
    assert.equal(digest.inputs.length, 1);
    assert.equal(news.issues.length, 1);
  });

  test("a window with no listed entry is skipped without a model call or a send", async () => {
    const { h, news, digest } = await run();
    h.clock.set(CLOSE + 24 * HOUR - MINUTE);
    await h.minutes(60);
    const quiet = await h.store.getIssue("daily:2026-01-03");
    assert.equal(quiet?.state, "skipped");
    assert.equal(quiet?.skippedReason, "empty_window");
    assert.equal(digest.inputs.length, 0);
    assert.equal(news.issues.length, 0);
  });

  test("a quiet window the writer finds nothing in is skipped and nothing is sent", async () => {
    const { h, news, digest } = await run();
    digest.answers = ["nothing"];
    await h.minutes(60);
    const skipped = await issue(h);
    assert.equal(skipped.state, "skipped");
    assert.equal(skipped.skippedReason, "quiet");
    assert.equal(skipped.body, null);
    assert.equal(news.issues.length, 0);
    assert.deepStrictEqual(
      await h.store.listIssues({ digest: "daily", now: h.clock.now(), limit: 5 }),
      [],
    );
  });

  test("a retryable failure is retried after the backoff and the incident clears", async () => {
    const { h, news, digest } = await run();
    digest.answers = [new AppError("upstream_unavailable", "down"), "issue"];
    await h.minutes(1);
    assert.equal((await issue(h)).state, "queued");
    assert.equal((await h.store.listOpenIncidents())[0]?.stage, "digest");
    await h.minutes(2);
    assert.equal(digest.inputs.length, 2);
    assert.equal((await issue(h)).state, "written");
    assert.deepStrictEqual(await h.store.listOpenIncidents(), []);
    await h.minutes(30);
    assert.equal(news.issues.length, 1);
  });

  test("a permanent failure settles the issue as failed and opens an incident", async () => {
    const maintainer = testOutput("maintainer");
    const { h, news, digest } = await run({ maintainer });
    digest.answers = [new AppError("invalid_config", "bad")];
    await h.minutes(60);
    const failed = await issue(h);
    assert.equal(failed.state, "failed");
    assert.equal(failed.lastErrorCode, "invalid_config");
    assert.equal(digest.inputs.length, 1);
    assert.equal(news.issues.length, 0);
    const [incident] = await h.store.listOpenIncidents();
    assert.deepStrictEqual([incident?.subject, incident?.stage], ["daily", "digest"]);
    // Open for thirty minutes, so the tick announced it.
    assert.equal(maintainer.notices[0]?.title, "Writing the digest daily is failing");
  });

  test("a writer that dies is replaced once its lease ends, up to the attempt limit", async () => {
    const { h, digest } = await run();
    digest.answers = ["hang"];
    await h.minutes(1);
    assert.equal((await issue(h)).state, "writing");
    await h.minutes(15);
    assert.equal(digest.inputs.length, 2);
    await h.minutes(45);
    const failed = await issue(h);
    assert.equal(failed.state, "failed");
    assert.equal(failed.lastErrorCode, "timeout");
    assert.equal(digest.inputs.length, 3);
  });

  test("an AI pause holds the issue without using an attempt", async () => {
    const { h, digest } = await run();
    h.platform.paused.ai = true;
    await h.minutes(20);
    assert.equal(digest.inputs.length, 0);
    assert.equal((await issue(h)).attempts, 0);
    h.platform.paused.ai = false;
    await h.minutes(11);
    assert.equal((await issue(h)).state, "written");
  });

  test("an issue that links an entry outside its window is refused", async () => {
    const { h, digest } = await run();
    digest.answers = ["stray"];
    await h.minutes(1);
    const failed = await issue(h);
    assert.equal(failed.state, "failed");
    assert.equal(failed.lastErrorCode, "internal");
  });

  test("an ambiguous send is never retried and opens the output's incident", async () => {
    const { h, news } = await run();
    news.failNext(new AppError("outcome_unknown", "lost"));
    await h.minutes(90);
    assert.equal(news.issues.length, 1);
    const unknown = await issue(h);
    assert.equal(unknown.sendState, "unknown");
    assert.equal(unknown.wakeAt, null);
    const [incident] = await h.store.listOpenIncidents();
    assert.deepStrictEqual([incident?.subject, incident?.stage], ["news", "deliver"]);
  });

  test("a retryable send is tried again and sent once", async () => {
    const { h, news } = await run();
    news.failNext(new AppError("rate_limited", "slow down"));
    await h.minutes(35);
    assert.equal(news.issues.length, 2);
    const sent = await issue(h);
    assert.equal(sent.sendState, "sent");
    assert.equal(sent.sendAttempts, 2);
  });

  test("a send that hangs is settled unknown after the send lease, never sent again", async () => {
    const { h, news } = await run();
    news.failNext("hang");
    await h.minutes(40);
    assert.equal(news.issues.length, 1);
    assert.equal((await issue(h)).sendState, "unknown");
  });

  test("an issue held back past its stale time is not sent", async () => {
    const { h, news } = await run();
    h.platform.paused.notifications = true;
    await h.minutes(4 * 60 + 5);
    h.platform.paused.notifications = false;
    await h.minutes(5);
    assert.equal(news.issues.length, 0);
    const expired = await issue(h);
    assert.equal(expired.state, "written");
    assert.equal(expired.sendState, "expired");
  });

  test("a writer that returns drafts is called again in a new lease with each draft", async () => {
    const { h, digest, news } = await run();
    digest.answers = ["draft", "draft", "issue"];
    await h.minutes(1);
    assert.deepStrictEqual(
      digest.inputs.map((input) => {
        const draft = input.draft as TestDraft | null;
        return draft === null ? null : { steps: draft.steps, texts: draft.texts };
      }),
      [
        null,
        { steps: 1, texts: ["Title small", "Title big"] },
        { steps: 2, texts: ["Title small", "Title big"] },
      ],
    );
    assert.deepStrictEqual(
      digest.inputs.map((input) => input.items.length),
      [2, 0, 0],
      "only the first step reads the window",
    );
    const written = await issue(h);
    assert.equal(written.state, "written");
    assert.equal(written.draftRef, null);
    assert.equal(written.attempts, 0);
    await h.minutes(30);
    assert.equal(news.issues.length, 1);
  });

  test("a failing step is retried with the draft it was given and keeps the steps before it", async () => {
    const { h, digest } = await run();
    digest.answers = ["draft", new AppError("timeout", "slow"), "issue"];
    await h.minutes(1);
    const held = await issue(h);
    assert.equal(held.state, "queued");
    assert.notEqual(held.draftRef, null);
    assert.equal(held.lastErrorCode, "timeout");
    await h.minutes(3);
    assert.deepStrictEqual(
      digest.inputs.map((input) => (input.draft as { steps: number } | null)?.steps ?? 0),
      [0, 1, 1],
    );
    assert.equal((await issue(h)).state, "written");
  });

  test("a blob store failure while keeping a draft is retried and keeps the draft before it", async () => {
    const { h, digest } = await run();
    digest.answers = ["draft", "draft", "issue"];
    const blobs = h.platform.blobs;
    const put = blobs.put.bind(blobs);
    let puts = 0;
    blobs.put = async (bytes) => {
      puts += 1;
      if (puts === 2) throw new Error("R2 is unavailable");
      return put(bytes);
    };
    await h.minutes(1);
    const held = await issue(h);
    assert.equal(held.state, "queued");
    assert.equal(held.lastErrorCode, "upstream_unavailable");
    assert.notEqual(held.draftRef, null, "the first step's draft is kept");
    await h.minutes(3);
    assert.deepStrictEqual(
      digest.inputs.map((input) => (input.draft as TestDraft | null)?.steps ?? 0),
      [0, 1, 1],
      "the retry starts again from the first step's draft",
    );
    assert.equal((await issue(h)).state, "written");
  });

  test("a blob store failure while reading the last draft is retried from that draft", async () => {
    const { h, digest } = await run();
    digest.answers = ["draft", "issue"];
    const blobs = h.platform.blobs;
    const get = blobs.get.bind(blobs);
    let failed = false;
    blobs.get = async (key) => {
      if (!failed && (await h.store.getIssue(ISSUE))?.draftRef === key) {
        failed = true;
        throw new Error("R2 is unavailable");
      }
      return get(key);
    };
    await h.minutes(1);
    const held = await issue(h);
    assert.equal(held.state, "queued");
    assert.equal(held.lastErrorCode, "upstream_unavailable");
    assert.equal(held.attempts, 1);
    assert.notEqual(held.draftRef, null);
    await h.minutes(3);
    assert.deepStrictEqual(
      digest.inputs.map((input) => (input.draft as TestDraft | null)?.steps ?? 0),
      [0, 1],
    );
    assert.equal((await issue(h)).state, "written");
  });

  test("a draft blob that holds no readable draft starts the writing over from the window", async () => {
    const { h, digest } = await run();
    digest.answers = ["draft", "issue"];
    const blobs = h.platform.blobs;
    const get = blobs.get.bind(blobs);
    blobs.get = async (key) =>
      (await h.store.getIssue(ISSUE))?.draftRef === key
        ? new TextEncoder().encode("{not json")
        : get(key);
    await h.minutes(1);
    assert.deepStrictEqual(
      digest.inputs.map((input) => [input.draft === null, input.items.length]),
      [
        [true, 2],
        [true, 2],
      ],
    );
    assert.equal((await issue(h)).state, "written");
    assert.ok(h.log.records.some((record) => record.event === "engine.digest.draft_malformed"));
  });

  test("a handler that loses its failing settlement to another records no incident", async () => {
    const { h, digest } = await run();
    digest.answers = [new AppError("timeout", "slow")];
    const store = h.store;
    const update = store.updateIssue.bind(store);
    store.updateIssue = async (next) =>
      next.state === "queued" && next.lastErrorCode === "timeout" ? false : update(next);
    await h.minutes(1);
    assert.deepStrictEqual(await h.store.listOpenIncidents(), []);
    assert.ok(h.log.records.some((record) => record.event === "engine.digest.lost"));
  });

  test("a writer that never finishes is stopped after the step limit", async () => {
    const { h, digest } = await run();
    digest.answers = ["draft"];
    await h.minutes(1);
    const failed = await issue(h);
    assert.equal(failed.state, "failed");
    assert.equal(failed.draftRef, null);
    assert.equal(digest.inputs.length, DRAFT_STEPS);
    assert.ok((await h.store.listOpenIncidents()).some((incident) => incident.stage === "digest"));
  });

  test("a digest without an output is written for the site only", async () => {
    const { h, news } = await run({ to: null });
    await h.minutes(60);
    const written = await issue(h);
    assert.equal(written.state, "written");
    assert.equal(written.sendState, null);
    assert.equal(news.issues.length, 0);
    const listed = await h.store.listIssues({ digest: "daily", now: h.clock.now(), limit: 5 });
    assert.deepStrictEqual(
      listed.map((one) => one.period),
      ["2026-01-02"],
    );
  });

  test("a period whose stale time has passed is never opened", async () => {
    const { h, digest } = await run();
    h.clock.set(CLOSE + 4 * HOUR);
    await h.minutes(5);
    assert.equal(await h.store.getIssue(ISSUE), null);
    assert.equal(digest.inputs.length, 0);
  });

  test("a digest must name an output that can send issues", () => {
    const base = { sources: [testSource("alpha")], routes: [] };
    assert.throws(
      () =>
        harness({
          ...base,
          outputs: { news: testOutput() },
          digests: [testDigest({ to: "chat" })],
        }),
      { code: "invalid_config" },
    );
    const plain: Output = { id: "plain", send: async () => ({ providerMessageId: null }) };
    assert.throws(
      () => harness({ ...base, outputs: { news: plain }, digests: [testDigest({ to: "news" })] }),
      { code: "invalid_config" },
    );
    assert.throws(
      () =>
        harness({
          ...base,
          outputs: {},
          digests: [{ ...testDigest(), schedule: { ...SCHEDULE, weekday: 1 } }],
        }),
      { code: "invalid_config" },
    );
  });
});
