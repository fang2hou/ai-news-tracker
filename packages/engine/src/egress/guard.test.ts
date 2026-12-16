import assert from "node:assert/strict";
import { test } from "node:test";

import type { GuardedFetchInit } from "../ports.ts";
import { isPublicAddress } from "./address.ts";
import { guardedFetch } from "./guard.ts";
import type { Resolver, Transport } from "./guard.ts";

interface Sent {
  readonly url: string;
  readonly method: string;
  readonly headers: Record<string, string>;
  readonly body: string | null;
  readonly redirect: string | undefined;
}

type Upstream = (sent: Sent) => Response | Promise<Response>;

// A transport serving canned upstreams by URL and recording every request it was given.
function upstreams(routes: Readonly<Record<string, Upstream>>) {
  const sent: Sent[] = [];
  const transport: Transport = async (input, init) => {
    const request = new Request(input, init);
    const record: Sent = {
      url: request.url,
      method: request.method,
      headers: Object.fromEntries(request.headers),
      body: typeof init?.body === "string" ? init.body : null,
      redirect: init?.redirect,
    };
    sent.push(record);
    const route = routes[request.url];
    if (route === undefined) throw new TypeError(`fetch failed: ${request.url}`);
    return route(record);
  };
  return { transport, sent };
}

function resolver(table: Readonly<Record<string, readonly string[]>>): Resolver & {
  readonly asked: string[];
} {
  const asked: string[] = [];
  const resolve: Resolver = async (hostname) => {
    asked.push(hostname);
    const addresses = table[hostname];
    if (addresses === undefined) throw new Error(`unexpected lookup ${hostname}`);
    return addresses;
  };
  return Object.assign(resolve, { asked });
}

const PUBLIC = { "example.com": ["93.184.215.14"], "cdn.example.net": ["2606:4700::1"] };

const ok =
  (body = "ok", init: ResponseInit = {}): Upstream =>
  () =>
    new Response(body, init);
const redirect =
  (location: string, status = 302): Upstream =>
  () =>
    new Response(null, { status, headers: { location } });

const chunks =
  (count: number, size: number): Upstream =>
  () =>
    new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          for (let i = 0; i < count; i += 1) controller.enqueue(new Uint8Array(size));
          controller.close();
        },
      }),
    );
test("isPublicAddress refuses every non-public range and accepts public ones", () => {
  const refused = [
    "0.0.0.0",
    "10.1.2.3",
    "100.64.0.1",
    "127.0.0.1",
    "169.254.169.254",
    "172.16.0.1",
    "172.31.255.255",
    "192.0.0.8",
    "192.0.2.1",
    "192.88.99.1",
    "192.168.1.1",
    "198.18.0.1",
    "198.51.100.7",
    "203.0.113.9",
    "224.0.0.1",
    "255.255.255.255",
    "::",
    "::1",
    "fe80::1",
    "fc00::1",
    "fd12:3456::1",
    "::ffff:127.0.0.1",
    "::ffff:7f00:1",
    "::ffff:10.0.0.1",
    "64:ff9b::a00:1",
    "2001::1",
    "2001:db8::1",
    "2002:7f00:1::1",
    "3fff::1",
    "ff02::1",
    "not-an-address",
    "1.2.3",
    "01.2.3.4",
  ];
  for (const address of refused) assert.equal(isPublicAddress(address), false, address);
  for (const address of [
    "8.8.8.8",
    "93.184.215.14",
    "172.32.0.1",
    "2606:4700::1",
    "2a00:1450::1",
  ]) {
    assert.equal(isPublicAddress(address), true, address);
  }
});

test("a public host is fetched after its addresses are checked, with manual redirects", async () => {
  const { transport, sent } = upstreams({ "https://example.com/a": ok("hello") });
  const resolve = resolver(PUBLIC);
  const fetch = guardedFetch({ transport, resolve });
  const response = await fetch("https://example.com/a", {
    method: "post",
    headers: { "content-type": "text/plain" },
    body: "x",
  });
  assert.equal(response.status, 200);
  assert.equal(await response.text(), "hello");
  assert.deepStrictEqual(resolve.asked, ["example.com"]);
  assert.equal(sent[0]?.method, "POST");
  assert.equal(sent[0]?.body, "x");
  assert.equal(sent[0]?.redirect, "manual");
});

