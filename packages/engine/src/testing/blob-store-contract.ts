import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, test } from "node:test";

import type { BlobStore } from "../ports.ts";
import { race } from "./concurrency.ts";
import type { Make } from "./concurrency.ts";

const encoder = new TextEncoder();

// Compares content only, so a store may return any Uint8Array subclass, such as a Buffer.
function sameBytes(actual: Uint8Array | null, expected: Uint8Array): void {
  assert.ok(actual !== null, "the blob is missing");
  assert.deepStrictEqual([...actual], [...expected]);
}

function digest(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** Every documented rule of `BlobStore`, against any implementation. `make` is called per test. */
export function blobStoreContract(name: string, make: Make<BlobStore>): void {
  const it = (title: string, body: (blobs: BlobStore) => Promise<void>): void => {
    test(title, async () => body(await make()));
  };

  describe(`BlobStore contract: ${name}`, () => {
    it("stores bytes under their SHA-256 hex digest", async (blobs) => {
      const bytes = encoder.encode("evidence \u{1f4c4}");
      const key = await blobs.put(bytes);
      assert.equal(key, digest(bytes));
      sameBytes(await blobs.get(key), bytes);
    });

    it("stores empty and binary content", async (blobs) => {
      const empty = new Uint8Array(0);
      assert.equal(await blobs.put(empty), digest(empty));
      sameBytes(await blobs.get(digest(empty)), empty);
      const binary = Uint8Array.from({ length: 256 * 64 }, (_, i) => i % 256);
      sameBytes(await blobs.get(await blobs.put(binary)), binary);
    });

    it("is idempotent", async (blobs) => {
      const bytes = encoder.encode("same");
      const keys = await race(() => blobs.put(encoder.encode("same")));
      assert.ok(keys.every((key) => key === digest(bytes)));
      assert.equal(await blobs.put(bytes), digest(bytes));
      sameBytes(await blobs.get(digest(bytes)), bytes);
    });

    it("returns null for a missing key", async (blobs) => {
      assert.equal(await blobs.get(digest(encoder.encode("never stored"))), null);
    });

    it("keeps its copy apart from the caller's arrays", async (blobs) => {
      const bytes = encoder.encode("original");
      const key = await blobs.put(bytes);
      bytes.fill(0);
      const read = await blobs.get(key);
      sameBytes(read, encoder.encode("original"));
      read?.fill(0);
      sameBytes(await blobs.get(key), encoder.encode("original"));
    });
  });
}
