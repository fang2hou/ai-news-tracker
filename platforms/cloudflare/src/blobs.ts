import { sha256Hex } from "@tracker/kernel";
import type { BlobStore } from "@tracker/engine";

// The structural slice of Cloudflare's R2 binding the blob store needs.
export interface R2Bucket {
  head(key: string): Promise<unknown>;
  get(key: string): Promise<{ arrayBuffer(): Promise<ArrayBuffer> } | null>;
  put(key: string, value: ArrayBuffer, options?: { readonly sha256?: string }): Promise<unknown>;
}

const DIGEST = /^[0-9a-f]{64}$/u;

/**
 * `BlobStore` on R2, keyed by the SHA-256 hex digest of the bytes. A put skips the write when the
 * object exists, and otherwise has R2 check the digest on receipt. Two concurrent puts of the same
 * bytes both write the same object, which is harmless.
 */
export function r2Blobs(bucket: R2Bucket): BlobStore {
  return {
    async put(bytes) {
      const copy = bytes.slice();
      const key = await sha256Hex(copy);
      if ((await bucket.head(key)) === null) await bucket.put(key, copy.buffer, { sha256: key });
      return key;
    },
    async get(key) {
      if (!DIGEST.test(key)) return null;
      const object = await bucket.get(key);
      return object === null ? null : new Uint8Array(await object.arrayBuffer());
    },
  };
}