test("private, loopback, link-local and IPv6-mapped hosts are refused before any request", async () => {
  const { transport, sent } = upstreams({});
  const resolve = resolver({
    "intranet.example.com": ["10.0.0.5"],
    "mixed.example.com": ["93.184.215.14", "192.168.0.1"],
    "mapped.example.com": ["::ffff:127.0.0.1"],
    "metadata.example.com": ["169.254.169.254"],
  });
  const fetch = guardedFetch({ transport, resolve });
  const urls = [
    "http://127.0.0.1/",
    "http://2130706433/",
    "http://0x7f.1/",
    "http://[::1]/",
    "http://[::ffff:127.0.0.1]/",
    "http://[fe80::1]/",
    "http://169.254.169.254/latest/meta-data",
    "http://localhost:8080/",
    "http://app.localhost/",
    "https://intranet.example.com/",
    "https://mixed.example.com/",
    "https://mapped.example.com/",
    "https://metadata.example.com/",
  ];
  for (const url of urls) {
    await assert.rejects(fetch(url), { code: "address_blocked" }, url);
  }
  for (const url of ["ftp://example.com/", "file:///etc/passwd", "not a url"]) {
    await assert.rejects(fetch(url), { code: "address_blocked" }, url);
  }
  assert.deepStrictEqual(sent, []);
});

test("a public host that redirects to a private one is refused at that hop", async () => {
  const { transport, sent } = upstreams({
    "https://example.com/start": redirect("http://internal.example.com/admin"),
  });
  const fetch = guardedFetch({
    transport,
    resolve: resolver({ ...PUBLIC, "internal.example.com": ["192.168.1.10"] }),
  });
  await assert.rejects(fetch("https://example.com/start"), { code: "address_blocked" });
  await assert.rejects(
    guardedFetch({
      transport: upstreams({ "https://example.com/start": redirect("http://[::1]/") }).transport,
      resolve: resolver(PUBLIC),
    })("https://example.com/start"),
    { code: "address_blocked" },
  );
  assert.deepStrictEqual(
    sent.map((request) => request.url),
    ["https://example.com/start"],
  );
});

test("redirects are followed hop by hop, with the method rules of fetch", async () => {
  const { transport, sent } = upstreams({
    "https://example.com/a": redirect("/b", 307),
    "https://example.com/b": redirect("https://cdn.example.net/c", 303),
    "https://cdn.example.net/c": ok("done"),
  });
  const fetch = guardedFetch({ transport, resolve: resolver(PUBLIC) });
  const response = await fetch("https://example.com/a", { method: "PUT", body: "payload" });
  assert.equal(await response.text(), "done");
  assert.deepStrictEqual(
    sent.map((request) => [request.url, request.method, request.body]),
    [
      ["https://example.com/a", "PUT", "payload"],
      ["https://example.com/b", "PUT", "payload"],
      ["https://cdn.example.net/c", "GET", null],
    ],
  );
});

test("credential headers are stripped on a cross-origin hop and stay stripped", async () => {
  const { transport, sent } = upstreams({
    "https://example.com/a": redirect("https://example.com/b"),
    "https://example.com/b": redirect("https://cdn.example.net/c"),
    "https://cdn.example.net/c": redirect("https://example.com/d"),
    "https://example.com/d": ok(),
  });
  const fetch = guardedFetch({ transport, resolve: resolver(PUBLIC) });
  await fetch("https://example.com/a", {
    headers: {
      Authorization: "Bearer key",
      Cookie: "session=1",
      "Proxy-Authorization": "Basic x",
      accept: "text/html",
    },
  });
  const credentials = sent.map((request) =>
    ["authorization", "cookie", "proxy-authorization"].filter((name) => name in request.headers),
  );
  assert.deepStrictEqual(credentials, [
    ["authorization", "cookie", "proxy-authorization"],
    ["authorization", "cookie", "proxy-authorization"],
    [],
    [],
  ]);
  assert.ok(sent.every((request) => request.headers["accept"] === "text/html"));
});

