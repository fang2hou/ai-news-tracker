import assert from "node:assert/strict";
import { test } from "node:test";

import { AppError, sha256Hex } from "@tracker/kernel";

import { guardedFetch } from "./egress/guard.ts";
import { manualClock } from "./memory/clock.ts";
import { logLinkedPage, readLinkedPage } from "./linked-page.ts";
import type { LinkedPage } from "./linked-page.ts";
import { readContext } from "./testing/context.ts";
import { fakeFetch } from "./testing/fetch.ts";
import type { CannedResponse } from "./testing/fetch.ts";
import { recordingLogger } from "./testing/logger.ts";

const LINK = "https://blog.example.com/posts/agent-review?token=s3cr3t-query&ref=hn";
const LIMITS = { bytes: 1024 * 1024, timeoutMs: 10_000 };
const HTML = { "content-type": "text/html; charset=utf-8" };
const ARTICLE = `<html><head><title>Review mode</title></head><body><nav>Home</nav>
<article><h1>Review mode</h1><p>Version 2.4 runs the test suite before it proposes a diff.</p></article></body></html>`;
const CHALLENGE = `<html><head><title>Just a moment...</title></head><body><div id="challenge-stage"></div>
<script>window._cf_chl_opt={cType:'managed'};</script><p>Verifying you are human. This may take a few seconds.</p></body></html>`;

async function read(page: CannedResponse | AppError): Promise<LinkedPage> {
  const fetch = fakeFetch({ [LINK]: page });
  const result = await readLinkedPage(readContext({ fetch }), LINK, LIMITS);
  assert.equal(fetch.calls.length, 1);
  assert.equal(fetch.calls[0]?.init?.maxBytes, LIMITS.bytes);
  assert.equal(fetch.calls[0]?.init?.timeoutMs, LIMITS.timeoutMs);
  assert.equal(fetch.calls[0]?.init?.page?.textPrefixBytes, LIMITS.bytes);
  assert.equal(fetch.calls[0]?.init?.page?.pdfBytes, 0);
  return result;
}

test("an article is read with its title, size and status", async () => {
  const result = await read({ headers: HTML, body: ARTICLE });
  assert.equal(result.kind, "page");
  assert.deepEqual(result.page, {
    title: "Review mode",
    text: "Review mode\n\nVersion 2.4 runs the test suite before it proposes a diff.",
  });
  assert.equal(result.reason, "document");
  assert.equal(result.status, 200);
  assert.equal(result.mediaFamily, "html");
  assert.equal(result.bytes, new TextEncoder().encode(ARTICLE).byteLength);
  assert.equal(result.truncated, false);
});

test("plain text and Markdown are read as they are, trimmed", async () => {
  const result = await read({ headers: { "content-type": "text/markdown" }, body: "\n# Notes\n" });
  assert.equal(result.kind, "page");
  assert.deepEqual(result.page, { title: null, text: "# Notes" });
  assert.equal(result.mediaFamily, "text");
});

test("a UTF-8 prefix keeps complete code points across chunks and drops the cut code point", async () => {
  const parts = new TextEncoder().encode("café😀");
  const fetch = guardedFetch({
    resolve: async () => ["93.184.215.14"],
    transport: async () =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(parts.subarray(0, 4));
            controller.enqueue(parts.subarray(4));
            controller.close();
          },
        }),
        { headers: { "content-type": "text/plain" } },
      ),
  });
  for (const [cap, text, truncated] of [
    [8, "café", true],
    [9, "café😀", false],
  ] as const) {
    const result = await readLinkedPage(readContext({ fetch }), LINK, { ...LIMITS, bytes: cap });
    assert.equal(result.bytes, cap);
    assert.equal(result.truncated, truncated);
    assert.deepEqual(result.page, { title: null, text });
  }
});

