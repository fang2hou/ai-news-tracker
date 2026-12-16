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
const LIMITS = { bytes: 1024 * 1024, timeoutMs: 10_000, pieceChars: 12_000 };
const HTML = { "content-type": "text/html; charset=utf-8" };
const ARTICLE = `<html><head><title>Review mode</title></head><body><nav>Home</nav>
<article><h1>Review mode</h1><p>Version 2.4 runs the test suite before it proposes a diff.</p></article></body></html>`;
const CHALLENGE = `<html><head><title>Just a moment...</title></head><body><div id="challenge-stage"></div>
<script>window._cf_chl_opt={cType:'managed'};</script><p>Verifying you are human. This may take a few seconds.</p></body></html>`;
const PDF_LINK = "https://blog.example.com/report.pdf";
const VIEWER = "https://github.com/blob/repo/blob/main/docs/report%20%231.pdf";
const RAW = "https://raw.githubusercontent.com/blob/repo/main/docs/report%20%231.pdf";
const PDF = "%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n";
const PDF_HEADERS = { "content-type": "application/pdf" };

function pdfFetch(responses: Record<string, () => Response>, blockedHost?: string) {
  const calls: { url: string; headers: Headers }[] = [];
  const fetch = guardedFetch({
    resolve: async (host) => [host === blockedHost ? "127.0.0.1" : "93.184.215.14"],
    transport: async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      calls.push({ url, headers: new Headers(init?.headers) });
      const response = responses[url];
      assert.ok(response, url);
      return response();
    },
  });
  return { fetch, calls };
}

test("a PDF goes whole to the converter, with the evidence cut to the source's character limit", async () => {
  const { fetch } = pdfFetch({ [PDF_LINK]: () => new Response(PDF, { headers: PDF_HEADERS }) });
  const calls: { pdf: string; timeoutMs: number }[] = [];
  const ctx = readContext({
    fetch,
    pdfText: async (bytes, timeoutMs) => {
      calls.push({ pdf: new TextDecoder().decode(bytes), timeoutMs });
      return " Extracted report. More detail follows. ";
    },
  });
  const result = await readLinkedPage(ctx, PDF_LINK, { ...LIMITS, bytes: 10, pieceChars: 17 });
  assert.deepEqual(calls, [{ pdf: PDF, timeoutMs: 10_000 }]);
  assert.deepEqual(result.page, { title: null, text: "Extracted report." });
  assert.deepEqual([result.reason, result.bytes, result.truncated], ["pdf", PDF.length, false]);
});

test("a complete GitHub viewer can yield a raw PDF over the same guard without credentials", async () => {
  for (const ref of ["main", "master", "a1".repeat(20)]) {
    const viewer = VIEWER.replace("/main/", "/" + ref + "/");
    const raw = RAW.replace("/main/", "/" + ref + "/");
    const { fetch, calls } = pdfFetch({
      [viewer]: () => new Response(ARTICLE, { headers: HTML }),
      [raw]: () => new Response(PDF, { headers: { "content-type": "application/octet-stream" } }),
    });
    const ctx = readContext({ fetch, pdfText: async () => "The report's text." });
    const result = await readLinkedPage(ctx, viewer, LIMITS);
    assert.deepEqual(
      calls.map((call) => call.url),
      [viewer, raw],
    );
    assert.deepEqual([...(calls[1]?.headers.keys() ?? [])], ["accept"]);
    assert.deepEqual(result.page, { title: null, text: "The report's text." });
    assert.deepEqual(
      [result.reason, result.mediaFamily, result.bytes],
      ["github_pdf", "pdf", PDF.length],
    );
  }
  const withFragment = VIEWER + "#page=2";
  const { fetch, calls } = pdfFetch({
    [withFragment]: () => new Response(ARTICLE, { headers: HTML }),
    [RAW]: () => new Response(PDF, { headers: PDF_HEADERS }),
  });
  const result = await readLinkedPage(
    readContext({ fetch, pdfText: async () => "Page two text." }),
    withFragment,
    LIMITS,
  );
  assert.deepEqual(
    calls.map((call) => call.url),
    [withFragment, RAW],
  );
  assert.deepEqual(
    [result.reason, result.page],
    ["github_pdf", { title: null, text: "Page two text." }],
  );
});

test("a gate on the viewer or raw file stops acquisition", async () => {
  const cases = [
    [() => new Response(CHALLENGE, { headers: HTML }), "challenge"],
    [() => new Response(null, { status: 403 }), "denied"],
    [
      () =>
        new Response(null, {
          status: 302,
          headers: { "cf-mitigated": "challenge", location: RAW },
        }),
      "challenge",
    ],
  ] as const;
  for (const [response, reason] of cases) {
    const { fetch, calls } = pdfFetch({ [VIEWER]: response });
    const result = await readLinkedPage(
      readContext({ fetch, pdfText: unexpectedConversion }),
      VIEWER,
      LIMITS,
    );
    assert.equal(result.reason, reason);
    assert.deepEqual(
      calls.map((call) => call.url),
      [VIEWER],
    );
  }
  const { fetch } = pdfFetch({
    [VIEWER]: () => new Response(ARTICLE, { headers: HTML }),
    [RAW]: () => new Response(null, { status: 403 }),
  });
  const result = await readLinkedPage(
    readContext({ fetch, pdfText: unexpectedConversion }),
    VIEWER,
    LIMITS,
  );
  assert.deepEqual([result.reason, result.page], ["denied", null]);
});

