import { sha256Hex } from "@tracker/kernel";

import type { BlobStore } from "../ports.ts";

export function memoryBlobs(): BlobStore {
  const blobs = new Map<string, Uint8Array<ArrayBuffer>>();
  return {
    async put(bytes) {
      const copy = bytes.slice();
      const key = await sha256Hex(copy);
      if (!blobs.has(key)) blobs.set(key, copy);
      return key;
    },
    get(key) {
      return Promise.resolve(blobs.get(key)?.slice() ?? null);
    },
  };
}