test("redirect error refuses any redirect without contacting its target", async () => {
  const { transport, sent } = upstreams({
    "https://example.com/a": redirect("https://example.com/b"),
    "https://example.com/b": ok(),
    "https://example.com/plain": ok("plain"),
  });
  const fetch = guardedFetch({ transport, resolve: resolver(PUBLIC) });
  await assert.rejects(fetch("https://example.com/a", { redirect: "error" }), {
    code: "upstream_rejected",
  });
  assert.deepStrictEqual(
    sent.map((request) => request.url),
    ["https://example.com/a"],
  );
  assert.equal(
    await (await fetch("https://example.com/plain", { redirect: "error" })).text(),
    "plain",
  );
});

test("a 3xx without a location is returned as it is", async () => {
  const { transport } = upstreams({
    "https://example.com/a": () => new Response(null, { status: 302 }),
  });
  const response = await guardedFetch({ transport, resolve: resolver(PUBLIC) })(
    "https://example.com/a",
  );
  assert.equal(response.status, 302);
});

test("a redirect to an invalid or non-http location is refused", async () => {
  const { transport } = upstreams({
    "https://example.com/bad": redirect("http://[oops/"),
    "https://example.com/file": redirect("file:///etc/passwd"),
  });
  const fetch = guardedFetch({ transport, resolve: resolver(PUBLIC) });
  await assert.rejects(fetch("https://example.com/bad"), { code: "upstream_rejected" });
  await assert.rejects(fetch("https://example.com/file"), { code: "address_blocked" });
});

test("the hop limit stops a redirect chain", async () => {
  const { transport, sent } = upstreams({ "https://example.com/loop": redirect("/loop") });
  const fetch = guardedFetch({ transport, resolve: resolver(PUBLIC), maxRedirects: 3 });
  await assert.rejects(fetch("https://example.com/loop"), { code: "upstream_rejected" });
  assert.equal(sent.length, 4);
});

test("the size cap fails a body while it is read, and up front from content-length", async () => {
  const { transport } = upstreams({
    "https://example.com/big": chunks(4, 300),
    "https://example.com/fits": chunks(4, 250),
    "https://example.com/declared": () =>
      new Response("x".repeat(2000), { headers: { "content-length": "2000" } }),
  });
  const fetch = guardedFetch({ transport, resolve: resolver(PUBLIC), maxBytes: 1000 });
  const big = await fetch("https://example.com/big");
  await assert.rejects(big.arrayBuffer(), { code: "response_too_large" });
  assert.equal((await (await fetch("https://example.com/fits")).arrayBuffer()).byteLength, 1000);
  await assert.rejects(fetch("https://example.com/declared"), { code: "response_too_large" });
  const capped = await fetch("https://example.com/big", { maxBytes: 2000 });
  assert.equal((await capped.arrayBuffer()).byteLength, 1200);
});

test("the timeout covers resolving, the request and the body", async () => {
  const never = new Promise<never>(() => undefined);
  const { transport } = upstreams({
    "https://example.com/hang": () => never,
    "https://example.com/trickle": () =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode("first"));
          },
        }),
      ),
  });
  const fetch = guardedFetch({ transport, resolve: resolver(PUBLIC), timeoutMs: 20 });
  await assert.rejects(fetch("https://example.com/hang"), { code: "timeout" });
  const trickle = await fetch("https://example.com/trickle");
  await assert.rejects(trickle.text(), { code: "timeout" });
  const slowDns = guardedFetch({ transport, resolve: () => never, timeoutMs: 20 });
  await assert.rejects(slowDns("https://example.com/hang"), { code: "timeout" });
});

const PAGE = { textPrefixBytes: 5, pdfBytes: 0 };
type PageResult = Parameters<NonNullable<NonNullable<GuardedFetchInit["page"]>["onResult"]>>[0];