const unexpectedConversion = async (): Promise<string> => "Unexpected conversion";

test("unverified GitHub paths never yield viewer chrome or request a raw copy", async () => {
  const paths = [
    VIEWER.replace("/main/", "/release/"),
    VIEWER.replace("/main/", "/main%2fmore/"),
    VIEWER.replace("/docs/", "/docs%5cmore/"),
    VIEWER.replace("/docs/", "/docs/%2e%2e/"),
    VIEWER.replace("/docs/", "/docs/../"),
    VIEWER + "?download=1",
    VIEWER.replace("github.com", "github.com:8443"),
    VIEWER.replace("github.com", "reader@github.com"),
  ];
  for (const url of paths) {
    const fetch = fakeFetch({ [url]: { headers: HTML, body: ARTICLE } });
    const result = await readLinkedPage(
      readContext({ fetch, pdfText: unexpectedConversion }),
      url,
      LIMITS,
    );
    assert.deepEqual([result.reason, result.page], ["pdf_viewer_unverified", null], url);
    assert.equal(fetch.calls.length, 0, url);
  }
});

test("a viewer redirect to a different origin or path cannot authorize a raw fetch", async () => {
  for (const target of [
    VIEWER.replace("github.com", "elsewhere.example.com"),
    VIEWER.replace("/main/", "/master/"),
  ]) {
    const { fetch, calls } = pdfFetch({
      [VIEWER]: () => Response.redirect(target),
      [target]: () => new Response(ARTICLE, { headers: HTML }),
    });
    const result = await readLinkedPage(
      readContext({ fetch, pdfText: unexpectedConversion }),
      VIEWER,
      LIMITS,
    );
    assert.deepEqual([result.reason, result.page], ["pdf_viewer_unverified", null]);
    assert.deepEqual(
      calls.map((call) => call.url),
      [VIEWER, target],
    );
  }
});

test("the raw request still checks DNS and refuses redirects before contacting the target", async () => {
  for (const [host, reason] of [
    ["raw.githubusercontent.com", "address_blocked"],
    [undefined, "redirect_refused"],
  ] as const) {
    const { fetch, calls } = pdfFetch(
      {
        [VIEWER]: () => new Response(ARTICLE, { headers: HTML }),
        [RAW]: () => Response.redirect("https://other.example.com/report.pdf"),
      },
      host,
    );
    const result = await readLinkedPage(
      readContext({ fetch, pdfText: unexpectedConversion }),
      VIEWER,
      LIMITS,
    );
    assert.deepEqual([result.reason, result.page], [reason, null]);
    assert.deepEqual(
      calls.map((call) => call.url),
      host === undefined ? [VIEWER, RAW] : [VIEWER],
    );
  }
});

test("partial, wrong-type, mislabeled and LFS bodies do not reach the converter", async () => {
  const cases = [
    [PDF, { "content-type": "application/octet-stream" }, 200, "unsupported_type"],
    [PDF, { "content-type": "text/plain" }, 200, "binary"],
    ["Not a PDF\n%%EOF", PDF_HEADERS, 200, "binary"],
    ["version https://git-lfs.github.com/spec/v1\nsize 1024\n", PDF_HEADERS, 200, "binary"],
    [PDF, PDF_HEADERS, 206, "partial"],
    [PDF, { ...PDF_HEADERS, "content-range": "bytes 0-9/20" }, 200, "partial"],
    [PDF, { ...PDF_HEADERS, "content-length": "1000" }, 200, "partial"],
    [PDF.replace("%%EOF", ""), PDF_HEADERS, 200, "partial"],
  ] as const;
  for (const [body, headers, status, reason] of cases) {
    const { fetch } = pdfFetch({ [PDF_LINK]: () => new Response(body, { headers, status }) });
    const ctx = readContext({ fetch, pdfText: unexpectedConversion });
    const result = await readLinkedPage(ctx, PDF_LINK, LIMITS);
    assert.deepEqual([result.reason, result.page], [reason, null]);
  }
  const { fetch } = pdfFetch({
    [VIEWER]: () => new Response(ARTICLE, { headers: HTML }),
    [RAW]: () =>
      new Response("version https://git-lfs.github.com/spec/v1\n", {
        headers: { "content-type": "application/octet-stream" },
      }),
  });
  const result = await readLinkedPage(
    readContext({ fetch, pdfText: unexpectedConversion }),
    VIEWER,
    LIMITS,
  );
  assert.deepEqual([result.reason, result.mediaFamily, result.page], ["binary", "other", null]);
});

