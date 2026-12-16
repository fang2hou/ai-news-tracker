import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { workersPdfText } from "./pdf.ts";

const bytes = new Uint8Array(
  readFileSync(new URL("../fixtures/public-report.pdf", import.meta.url)),
);

test("the binding receives a PDF Blob and requests only text", async () => {
  const convert = workersPdfText({
    async toMarkdown(file, options) {
      assert.equal(file.name, "article.pdf");
      assert.equal(file.blob.type, "application/pdf");
      assert.deepEqual(new Uint8Array(await file.blob.arrayBuffer()), bytes);
      assert.deepEqual(options, {
        conversionOptions: {
          output: { format: "text" },
          pdf: { metadata: false, images: { convert: false } },
        },
      });
      return { format: "text", data: " Text from the report. \n", ignored: true };
    },
  });
  assert.equal(await convert(bytes, 1000), "Text from the report.");
});

test("malformed, excessive, encrypted or empty results return null", async () => {
  for (const result of [
    { format: "error", error: "Password required" },
    { format: "markdown", data: "Unexpected format" },
    { format: "text", data: 42 },
    { format: "text", data: " ".repeat(1_000_001) },
    { format: "text", data: "\n \t" },
    null,
  ]) {
    const convert = workersPdfText({ toMarkdown: async () => result });
    assert.equal(await convert(bytes, 1000), null);
  }
});

test("a thrown binding error or a conversion that outlasts its budget returns null", async () => {
  const failing = workersPdfText({
    toMarkdown: () => {
      throw new Error("conversion failed");
    },
  });
  const hanging = workersPdfText({ toMarkdown: () => new Promise(() => undefined) });
  assert.equal(await failing(bytes, 1000), null);
  const rejecting = workersPdfText({
    toMarkdown: () => Promise.reject(new Error("conversion failed")),
  });
  assert.equal(await rejecting(bytes, 1000), null);
  assert.equal(await hanging(bytes, 1), null);
  let called = false;
  const zeroBudget = workersPdfText({
    toMarkdown: async () => {
      called = true;
      return { format: "text", data: "unused" };
    },
  });
  assert.equal(await zeroBudget(bytes, 0), null);
  assert.equal(called, false);
});