test("a prefix drops invalid surrogate bytes at the cut and keeps a literal replacement character", async () => {
  const prose = new TextEncoder().encode("café\uFFFD");
  const body = new Uint8Array([...prose, 0xed, 0xa0, 0x80, 0x21]);
  const fetch = guardedFetch({
    resolve: async () => ["93.184.215.14"],
    transport: async () => new Response(body, { headers: { "content-type": "text/plain" } }),
  });
  for (const extra of [0, 1, 2, 3]) {
    const result = await readLinkedPage(readContext({ fetch }), LINK, {
      ...LIMITS,
      bytes: prose.length + extra,
    });
    assert.equal(result.truncated, true);
    assert.equal(result.page?.text, "café\uFFFD");
  }
});

test("a short visible article survives a cut tag and a head full of script stays empty", async () => {
  const title = "<head><title>Review mode</title>";
  const text = "Version 2.4 runs the test suite before it proposes a diff.";
  const cases = [
    [`${title}</head><body><article><p>${text}</p><a href=">unfinished`, text],
    [`${title}<script>const markup = '<article>${text}</article>';`, null],
    [`${title}<template></head><article>${text}</article>`, null],
    [`${title}</head><body><template><article>${text}</article>`, null],
    [`${title}</head><body><!--<article>${text}</article>`, null],
    [`${title}</head><body><style><article>${text}</article>`, null],
    [`${title}</head><body><p>Home / Releases</p><script>`, null],
  ] as const;
  for (const [prefix, expected] of cases) {
    const log = recordingLogger();
    const fetch = guardedFetch({
      resolve: async () => ["93.184.215.14"],
      transport: async () => new Response(`${prefix}discarded suffix`, { headers: HTML }),
    });
    const ctx = readContext({ fetch, log });
    const result = await readLinkedPage(ctx, LINK, { ...LIMITS, bytes: prefix.length });
    assert.equal(result.truncated, true);
    assert.equal(result.bytes, prefix.length);
    assert.deepEqual(
      result.page,
      expected === null ? null : { title: "Review mode", text: expected },
    );
    assert.equal(result.reason, expected === null ? "empty" : "document");
    await logLinkedPage(ctx, LINK, result, {
      revision: 1,
      pieceUsed: expected !== null,
      fallback: expected === null ? "discussion" : "none",
    });
    assert.equal(log.records[0]?.fields["truncated"], true);
  }
});

test("a partial page is still checked for wall markers in discarded markup", async () => {
  const body = `${CHALLENGE}more text`;
  const cut = body.indexOf(";</script>");
  const fetch = guardedFetch({
    resolve: async () => ["93.184.215.14"],
    transport: async () => new Response(body, { headers: HTML }),
  });
  const result = await readLinkedPage(readContext({ fetch }), LINK, { ...LIMITS, bytes: cut });
  assert.equal(result.truncated, true);
  assert.deepEqual([result.kind, result.reason, result.page], ["gated", "challenge", null]);
});

test("HTML prefixes can omit the head end tag, and XHTML can self-close raw-text elements", async () => {
  const text = "Version 2.4 runs the test suite before it proposes a diff.";
  const head = "<html><head><title>Review mode</title>";
  const article = `<body><article><p>${text}</p></article>`;
  const cases = [
    { type: "text/html", prefix: `${head}${article}`, expected: text },
    {
      type: "application/xhtml+xml",
      prefix: `${head}<script/></head><body><textarea/><article><p>${text}</p></article>`,
      expected: text,
    },
    { type: "text/html", prefix: `${head}<script/>${article}`, expected: null },
    { type: "text/html", prefix: `${head}<template>${article}`, expected: null },
  ];
  for (const { type, prefix, expected } of cases) {
    const fetch = guardedFetch({
      resolve: async () => ["93.184.215.14"],
      transport: async () =>
        new Response(`${prefix}</body></html>`, {
          headers: { "content-type": `${type}; charset=utf-8` },
        }),
    });
    const result = await readLinkedPage(readContext({ fetch }), LINK, {
      ...LIMITS,
      bytes: prefix.length,
    });
    assert.equal(result.mediaFamily, "html");
    assert.equal(result.truncated, true);
    assert.deepEqual(
      result.page,
      expected === null ? null : { title: "Review mode", text: expected },
    );
  }
});