test("both declared and observed PDF overflow stop the read before conversion", async () => {
  const cap = 5 * 1024 * 1024;
  for (const length of [undefined, String(cap + 1)]) {
    const { fetch } = pdfFetch({
      [PDF_LINK]: () =>
        new Response(new Uint8Array(cap + 1), {
          headers:
            length === undefined ? PDF_HEADERS : { ...PDF_HEADERS, "content-length": length },
        }),
    });
    const result = await readLinkedPage(
      readContext({ fetch, pdfText: unexpectedConversion }),
      PDF_LINK,
      LIMITS,
    );
    assert.deepEqual(
      [result.kind, result.reason, result.page, result.truncated],
      ["failed", "too_large", null, false],
    );
  }
  const { fetch } = pdfFetch({
    [VIEWER]: () => new Response(ARTICLE, { headers: HTML }),
    [RAW]: () =>
      new Response(new Uint8Array(cap + 1), {
        headers: { "content-type": "application/octet-stream" },
      }),
  });
  const rawOverflow = await readLinkedPage(
    readContext({ fetch, pdfText: unexpectedConversion }),
    VIEWER,
    LIMITS,
  );
  assert.deepEqual(
    [rawOverflow.kind, rawOverflow.reason, rawOverflow.page, rawOverflow.truncated],
    ["failed", "too_large", null, false],
  );
});

test("empty and failed conversions return pdf_unreadable, while ai_paused propagates", async () => {
  for (const pdfText of [
    async () => " \n ",
    async () => null,
    async () => {
      throw new Error("provider detail");
    },
  ]) {
    const { fetch: viewerFetch } = pdfFetch({
      [VIEWER]: () => new Response(ARTICLE, { headers: HTML }),
      [RAW]: () => new Response(PDF, { headers: PDF_HEADERS }),
    });
    const viewerResult = await readLinkedPage(
      readContext({ fetch: viewerFetch, pdfText }),
      VIEWER,
      LIMITS,
    );
    assert.deepEqual([viewerResult.reason, viewerResult.page], ["pdf_unreadable", null]);
    const { fetch: directFetch } = pdfFetch({
      [PDF_LINK]: () => new Response(PDF, { headers: PDF_HEADERS }),
    });
    const directResult = await readLinkedPage(
      readContext({ fetch: directFetch, pdfText }),
      PDF_LINK,
      LIMITS,
    );
    assert.deepEqual([directResult.reason, directResult.page], ["pdf_unreadable", null]);
  }
  const { fetch: pauseFetch } = pdfFetch({
    [PDF_LINK]: () => new Response(PDF, { headers: PDF_HEADERS }),
  });
  await assert.rejects(
    readLinkedPage(
      readContext({
        fetch: pauseFetch,
        pdfText: () => Promise.reject(new AppError("ai_paused", "paused")),
      }),
      PDF_LINK,
      LIMITS,
    ),
    { code: "ai_paused" },
  );
});

test("the viewer needs a converter and time for both extra operations", async () => {
  for (const [pdfText, reason] of [
    [undefined, "pdf_unavailable"],
    [unexpectedConversion, "pdf_deadline"],
  ] as const) {
    const { fetch, calls } = pdfFetch({ [VIEWER]: () => new Response(ARTICLE, { headers: HTML }) });
    const clock = manualClock(0);
    const ctx = readContext({
      fetch,
      deadline: 155_000,
      clock,
      ...(pdfText === undefined ? {} : { pdfText }),
    });
    const result = await readLinkedPage(ctx, VIEWER, LIMITS);
    assert.deepEqual([result.reason, result.page], [reason, null]);
    assert.deepEqual(
      calls.map((call) => call.url),
      [VIEWER],
    );
  }
});

test("time is checked again after the file arrives", async () => {
  const clock = manualClock(0);
  let started = false;
  const { fetch } = pdfFetch({
    [PDF_LINK]: () =>
      new Response(
        new ReadableStream(
          {
            pull(controller) {
              if (!started) {
                started = true;
                controller.enqueue(new TextEncoder().encode(PDF));
                return;
              }
              clock.advance(1_000);
              controller.close();
            },
          },
          { highWaterMark: 0 },
        ),
        { headers: PDF_HEADERS },
      ),
  });
  const ctx = readContext({
    fetch,
    clock,
    deadline: 146_000,
    pdfText: unexpectedConversion,
  });
  const result = await readLinkedPage(ctx, PDF_LINK, LIMITS);
  assert.deepEqual([result.reason, result.page, result.bytes], ["pdf_deadline", null, PDF.length]);

  let pulled = false;
  const { fetch: tightFetch } = pdfFetch({
    [PDF_LINK]: () =>
      new Response(
        new ReadableStream(
          {
            pull(controller) {
              pulled = true;
              controller.close();
            },
          },
          { highWaterMark: 0 },
        ),
        { headers: PDF_HEADERS },
      ),
  });
  const tight = await readLinkedPage(
    readContext({
      fetch: tightFetch,
      clock: manualClock(0),
      deadline: 145_000,
      pdfText: unexpectedConversion,
    }),
    PDF_LINK,
    LIMITS,
  );
  assert.deepEqual([tight.reason, tight.bytes, pulled], ["pdf_deadline", 0, false]);
});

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