test("page mode returns a bounded text prefix and reports the actual final hop", async () => {
  const results: PageResult[] = [];
  const encoder = new TextEncoder();
  let cancelled = false;
  const finalUrl = "https://cdn.example.net/article";
  const url = "https://example.com/article";
  const { transport } = upstreams({
    [url]: redirect(finalUrl),
    [finalUrl]: () =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(encoder.encode("ab"));
            controller.enqueue(encoder.encode("cdefghi"));
          },
          cancel() {
            cancelled = true;
            return new Promise<void>(() => undefined);
          },
        }),
        {
          headers: {
            "content-type": "text/html; charset=utf-8",
            "content-length": "10000",
            "content-encoding": "gzip",
          },
        },
      ),
  });
  const fetch = guardedFetch({ transport, resolve: resolver(PUBLIC) });
  const response = await fetch(url, {
    maxBytes: 4,
    page: { ...PAGE, onResult: (info) => results.push(info) },
  });
  assert.equal(await response.text(), "abcd");
  assert.equal(cancelled, true);
  assert.equal(response.headers.get("content-type"), "text/html; charset=utf-8");
  assert.equal(response.headers.get("content-length"), null);
  assert.equal(response.headers.get("content-encoding"), null);
  assert.deepEqual(results, [{ finalUrl, truncated: true, bytes: 4 }]);
  await assert.rejects(fetch(url, { maxBytes: 4 }), { code: "response_too_large" });
});

test("page mode checks for overflow after a chunk exactly fills the cap", async () => {
  const finalUrl = "https://example.com/article";
  for (const extra of ["", "!"]) {
    const results: PageResult[] = [];
    const encoder = new TextEncoder();
    const { transport } = upstreams({
      [finalUrl]: () =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(encoder.encode("exact"));
              controller.enqueue(new Uint8Array());
              if (extra !== "") controller.enqueue(encoder.encode(extra));
              controller.close();
            },
          }),
          { headers: { "content-type": "text/markdown" } },
        ),
    });
    const fetch = guardedFetch({ transport, resolve: resolver(PUBLIC) });
    const response = await fetch(finalUrl, {
      page: { ...PAGE, onResult: (info) => results.push(info) },
    });
    assert.equal(await response.text(), "exact");
    assert.deepEqual(results, [{ finalUrl, truncated: extra !== "", bytes: 5 }]);
  }
});

test("page mode never returns a prefix for other types or unsuccessful or partial text", async () => {
  const url = "https://example.com/article";
  const cases = [
    { media: "application/json", status: 200, size: 11 },
    { media: "text/html", status: 403, size: 11 },
    { media: "text/plain", status: 206, size: 11 },
  ];
  for (const { media, status, size } of cases) {
    const body = "x".repeat(size);
    const { transport } = upstreams({
      [url]: ok(body, { status, headers: { "content-type": media } }),
    });
    const fetch = guardedFetch({ transport, resolve: resolver(PUBLIC), maxBytes: 10 });
    await assert.rejects((await fetch(url, { page: PAGE })).text(), { code: "response_too_large" });
  }
  const { transport } = upstreams({
    [url]: ok("123456", { headers: { "content-type": "application/json" } }),
  });
  const fetch = guardedFetch({ transport, resolve: resolver(PUBLIC), maxBytes: 10 });
  assert.equal(await (await fetch(url, { page: PAGE })).text(), "123456");
});

test("an enabled PDF cap remains strict for declared and streamed bodies", async () => {
  const url = "https://example.com/document.pdf";
  const { transport } = upstreams({
    [url]: ok("%PDF-1.7", { headers: { "content-type": "application/pdf" } }),
    [`${url}?declared`]: ok("%PDF-1.7", {
      headers: { "content-type": "application/pdf", "content-length": "8" },
    }),
  });
  const fetch = guardedFetch({ transport, resolve: resolver(PUBLIC), maxBytes: 10 });
  const page = { ...PAGE, pdfBytes: 5 };
  await assert.rejects(fetch(`${url}?declared`, { page }), { code: "response_too_large" });
  await assert.rejects((await fetch(url, { page })).text(), { code: "response_too_large" });
});