test("disabled PDF reads preserve status and media family without pulling the body", async () => {
  for (const [status, kind, reason] of [
    [200, "unsupported", "unsupported_type"],
    [403, "refused", "denied"],
  ] as const) {
    let pulls = 0;
    let cancelled = false;
    const fetch = guardedFetch({
      resolve: async () => ["93.184.215.14"],
      transport: async () =>
        new Response(
          new ReadableStream<Uint8Array>(
            {
              pull(controller) {
                pulls++;
                controller.enqueue(new TextEncoder().encode("%PDF-"));
                controller.close();
              },
              cancel() {
                cancelled = true;
              },
            },
            { highWaterMark: 0 },
          ),
          { status, headers: { "content-type": "application/pdf", "content-length": "50000" } },
        ),
    });
    const result = await readLinkedPage(readContext({ fetch }), LINK, { ...LIMITS, bytes: 32 });
    assert.deepEqual(
      [
        result.kind,
        result.reason,
        result.status,
        result.mediaFamily,
        result.bytes,
        result.truncated,
      ],
      [kind, reason, status, "pdf", 0, false],
    );
    assert.equal(pulls, 0);
    assert.equal(cancelled, true);
  }
});

test("a self-closing XHTML script does not hide a paywall from the prefix classifier", async () => {
  const prefix =
    "<html><head><script/></head><body><p>Subscribe to continue reading this article.</p>";
  const fetch = guardedFetch({
    resolve: async () => ["93.184.215.14"],
    transport: async () =>
      new Response(`${prefix}</body></html>`, {
        headers: { "content-type": "application/xhtml+xml" },
      }),
  });
  const result = await readLinkedPage(readContext({ fetch }), LINK, {
    ...LIMITS,
    bytes: prefix.length,
  });
  assert.equal(result.truncated, true);
  assert.deepEqual([result.kind, result.reason, result.page], ["gated", "paywall", null]);
});

test("a challenge stops the read, marked by header or by markup, whatever the status", async () => {
  const marked = await read({
    status: 403,
    headers: { ...HTML, "cf-mitigated": "challenge" },
    body: ARTICLE,
  });
  assert.deepEqual(
    [marked.kind, marked.reason, marked.page, marked.bytes],
    ["gated", "challenge", null, 0],
  );
  const onOk = await read({ headers: { ...HTML, "cf-mitigated": "challenge" }, body: ARTICLE });
  assert.deepEqual([onOk.kind, onOk.reason, onOk.page], ["gated", "challenge", null]);
  const interstitial = await read({ headers: HTML, body: CHALLENGE });
  assert.deepEqual(
    [interstitial.kind, interstitial.reason, interstitial.page],
    ["gated", "challenge", null],
  );
  assert.equal(interstitial.status, 200);
});

test("every final status outside 2xx stops the read, however readable its body", async () => {
  const cases: [number, string][] = [
    [401, "denied"],
    [403, "denied"],
    [407, "denied"],
    [451, "denied"],
    [429, "rate_limited"],
    [404, "http_error"],
    [500, "http_error"],
    [503, "http_error"],
  ];
  for (const [status, reason] of cases) {
    const result = await read({ status, headers: HTML, body: ARTICLE });
    assert.deepEqual(
      [result.kind, result.reason, result.page, result.status],
      ["refused", reason, null, status],
    );
  }
});

test("no content, a partial body, another type or a binary body is not read", async () => {
  const cases: [CannedResponse, string, string][] = [
    [{ status: 204, headers: HTML }, "refused", "no_content"],
    [{ status: 206, headers: HTML, body: ARTICLE }, "refused", "partial"],
    [
      { headers: { "content-type": "application/pdf" }, body: "%PDF-1.7" },
      "unsupported",
      "unsupported_type",
    ],
    [
      { headers: { "content-type": "application/json" }, body: "{}" },
      "unsupported",
      "unsupported_type",
    ],
    [{ headers: { "content-type": "" }, body: ARTICLE }, "unsupported", "unsupported_type"],
    [{ headers: HTML, body: "%PDF-1.7\n..." }, "unsupported", "binary"],
    [{ headers: { "content-type": "text/plain" }, body: "a\u0000b" }, "unsupported", "binary"],
  ];
  for (const [page, kind, reason] of cases) {
    const result = await read(page);
    assert.deepEqual([result.kind, result.reason, result.page], [kind, reason, null], reason);
  }
  const pdf = await read({ headers: { "content-type": "application/pdf" }, body: "%PDF-1.7" });
  assert.equal(pdf.mediaFamily, "pdf");
});

