import assert from "node:assert/strict";
import { test } from "node:test";

import { AppError } from "@tracker/kernel";

import { fakeFetch } from "./fetch.ts";

test("fakeFetch serves canned responses by URL, fresh each time", async () => {
  const fetch = fakeFetch({
    "https://example.com/page": { body: "<html></html>", headers: { "content-type": "text/html" } },
    "https://example.com/api": { status: 404, json: { error: "missing" } },
  });
  for (let i = 0; i < 2; i += 1) {
    const page = await fetch("https://example.com/page");
    assert.equal(page.status, 200);
    assert.equal(await page.text(), "<html></html>");
  }
  const api = await fetch("https://example.com/api", { method: "POST", body: "{}" });
  assert.equal(api.status, 404);
  assert.equal(api.headers.get("content-type"), "application/json");
  assert.deepStrictEqual(await api.json(), { error: "missing" });
  assert.deepStrictEqual(
    fetch.calls.map((call) => [call.url, call.init?.method]),
    [
      ["https://example.com/page", undefined],
      ["https://example.com/page", undefined],
      ["https://example.com/api", "POST"],
    ],
  );
});

test("fakeFetch rejects with a canned error or for an unknown URL, and records both", async () => {
  const fetch = fakeFetch().on("https://example.com/down", new AppError("timeout", "slow"));
  await assert.rejects(fetch("https://example.com/down"), { code: "timeout" });
  await assert.rejects(fetch("https://example.com/unknown"), {
    code: "internal",
    message: /https:\/\/example\.com\/unknown/u,
  });
  assert.equal(fetch.calls.length, 2);
  fetch.on("https://example.com/down", { body: "back" });
  assert.equal(await (await fetch("https://example.com/down")).text(), "back");
});

test("fakeFetch follows a canned redirect and records each hop", async () => {
  const fetch = fakeFetch({
    "https://example.com/old": { status: 301, headers: { location: "/new" } },
    "https://example.com/new": { status: 303, headers: { location: "https://cdn.example.net/x" } },
    "https://cdn.example.net/x": { body: "moved" },
  });
  const init = {
    method: "POST",
    body: "{}",
    headers: { Authorization: "Bearer t", cookie: "c", accept: "text/plain" },
  };
  assert.equal(await (await fetch("https://example.com/old", init)).text(), "moved");
  assert.deepStrictEqual(fetch.calls, [
    { url: "https://example.com/old", init },
    {
      url: "https://example.com/new",
      init: {
        method: "GET",
        headers: { Authorization: "Bearer t", cookie: "c", accept: "text/plain" },
      },
    },
    {
      url: "https://cdn.example.net/x",
      init: { method: "GET", headers: { accept: "text/plain" } },
    },
  ]);
});

test("fakeFetch keeps the method on 307 and 308 and returns a 3xx without a location", async () => {
  const fetch = fakeFetch({
    "https://example.com/a": { status: 307, headers: { location: "https://example.com/b" } },
    "https://example.com/b": { status: 302 },
  });
  const response = await fetch("https://example.com/a", { method: "PUT", body: "x" });
  assert.equal(response.status, 302);
  assert.deepStrictEqual(fetch.calls[1]?.init, { method: "PUT", body: "x", headers: {} });
});

test("fakeFetch refuses a redirect with redirect error, and past the hop limit", async () => {
  const fetch = fakeFetch({
    "https://example.com/loop": { status: 302, headers: { location: "/loop" } },
  });
  await assert.rejects(fetch("https://example.com/loop", { redirect: "error" }), {
    code: "upstream_rejected",
  });
  assert.equal(fetch.calls.length, 1);
  await assert.rejects(fetch("https://example.com/loop"), { code: "upstream_rejected" });
  assert.equal(fetch.calls.length, 1 + 6);
});
