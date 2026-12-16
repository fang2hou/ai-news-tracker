import type { Json } from "@tracker/kernel";

import type { Stored } from "./records.ts";

export type LocaleId = "zh-CN" | "ja" | "en";

export interface LocalePack {
  readonly id: LocaleId;
  // Shared prompt text that tells the model how to write in this locale. It is part of every
  // system prompt that includes it, and therefore of that prompt's hash.
  readonly writingRules: string;
  // Reader-facing text for a key, with `{name}` placeholders filled from `vars`.
  label(key: string, vars?: Readonly<Record<string, string | number>>): string;
}

/**
 * A source's private state: a partition key and a sort key by construction. The engine hands
 * each source a view already namespaced to it, so no key can collide with another source's.
 */
export interface SourceState {
  /** One key lookup. A row past its `expiresAt` is absent. */
  get(partition: string, key: string): Promise<Stored | null>;
  /**
   * One conditional write. Versions start at 1 and grow by 1 on every successful put.
   * Without `ifVersion` the write always happens. With it, the write happens only when the
   * stored version equals it, where 0 means the row must not exist. Returns whether it wrote.
   */
  put(
    partition: string,
    key: string,
    value: Json,
    opts?: { readonly expiresAt?: number; readonly ifVersion?: number },
  ): Promise<boolean>;
  /** One write. Deleting a missing row is not an error. */
  delete(partition: string, key: string): Promise<void>;
  /**
   * One bounded range query over a partition in ascending key order, or descending with
   * `reverse`. `from` is inclusive and `to` is exclusive, both in key order whatever the
   * direction. `limit` defaults to 100.
   */
  list(
    partition: string,
    range?: {
      readonly from?: string;
      readonly to?: string;
      readonly limit?: number;
      readonly reverse?: boolean;
    },
  ): Promise<readonly Stored[]>;
}

export interface BlobStore {
  /** Stores the bytes under their SHA-256 hex digest and returns that key. Idempotent. */
  put(bytes: Uint8Array<ArrayBuffer>): Promise<string>;
  get(key: string): Promise<Uint8Array<ArrayBuffer> | null>;
}

export interface GuardedFetchInit {
  readonly method?: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string;
  readonly timeoutMs?: number;
  readonly maxBytes?: number;
  // `follow` by default. A request that carries a credential passes `error`.
  readonly redirect?: "follow" | "error";
  readonly page?: {
    readonly textPrefixBytes: number;
    readonly pdfBytes: number;
    readonly onResult?: (info: {
      readonly finalUrl: string;
      readonly truncated: boolean;
      readonly bytes: number;
    }) => void;
  };
}

/**
 * Outbound HTTP for sources and outputs. It refuses any URL, and any redirect hop, that is not
 * http(s) to a public address (`address_blocked`), stops at a timeout that covers the body
 * (`timeout`), and fails a body larger than the size cap while it is being read
 * (`response_too_large`). A transport failure is `upstream_unavailable`. All of these are
 * `AppError`s. An HTTP error status is not a failure here: the response is returned.
 *
 * A redirect is a 301, 302, 303, 307 or 308 with a `Location`; any other response is returned
 * as it is. With `redirect: "error"` a redirect rejects with `upstream_rejected` before its
 * target is contacted. Otherwise each hop is followed up to a platform hop limit, past which it
 * rejects with `upstream_rejected`. A 303, or a 301 or 302 answering a POST, continues as a GET
 * without a body. A hop to another origin drops the `authorization`, `cookie` and
 * `proxy-authorization` headers, and they stay dropped for the rest of the chain.
 *
 * GET requests with `page` stop at a marked challenge and can return a bounded text prefix.
 * `onResult` reports the final hop and delivered bytes when the body completes or is discarded
 * for a marked challenge or disabled PDF.
 */
export type GuardedFetch = (url: string, init?: GuardedFetchInit) => Promise<Response>;

/** Extracts text from a complete PDF, or returns null when conversion is unavailable. */
export type PdfText = (bytes: Uint8Array<ArrayBuffer>, timeoutMs: number) => Promise<string | null>;

export interface Secrets {
  /** Rejects with `AppError` `secret_missing` when the name has no value. */
  get(name: string): Promise<string>;
}