test("a shell or a page with no text is not read, and a shell's noscript article is", async () => {
  const shell = await read({
    headers: HTML,
    body: `<html><head><script src="/app.js"></script></head><body><div id="root"></div></body></html>`,
  });
  assert.deepEqual([shell.kind, shell.reason, shell.page], ["unread", "shell", null]);
  const empty = await read({ headers: HTML, body: "<html><body></body></html>" });
  assert.deepEqual([empty.kind, empty.reason], ["unread", "empty"]);
  const blank = await read({ headers: { "content-type": "text/plain" }, body: "  \n" });
  assert.deepEqual([blank.kind, blank.reason], ["unread", "empty"]);
  const fallback = await read({
    headers: HTML,
    body: `<html><head><title>Topic</title><script src="/app.js"></script></head><body><div id="root"></div>
      <noscript><article><p>${"A whole post about review mode and its test runs. ".repeat(6)}</p></article></noscript></body></html>`,
  });
  assert.equal(fallback.kind, "page");
  assert.equal(fallback.reason, "noscript");
  assert.equal(fallback.page?.title, "Topic");
});

test("a failed request is a reason, never a thrown error", async () => {
  const cases: [AppError, string][] = [
    [new AppError("address_blocked", "private"), "address_blocked"],
    [new AppError("upstream_rejected", "redirect"), "redirect_refused"],
    [new AppError("timeout", "slow"), "timeout"],
    [new AppError("response_too_large", "big"), "too_large"],
    [new AppError("upstream_unavailable", "dns"), "unavailable"],
    [new AppError("internal", "bug"), "failed"],
  ];
  for (const [error, reason] of cases) {
    const result = await read(error);
    assert.deepEqual(
      [result.kind, result.reason, result.status, result.page],
      ["failed", reason, null, null],
    );
  }
  const ctx = readContext({
    fetch: async () => {
      throw new TypeError("not an AppError");
    },
  });
  assert.equal((await readLinkedPage(ctx, LINK, LIMITS)).reason, "failed");
});

test("the time a read took is measured on the context's clock", async () => {
  const clock = manualClock(1_000);
  const fetch = async (): Promise<Response> => {
    clock.advance(250);
    return new Response(ARTICLE, { headers: HTML });
  };
  const result = await readLinkedPage(readContext({ clock, fetch }), LINK, LIMITS);
  assert.equal(result.elapsedMs, 250);
});

test("the log record carries a digest of the URL and measures, never the URL, query or body", async () => {
  const log = recordingLogger();
  const ctx = readContext({
    log,
    fetch: fakeFetch({ [LINK]: { headers: HTML, body: CHALLENGE } }),
  });
  const result = await readLinkedPage(ctx, LINK, LIMITS);
  await logLinkedPage(ctx, LINK, result, { revision: 3, pieceUsed: false, fallback: "discussion" });
  assert.equal(log.records.length, 1);
  const [record] = log.records;
  assert.equal(record?.event, "linked_page.read");
  assert.deepEqual(record?.fields, {
    revision: 3,
    urlSha256: await sha256Hex(LINK),
    stage: "gated",
    reason: "challenge",
    statusClass: "2xx",
    status: 200,
    mediaFamily: "html",
    bytes: new TextEncoder().encode(CHALLENGE).byteLength,
    chars: 0,
    truncated: false,
    elapsedMs: 0,
    pieceUsed: false,
    fallback: "discussion",
  });
  const serialized = JSON.stringify(log.records);
  assert.doesNotMatch(serialized, /s3cr3t|token=|blog\.example\.com|Verifying|_cf_chl_opt/u);

  const failed = await readLinkedPage(readContext({ fetch: fakeFetch() }), LINK, LIMITS);
  await logLinkedPage(ctx, LINK, failed, { revision: 3, pieceUsed: false, fallback: "nothing" });
  assert.equal(log.records[1]?.fields["statusClass"], "none");
});