test("page mode stops a marked challenge before resolving the redirect target", async () => {
  const finalUrl = "https://example.com/challenge";
  const target = "https://cdn.example.net/article";
  const results: PageResult[] = [];
  const resolve = resolver(PUBLIC);
  const { transport, sent } = upstreams({
    [finalUrl]: ok("Verification", {
      status: 302,
      headers: { "cf-mitigated": "challenge", location: target, "content-length": "50000" },
    }),
    [target]: ok(),
  });
  const fetch = guardedFetch({ transport, resolve, maxBytes: 10 });
  const response = await fetch(finalUrl, {
    page: { ...PAGE, onResult: (info) => results.push(info) },
  });
  assert.equal(response.status, 302);
  assert.equal(response.headers.get("cf-mitigated"), "challenge");
  assert.equal(await response.text(), "");
  assert.deepEqual(resolve.asked, ["example.com"]);
  assert.deepEqual(
    sent.map((request) => request.url),
    [finalUrl],
  );
  assert.deepEqual(results, [{ finalUrl, truncated: false, bytes: 0 }]);
  assert.equal(await (await fetch(finalUrl)).text(), "ok");
});

test("page mode refuses invalid requests before DNS and mixed DNS before the next hop", async () => {
  const url = "https://example.com/article";
  const resolve = resolver({ ...PUBLIC, "cdn.example.net": ["2606:4700::1", "10.0.0.1"] });
  const { transport, sent } = upstreams({ [url]: redirect("https://cdn.example.net/article") });
  const fetch = guardedFetch({ transport, resolve });
  await assert.rejects(fetch(url, { method: "POST", page: PAGE }), { code: "upstream_rejected" });
  await assert.rejects(fetch(url, { page: { ...PAGE, pdfBytes: Number.NaN } }), {
    code: "invalid_config",
  });
  assert.deepEqual(resolve.asked, []);
  await assert.rejects(fetch(url, { page: PAGE }), { code: "address_blocked" });
  assert.deepEqual(
    sent.map((request) => request.url),
    [url],
  );
  assert.deepEqual(resolve.asked, ["example.com", "cdn.example.net"]);
});

test("page mode shares one timeout across DNS and redirects and cancels a stalled body", async () => {
  const signals: AbortSignal[] = [];
  const results: PageResult[] = [];
  let cancelled = false;
  const url = "https://example.com/article";
  const fetch = guardedFetch({
    resolve: async (_hostname, signal) => {
      signals.push(signal);
      return ["93.184.215.14"];
    },
    transport: async (input, init) => {
      assert.ok(init?.signal);
      signals.push(init.signal);
      return input === url
        ? Response.redirect("https://cdn.example.net/article")
        : new Response(
            new ReadableStream<Uint8Array>({
              start(controller) {
                controller.enqueue(new TextEncoder().encode("exact"));
              },
              cancel() {
                cancelled = true;
              },
            }),
            { headers: { "content-type": "text/plain" } },
          );
    },
  });
  const response = await fetch(url, {
    timeoutMs: 100,
    page: { ...PAGE, onResult: (info) => results.push(info) },
  });
  assert.equal(signals.length, 4);
  assert.ok(signals.every((signal) => signal === signals[0]));
  await assert.rejects(response.text(), { code: "timeout" });
  assert.equal(cancelled, true);
  assert.deepEqual(results, []);
});

test("a transport failure is upstream_unavailable", async () => {
  const { transport } = upstreams({});
  await assert.rejects(
    guardedFetch({ transport, resolve: resolver(PUBLIC) })("https://example.com/"),
    {
      code: "upstream_unavailable",
    },
  );
});

test("a host that resolves to nothing is unavailable, not fetched", async () => {
  const { transport, sent } = upstreams({});
  await assert.rejects(
    guardedFetch({ transport, resolve: resolver({ "gone.example.com": [] }) })(
      "https://gone.example.com/",
    ),
    { code: "upstream_unavailable" },
  );
  assert.deepStrictEqual(sent, []);
});
