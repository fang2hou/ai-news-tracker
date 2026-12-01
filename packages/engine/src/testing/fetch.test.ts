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
